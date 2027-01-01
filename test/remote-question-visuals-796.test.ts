import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DisplayPost } from '../src/core/artboard.js';
import type { Question } from '../src/core/attention.js';
import type { DeckItem } from '../src/core/deck.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, transportHub, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { REMOTE_FRAME_MAX_BYTES } from '../src/core/remote-frame.js';
import { VISUAL_PART_MAX_BYTES, deferLargeVisuals, fillDeferredVisuals, visualPartOf, type VisualPostOnWire } from '../src/core/question-visual-parts.js';
import { buildHostApi } from '../src/main/host-api.js';
import { hostQuestionReads } from '../src/main/host-question-reads.js';
import { prepareQuestionVisuals } from '../src/main/question-visuals.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { deckVisualsAnswer } from '../src/renderer/remote-questions-feed.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/**
 * A QUESTION'S VISUALS IN A WINDOW ON ANOTHER MACHINE (Tynn #796, found fixing #1071). A question asked on the host is
 * answered from a window connected to it over the relay or the door: that window's question window asks the driving
 * window (`deck.visuals`), which read the host's ArtBoard with `artboard.read`, a reader only this machine's own window
 * has: every visual read "could not be loaded", at any size. And `questions.visuals`, which another device may call,
 * carries every image whole: past one remote frame (512 KB) its answer was a refusal, so every visual failed again.
 *
 * Every visual must arrive whole, however large, with the connection kept. The agent's files are posted to a real
 * workspace's ArtBoard as ForceTheQuestion posts them; genie-host's own question reads serve them through a real
 * RemoteHost to a relay client; what arrives is compared with what the host itself reads.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const OWNER: PreAuth = { kind: 'relay', label: 'other desk', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false };
type Visual = { file: string; bytes: Buffer | string; title: string };
/** An image's bytes that base64 to `chars` characters (a screenshot's worth at 600 000). */
const png = (chars: number) => Buffer.alloc(Math.floor((chars * 3) / 4), 0x41);

async function remoteWindowOnHost(visuals: Visual[]) {
    const dir = await mkdtemp(join(tmpdir(), 'genie-796-'));
    const root = join(dir, 'work');
    await mkdir(join(root, 'shots'), { recursive: true });
    for (const v of visuals) await writeFile(join(root, v.file), v.bytes);
    const prepared = await prepareQuestionVisuals(
        { agentId: 'agent_a', agentName: 'atlas', workspaceId: 'work', workspacePath: root },
        [{ header: 'Pick', question: 'Which?', visuals: visuals.map((v) => ({ [v.file.endsWith('.html') ? 'html' : 'image']: v.file, title: v.title })), options: [{ label: 'A' }, { label: 'B' }] }],
        () => '2026-12-15T00:00:00.000Z',
    );
    if (!prepared.ok) throw new Error(prepared.reason);
    const item = {
        id: 'q_796', source: 'agent-question', agentId: 'agent_a', workspaceId: 'work', title: 'Pick', blocking: true, priority: 'normal', at: 1, forwardedFrom: null,
        answer: { kind: 'form', fields: 1, questions: prepared.questions as Question[] },
    } as unknown as DeckItem;
    const reads = hostQuestionReads({ deck: () => [item], workspacePath: (id) => (id === 'work' ? root : null) });
    const devices = await DeviceStore.open(dir, { now: Date.now, random: () => `synthetic-796-device-${Math.random()}` });
    const api = buildHostApi({ ...protocolContractDeps(dir), questions: reads });
    let accept!: (connection: ServerConnection) => void;
    const hub = transportHub({ onConnection: (listener: (c: ServerConnection) => void) => { accept = listener; return () => {}; } });
    new RemoteHost({ api, hostName: 'fixture-796', devices, baton: new Baton(), pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: hub });
    const pair = inMemoryPair();
    accept({ ...pair.server, remoteAddress: 'relay:fixture', preAuth: OWNER });
    const client = connectRemote(pair.client, { kind: 'relay' }, 'fixture-796');
    cleanups.push(async () => { client.close(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });
    expect(await client.ready).toEqual({ ok: true });
    // What the host itself reads: the truth a window on another machine must receive, whole.
    const own = await reads.visuals(item.id);
    if (!own.ok) throw new Error(own.reason);
    return { client, item, own: own.posts };
}
/** Compared field by field without printing megabytes on a mismatch. */
const same = (a: readonly DisplayPost[], b: readonly DisplayPost[]) => a.length === b.length && a.every((p, i) => JSON.stringify(p) === JSON.stringify(b[i]));

describe('a question’s visuals reach a window on another machine, whole, whatever their size (Tynn #796)', () => {
    it('the driving window answers its question window through its connection: the visuals, not "no longer connected"', async () => {
        const { client, item, own } = await remoteWindowOnHost([{ file: 'shots/a.png', bytes: png(2_000), title: 'Shot a' }]);
        expect(await deckVisualsAnswer(item, client.bridge)).toEqual({ ok: true, posts: own });
    }, 30_000);

    it('three screenshots together over one remote frame: every one arrives whole, and the connection is kept', async () => {
        const { client, item, own } = await remoteWindowOnHost(['a', 'b', 'c'].map((n) => ({ file: `shots/${n}.png`, bytes: png(600_000), title: `Shot ${n}` })));
        expect(Buffer.byteLength(JSON.stringify(own))).toBeGreaterThan(REMOTE_FRAME_MAX_BYTES);
        const got = await client.bridge.questions!.visuals(item.id);
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        expect(same((got as { posts: DisplayPost[] }).posts, own)).toBe(true);
        expect(await client.bridge.questions!.visuals('q_none')).toEqual({ ok: false, reason: 'Genie does not know this question' });
    }, 60_000);

    it('one image larger than a remote frame by itself (a screenshot near the 4 MB cap) arrives whole', async () => {
        const { client, item, own } = await remoteWindowOnHost([{ file: 'shots/big.png', bytes: png(5_000_000), title: 'Big' }]);
        const got = await client.bridge.questions!.visuals(item.id);
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        expect(same((got as { posts: DisplayPost[] }).posts, own)).toBe(true);
    }, 60_000);

    it('CONTROL: small images over the same connection come back as they always did', async () => {
        const { client, item, own } = await remoteWindowOnHost([{ file: 'shots/a.png', bytes: png(2_000), title: 'Shot a' }, { file: 'shots/b.png', bytes: png(2_000), title: 'Shot b' }]);
        expect(await client.bridge.questions!.visuals(item.id)).toEqual({ ok: true, posts: own });
    }, 30_000);
});

describe('the slices (core/question-visual-parts.ts)', () => {
    it('text whose JSON escapes to more bytes than characters (é, quotes, control characters) is sliced to fit and joined whole', async () => {
        const html = `<!doctype html><p>${'é"\u0001<b>\\</b>'.repeat(200_000)}</p>`;
        const post: DisplayPost = { id: 'page', title: 'A page', kind: 'html', createdAt: 'x', askVerdict: false, html };
        const wire = deferLargeVisuals({ ok: true, posts: [post] }, REMOTE_FRAME_MAX_BYTES - 32 * 1024) as { ok: true; posts: VisualPostOnWire[] };
        expect(wire.posts[0]!.html).toBeUndefined();
        expect(wire.posts[0]!.deferred).toEqual([{ field: 'html', length: html.length }]);
        const sizes: number[] = [];
        const got = await fillDeferredVisuals(wire.posts, async (_id, field, offset) => {
            const part = visualPartOf(post[field] as string, offset);
            sizes.push(Buffer.byteLength(JSON.stringify(part.chunk)));
            return { ok: true, ...part };
        });
        expect(got.ok).toBe(true);
        expect((got as { posts: DisplayPost[] }).posts[0]!.html === html).toBe(true);
        expect(Math.max(...sizes)).toBeLessThanOrEqual(VISUAL_PART_MAX_BYTES);
        expect(sizes.length).toBeGreaterThan(1);
    });

    it('a slice that fails, or a field that changed under the read, is a failed read with its reason, never part of an image', async () => {
        const wire: VisualPostOnWire[] = [{ id: 'a', title: 'Shot a', kind: 'image', createdAt: 'x', askVerdict: false, deferred: [{ field: 'src', length: 100 }] }];
        expect(await fillDeferredVisuals(wire, async () => ({ ok: false, reason: 'Genie does not know this question' }))).toEqual({ ok: false, reason: 'Genie does not know this question' });
        expect(await fillDeferredVisuals(wire, async () => ({ ok: true, chunk: 'x', total: 99 }))).toEqual({ ok: false, reason: '“Shot a” changed while it was being read; ask again' });
    });

    it('CONTROL: an answer that fits, and a refusal, pass as they are', () => {
        const small = { ok: true, posts: [{ id: 'a', title: 'a', kind: 'image', createdAt: 'x', askVerdict: false, src: 'data:image/png;base64,AAAA' }] };
        expect(deferLargeVisuals(small, REMOTE_FRAME_MAX_BYTES)).toBe(small);
        const refusal = { ok: false, reason: 'no' };
        expect(deferLargeVisuals(refusal, 1)).toBe(refusal);
    });
});
