import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_ALLOWED } from '../src/core/relay-connect.js';
import type { ServerConnection } from '../src/core/remote-protocol.js';
import type { TynnJwk } from '../src/main/relay-grant.js';
import { relayHostLink } from '../src/main/relay-host.js';
import { openRelayMember, PopKeypair, type RelayMemberTransport } from '../src/main/relay-member.js';
import { buildTicketHostHello } from '../src/main/relay-wire.js';
import { grantValidator, relayHostPorts } from '../src/main/tynn-network.js';
import { hostReconnect, type HostHold } from '../src/renderer/host-reconnect.js';
import { fakeRelay } from './relay-fake.js';

/**
 * A SESSION IS NOT ENDED BECAUSE TYNN WAS BUSY (Tynn #1587). Twice a minute this host asks Tynn whether each open session's
 * grant still holds. "Too many requests" and a fault were read as "no", and the session ended. Now only a no is a no; without
 * an answer a session goes on for two minutes after Tynn's last yes, then ends, in words. Nobody new is let in without one.
 *
 * The host's own code asks here (relayHostPorts, grantValidator, relayHostLink), over HTTP answers as Tynn gives them.
 */

const WS_ID = 'ws_host_1';
const RELAY = 'wss://relay.example.com';
const tynnKey = generateKeyPairSync('ed25519');
const tynnJwk = { ...(tynnKey.publicKey.export({ format: 'jwk' }) as { kty: string; crv: string; x: string }), kid: 'tynn-1', alg: 'EdDSA' } as TynnJwk;
const hostKey = generateKeyPairSync('ed25519');
const hostDer = hostKey.publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
const fingerprint = createHash('sha256').update(hostDer).digest('hex');
const signs = (d: Buffer) => sign(null, d, hostKey.privateKey);
const thumbprint = (jwk: { crv: string; kty: string; x: string }) => createHash('sha256').update(`{"crv":"${jwk.crv}","kty":"${jwk.kty}","x":"${jwk.x}"}`, 'utf8').digest('base64url');
let serial = 0;
function grantFor(pop: PopKeypair, claims: Record<string, unknown> = {}, kid = 'tynn-1'): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const head = b64({ alg: 'EdDSA', typ: 'wsgrant+jwt', kid });
    const body = b64({ jti: `g${++serial}`, aud: WS_ID, exp: Math.floor(Date.now() / 1000) + 900, sub: 'guest_1', name: 'Sam', aud_role: 'pilot', src: 'share', share_origin: 'member', cap: 'control', scope: ['workspace:tynn'], cnf: { jkt: thumbprint(pop.publicJwk) }, ...claims });
    return `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), tynnKey.privateKey).toString('base64url')}`;
}
const verifyHost = (hello: Record<string, unknown>): string | null => {
    const signed = `genie-relay-host-hello\n${String(hello.workstationId)}.${String(hello.fingerprint)}.${String(hello.nonce)}.${String(hello.ts)}`;
    return verify(null, Buffer.from(signed), hostKey.publicKey, Buffer.from(String(hello.sig), 'base64url')) ? WS_ID : null;
};

/** How Tynn answers now. */
type Mood = 'yes' | 'no' | 'device removed' | 'unknown grant' | 'busy' | 'fault' | 'gateway' | 'not reached' | 'unreadable' | 'says nothing' | 'hangs';
const SILENT: Mood[] = ['busy', 'fault', 'gateway', 'not reached', 'unreadable', 'says nothing', 'hangs'];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ANSWERS: Record<Mood, () => Promise<Response>> = {
    yes: async () => json(200, { active: true }),
    no: async () => json(200, { active: false, revoked: true }),
    'device removed': async () => json(200, { active: false, revoked: false, device_removed: true }),
    'unknown grant': async () => json(404, { active: false, error: 'unknown_grant' }),
    busy: async () => json(429, { message: 'Too Many Attempts.' }),
    fault: async () => json(500, { message: 'Server Error' }),
    gateway: async () => new Response('<html>Bad Gateway</html>', { status: 502 }),
    'not reached': async () => { throw new Error('getaddrinfo ENOTFOUND'); },
    // A 200 that is no answer: a page of something in between, cut off, or without a word about the grant.
    unreadable: async () => new Response('<html>Sign in to this network</html>', { status: 200 }),
    'says nothing': async () => json(200, {}),
    hangs: () => new Promise(() => {}),
};

let mood: Mood;
let asked: number[];
/** The grant asked about last, and the only one Tynn still takes (null: any). */
let lastAsked: string;
let onlyGrant: string | null;
/** Grants Tynn took back, one by one. */
let takenBack: Set<string>;
let lastYes: number;
/** The next question is answered this much later, with what Tynn knew when it was asked. */
let answersAfter: number;
/** Tynn's keys now, and whether it gives them out. */
let kids: string[];
let keysMood: Mood | null;
let narrow: boolean;
let relay: ReturnType<typeof fakeRelay>;
let link: ReturnType<typeof relayHostLink>;
let connections: ServerConnection[];

const settle = async () => { for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0); };
const seconds = async (n: number) => { await vi.advanceTimersByTimeAsync(n * 1000); await settle(); };

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    mood = 'yes'; asked = []; lastAsked = ''; onlyGrant = null; takenBack = new Set(); lastYes = 0; answersAfter = 0; kids = ['tynn-1']; keysMood = null; narrow = false; connections = [];
    relay = fakeRelay(verifyHost);
    const ports = relayHostPorts({
        tynnHost: 'https://tynn.example.com', workstationId: WS_ID, authHeader: () => 'x',
        fetch: async (url, init) => {
            const now = mood;
            if (url.endsWith('/grants/public-keys')) { const k = keysMood ?? now; return k === 'yes' ? json(200, { keys: kids.map((kid) => ({ ...tynnJwk, kid })) }) : ANSWERS[k](); }
            asked.push(Date.now());
            lastAsked = (JSON.parse(String(init?.body)) as { token: string }).token;
            if (onlyGrant !== null && lastAsked !== onlyGrant) return ANSWERS['device removed']();
            if (takenBack.has(lastAsked)) return ANSWERS.no();
            if (answersAfter > 0) { const wait = answersAfter; answersAfter = 0; await new Promise((done) => setTimeout(done, wait)); return ANSWERS[now](); }
            if (now === 'yes') lastYes = Date.now();
            return ANSWERS[now]();
        },
    });
    link = relayHostLink({
        socket: relay.socket, relayUrl: RELAY, workstationId: WS_ID, fingerprint, sign: signs,
        hello: async () => buildTicketHostHello({ ticket: 'ticket-1', workstationId: WS_ID, fingerprint, sign: signs }),
        signedInHere: () => 'user_1', restrictedNow: () => narrow,
        validateGrant: grantValidator({ workstationId: WS_ID, keys: () => ports.keys(), introspect: (t) => ports.introspect(t) }),
        reconnect: { minMs: 0, maxMs: 0 }, silentMs: 0, popTimeoutMs: 1_000,
    });
    link.onConnection((c) => connections.push(c));
    link.connect();
    await settle();
});
afterEach(() => { link.close(); vi.useRealTimers(); });

async function open(renew: boolean | (() => string) = false, kid?: string): Promise<{ ok: true; transport: RelayMemberTransport } | { ok: false; reason: string }> {
    const pop = PopKeypair.generate();
    const opening = openRelayMember({
        socket: relay.socket, relayUrl: RELAY, workstationId: WS_ID, grant: grantFor(pop, {}, kid), hostPublicKey: hostDer.toString('base64'), pop,
        ...(renew ? { renew: async () => ({ ok: true as const, token: grantFor(pop, {}, typeof renew === 'function' ? renew() : undefined) }) } : {}),
    });
    await seconds(1);
    return opening;
}
async function guest(renew: boolean | (() => string) = false): Promise<RelayMemberTransport> {
    const r = await open(renew);
    if (!r.ok) throw new Error(r.reason);
    return r.transport;
}
/** Whether what the guest sends still arrives. */
async function works(t: RelayMemberTransport): Promise<boolean> {
    const got: string[] = [];
    const off = connections[0]!.onMessage((text) => got.push(text));
    t.send('ping'); await settle(); off();
    return got.includes('ping') && t.closedBecause() === null;
}
/** The moment it ended, looked at every second for `most` seconds; null = it did not. */
async function endedWithin(t: RelayMemberTransport, most: number): Promise<number | null> {
    for (let i = 0; i < most; i++) { if (t.closedBecause() !== null) return Date.now(); await seconds(1); }
    return t.closedBecause() === null ? null : Date.now();
}

describe('an open session, when Tynn does not answer', () => {
    it.each(SILENT)('%s for most of a minute: it goes on', async (how) => {
        const t = await guest();
        await seconds(40);
        const before = asked.length;
        mood = how; await seconds(55);
        expect(asked.length).toBeGreaterThan(before);
        mood = 'yes';
        expect(await works(t)).toBe(true);
        // A question that hangs never comes back: a real one is given up after 20 seconds (host-relay-fetch.ts).
        if (how !== 'hangs') { await seconds(10 * 60); expect(await works(t)).toBe(true); }
    });

    it.each(SILENT)('%s for good: it ends two minutes after the last yes, not later, and says why', async (how) => {
        const t = await guest();
        await seconds(40);
        mood = how;
        const at = await endedWithin(t, 300);
        expect(at).not.toBeNull();
        expect(at! - lastYes).toBeGreaterThan(118_000);
        expect(at! - lastYes).toBeLessThanOrEqual(121_000);
        expect(t.closedBecause()).toMatch(/^Tynn did not answer for 2 minutes/);
    });

    it('silences that each end in time do not add up', async () => {
        const t = await guest();
        for (let i = 0; i < 5; i++) { mood = 'busy'; await seconds(80); mood = 'yes'; await seconds(70); }
        expect(await works(t)).toBe(true);
    });

    it('Tynn is asked no oftener than before, with growing pauses', async () => {
        await guest();
        await seconds(40);
        const from = asked.length;
        mood = 'busy'; await seconds(130);
        const tries = asked.slice(from);
        const pauses = tries.slice(1).map((x, i) => x - tries[i]!);
        expect(tries.length).toBeGreaterThanOrEqual(3);
        expect(tries.length).toBeLessThanOrEqual(4);
        expect(pauses[1]).toBeGreaterThan(pauses[0]!);
    });

    it('it is asked once more just before its time is up, so a Tynn that is back by then is not missed', async () => {
        const t = await guest();
        await seconds(40);
        const from = lastYes;
        mood = 'busy'; await seconds((from + 105_000 - Date.now()) / 1000);
        expect(lastYes).toBe(from);
        mood = 'yes'; await seconds(60);
        expect(lastYes).toBeGreaterThan(from);
        expect(await works(t)).toBe(true);
    });

    it('one session that hangs keeps no other from being asked about', async () => {
        const first = await guest(), second = await guest();
        await seconds(10);
        const from = asked.length;
        mood = 'hangs'; await seconds(35);
        expect(asked.length - from).toBe(2);
        expect([first.closedBecause(), second.closedBecause()]).toEqual([null, null]);
    });
});

describe('what ends a session at once, as before', () => {
    it.each(['no', 'unknown grant'] as const)('a clear no (%s)', async (how) => {
        const t = await guest();
        mood = how; await seconds(31);
        expect(t.closedBecause()).toBe('Tynn no longer allows this connection.');
    });
    it('a removed device: the person reads that it was removed, whichever way it ends', async () => {
        const REMOVED = 'This device was removed in Tynn, so the connection ended. Sign in again to use it.';
        const looked = await guest();
        mood = 'device removed'; await seconds(31);
        expect(looked.closedBecause()).toBe(REMOVED);
        expect(await open()).toEqual({ ok: false, reason: REMOVED });
        mood = 'yes';
        const told = await guest();
        mood = 'device removed'; await link.revalidate(); await settle();
        expect(told.closedBecause()).toBe(REMOVED);
        mood = 'yes';
        await guest();
        mood = 'device removed';
        // What a guest's mail is told.
        expect(await connections.at(-1)!.recheck!()).toBe(REMOVED);
    });
    it('a clear no after a silence, at the next question', async () => {
        const t = await guest();
        await seconds(10);
        mood = 'busy'; await seconds(25);
        expect(await works(t)).toBe(true);
        mood = 'no'; await seconds(21);
        expect(t.closedBecause()).toBe('Tynn no longer allows this connection.');
    });
    it.each(['busy', 'fault', 'not reached'] as const)('a revocation told to this machine, though Tynn does not confirm it (%s)', async (how) => {
        const t = await guest();
        mood = how; await link.revalidate(); await settle();
        expect(t.closedBecause()).toMatch(/^Tynn did not answer/);
    });
    it('a revocation told to this machine while a question is under way that Tynn does not answer', async () => {
        const t = await guest();
        mood = 'busy';
        const mail = connections[0]!.recheck!();
        await link.revalidate(); await mail; await settle();
        expect(t.closedBecause()).toMatch(/^Tynn did not answer/);
    });
    it('a yes to a question asked before the revocation does not count: Tynn is asked anew', async () => {
        const t = await guest();
        answersAfter = 5_000;
        const mail = connections[0]!.recheck!();
        await settle();
        mood = 'no';
        const before = asked.length;
        await link.revalidate(); await settle();
        expect(asked.length).toBe(before + 1);
        expect(t.closedBecause()).toBe('Tynn no longer allows this connection.');
        await seconds(6); await mail;
        expect(t.closedBecause()).toBe('Tynn no longer allows this connection.');
    });
    it('nor for somebody who is being let in just then', async () => {
        answersAfter = 5_000;
        const opening = open();
        await settle();
        mood = 'no'; await link.revalidate(); await seconds(6);
        const r = await opening;
        expect(r.ok ? r.transport.closedBecause() : r.reason).toBe('Tynn no longer allows this connection.');
    });
    it('this machine lets fewer people in, and Tynn does not answer', async () => {
        const t = await guest();
        mood = 'busy'; narrow = true; await seconds(31);
        expect(t.closedBecause()).toMatch(/share link/);
    });
    it('its grant is over, and Tynn does not answer', async () => {
        const t = await guest();
        await seconds(955);
        expect(await works(t)).toBe(true);
        mood = 'busy'; await seconds(40);
        expect(t.closedBecause()).toBe('grant expired');
    });
});

describe('without an answer nothing new is taken', () => {
    it.each(['busy', 'fault', 'gateway', 'not reached', 'unreadable', 'says nothing'] as const)('nobody is let in (%s)', async (how) => {
        // Its keys are known already, so it is the question about the grant that has no answer.
        await guest();
        mood = how;
        expect(await open()).toEqual({ ok: false, reason: 'Tynn did not answer whether this access still holds. Try again in a moment.' });
        expect(connections).toHaveLength(1);
    });
    it('what asks before it takes something from a guest (their agents’ mail) is told no, and the session goes on', async () => {
        const t = await guest();
        expect(await connections[0]!.recheck!()).toBeNull();
        mood = 'busy';
        expect(await connections[0]!.recheck!()).toMatch(/^Tynn did not answer/);
        await settle();
        expect(await works(t)).toBe(true);
        mood = 'yes';
        expect(await connections[0]!.recheck!()).toBeNull();
    });
});

describe('a renewal that meets a silence', () => {
    // The member renews five minutes before its fifteen are over: after ten minutes.
    it('is taken once Tynn answers, and the session outlives its first grant', async () => {
        const t = await guest(true);
        await seconds(9 * 60 + 50);
        mood = 'busy'; await seconds(50); mood = 'yes';
        await seconds(8 * 60);
        expect(await works(t)).toBe(true);
    });
    it.each([['no', 'Tynn no longer allows this connection.'], ['device removed', 'This device was removed in Tynn, so the connection ended. Sign in again to use it.']] as const)('ends the session when Tynn then says no (%s), in words', async (how, words) => {
        const t = await guest(true);
        await seconds(9 * 60 + 50);
        mood = 'busy'; await seconds(12); mood = how; await seconds(45);
        expect(t.closedBecause()).toBe(words);
    });
});

/** Tynn signs with a new key, and this machine cannot read which keys it has: that is no answer, not a forged grant. */
describe('a key of Tynn that is not known here', () => {
    const NO_ANSWER = 'Tynn did not answer whether this access still holds. Try again in a moment.';
    it('a renewal signed with it while Tynn gives no keys: the session goes on, and takes it when Tynn does', async () => {
        const t = await guest(() => 'tynn-2');
        await seconds(9 * 60 + 50);
        keysMood = 'busy'; await seconds(60);
        expect(await works(t)).toBe(true);
        kids = ['tynn-1', 'tynn-2']; keysMood = null; await seconds(8 * 60);
        expect(await works(t)).toBe(true);
    });
    it('Tynn gives its keys and it is not among them: a clear no', async () => {
        const t = await guest(() => 'tynn-2');
        await seconds(10 * 60 + 5);
        expect(t.closedBecause()).toBe('grant renewal refused: unknown signing key');
    });
    it('a wrong signature for a key that is known is a clear no, also while Tynn gives no keys', async () => {
        const pop = PopKeypair.generate(), good = grantFor(pop), other = grantFor(PopKeypair.generate());
        const forged = `${good.split('.').slice(0, 2).join('.')}.${other.split('.')[2]}`;
        let down = false, introspected = 0;
        const check = grantValidator({ workstationId: WS_ID, keys: async () => { if (down) throw new Error('busy'); return [tynnJwk]; }, introspect: async () => { introspected++; return true; } });
        expect((await check(good)).ok).toBe(true);
        down = true;
        expect(await check(forged)).toEqual({ ok: false, reason: 'signature verification failed' });
        expect(introspected).toBe(1);
    });
    it('nobody new is let in with it, nor while no key was ever read', async () => {
        keysMood = 'fault';
        expect(await open()).toEqual({ ok: false, reason: NO_ANSWER });
        keysMood = null; await guest(); keysMood = 'busy';
        expect(await open(false, 'tynn-2')).toEqual({ ok: false, reason: NO_ANSWER });
        expect(connections).toHaveLength(1);
    });
});

it('a renewal that Tynn refuses because the device was removed ends it in those words, and no others', async () => {
    const t = await guest(true);
    onlyGrant = lastAsked;
    await seconds(9 * 60 + 50);
    expect(await works(t)).toBe(true);
    await seconds(20);
    expect(t.closedBecause()).toBe('This device was removed in Tynn, so the connection ended. Sign in again to use it.');
});

it('Tynn’s keys are not forgotten because it was busy when somebody came with a new one', async () => {
    const t = await guest();
    mood = 'busy';
    expect(await open(false, 'tynn-2')).toMatchObject({ ok: false, reason: expect.stringMatching(/^Tynn did not answer/) });
    // Still busy at the next look at the first one, whose key was known.
    await seconds(35); mood = 'yes'; await seconds(60);
    expect(await works(t)).toBe(true);
});

/**
 * TYNN'S NO, WITHOUT A WORD ABOUT THE DEVICE: a role that changed and an access that was taken away look the same. So the window
 * asks Tynn once by itself for a new way in, over the ordinary dial, and never goes on with what it had.
 */
describe('a window whose access was taken back asks once for a new one', () => {
    /** The window's side: each dial is a new grant for a new key, as `openRelay` does. `tynn`: what Tynn answers the next asks. */
    async function visit(tynn: Array<Record<string, unknown> | 'refused' | 'no answer'>) {
        const w = { asks: 0, holds: [] as HostHold[], live: null as RelayMemberTransport | null, said: null as string | null };
        const up = (t: RelayMemberTransport): void => {
            w.live = t; w.said = null;
            t.onClose(() => { w.live = null; w.said = t.closedBecause(); if (w.said === NOT_ALLOWED) keep.accessChanged(); });
        };
        const keep = hostReconnect({
            dial: async () => {
                const says = tynn[w.asks++] ?? 'refused';
                if (says === 'no answer') return 'failed';
                if (says === 'refused') { w.said = NOT_ALLOWED; return 'over'; }
                const pop = PopKeypair.generate();
                const r = await openRelayMember({ socket: relay.socket, relayUrl: RELAY, workstationId: WS_ID, grant: grantFor(pop, says), hostPublicKey: hostDer.toString('base64'), pop });
                if (!r.ok) { w.said = r.reason; return r.reason === NOT_ALLOWED ? 'over' : 'failed'; }
                up(r.transport);
                return 'connected';
            },
            schedule: (ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); }, now: () => Date.now(), onHold: (h) => w.holds.push(h),
        });
        up(await guest());
        return w;
    }

    it('a changed role: connected again with the new, smaller rights, and nothing of the old ones is left', async () => {
        const w = await visit([{ cap: 'readonly', scope: ['workspace:docs'] }]);
        const before = w.live!, first = connections[0]!;
        const old: string[] = [];
        first.onMessage((text) => old.push(text));
        expect(first.preAuth).toMatchObject({ readonly: false, workspaceId: 'tynn' });
        takenBack.add(lastAsked);
        await seconds(32);
        expect(before.closedBecause()).toBe(NOT_ALLOWED);
        expect(connections).toHaveLength(2);
        expect(connections[1]!.preAuth).toMatchObject({ readonly: true, workspaceId: 'docs', isOwner: false });
        expect([w.asks, w.holds, w.said]).toEqual([1, ['changed', null], null]);
        // What the old connection still sends arrives nowhere; the new one works, and stays.
        const heard: string[] = [];
        connections[1]!.onMessage((text) => heard.push(text));
        before.send('old'); w.live!.send('new'); await seconds(5 * 60);
        expect([old, heard]).toEqual([[], ['new']]);
        expect([w.live !== null, w.asks]).toEqual([true, 1]);
    });

    it('access taken away: the sentence, after exactly one question to Tynn', async () => {
        const w = await visit(['refused']);
        takenBack.add(lastAsked);
        await seconds(20 * 60);
        expect([w.asks, w.holds, w.live, w.said]).toEqual([1, ['changed', null], null, NOT_ALLOWED]);
        expect(connections).toHaveLength(1);
    });

    it('no answer from Tynn: no connection, and no further dial', async () => {
        const w = await visit(['no answer', {}]);
        takenBack.add(lastAsked);
        await seconds(20 * 60);
        expect([w.asks, w.holds, w.live]).toEqual([1, ['changed', null], null]);
        expect(connections).toHaveLength(1);
    });

    it('a yes followed at once by a no: it stops after that one', async () => {
        const w = await visit([{}, {}, {}, {}]);
        mood = 'no';
        await seconds(20 * 60);
        expect([w.asks, w.live, w.said]).toEqual([1, null, NOT_ALLOWED]);
        expect(connections).toHaveLength(1);
    });

    it('a new connection taken back within a minute is not asked about again; one that lasted is', async () => {
        const w = await visit([{}, {}, {}]);
        takenBack.add(lastAsked);
        await seconds(35);
        expect([w.asks, connections.length]).toEqual([1, 2]);
        await seconds(3 * 60);
        // More than a minute later: a second change of the same access.
        takenBack.add(lastAsked);
        await seconds(35);
        expect([w.asks, connections.length, w.live !== null]).toEqual([2, 3, true]);
        takenBack.add(lastAsked);
        await seconds(20 * 60);
        expect([w.asks, w.live, w.said]).toEqual([2, null, NOT_ALLOWED]);
    });
});
