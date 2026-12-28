import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, parseMessage, type ClientTransport, type WireMessage } from '../src/core/remote-protocol.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * THE PHONE ON THE HOST (2026-10-30). A connection that says hello as `profile: 'mobile'` is a phone, and the host
 * treats it as one — better than Genie 1, which streamed every terminal's bytes to it:
 *
 *  - it receives the snapshot and the agents it WATCHES, nothing else: no terminal output, no feature or update pushes,
 *    and no other agent's ledger; a `terminals.*` call is refused in words;
 *  - a watched agent arrives as a window of its ledger, then as patches, and an agent nobody watches is not even built;
 *  - removing a device in Settings ends its live connection at once, not at its next reconnect;
 *  - bytes cross in chunks and are staged per connection; `files.upload` and a prompt's attachments take them from the
 *    stage only after the call passed its gates, and a guest's files are its own workspace's.
 *
 * A connection WITHOUT the profile (another Genie's window) is the positive control: it still hears everything.
 */

type Row = { id: string; text: string };
const rows: Row[] = [{ id: 'r1', text: 'hello' }, { id: 'r2', text: 'working' }];
const detailOf = (id: string) => (id === 'agent_a' ? { agent: { id, name: 'atlas', provider: 'claude' }, session: { status: 'working' }, rows } : null);

const snapshot = {
    agents: [{ id: 'agent_a', name: 'atlas', workspaceId: 'tynn' }, { id: 'agent_b', name: 'bolt', workspaceId: 'fancy' }],
    workspaces: [{ id: 'tynn', path: '/w/tynn', agentsKnown: true }, { id: 'fancy', path: '/w/fancy', agentsKnown: true }],
    deckItems: [],
    signals: {},
};

function fakeApi() {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const listeners = new Set<(channel: string, payload: unknown) => void>();
    let options: { wantsAgent?: (id: string) => boolean; onAgentsWanted?: (listener: (agentIds: readonly string[]) => void) => () => void } | undefined;
    /** Agents the host asked to have pushed because they became wanted (Tynn #862). */
    const requested: string[] = [];
    const fake = {
        /** Called inside `agentDetail`, before it answers: what happens on the host while the phone's watch is in flight. */
        duringDetail: null as ((id: string) => void) | null,
        /** Answer a "now wanted" request as host-api does: the agent's detail, as it is now. Off = only record it. */
        answerWanted: false,
        /** The detail `agentDetail` and a wanted-push read; the rows-pending answer of a first read by default. */
        current: (id: string): unknown => detailOf(id),
    };
    const emit = (channel: string, payload: unknown) => { for (const l of listeners) l(channel, payload); };
    const api: HostApi = {
        invoke: async (method, args) => {
            calls.push({ method, args });
            if (method === 'snapshot') return snapshot;
            if (method === 'agentDetail') { const id = String(args[0]); const answer = fake.current(id); fake.duringDetail?.(id); return answer; }
            return { ok: true };
        },
        onEvent: (cb, opts) => {
            listeners.add(cb);
            options = opts;
            const off = opts?.onAgentsWanted?.((ids) => { requested.push(...ids); if (fake.answerWanted) for (const id of ids) emit(`agent:${id}`, fake.current(id)); });
            return () => { listeners.delete(cb); off?.(); };
        },
        workspaceOfAgent: (id) => snapshot.agents.find((a) => a.id === id)?.workspaceId ?? null,
        workspaceOfTerminal: (id) => ({ term_t: 'tynn' } as Record<string, string>)[id] ?? null,
    };
    return { api, calls, fake, requested, wants: (id: string) => options?.wantsAgent?.(id) ?? true, emit };
}

function client(t: ClientTransport) {
    const inbox: WireMessage[] = [];
    const waiters: Array<(m: WireMessage) => void> = [];
    let closed = false;
    t.onClose(() => { closed = true; });
    t.onMessage((text) => { const r = parseMessage(text); if (!r.ok) throw new Error(r.reason); const w = waiters.shift(); if (w) w(r.message); else inbox.push(r.message); });
    const next = () => (inbox.length > 0 ? Promise.resolve(inbox.shift()!) : new Promise<WireMessage>((r) => waiters.push(r)));
    let id = 0;
    return {
        hello: async (auth: unknown, extra: Record<string, unknown> = {}) => { t.send(JSON.stringify({ kind: 'hello', auth, label: 'phone', ...extra })); let m = await next(); while (m.kind === 'pairing') m = await next(); return m; },
        call: async (method: string, ...args: unknown[]) => { t.send(JSON.stringify({ kind: 'call', id: ++id, method, args })); return next(); },
        next,
        /** Everything pushed so far, drained. */
        drain: async () => { await new Promise((r) => setTimeout(r, 5)); return inbox.splice(0); },
        closed: () => closed,
    };
}

let dir: string;
let host: RemoteHost;
let api: ReturnType<typeof fakeApi>;
let devices: DeviceStore;
let connect: () => ReturnType<typeof client>;
/** A guest phone a Tynn share link admitted to one workspace, over the relay (the only way a guest comes in). */
let connectLinkGuest: (workspaceId: string) => ReturnType<typeof client>;
const now = 1_000_000;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-mobile-host-'));
    api = fakeApi();
    let n = 0;
    devices = await DeviceStore.open(dir, { now: () => now, random: () => `tok${n++}` });
    const connections: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
    host = new RemoteHost({ confirm: allowEveryPairing,
        api: api.api,
        hostName: 'alphar',
        baton: new Baton(),
        pins: new PairingPins({ now: () => now, random: () => 0.123456 }),
        devices,
        transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } },
        now: () => now,
    });
    connect = () => { const pair = inMemoryPair(); for (const cb of connections) cb(pair.server); return client(pair.client); };
    connectLinkGuest = (workspaceId) => { const pair = inMemoryPair(); for (const cb of connections) cb({ ...pair.server, remoteAddress: 'relay:wren', preAuth: { label: 'wren', isOwner: false, workspaceId, readonly: false } }); return client(pair.client); };
});

afterEach(async () => {
    await devices.flushed();
    await rm(dir, { recursive: true, force: true });
});

async function pairedPhone(profile: 'mobile' | null = 'mobile') {
    const { code } = host.issuePin();
    const c = connect();
    const welcome = await c.hello({ kind: 'pin', code }, profile ? { profile } : {});
    expect(welcome).toMatchObject({ kind: 'welcome', isOwner: true });
    return { c, token: (welcome as { token: string }).token };
}

describe('a phone receives only what a phone shows', () => {
    it('no terminal bytes, no features, no updates, no unwatched ledger — while a desktop window (no profile) still hears all of it', async () => {
        const { c: phone } = await pairedPhone('mobile');
        const desk = connect();
        const t = (await pairedPhone(null)).token;
        expect(await desk.hello({ kind: 'token', token: t })).toMatchObject({ kind: 'welcome' });
        await phone.drain(); await desk.drain();

        api.emit('terminal-data', { id: 'term_t', data: 'ls -la\r\n' });
        api.emit('terminal-exit', { id: 'term_t', exitCode: 0 });
        api.emit('features', { big: true });
        api.emit('updates', { phase: 'idle' });
        api.emit('activity', { agentId: 'agent_a' });
        api.emit('agent:agent_a', detailOf('agent_a'));
        api.emit('snapshot', snapshot);

        const phoneGot = (await phone.drain()).map((m) => (m as { channel: string }).channel);
        const deskGot = (await desk.drain()).map((m) => (m as { channel: string }).channel);
        expect(phoneGot).toEqual(['snapshot']);
        expect(deskGot).toEqual(['terminal-data', 'terminal-exit', 'features', 'updates', 'activity', 'agent:agent_a', 'snapshot']);
    });

    it('a phone’s terminals.* call is refused in words and never reaches the host API', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.call('baton.take');
        for (const m of ['terminals.open', 'terminals.list', 'terminals.attach', 'terminals.write']) {
            const r = await phone.call(m, 'tynn');
            expect(r, m).toMatchObject({ kind: 'result', ok: false });
            expect((r as { reason: string }).reason).toMatch(/phone/i);
        }
        expect(api.calls.filter((x) => x.method.startsWith('terminals.'))).toEqual([]);
    });

    it('agent.watch answers a window of the ledger; then only the watched agent is pushed, as a patch; unwatch stops it', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.drain();
        const watched = await phone.call('agent.watch', 'agent_a', { tail: 50 });
        expect(watched).toMatchObject({ kind: 'result', ok: true });
        const first = (watched as { value: { seq: number; detail: { agent: { name: string }; rows?: unknown }; rows: { base: null; append: Row[] } } }).value;
        expect(first.detail.agent.name).toBe('atlas');
        expect(first.detail.rows).toBeUndefined();
        expect(first.rows.base).toBeNull();
        expect(first.rows.append.map((r) => r.id)).toEqual(['r1', 'r2']);

        const r3 = { id: 'r3', text: 'done' };
        api.emit('agent:agent_a', { ...detailOf('agent_a')!, rows: [...rows, r3] });
        api.emit('agent:agent_b', { agent: { id: 'agent_b' }, rows: [] });
        const pushed = await phone.drain();
        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({ kind: 'event', channel: 'agent:agent_a', payload: { seq: first.seq + 1, rows: { base: first.seq, keep: 2, append: [r3] } } });

        await phone.call('agent.unwatch', 'agent_a');
        api.emit('agent:agent_a', detailOf('agent_a'));
        expect(await phone.drain()).toEqual([]);
    });

    it('with only phones connected, an agent no phone watches is not even built (wantsAgent), and a desktop window wants every agent', async () => {
        const { c: phone } = await pairedPhone('mobile');
        expect(api.wants('agent_a')).toBe(false);
        await phone.call('agent.watch', 'agent_a', {});
        expect(api.wants('agent_a')).toBe(true);
        expect(api.wants('agent_b')).toBe(false);
        const t = (await pairedPhone(null)).token;
        const desk = connect();
        await desk.hello({ kind: 'token', token: t });
        expect(api.wants('agent_b')).toBe(true);
    });

    /*
     * A PHONE THAT OPENS A CHAT GETS ITS HISTORY (Tynn #862; the owner, 2026-11-18: an agent's messages "didn't appear until
     * I sent a message"). The watch's own detail read is what starts the ledger's read; the ledger can land before the
     * watch is recorded, and was dropped (#forPhone: not watching yet). Nothing sent it again until the next change. Once
     * the watch is recorded, the host asks for the agent as it is now (`onAgentsWanted`), and the phone gets it.
     */
    it('the ledger that landed while the phone’s watch was being opened reaches the phone once the watch is recorded (Tynn #862)', async () => {
        const pending = { agent: { id: 'agent_a', name: 'atlas', provider: 'claude' }, session: { status: 'idle' }, rows: [], rowsPending: true };
        let whole = false;
        api.fake.current = (id) => (id === 'agent_a' ? (whole ? detailOf(id) : pending) : null);
        api.fake.answerWanted = true;
        // The read asked the engine for the ledger; it lands, and is pushed, before the watch answers.
        api.fake.duringDetail = (id) => { whole = true; api.emit(`agent:${id}`, detailOf(id)); };
        const { c: phone } = await pairedPhone('mobile');
        await phone.drain();
        const watched = await phone.call('agent.watch', 'agent_a', {});
        const first = (watched as { value: { seq: number; detail: { rowsPending?: boolean }; rows: { append: Row[] } } }).value;
        expect(first.detail.rowsPending).toBe(true);
        expect(first.rows.append).toEqual([]);
        // Asked on the next turn, after the answer went (a push before it would find no window on the phone).
        const pushed = await phone.drain();
        expect(api.requested).toEqual(['agent_a']);
        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({ kind: 'event', channel: 'agent:agent_a', payload: { seq: first.seq + 1, detail: { agent: { name: 'atlas' } }, rows: { append: rows } } });
    });

    it('a watch already recorded asks for nothing more; a desktop window (which reads every agent) asks for nothing (Tynn #862)', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.call('agent.watch', 'agent_a', {});
        await phone.drain();
        await phone.call('agent.watch', 'agent_a', {});
        await phone.drain();
        expect(api.requested).toEqual(['agent_a']);
        const t = (await pairedPhone(null)).token;
        const desk = connect();
        await desk.hello({ kind: 'token', token: t });
        await desk.drain();
        expect(api.requested).toEqual(['agent_a']);
    });

    it('a watch dropped before its turn comes asks for nothing (Tynn #862)', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.call('agent.watch', 'agent_a', {});
        await phone.call('agent.unwatch', 'agent_a');
        await phone.drain();
        expect(api.requested).toEqual([]);
    });

    it('a guest phone may not watch an agent outside its workspace', async () => {
        const g = connectLinkGuest('tynn');
        expect(await g.hello({ kind: 'relay' }, { profile: 'mobile' })).toMatchObject({ kind: 'welcome', isOwner: false, workspaceId: 'tynn' });
        expect(await g.call('agent.watch', 'agent_b', {})).toMatchObject({ ok: false });
        expect(await g.call('agent.watch', 'agent_a', {})).toMatchObject({ ok: true });
    });
});

describe('removing a device ends its live connection', () => {
    it('revoke closes the paired phone’s socket now, and its token is refused after', async () => {
        const { c: phone, token } = await pairedPhone('mobile');
        const other = await pairedPhone('mobile');
        const id = devices.list()[0]!.id;
        expect(host.revokeDevice(id)).toBe(true);
        await phone.drain();
        expect(phone.closed()).toBe(true);
        expect(other.c.closed()).toBe(false);
        expect(host.connections()).toHaveLength(1);
        const again = connect();
        expect(await again.hello({ kind: 'token', token })).toEqual({ kind: 'refused', reason: 'this device is not paired with alphar' });
    });
});

describe('bytes cross in chunks, staged per connection, taken only by a call that passed its gates', () => {
    const stage = async (c: ReturnType<typeof client>, name: string, body: string) => {
        const begun = await c.call('upload.begin', { name, size: Buffer.byteLength(body) });
        expect(begun).toMatchObject({ ok: true });
        const id = (begun as { value: { id: string } }).value.id;
        expect(await c.call('upload.chunk', id, 0, Buffer.from(body).toString('base64'))).toMatchObject({ ok: true });
        return id;
    };

    it('files.upload hands the host API the staged bytes by name — never a path or bytes the phone sent inline', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.call('baton.take');
        const id = await stage(phone, 'photo.jpg', 'JPEGBYTES');
        expect(await phone.call('files.upload', 'tynn', 'docs', { staged: id })).toMatchObject({ ok: true });
        const call = api.calls.find((x) => x.method === 'files.upload')!;
        expect(call.args[0]).toBe('tynn');
        expect(call.args[1]).toBe('docs');
        const file = call.args[2] as { name: string; bytes: Uint8Array };
        expect(file.name).toBe('photo.jpg');
        expect(Buffer.from(file.bytes).toString()).toBe('JPEGBYTES');
        // Spent: the same id again is refused, and an unknown one too.
        expect(await phone.call('files.upload', 'tynn', 'docs', { staged: id })).toMatchObject({ ok: false });
        expect(await phone.call('files.upload', 'tynn', '', { name: 'x.txt', bytes: 'inline' })).toMatchObject({ ok: false });
    });

    it('a prompt’s attachments are the staged bytes; another connection cannot spend my stage', async () => {
        const { c: phone } = await pairedPhone('mobile');
        await phone.call('baton.take');
        const id = await stage(phone, 'IMG_0001.jpg', '\xff\xd8\xffJPEG');
        const thief = (await pairedPhone('mobile')).c;
        expect(await thief.call('prompt', 'agent_a', 'look', [{ staged: id, type: 'image/jpeg' }])).toMatchObject({ ok: false });
        expect(await phone.call('prompt', 'agent_a', 'what is in this photo?', [{ staged: id, type: 'image/jpeg' }])).toMatchObject({ ok: true });
        const call = api.calls.find((x) => x.method === 'prompt')!;
        expect(call.args[1]).toBe('what is in this photo?');
        const [att] = call.args[2] as Array<{ name: string; type: string; bytes: Uint8Array }>;
        expect(att!.name).toBe('IMG_0001.jpg');
        expect(att!.type).toBe('image/jpeg');
        expect(att!.bytes.byteLength).toBe(Buffer.byteLength('\xff\xd8\xffJPEG'));
    });

    it('a guest uploads only into its own workspace, and reads only its own files', async () => {
        const g = connectLinkGuest('tynn');
        expect(await g.hello({ kind: 'relay' }, { profile: 'mobile' })).toMatchObject({ kind: 'welcome', isOwner: false, workspaceId: 'tynn' });
        await g.call('baton.take');
        expect(await g.call('files.children', 'fancy', '')).toMatchObject({ ok: false });
        expect(await g.call('files.open', 'fancy', 'README.md')).toMatchObject({ ok: false });
        expect(await g.call('files.readMedia', 'fancy', 'a.png')).toMatchObject({ ok: false });
        const id = await stage(g, 'a.txt', 'a');
        expect(await g.call('files.upload', 'fancy', '', { staged: id })).toMatchObject({ ok: false });
        expect(await g.call('files.children', 'tynn', '')).toMatchObject({ ok: true });
        expect(api.calls.filter((x) => x.method.startsWith('files.')).map((x) => x.args[0])).toEqual(['tynn']);
    });

    it('a read-only connection cannot stage bytes at all', async () => {
        const conns: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
        const ro = new RemoteHost({ confirm: allowEveryPairing, api: api.api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => now, random: () => 0.5 }), devices, transport: { onConnection: (cb) => { conns.push(cb); return () => {}; } } });
        const pair = inMemoryPair();
        const server = { ...pair.server, preAuth: { label: 'viewer', isOwner: false, workspaceId: 'tynn', readonly: true } };
        for (const cb of conns) cb(server);
        const v = client(pair.client);
        await v.hello({ kind: 'relay' }, { profile: 'mobile' });
        expect(await v.call('upload.begin', { name: 'a.txt', size: 1 })).toMatchObject({ ok: false });
        expect(ro.connections()).toHaveLength(1);
    });
});

describe('a phone that only reads starts no agent, whatever its page would ask (Tynn #1220)', () => {
    // The methods by name, not by how the protocol classes them: one classed as a read by mistake is a red here.
    const STARTS = [
        ['agents.restart', 'agent_a', 'graceful'], ['agents.restart', 'agent_a', 'fresh'], ['openAgent', 'agent_a'], ['prompt', 'agent_a', 'hello'],
        ['resolvePrompt', 'agent_a', 'p1', 'restart'], ['resumeLimit', 'agent_a'], ['agents.switchDriver', 'agent_a', 'codex'], ['features.act', { kind: 'toolchain.update' }],
    ] as const;
    const phone = async (preAuth: { label: string; isOwner: boolean; workspaceId: string | null; readonly: boolean }) => {
        const conns: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
        new RemoteHost({ confirm: allowEveryPairing, api: api.api, hostName: 'alphar', baton: new Baton(), pins: new PairingPins({ now: () => now, random: () => 0.5 }), devices, transport: { onConnection: (cb) => { conns.push(cb); return () => {}; } } });
        const pair = inMemoryPair();
        for (const cb of conns) cb({ ...pair.server, preAuth });
        const c = client(pair.client);
        expect(await c.hello({ kind: 'relay' }, { profile: 'mobile' })).toMatchObject({ kind: 'welcome', readonly: preAuth.readonly });
        return c;
    };
    const asked = () => api.calls.map((c) => c.method).filter((m) => STARTS.some(([s]) => s === m));

    it.each([['a guest of one workspace', false, 'tynn'], ['the owner’s own read-only link', true, null]] as const)('%s: refused as read-only, control of the machine too, and the host is never asked', async (_who, isOwner, workspaceId) => {
        const c = await phone({ label: 'viewer', isOwner, workspaceId, readonly: true });
        const refused = { ok: false, reason: 'viewer has read-only access to alphar' };
        expect(await c.call('baton.take', { force: true })).toMatchObject(refused);
        for (const [method, ...args] of STARTS) expect(await c.call(method, ...args), method).toMatchObject(refused);
        expect(asked()).toEqual([]);
    });

    it('CONTROL: the owner’s phone that may write starts one', async () => {
        const c = await phone({ label: 'owner', isOwner: true, workspaceId: null, readonly: false });
        expect(await c.call('baton.take')).toMatchObject({ ok: true });
        expect(await c.call('agents.restart', 'agent_a', 'graceful')).toMatchObject({ ok: true });
        expect(asked()).toEqual(['agents.restart']);
    });
});
