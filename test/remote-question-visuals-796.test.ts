import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DisplayPost } from '../src/core/artboard.js';
import type { DeckItem } from '../src/core/deck.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, transportHub, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { REMOTE_FRAME_MAX_BYTES } from '../src/core/remote-frame.js';
import { buildHostApi } from '../src/main/host-api.js';
import type { HostQuestionReads } from '../src/main/host-question-reads.js';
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
 * Every visual must draw, whole, however large, with the connection kept. A real RemoteHost and a remote client.
 */
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

const OWNER: PreAuth = { kind: 'relay', label: 'other desk', isOwner: true, workspaceId: null, readonly: false };
const image = (id: string, chars: number): DisplayPost => ({ id, title: `Shot ${id}`, kind: 'image', createdAt: 'x', askVerdict: false, src: `data:image/png;base64,${'A'.repeat(chars)}` });
const QUESTION = {
    id: 'q_796', source: 'agent-question', agentId: 'agent_a', workspaceId: 'work', title: 'Pick', blocking: true, priority: 'normal', at: 1, forwardedFrom: null,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Pick', question: 'Which?', visuals: [{ postId: 'a', version: 1, title: 'Shot a', kind: 'image' }], options: [{ label: 'A' }, { label: 'B' }] }] },
} as unknown as DeckItem;

async function remoteWindowOnHost(posts: DisplayPost[]) {
    const dir = await mkdtemp(join(tmpdir(), 'genie-796-'));
    let seq = 0;
    const devices = await DeviceStore.open(dir, { now: Date.now, random: () => `synthetic-796-device-${++seq}` });
    const questions: HostQuestionReads = {
        files: async () => null,
        file: async () => ({ ok: false, reason: 'no such file' }),
        visuals: async (id) => (id === QUESTION.id ? { ok: true, posts } : { ok: false, reason: 'Genie does not know this question' }),
    };
    const api = buildHostApi({ ...protocolContractDeps(dir), questions });
    let accept!: (connection: ServerConnection) => void;
    const hub = transportHub({ onConnection: (listener: (c: ServerConnection) => void) => { accept = listener; return () => {}; } });
    new RemoteHost({ api, hostName: 'fixture-796', devices, baton: new Baton(), pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: hub });
    const pair = inMemoryPair();
    accept({ ...pair.server, remoteAddress: 'relay:fixture', preAuth: OWNER });
    const client = connectRemote(pair.client, { kind: 'relay' }, 'fixture-796');
    cleanups.push(async () => { client.close(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });
    expect(await client.ready).toEqual({ ok: true });
    return client;
}

describe('a question’s visuals reach a window on another machine, whole, whatever their size (Tynn #796)', () => {
    it('the driving window answers its question window through its connection: the visuals, not "no longer connected"', async () => {
        const posts = [image('a', 2_000)];
        const client = await remoteWindowOnHost(posts);
        expect(await deckVisualsAnswer(QUESTION, client.bridge)).toEqual({ ok: true, posts });
    }, 30_000);

    it('three screenshots together over one remote frame: every one arrives whole, and the connection is kept', async () => {
        const posts = [image('a', 600_000), image('b', 600_000), image('c', 600_000)];
        expect(Buffer.byteLength(JSON.stringify(posts))).toBeGreaterThan(REMOTE_FRAME_MAX_BYTES);
        const client = await remoteWindowOnHost(posts);
        const got = await client.bridge.questions!.visuals(QUESTION.id);
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        const shown = (got as { posts: DisplayPost[] }).posts;
        expect(shown.map((p) => p.id)).toEqual(['a', 'b', 'c']);
        expect(shown.map((p) => p.src === posts.find((x) => x.id === p.id)!.src)).toEqual([true, true, true]);
        expect(await client.bridge.questions!.visuals('q_none')).toEqual({ ok: false, reason: 'Genie does not know this question' });
    }, 60_000);

    it('one image larger than a remote frame by itself (a 4 MB screenshot) arrives whole', async () => {
        const posts = [image('big', 4 * 1024 * 1024)];
        const client = await remoteWindowOnHost(posts);
        const got = await client.bridge.questions!.visuals(QUESTION.id);
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        expect((got as { posts: DisplayPost[] }).posts[0]!.src === posts[0]!.src).toBe(true);
    }, 60_000);

    it('an HTML mockup over a remote frame, its text escaping to more bytes than characters (é, control characters): whole', async () => {
        const html = `<!doctype html><p>${'é\u0001<b>"x"</b>'.repeat(120_000)}</p>`;
        const posts: DisplayPost[] = [{ id: 'page', title: 'A page', kind: 'html', createdAt: 'x', askVerdict: false, html }];
        expect(Buffer.byteLength(JSON.stringify(posts))).toBeGreaterThan(REMOTE_FRAME_MAX_BYTES);
        const client = await remoteWindowOnHost(posts);
        const got = await client.bridge.questions!.visuals(QUESTION.id);
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        expect((got as { posts: DisplayPost[] }).posts[0]!.html === html).toBe(true);
    }, 60_000);

    it('CONTROL: small images over the same connection come back as they always did', async () => {
        const posts = [image('a', 2_000), image('b', 2_000)];
        const client = await remoteWindowOnHost(posts);
        expect(await client.bridge.questions!.visuals(QUESTION.id)).toEqual({ ok: true, posts });
    }, 30_000);
});
