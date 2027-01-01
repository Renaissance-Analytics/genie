import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PairApprovals } from '../../src/core/pair-confirm.js';
import { Baton, PairingPins } from '../../src/core/remote.js';
import { inMemoryPair, parseMessage, type ClientTransport, type PreAuth, type WireMessage } from '../../src/core/remote-protocol.js';
import { DeviceStore } from '../../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../../src/main/remote-host.js';

/** The real RemoteHost and its real Allow, with connections that came through the relay (or by PIN) in front of it (Tynn #1117). */
export function fakeClock(start = 1_000_000) {
    let t = start;
    const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
    return {
        now: () => t,
        schedule: (ms: number, fn: () => void) => {
            const timer = { at: t + ms, fn, live: true };
            timers.push(timer);
            return () => { timer.live = false; };
        },
        advance(ms: number) { t += ms; for (const timer of timers) if (timer.live && timer.at <= t) { timer.live = false; timer.fn(); } },
    };
}

export const settle = async (turns = 4): Promise<void> => { for (let i = 0; i < turns; i += 1) await new Promise<void>((r) => setTimeout(r, 0)); };

export function wire(t: ClientTransport) {
    const inbox: WireMessage[] = [];
    let closed = false, id = 0;
    t.onMessage((text) => { const r = parseMessage(text); if (!r.ok) throw new Error(r.reason); inbox.push(r.message); });
    t.onClose(() => { closed = true; });
    return {
        /** What came since the last look. */
        taken: async (): Promise<WireMessage[]> => { await settle(); return inbox.splice(0); },
        hello: async (auth: unknown, more: Record<string, unknown> = {}): Promise<WireMessage[]> => { t.send(JSON.stringify({ kind: 'hello', auth, label: 'x', ...more })); await settle(); return inbox.splice(0); },
        call: async (method: string, ...args: unknown[]): Promise<Extract<WireMessage, { kind: 'result' }>> => {
            const mine = (id += 1);
            t.send(JSON.stringify({ kind: 'call', id: mine, method, args }));
            await settle();
            const at = inbox.findIndex((m) => m.kind === 'result' && m.id === mine);
            if (at < 0) throw new Error(`no answer to ${method}: ${JSON.stringify(inbox)}`);
            return inbox.splice(at, 1)[0] as Extract<WireMessage, { kind: 'result' }>;
        },
        closed: () => closed,
        close: () => t.close(),
    };
}
export type Wire = ReturnType<typeof wire>;

export async function door(hostName = 'studio') {
    const dir = await mkdtemp(join(tmpdir(), 'genie-door-'));
    const clock = fakeClock();
    let n = 0;
    const devices = await DeviceStore.open(dir, { now: clock.now, random: () => `tok${n++}` });
    const approvals = new PairApprovals({ host: hostName, now: clock.now, schedule: clock.schedule });
    const acted: unknown[] = [];
    let emit: ((channel: string, payload: unknown) => void) | null = null;
    const features = () => ({ remote: { pin: null, devices: [], connections: [], pairRequests: approvals.requests() } });
    const api: HostApi = {
        invoke: async (method, args) => {
            if (method === 'snapshot') return { agents: [], workspaces: [], deckItems: [], signals: {} };
            if (method === 'features.snapshot') return features();
            if (method === 'features.act') { acted.push(args[0]); return features(); }
            return { ok: true };
        },
        onEvent: (listener) => { emit = listener; return () => { emit = null; }; },
        workspaceOfAgent: () => 'design', workspaceOfTerminal: () => 'design',
        workspacePaths: () => ({ design: '/w/Design' }),
    };
    const pins = new PairingPins({ now: clock.now, random: () => 0.482913 });
    const connections: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
    const host = new RemoteHost({ api, hostName, baton: new Baton(), pins, devices, confirm: approvals,
        transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } }, now: clock.now, schedule: clock.schedule });
    approvals.onChange(() => { emit?.('features', features()); });
    return {
        host, approvals, clock, devices, pins, acted,
        /** `onEnd`: handed what the host listens for the end with, to end the connection as the relay does. */
        connect: (pre?: PreAuth, close: () => void = () => {}, onEnd?: (end: (ended?: true) => void) => void): Wire => {
            const pair = inMemoryPair();
            for (const cb of connections) cb({ ...pair.server, onClose: (l) => { onEnd?.(l); return pair.server.onClose(l); }, remoteAddress: pre ? `relay:${pre.label}` : '100.101.7.9', ...(pre ? { preAuth: pre } : {}) });
            const w = wire(pair.client);
            return { ...w, close: () => { close(); w.close(); } };
        },
        end: async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); },
    };
}
export type Door = Awaited<ReturnType<typeof door>>;
