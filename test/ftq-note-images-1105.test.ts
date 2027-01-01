import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { mintAgentId } from '../src/core/identity.js';
import { QUESTION_IMAGE_LIMITS, questionImageName, questionImageRefusal } from '../src/core/question-images.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, parseMessage, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction } from '../src/main/feature-ipc.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { pageBridge, type PreloadBridge } from '../src/renderer/bridge.js';
import type { FeatureData } from '../src/renderer/features.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { composeServices } from './helpers/compose-alone.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/*
 * AN IMAGE IN A QUESTION'S NOTE REACHES THE AGENT THAT ASKED (Tynn #1105). The person pastes or drops a screenshot into
 * the notes box; on Answer it reaches the asking agent's inbox as an attachment the agent can `saveAttachment`.
 *
 * The security half (the coordinator's words): "images only. Validate the type by content, not just the extension. Cap
 * the size. Never accept a path from the renderer, only bytes." So: the host sniffs each image's bytes (PNG, JPEG, GIF,
 * WebP — never SVG, which is script), caps its size and the count, names the file itself, and over the wire accepts ONLY
 * bytes staged on the same connection (`{ question, staged }`) — a path, inline data or another connection's id is refused.
 */

// A real 1x1 PNG, and the other signatures by their first bytes.
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...new Array<number>(28).fill(7)]);
const GIF = new TextEncoder().encode('GIF89a\x01\x00\x01\x00');
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const TEXT = new TextEncoder().encode('this is not an image, whatever its name says');
/** An image larger than one frame to another device (512 KB) and to this machine's own window (1 MiB). */
const bigPng = (bytes: number): Uint8Array => { const b = new Uint8Array(bytes); b.set(PNG); for (let i = PNG.length; i < bytes; i++) b[i] = (i * 2_654_435_761) >>> 24; return b; };

describe('the limits, by content (core/question-images.ts)', () => {
    it('PNG, JPEG, GIF and WebP pass; anything else is refused by its BYTES, whatever it is called', () => {
        for (const ok of [PNG, JPEG, GIF, WEBP]) expect(questionImageRefusal(ok)).toBeNull();
        expect(questionImageRefusal(TEXT, 'shot.png')).toMatch(/PNG, JPEG, GIF or WebP/);
        expect(questionImageRefusal(SVG, 'mockup.svg')).toMatch(/PNG, JPEG, GIF or WebP/);
        expect(questionImageRefusal(new Uint8Array(0), 'empty.png')).toMatch(/PNG, JPEG, GIF or WebP/);
    });

    it('an image over the size cap is refused; one exactly at it passes', () => {
        expect(QUESTION_IMAGE_LIMITS.maxBytes).toBe(5 * 1024 * 1024);
        expect(questionImageRefusal(bigPng(QUESTION_IMAGE_LIMITS.maxBytes + 1), 'huge.png')).toMatch(/huge\.png.*5 MB/);
        expect(questionImageRefusal(bigPng(QUESTION_IMAGE_LIMITS.maxBytes))).toBeNull();
    });

    it('the limits are stated in words the window shows: the types, the count and the size', () => {
        expect(QUESTION_IMAGE_LIMITS.count).toBe(3);
        expect(QUESTION_IMAGE_LIMITS.text).toMatch(/PNG, JPEG, GIF or WebP/);
        expect(QUESTION_IMAGE_LIMITS.text).toMatch(/3 images/);
        expect(QUESTION_IMAGE_LIMITS.text).toMatch(/5 MB/);
    });

    it('the file name is the host\'s own: the question, the image\'s number, and the extension its bytes say', () => {
        expect(questionImageName(0, 0, PNG)).toBe('question-1-image-1.png');
        expect(questionImageName(1, 2, JPEG)).toBe('question-2-image-3.jpg');
        expect(questionImageName(0, 1, GIF)).toBe('question-1-image-2.gif');
        expect(questionImageName(2, 0, WEBP)).toBe('question-3-image-1.webp');
    });
});

describe('answered with an image, the asking agent gets it as an attachment it can save', () => {
    const pty: PtyPort = {
        open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
        write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
    };
    let dir: string;
    let services: ComposedServices;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-1105-'));
        services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0 });
    });
    afterEach(async () => {
        await services.shutdown();
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });
    const ask = async () => {
        const agent = mintAgentId();
        const asked = await services.attention.ask({
            agentId: agent, agentName: 'kai', workspaceId: 'tynn',
            questions: [
                { header: 'Layout', question: 'Which layout?', options: [{ label: 'Cards' }, { label: 'Table' }] },
                { header: 'Colour', question: 'Which colour?', options: [{ label: 'Blue' }, { label: 'Green' }] },
            ],
        }, { userActive: true });
        return { agent, item: services.deckItems().find((i) => i.id === asked.questionId)! };
    };
    const answer = (item: DeckItem, images: unknown) => handleFeatureAction(services, { kind: 'deck.answerForm', item, selections: [['Cards'], []], notes: ['like this one', 'as in the shot'], note: '', images } as never, { toolStatuses: null, knowledgeQuery: '' });

    it('the image is attached to the answer under the host\'s own name, said under its question, and saves byte for byte', async () => {
        const { agent, item } = await ask();
        await answer(item, [{ question: 1, bytes: PNG }, { question: 0, bytes: JPEG }]);

        const [mail] = (await services.inbox.receive({ participant: agent })).messages;
        expect(mail!.attachments?.map((a) => [a.name, a.size])).toEqual([['question-2-image-1.png', PNG.length], ['question-1-image-1.jpg', JPEG.length]]);
        // The agent is told which question each image belongs to, and how to fetch it.
        expect(mail!.text).toMatch(/\*\*Layout\*\*[\s\S]*question-1-image-1\.jpg[\s\S]*\*\*Colour\*\*[\s\S]*question-2-image-1\.png/);
        expect(mail!.text).toMatch(/saveAttachment/);

        const ws = join(dir, 'ws');
        await mkdir(ws, { recursive: true });
        const png = mail!.attachments!.find((a) => a.name.endsWith('.png'))!;
        const saved = await services.inbox.saveAttachment(agent, png.id, join(ws, 'got.png'), { workspaceRoot: ws });
        expect(new Uint8Array(await readFile(saved))).toEqual(PNG);
    });

    it('CONTROL: an answer with no image is the answer it always was, with no attachment', async () => {
        const { agent, item } = await ask();
        await answer(item, undefined);
        const [mail] = (await services.inbox.receive({ participant: agent })).messages;
        expect(mail!.attachments ?? []).toEqual([]);
        expect(mail!.text).not.toMatch(/saveAttachment/);
    });

    it.each([
        ['bytes that are not an image (named .png or not)', [{ question: 0, bytes: TEXT }], /PNG, JPEG, GIF or WebP/],
        ['an SVG (script, not a picture)', [{ question: 0, bytes: SVG }], /PNG, JPEG, GIF or WebP/],
        ['an image over 5 MB', [{ question: 0, bytes: bigPng(QUESTION_IMAGE_LIMITS.maxBytes + 1) }], /5 MB/],
        ['four images', [0, 0, 1, 1].map((question) => ({ question, bytes: PNG })), /at most 3 images/],
        ['an image for a question that is not there', [{ question: 5, bytes: PNG }], /question/],
        ['a path instead of bytes', [{ question: 0, path: '/etc/passwd' }], /image/],
        ['a list of numbers instead of bytes', [{ question: 0, bytes: [...PNG] }], /image/],
    ])('refused in words, and the question stays asked: %s', async (_what, images, reason) => {
        const { agent, item } = await ask();
        await expect(answer(item, images)).rejects.toThrow(reason);
        expect(services.attention.pending().map((q) => q.id)).toContain(item.id);
        expect((await services.inbox.receive({ participant: agent })).messages).toEqual([]);
    });
});

/* ---- over the wire: a real RemoteHost and the clients' own bridge (as deck-answer-ids-only-861.test.ts) ---- */

const question = (): DeckItem => ({
    id: 'q_1', source: 'agent-question', agentId: 'atlas', agentName: 'atlas', workspaceId: 'w1', title: 'Which layout?', blocking: true,
    priority: 'high', at: 1, forwardedFrom: null, revision: 2,
    answer: { kind: 'form', questions: [{ header: 'Layout', question: 'Which layout?', options: [{ label: 'Cards' }, { label: 'Table' }] }] },
} as unknown as DeckItem);

const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise<void>((r) => setImmediate(r)); };
const closers: Array<() => void> = [];
let wireDir: string;
let devices: DeviceStore;

function host() {
    const deps: HostApiDeps = protocolContractDeps(wireDir);
    const act = vi.fn(async (..._a: unknown[]) => ({ knowledge: { hits: null } }) as unknown as FeatureData);
    Object.assign(deps.features, { act, snapshot: vi.fn(async () => ({ knowledge: { hits: null } }) as unknown as FeatureData) });
    return { api: buildHostApi(deps), act };
}

function serve(api: HostApi) {
    let accept!: (connection: ServerConnection) => void;
    new RemoteHost({ api, hostName: 'alphar', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing,
        transport: { onConnection: (l) => { accept = l; return () => {}; } } });
    /** A window driving this machine from another computer. */
    const remote = async () => {
        const pair = inMemoryPair();
        accept({ ...pair.server, remoteAddress: 'relay:x', preAuth: { label: 'laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false } });
        const client = connectRemote(pair.client, { kind: 'relay' }, 'laptop');
        closers.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        expect(await client.takeBaton()).toEqual({ ok: true });
        return client.bridge;
    };
    /** This machine's own window, over its frame port. */
    const window = () => {
        const pair = inMemoryPair();
        closers.push(() => pair.client.close());
        const listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>();
        let handle = '';
        pair.client.onMessage((text) => { for (const l of listeners) l('frame', handle, text); });
        pair.client.onClose(() => { for (const l of listeners) l('closed', handle, ''); });
        const port: LocalFramePort = {
            onFrame: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
            send: (action, id, text) => {
                if (action === 'open') { handle = id; accept({ ...pair.server, preAuth: { kind: 'local', label: 'page', isOwner: true, workspaceId: null, readonly: false, window: 'main' } }); }
                else if (action === 'frame') pair.client.send(text);
                else pair.client.close();
            },
        };
        vi.stubGlobal('window', { genieLocalProtocol: port });
        return pageBridge(({ snapshot: async () => ({ workspaces: null }), subscribeAgentWire: () => () => {}, workspaces: {}, features: {} }) as unknown as PreloadBridge);
    };
    /** A client that writes its own frames: what a forged or buggy one could send. */
    const raw = async () => {
        const pair = inMemoryPair();
        accept({ ...pair.server, remoteAddress: 'relay:raw', preAuth: { label: 'raw', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false } });
        const heard: WireMessage[] = [];
        pair.client.onMessage((text) => { const r = parseMessage(text); if (r.ok) heard.push(r.message); });
        let n = 0;
        const call = async (method: string, ...args: unknown[]) => {
            const id = ++n;
            pair.client.send(JSON.stringify({ kind: 'call', id, method, args }));
            await settle();
            return heard.find((m) => m.kind === 'result' && (m as { id?: number }).id === id) as { ok: boolean; reason?: string; value?: unknown } | undefined;
        };
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, label: 'raw' }));
        await settle();
        await call('baton.take');
        return call;
    };
    return { remote, window, raw };
}

beforeEach(async () => { wireDir = await mkdtemp(join(tmpdir(), 'genie-1105-wire-')); let n = 0; devices = await DeviceStore.open(wireDir, { now: Date.now, random: () => `d-${++n}` }); });
afterEach(async () => { for (const c of closers.splice(0)) c(); vi.unstubAllGlobals(); await settle(); await devices.flushed(); await rm(wireDir, { recursive: true, force: true }); });

const answered = (act: ReturnType<typeof host>['act']) => act.mock.calls.at(-1)![0] as { images?: Array<{ question: number; bytes: Uint8Array }> };

describe('over the wire the host takes only bytes, staged on the same connection — never a path, never a name it uses', () => {
    const images = () => [
        { question: 0, name: 'C:/Users/someone/Desktop/secret-plan.png', bytes: bigPng(1_400_000) },
        { question: 0, name: '../../etc/passwd', bytes: JPEG },
    ];

    it.each([['a window driving this machine from another computer', 'remote' as const], ['this machine\'s own window', 'window' as const]])('%s: the images arrive whole, larger than a frame, with nothing of their names', async (_what, which) => {
        const h = host();
        const s = serve(h.api);
        const bridge = which === 'remote' ? await s.remote() : s.window();
        await bridge.features.act({ kind: 'deck.answerForm', item: question(), selections: [['Cards']], notes: [''], note: '', images: images() } as never);
        expect(h.act).toHaveBeenCalledOnce();
        const got = answered(h.act);
        expect(got.images?.map((i) => i.question)).toEqual([0, 0]);
        expect(got.images?.map((i) => i.bytes.byteLength)).toEqual([1_400_000, JPEG.length]);
        expect(Buffer.from(got.images![0]!.bytes).equals(Buffer.from(images()[0]!.bytes))).toBe(true);
        expect(JSON.stringify(got.images?.map((i) => Object.keys(i)))).toBe(JSON.stringify([['question', 'bytes'], ['question', 'bytes']]));
    });

    it('CONTROL: an answer without images crosses as it always did', async () => {
        const h = host();
        const bridge = await serve(h.api).remote();
        await bridge.features.act({ kind: 'deck.answerForm', item: question(), selections: [['Cards']], notes: [''], note: '' });
        expect(h.act.mock.calls[0]![0]).toEqual({ kind: 'deck.answerForm', item: { id: 'q_1', revision: 2 }, selections: [['Cards']], notes: [''], note: '' });
    });

    it.each([
        ['a path', [{ question: 0, path: '/etc/passwd' }]],
        ['inline data', [{ question: 0, bytes: [...PNG] }]],
        ['inline base64', [{ question: 0, base64: Buffer.from(PNG).toString('base64') }]],
        ['an id never staged here', [{ question: 0, staged: 'not-a-staging' }]],
        ['a list that is not a list', 'images'],
    ])('a forged answer naming %s is refused, and the host never answers', async (_what, forged) => {
        const h = host();
        const call = await serve(h.api).raw();
        const r = await call('features.act', { kind: 'deck.answerForm', item: { id: 'q_1', revision: 2 }, selections: [['Cards']], notes: [''], note: '', images: forged });
        expect(r?.ok).toBe(false);
        expect(r?.reason).toMatch(/image/);
        expect(h.act).not.toHaveBeenCalled();
    });

    it('an id staged on ANOTHER connection is not this one\'s to name', async () => {
        const h = host();
        const s = serve(h.api);
        const a = await s.raw();
        const begun = await a('upload.begin', { name: 'x.png', size: PNG.length });
        expect(begun?.ok).toBe(true);
        const id = (begun!.value as { id: string }).id;
        expect((await a('upload.chunk', id, 0, Buffer.from(PNG).toString('base64')))?.ok).toBe(true);
        const b = await s.raw();
        const r = await b('features.act', { kind: 'deck.answerForm', item: { id: 'q_1', revision: 2 }, selections: [['Cards']], notes: [''], note: '', images: [{ question: 0, staged: id }] });
        expect(r?.ok).toBe(false);
        expect(h.act).not.toHaveBeenCalled();
    });
});
