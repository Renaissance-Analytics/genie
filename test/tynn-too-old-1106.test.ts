import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isTynnTooOld, TynnTooOldError, TynnTooOldLatch, tynnTooOld, tooOldReason } from '../src/core/tynn-too-old.js';
import type { HostHttpsFetch } from '../src/main/host-https-fetch.js';
import { relayFetchOver } from '../src/main/host-relay-fetch.js';
import { tynnIntegration } from '../src/main/feature-machine.js';
import { RelayHostService, type RelayHostServicePorts } from '../src/main/relay-host-service.js';
import { TynnAccount, TYNN_RETRY_MS, TYNN_TOO_OLD_RECHECK_MS, type TynnAccountPorts } from '../src/main/tynn-account.js';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { connectableWorkstations, mintConnectGrant, relayHostPorts, startRelayHost, type RelayHostStatus } from '../src/main/tynn-network.js';
import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';
import { fakeRelay, settle } from './relay-fake.js';

/*
 * GENIE TOO OLD FOR TYNN IS ONE STATE (Tynn #1106, beta.68). At the PM cutover Tynn answers every Genie that sends no
 * Tynn-Version header (all before beta.68) with 426 {code: "update_genie", message, min_genie} on every Genie route
 * (tynn NegotiateTynnVersion, C-4). The owner: still cut off, "but tell them to update". Before this, the account read a
 * 426 from /me as "Tynn could not be reached" and asked again on a backoff for ever, the relay asked for a ticket again
 * every few minutes, and remote access said "unreachable".
 */

const HOST = 'https://tynn.example';
const CODE = 'aB3'.repeat(21) + 'x';
const USER = { id: '7', name: 'Ada', email: 'ada@example.com' };
const CUT_OFF = { code: 'update_genie', message: 'This Genie is older than Tynn. Update Genie to keep using Tynn. Scripts: send a Tynn-Version header.', min_genie: '2.0.0-beta.68' };

/** The state itself, built without the parser (so only the parser's own tests rest on it). */
const TOO_OLD = { minGenie: '2.0.0-beta.68', reason: tooOldReason('2.0.0-beta.68') };

describe('a 426 read', () => {
    it('Tynn\'s update_genie: too old, with the minimum version', () => {
        expect(tynnTooOld(426, CUT_OFF)).toEqual({ minGenie: '2.0.0-beta.68', reason: tooOldReason('2.0.0-beta.68') });
    });
    it('no body, or a body that is not JSON, is still too old (no version named)', () => {
        expect(tynnTooOld(426, null)).toEqual({ minGenie: null, reason: tooOldReason(null) });
        expect(tynnTooOld(426, '<html>Upgrade Required</html>')).toEqual({ minGenie: null, reason: tooOldReason(null) });
        expect(tynnTooOld(426, { message: 'no code at all' })).toEqual({ minGenie: null, reason: tooOldReason(null) });
    });
    it('a 426 whose JSON names another code is not this answer; nor is any other status', () => {
        expect(tynnTooOld(426, { code: 'something_else', min_genie: '9.9.9' })).toBeNull();
        expect(tynnTooOld(400, CUT_OFF)).toBeNull();
        expect(tynnTooOld(404, CUT_OFF)).toBeNull();
        expect(tynnTooOld(200, CUT_OFF)).toBeNull();
    });
    it('min_genie is shown only when it is a version, never free text from the wire', () => {
        expect(tynnTooOld(426, { ...CUT_OFF, min_genie: '<b>click here</b>' })?.minGenie).toBeNull();
        expect(tynnTooOld(426, { ...CUT_OFF, min_genie: 42 })?.minGenie).toBeNull();
        expect(tynnTooOld(426, { ...CUT_OFF, min_genie: 'v2.0.0' })?.minGenie).toBe('v2.0.0');
    });
    it('the sentence says update Genie, and never unreachable', () => {
        const said = tooOldReason('2.0.0-beta.68');
        expect(said).toMatch(/Update Genie/);
        expect(said).toContain('2.0.0-beta.68');
        expect(said).not.toMatch(/reach/i);
    });
});

function cutOffTynn(initial: false | 'update_genie' | 'empty' | 'html' = false) {
    const jar = new Map<string, string>();
    const calls: string[] = [];
    const scheduled: number[] = [];
    const timers: Array<() => void> = [];
    let session = false;
    let codeValid = true;
    const state = { cutOff: initial as false | 'update_genie' | 'empty' | 'html' };
    const latch = new TynnTooOldLatch();
    const ports: TynnAccountPorts & { tooOld: TynnTooOldLatch } = {
        ...fakeTynnStorage(),
        credentials: plainCredentialStore,
        host: () => HOST,
        cookies: {
            set: async (_h, name, value) => { jar.set(name, value); },
            get: async (_h, name) => jar.get(name) ?? null,
            clear: async () => { jar.clear(); },
        },
        fetch: async (url, init) => {
            const path = url.slice(HOST.length);
            calls.push(`${init.method} ${path}`);
            const answer = (status: number, text: string) => ({ ok: status < 300, status, text: async () => text });
            // /api/meta is the dated-API check (PM GC-1): the cutover Tynn that 426s an older Genie serves it to anyone,
            // exempt from the date itself, so it is answered (as a Tynn matching this Genie) even while cut off.
            if (isTynnMetaCall(path, init)) return matchingTynnMeta();
            if (state.cutOff === 'update_genie') return answer(426, JSON.stringify(CUT_OFF));
            if (state.cutOff === 'empty') return answer(426, '');
            if (state.cutOff === 'html') return answer(426, '<html>426</html>');
            if (path === '/api/v1/me') {
                if (init.credentials === 'include' && !session && jar.get('genie_token') === CODE && codeValid) {
                    codeValid = false; session = true;
                    return answer(200, JSON.stringify({ ...USER, pairing_token: PAIRING_TOKEN, pairing_scopes: PAIRING_SCOPES }));
                }
                return init.headers.Authorization === `Bearer ${PAIRING_TOKEN}` && session ? answer(200, JSON.stringify(USER)) : answer(404, '{}');
            }
            if (path === '/api/v1/projects') return answer(200, JSON.stringify({ data: [] }));
            return answer(404, '{}');
        },
        schedule: (ms, fn) => { scheduled.push(ms); timers.push(fn); return () => { const i = timers.indexOf(fn); if (i >= 0) timers.splice(i, 1); }; },
        tooOld: latch,
    };
    /** Fires the timers set so far (and only those), as the clock would. */
    const tick = async () => { for (const fn of timers.splice(0)) fn(); for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 5)); };
    return { ports, calls, scheduled, state, latch, tick };
}

describe('the account: a 426 is one state, with no retry', () => {
    it('/me answering 426 at launch: too old, the credential kept, NO backoff, only the fixed re-check', async () => {
        const t = cutOffTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        t.state.cutOff = 'update_genie';
        t.scheduled.length = 0;
        // A latch of its own: the first account (still open here) would also arm its timer on a shared one.
        const account = await TynnAccount.open({ ...t.ports, tooOld: new TynnTooOldLatch() });
        expect(account.status()).toEqual({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68', reason: tooOldReason('2.0.0-beta.68') } });
        expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS]);
        // Kept: once Tynn answers again (after the update), the same sign-in is used, no new pairing.
        expect(account.savedUserId()).toBe('7');
    });

    it('CONTROL: an unreachable /me still backs off (the 426 rule is not a general "stop retrying")', async () => {
        const t = cutOffTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        t.scheduled.length = 0;
        const unreachable = { ...t.ports, fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } };
        await TynnAccount.open(unreachable);
        expect(t.scheduled).toEqual([TYNN_RETRY_MS[0]]);
    });

    it('a 426 with no body, or an HTML one, is the same state, with no version named', async () => {
        for (const cut of ['empty', 'html'] as const) {
            const t = cutOffTynn();
            await (await TynnAccount.open(t.ports)).signIn(CODE);
            t.state.cutOff = cut;
            t.scheduled.length = 0;
            const account = await TynnAccount.open({ ...t.ports, tooOld: new TynnTooOldLatch() });
            expect(account.status()).toEqual({ signedIn: false, tooOld: { minGenie: null, reason: tooOldReason(null) } });
            expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS]);
        }
    });

    it('any route answering 426 puts the account in the state; then no call is made at all, each refused as too old', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        expect(account.status().signedIn).toBe(true);
        t.state.cutOff = 'update_genie';
        const first = await account.request('/api/v1/workstations/connectable', { method: 'GET' }).then(() => null, (e: unknown) => e);
        expect(isTynnTooOld(first)).toBe(true);
        expect(account.status()).toMatchObject({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68' } });
        const before = t.calls.length;
        const second = await account.request('/api/v1/user/broadcasting-auth', { method: 'POST', body: {} }).then(() => null, (e: unknown) => e);
        expect(second).toBeInstanceOf(TynnTooOldError);
        expect((second as Error).message).toMatch(/Update Genie/);
        expect(t.calls.length).toBe(before);
        expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS]);
    });

    it('listeners hear it once', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        let heard = 0;
        account.onChange(() => { heard += 1; });
        t.state.cutOff = 'update_genie';
        await account.request('/api/v1/projects', { method: 'GET' }).catch(() => {});
        await account.request('/api/v1/projects', { method: 'GET' }).catch(() => {});
        expect(heard).toBe(1);
    });

    it('the relay\'s 426 (the same latch) is the account\'s state too', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        let heard = 0;
        account.onChange(() => { heard += 1; });
        t.latch.note(TOO_OLD);
        expect(account.status()).toMatchObject({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68' } });
        expect(heard).toBe(1);
    });

    it('sign-in answered 426: the person reads "update Genie", not "did not accept that code"', async () => {
        const t = cutOffTynn('update_genie');
        const account = await TynnAccount.open(t.ports);
        const r = await account.signIn(CODE);
        expect(r).toEqual({ ok: false, reason: tooOldReason('2.0.0-beta.68') });
        expect(account.status()).toMatchObject({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68' } });
    });

    it('THE WAY OUT: while too old /me is asked again on a FIXED interval (never a backoff), and the first 200 ends it', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        t.state.cutOff = 'update_genie';
        t.scheduled.length = 0;
        await account.recheck();
        for (let round = 0; round < 3; round++) {
            const asked = t.calls.filter((c) => c === 'GET /api/v1/me').length;
            await t.tick();
            expect(t.calls.filter((c) => c === 'GET /api/v1/me').length).toBe(asked + 1);
            expect(account.status()).toMatchObject({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68' } });
        }
        // Every wait the same, one at a time: never the account's backoff (30 s, 2 min, …).
        expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS, TYNN_TOO_OLD_RECHECK_MS, TYNN_TOO_OLD_RECHECK_MS, TYNN_TOO_OLD_RECHECK_MS]);
        expect(TYNN_TOO_OLD_RECHECK_MS).toBeGreaterThanOrEqual(5 * 60_000);
        // Tynn rolled back (or never switched): the first 200 clears it, and nothing more is scheduled.
        t.state.cutOff = false;
        let heard = 0;
        account.onChange(() => { heard += 1; });
        await t.tick();
        expect(account.status()).toEqual({ signedIn: true, host: HOST, user: { name: USER.name, email: USER.email } });
        expect(heard).toBeGreaterThanOrEqual(1);
        expect(t.scheduled).toHaveLength(4);
        expect(t.latch.current()).toBeNull();
    });

    it('a check that cannot reach Tynn while too old waits the fixed interval too, not the backoff', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        t.state.cutOff = 'update_genie';
        await account.recheck();
        t.scheduled.length = 0;
        const offline = Object.assign(t.ports, {});
        const realFetch = offline.fetch;
        (offline as { fetch: TynnAccountPorts['fetch'] }).fetch = async () => { throw new Error('getaddrinfo ENOTFOUND'); };
        await t.tick();
        expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS]);
        expect(t.scheduled).not.toContain(TYNN_RETRY_MS[0]);
        (offline as { fetch: TynnAccountPorts['fetch'] }).fetch = realFetch;
    });

    it('too old NEVER deletes the stored sign-in: the keychain entry, the record on disk, and the ids agents use', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        const credentialId = account.credentialId();
        t.state.cutOff = 'update_genie';
        await account.request('/api/v1/projects', { method: 'GET' }).catch(() => {});
        await account.recheck();
        await t.tick();
        await t.tick();
        expect(account.status()).toMatchObject({ signedIn: false, tooOld: { minGenie: '2.0.0-beta.68' } });
        expect(t.calls.some((c) => c.startsWith('DELETE'))).toBe(false);
        expect((t.ports.secrets as unknown as { held: Map<string, string> }).held.get('tynn/pairing')).toBe(PAIRING_TOKEN);
        expect(JSON.parse(readFileSync(t.ports.file, 'utf8'))).toMatchObject({ state: 'signed-in', userId: '7' });
        // An agent's own stored Tynn key is usable off grid by these (genie#1234): they stand.
        expect(account.savedUserId()).toBe('7');
        expect(account.credentialId()).toBe(credentialId);
        // A restart while still too old restores the same sign-in, with no new pairing.
        const again = await TynnAccount.open(t.ports);
        expect(again.savedUserId()).toBe('7');
        expect(again.credentialId()).toBe(credentialId);
    });

    it('a recheck that Tynn answers again (Genie updated, or Tynn rolled back) clears it', async () => {
        const t = cutOffTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        t.state.cutOff = 'update_genie';
        await account.recheck();
        expect(account.status()).toMatchObject({ tooOld: { minGenie: '2.0.0-beta.68' } });
        expect(t.scheduled).toEqual([TYNN_TOO_OLD_RECHECK_MS]);
        t.state.cutOff = false;
        expect(await account.recheck()).toEqual({ signedIn: true, host: HOST, user: { name: USER.name, email: USER.email } });
    });
});

const hostKey = generateKeyPairSync('ed25519');
const fingerprint = createHash('sha256').update(hostKey.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
const send = (status: number, body: string): HostHttpsFetch => async () => ({
    ok: status >= 200 && status < 300, status, headers: { get: () => 'application/json' }, text: async () => body,
});

describe('the relay: its own Tynn calls', () => {
    it('any 426 through the relay\'s fetch is noted on the latch', async () => {
        const latch = new TynnTooOldLatch();
        await relayFetchOver(send(426, JSON.stringify(CUT_OFF)), 1000, latch)('https://tynn.example.com/api/v1/workstations/grants/public-keys');
        expect(latch.current()).toEqual({ minGenie: '2.0.0-beta.68', reason: tooOldReason('2.0.0-beta.68') });
        const other = new TynnTooOldLatch();
        await relayFetchOver(send(403, '{}'), 1000, other)('https://tynn.example.com/x');
        expect(other.current()).toBeNull();
    });

    it('a relay ticket answered 426 is refused as too old', async () => {
        const p = relayHostPorts({ tynnHost: 'https://tynn.example.com', workstationId: 'ws_me', authHeader: () => 'Workstation proof', fetch: relayFetchOver(send(426, JSON.stringify(CUT_OFF)), 1000, new TynnTooOldLatch()) });
        const e = await p.ticket().then(() => null, (x: unknown) => x);
        expect(isTynnTooOld(e)).toBe(true);
    });

    it('the first ticket refused as too old is NOT asked for again; the status says update Genie', async () => {
        let asks = 0;
        const statuses: RelayHostStatus[] = [];
        const host = startRelayHost({
            signedInHere: () => 'user_1',
            ports: { ticket: async () => { asks += 1; throw new TynnTooOldError(TOO_OLD); }, keys: async () => [], introspect: async () => false },
            socket: fakeRelay(() => 'ws_me').socket,
            workstationId: 'ws_me',
            fingerprint,
            sign: (d) => sign(null, d, hostKey.privateKey),
            onStatus: (s) => statuses.push(s),
            reconnect: { minMs: 0, maxMs: 0 },
            ticketRetry: { minMs: 0, maxMs: 0 },
        } as Parameters<typeof startRelayHost>[0]);
        await settle();
        await new Promise((r) => setTimeout(r, 40));
        await settle();
        expect(asks).toBe(1);
        const last = statuses.at(-1)!;
        expect(last).toEqual({ state: 'unavailable', reason: tooOldReason('2.0.0-beta.68') });
        host.stop();
    });
});

describe('only Tynn-dependent features stop', () => {
    /*
     * The latch pauses nothing local: no agent, terminal, process, flow or site reads it. Only the Tynn modules (the
     * account, the relay's Tynn calls, the Tynn network, and what names which side is too old: Tynn #1313) and the surfaces that SHOW Tynn import it. A file outside this
     * list that starts reading it is a new decision, and this test says so.
     */
    const READERS = [
        'src/core/tynn-apart.ts',
        'src/core/tynn-too-old.ts',
        'src/main/contact-book.ts', // says that a refused call of a contact changed nothing (Tynn #1555)
        'src/main/contacts-page.ts',
        'src/main/genie-host.ts', // hands the latch to the contacts, whose calls are Tynn's (Tynn #1555)
        'src/main/host-contacts.ts',
        'src/main/host-relay-fetch.ts',
        'src/main/managed-machine.ts',
        'src/main/tynn-account.ts',
        'src/main/tynn-network.ts',
        'src/main/tynn-too-old-latch.ts',
        'src/main/who-has-access.ts',
        'src/renderer/Shell.tsx',
        'src/renderer/components/Contacts.tsx',
        'src/renderer/components/FeatureSurfaces.tsx',
        'src/renderer/components/TynnKeyStrip.tsx',
        'src/renderer/components/TynnTab.tsx',
        'src/renderer/components/TynnTooOldNotice.tsx',
        'src/renderer/components/UpdateGenieButton.tsx',
        'src/renderer/components/WhoHasAccess.tsx',
        'src/renderer/features.ts',
    ];
    function* walk(dir: string): Generator<string> {
        for (const name of readdirSync(dir)) {
            const p = join(dir, name);
            if (statSync(p).isDirectory()) yield* walk(p);
            else if (/\.(ts|tsx)$/.test(name)) yield p.replace(/\\/g, '/');
        }
    }
    it('POSITIVE CONTROL: the scan finds the module that defines it', () => {
        expect([...walk('src')]).toContain('src/core/tynn-too-old.ts');
    });
    it('the latch is read only by Tynn modules and the surfaces that show Tynn: no agent, terminal or process code', () => {
        const readers = [...walk('src')].filter((f) => /tynn-too-old(-latch)?(\.js)?['"]|TynnTooOld/.test(readFileSync(f, 'utf8'))).sort();
        expect(readers).toEqual([...READERS].sort());
        expect(readers.filter((f) => /agent|terminal|pty|process|flow|site/i.test(f.replace(/^src\/(main|core|renderer)\//, '')))).toEqual([]);
    });
});

describe('remote access and sign-in read "update Genie", never "unreachable"', () => {
    const tooOld = () => Promise.reject(new TynnTooOldError(TOO_OLD));
    it('the workstations list and a grant (the role change went with Tynn #893)', async () => {
        const list = await connectableWorkstations(tooOld, new Set());
        expect(list).toEqual({ ok: false, reason: tooOldReason('2.0.0-beta.68') });
        const grant = await mintConnectGrant(tooOld, 'ws_1', { kty: 'OKP', crv: 'Ed25519', x: 'x' } as never);
        expect(grant).toEqual({ ok: false, reason: tooOldReason('2.0.0-beta.68') });
    });

    it('a 426 answered (not thrown) reads the same', async () => {
        const said = () => Promise.resolve({ ok: false, status: 426, json: async () => CUT_OFF });
        expect(await connectableWorkstations(said, new Set())).toEqual({ ok: false, reason: tooOldReason('2.0.0-beta.68') });
        expect(await mintConnectGrant(said, 'ws_1', {} as never)).toEqual({ ok: false, reason: tooOldReason('2.0.0-beta.68') });
    });

    it('registration: too old is said as that, not "sign in to Tynn"', async () => {
        const status = { signedIn: false as const, tooOld: TOO_OLD };
        const ports: RelayHostServicePorts = {
            account: () => ({ host: () => HOST, status: () => status, request: async () => { throw new TynnTooOldError(status.tooOld); } }) as never,
            workstation: { identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }), ensure: async () => ({ ok: true, workstationId: 'ws_me' }) as never, legacyDone: async () => null },
            enabled: () => true,
            readRole: async () => null,
            start: () => ({ status: () => ({ state: 'off' }), stop: () => {}, revalidate: async () => {}, judge: () => {} }),
            onChange: () => {},
        };
        const service = new RelayHostService(ports);
        await service.register();
        expect(service.status().workstation).toEqual({ registered: false, reason: tooOldReason('2.0.0-beta.68'), role: null });
    });

    it('Settings reads it: integrations.tynn.tooOld, and no second "message" line', () => {
        const status = { signedIn: false as const, tooOld: TOO_OLD };
        const account = { status: () => status, host: () => HOST, unreachableThrough: () => null } as never;
        const out = tynnIntegration({ tynnMessage: tooOldReason('2.0.0-beta.68') } as never, account);
        expect(out.tynn.tooOld).toEqual(status.tooOld);
        expect(out.tynn.message).toBeNull();
        expect(out.tynnSignedIn).toBe(false);
        const fine = tynnIntegration({} as never, { status: () => ({ signedIn: false }), host: () => HOST, unreachableThrough: () => null } as never);
        expect(fine.tynn.tooOld).toBeNull();
        // The gated rows say what helps: update Genie, not sign in (the shots of 1216-201851).
        expect(out.gated.every((r) => r.note === 'Update Genie to use this')).toBe(true);
        expect(fine.gated.every((r) => r.note === 'Sign in to Tynn to use this')).toBe(true);
    });
});
