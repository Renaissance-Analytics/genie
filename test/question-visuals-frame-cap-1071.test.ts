import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IpcMainEvent } from 'electron';
import { afterEach, describe, expect, it } from 'vitest';
import type { DisplayPost } from '../src/core/artboard.js';
import { LOCAL_FRAME_CHANNELS, LOCAL_FRAME_LIMIT_BYTES, type LocalFramePort, type LocalFrameReply } from '../src/core/local-frame.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { transportHub, type ServerConnection } from '../src/core/remote-protocol.js';
import { buildHostApi } from '../src/main/host-api.js';
import type { HostQuestionReads } from '../src/main/host-question-reads.js';
import { localProtocolDoor, type LocalDoorContents } from '../src/main/local-protocol-door.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { localTransport } from '../src/renderer/local-transport.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/**
 * FORCETHEQUESTION VISUALS DON'T LOAD (Tynn #1071; the owner, beta.66: every image in a question read "could not be
 * loaded", while the same PNGs drew fine on the ArtBoard). The question window reads a question's visuals from genie-host
 * with `questions.visuals`, and the reply carries every image whole, as a data: URL. This machine's window door caps one
 * frame at 1 MiB (core/local-frame.ts) and ENDS the connection on a frame over it (local-protocol-door.ts), so a question
 * with a few screenshots failed as a whole: no posts, and every visual fell back to "could not be loaded". The ArtBoard
 * tab's own read goes through a blob and never met the cap. The reply here is the real door, RemoteHost and window client.
 */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

class Contents extends EventEmitter {
    mainFrame = { send: (_channel: string, _action: LocalFrameReply, _connection: string, _text: string) => {} };
    isDestroyed() { return false; }
}

/** An image post of about `bytes` base64 characters (a screenshot's worth at 600 KB). */
const image = (id: string, bytes: number): DisplayPost => ({ id, title: `Shot ${id}`, kind: 'image', createdAt: 'x', askVerdict: false, src: `data:image/png;base64,${'A'.repeat(bytes)}` });

async function windowOnHost(posts: DisplayPost[]) {
    const dir = await mkdtemp(join(tmpdir(), 'genie-1071-'));
    let seq = 0;
    const devices = await DeviceStore.open(dir, { now: Date.now, random: () => `synthetic-1071-device-${++seq}` });
    const questions: HostQuestionReads = {
        files: async () => null,
        file: async () => ({ ok: false, reason: 'no such file' }),
        visuals: async (id) => (id === 'q_1071' ? { ok: true, posts } : { ok: false, reason: 'Genie does not know this question' }),
        // This machine's own window takes the whole answer through a blob, never in slices (Tynn #796's are another machine's).
        visualPart: async () => ({ ok: false, reason: 'a local window reads no slices' }),
    };
    const api = buildHostApi({ ...protocolContractDeps(dir), questions });
    const ipc = new EventEmitter(), door = localProtocolDoor(ipc);
    const hub = transportHub({ onConnection: (_l: (c: ServerConnection) => void) => () => {} }); hub.add(door);
    new RemoteHost({ api, hostName: 'fixture-1071', devices, baton: new Baton(), pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: hub });
    const contents = new Contents(), listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>();
    contents.mainFrame.send = (_channel, action, handle, text) => { queueMicrotask(() => { for (const l of listeners) l(action, handle, text); }); };
    door.admit(contents as unknown as LocalDoorContents);
    const port: LocalFramePort = {
        onFrame: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        send: (action, handle, text) => { queueMicrotask(() => ipc.emit(LOCAL_FRAME_CHANNELS.toHost, { sender: contents, senderFrame: contents.mainFrame } as unknown as IpcMainEvent, action, handle, text)); },
    };
    const client = connectRemote(localTransport(port), { kind: 'local' }, 'fixture-1071');
    cleanups.push(async () => { client.close(); door.dispose(); await tick(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });
    expect(await client.ready).toEqual({ ok: true });
    return client;
}

describe('a question’s visuals reach this machine’s question window whatever their size (Tynn #1071)', () => {
    it('three screenshots, together over the door’s 1 MiB frame: every one arrives whole, and the window stays connected', async () => {
        const posts = [image('a', 600_000), image('b', 600_000), image('c', 600_000)];
        expect(Buffer.byteLength(JSON.stringify(posts))).toBeGreaterThan(LOCAL_FRAME_LIMIT_BYTES);
        const client = await windowOnHost(posts);
        const got = await client.bridge.questions!.visuals('q_1071');
        expect(got.ok, JSON.stringify(got).slice(0, 300)).toBe(true);
        const shown = (got as { posts: DisplayPost[] }).posts;
        expect(shown.map((p) => p.id)).toEqual(['a', 'b', 'c']);
        expect(shown.map((p) => p.src)).toEqual(posts.map((p) => p.src));
        // The window is still connected: the next read is answered too.
        expect(await client.bridge.questions!.visuals('q_none')).toEqual({ ok: false, reason: 'Genie does not know this question' });
    }, 30_000);

    it('CONTROL: a small image comes back as it always did', async () => {
        const posts = [image('small', 2_000)];
        const client = await windowOnHost(posts);
        expect(await client.bridge.questions!.visuals('q_1071')).toEqual({ ok: true, posts });
    }, 30_000);
});
