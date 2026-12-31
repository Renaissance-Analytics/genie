import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRIVATE_CREDENTIAL_STORE } from '../src/main/private-credentials.js';
import { chmod, mkdir, readFile, rename, stat, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { TynnTooOldLatch } from '../src/core/tynn-too-old.js';
import { hostTynnPorts } from '../src/main/host-tynn-account.js';
import { TynnAccount, TYNN_TOO_OLD_RECHECK_MS, type TynnAccountPorts } from '../src/main/tynn-account.js';

import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';

/** Existing account behavior, now over a durable scoped bearer. Cookies are exchange-only. */
const HOST = 'https://tynn.example';
const CODE = 'aB3'.repeat(21) + 'x';
const USER = { id: '7', name: 'Ada', email: 'ada@example.com' };

function fakeTynn(opts: { reachable?: boolean; authFail?: 401 | 404; privateStore?: boolean } = {}) {
    const jar = new Map<string, string>();
    const calls: Array<{ method: string; path: string; headers: Record<string, string>; body?: unknown }> = [];
    let codeValid = true;
    let sessionLive = false;
    // What Tynn answers a request it cannot authenticate: 401, or 404 since the owner's rule of 2026-10-19 (a failed auth
    // is indistinguishable from a path that does not exist).
    const state = { reachable: opts.reachable ?? true, authFail: opts.authFail ?? 401 };
    const ports: TynnAccountPorts = {
        ...fakeTynnStorage(),
        // The account's file in plain fs (see 'the credential store it is given'); Genie's private store when asked for.
        ...(opts.privateStore ? {} : { credentials: plainCredentialStore }),
        host: () => HOST,
        cookies: {
            set: async (host, name, value) => { expect(host).toBe(HOST); jar.set(name, value); },
            get: async (host, name) => { expect(host).toBe(HOST); return jar.get(name) ?? null; },
            clear: async (host) => { expect(host).toBe(HOST); jar.clear(); },
        },
        fetch: async (url, init) => {
            if (!state.reachable) throw new Error('getaddrinfo ENOTFOUND tynn.example');
            const path = url.slice(HOST.length);
            calls.push({ method: init.method, path, headers: init.headers, ...(init.body !== undefined ? { body: JSON.parse(init.body) } : {}) });
            const ok = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
            // /api/meta is the dated-API check (PM GC-1): a cutover Tynn answers it to anyone, before any auth check.
            if (isTynnMetaCall(path, init)) return matchingTynnMeta();
            const bearer = init.headers.Authorization === `Bearer ${PAIRING_TOKEN}` && sessionLive;
            if (path === '/api/v1/me') {
                if (init.credentials === 'include' && !sessionLive && jar.get('genie_token') === CODE && codeValid) {
                    codeValid = false; sessionLive = true;
                    jar.set('laravel_session', 'sess'); jar.set('XSRF-TOKEN', 'xsrf%3Dvalue');
                    return ok(200, { ...USER, pairing_token: PAIRING_TOKEN, pairing_scopes: PAIRING_SCOPES });
                }
                return bearer ? ok(200, USER) : ok(state.authFail, { error: 'unauthenticated' });
            }
            if (!bearer || init.credentials !== 'omit') return ok(state.authFail, { message: 'Unauthenticated.' });
            if (path === '/api/v1/pairing-token' && init.method === 'DELETE') { sessionLive = false; return ok(200, { revoked: true }); }
            if (path === '/api/v1/projects') return ok(200, { data: [{ id: '42', name: 'Tynn.ai', slug: 'tynn' }] });
            if (path === '/api/v1/user/issue-watch/refresh') return ok(200, { refreshed: true });
            return ok(404, { message: 'Not Found' });
        },
    };
    return { ports, jar, calls, state, endSession: () => { sessionLive = false; }, reviveSession: () => { sessionLive = true; } };
}

describe.skipIf(process.platform === 'win32')('Tynn account credential permissions', () => {
    it('restricts an existing permissive directory before any account exchange', async () => {
        const t = fakeTynn({ privateStore: true }); await chmod(dirname(t.ports.file), 0o755);
        await TynnAccount.open(t.ports);
        expect((await stat(dirname(t.ports.file))).mode & 0o777).toBe(0o700);
        expect(t.calls).toHaveLength(0);
    });

    it('restricts an existing credential file before restoring its bearer', async () => {
        const t = fakeTynn({ privateStore: true }); await (await TynnAccount.open(t.ports)).signIn(CODE);
        await chmod(t.ports.file, 0o644);
        expect((await TynnAccount.open(t.ports)).status().signedIn).toBe(true);
        expect((await stat(t.ports.file)).mode & 0o777).toBe(0o600);
    });

    it('refuses a symlinked credential file before restoring or sending its bearer', async () => {
        const t = fakeTynn({ privateStore: true }); await (await TynnAccount.open(t.ports)).signIn(CODE);
        const before = t.calls.length; await rename(t.ports.file, `${t.ports.file}.original`);
        await symlink(`${t.ports.file}.original`, t.ports.file);
        expect((await TynnAccount.open(t.ports)).status().signedIn).toBe(false);
        expect(t.calls).toHaveLength(before);
    });

    it('refuses a symlinked credential directory before exchanging the sign-in code', async () => {
        const t = fakeTynn({ privateStore: true }); const root = dirname(t.ports.file);
        const target = join(root, 'real'); const link = join(root, 'alias');
        await mkdir(target); await symlink(target, link);
        const account = await TynnAccount.open({ ...t.ports, file: join(link, 'tynn.json') });
        expect((await account.signIn(CODE)).ok).toBe(false);
        expect(t.calls).toHaveLength(0);
    });
});

/*
 * WHERE THE CREDENTIAL IS KEPT, INJECTED (2026-11-01). On Windows Genie's private store (main/private-credentials.ts)
 * sets an owner-only ACL through PowerShell on every prepare and write — up to ~10 s a call on a cold, loaded VM. This
 * file's subject is the ACCOUNT (codes, bearer, revocation), not the ACL, which its own files test against the real OS
 * (private-credentials*.test.ts). Through that store this file took 200–264 s on genie-test-windows (1.5 s on Linux) and
 * its revocation CONTROL, three opens and two writes, crossed 30 s (batch B3). So the account's tests keep the file with
 * plain fs; the permission tests above use Genie's real store, which is also what an account with no store is given.
 */
describe('TynnAccount — the credential store it is given', () => {
    // The watch on Genie's private store ends with each test, whatever it found.
    afterEach(() => { vi.restoreAllMocks(); });

    it('opens, signs in and forgets a revoked credential through the store it is given, and reads back what that store wrote', async () => {
        const t = fakeTynn();
        const seen: string[] = [];
        // Genie's private store, watched: an account given a store must not ALSO (or instead) go to it. On Windows the
        // private store works too, only slowly, so behaviour alone cannot tell the two apart (batch C).
        const real = (['prepare', 'migrate', 'write'] as const).map((m) => vi.spyOn(PRIVATE_CREDENTIAL_STORE, m));
        const credentials = {
            prepare: async (file: string) => { seen.push(`prepare ${file === t.ports.file}`); await plainCredentialStore.prepare(file); },
            migrate: async (legacy: string, file: string) => { seen.push('migrate'); await plainCredentialStore.migrate(legacy, file); },
            write: async (file: string, text: string) => { seen.push(`write ${JSON.parse(text).state}`); await plainCredentialStore.write(file, text); },
        };
        await (await TynnAccount.open({ ...t.ports, credentials })).signIn(CODE);
        // Open prepares; sign-in prepares again, then writes the credential.
        expect(seen).toEqual(['prepare true', 'prepare true', 'write signed-in']);
        const answer = t.ports.fetch;
        seen.length = 0;
        // A launch whose /me answers 401: prepared, then the revocation written through the same store.
        await TynnAccount.open({ ...t.ports, credentials, fetch: async (url, init) => url.endsWith('/api/v1/me') ? { ok: false, status: 401, text: async () => '{}' } : answer(url, init) });
        expect(seen).toEqual(['prepare true', 'write signed-out']);
        // And what it wrote is what the next launch reads.
        expect(JSON.parse(await readFile(t.ports.file, 'utf8'))).toMatchObject({ state: 'signed-out' });
        // The private store was never touched.
        expect(real.map((s) => s.mock.calls.length), 'calls to Genie’s private store (prepare, migrate, write)').toEqual([0, 0, 0]);
    });

    it('CONTROL: an account given no store goes to Genie’s private store — the watch above sees it', async () => {
        // The positive control for "never touched": the same spies read the calls when the private store IS used.
        // Answered without touching the disk: this proves the wiring, not the store (private-credentials*.test.ts do).
        const prepare = vi.spyOn(PRIVATE_CREDENTIAL_STORE, 'prepare').mockResolvedValue(undefined);
        const ports: TynnAccountPorts = { ...fakeTynn().ports };
        delete (ports as { credentials?: unknown }).credentials;
        await TynnAccount.open(ports);
        expect(prepare.mock.calls.map((c) => c[0]), 'prepared through Genie’s private store').toEqual([ports.file]);
    });
});

describe('TynnAccount.signIn — Genie 1’s redeemToken', () => {
    it('drops the code as genie_token on the Tynn origin and asks /api/v1/me, which returns the scoped pairing credential', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        expect(account.status()).toEqual({ signedIn: false });

        expect(await account.signIn(CODE)).toEqual({ ok: true, user: { name: 'Ada', email: 'ada@example.com' } });
        expect(account.status()).toEqual({ signedIn: true, host: HOST, user: { name: 'Ada', email: 'ada@example.com' } });
        expect(t.jar.size).toBe(0);
        // No saved credential: launch makes no authenticated probe. Only the exchange reaches /me; once it confirms the
        // person, the dated-API check (PM GC-1) asks /api/meta, with no credential.
        expect(t.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/v1/me', 'GET /api/meta']);
        expect(t.calls[1]!.headers.Authorization, 'the meta check carries no bearer').toBeUndefined();
    });

    it('a pasted genie:// URL works as well as the bare code', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        expect((await account.signIn(`genie://oauth/callback?token=${CODE}`)).ok).toBe(true);
    });

    it('a code Tynn does not take (spent, expired) says so; signed out, and the dead code is not left in the jar', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        expect((await account.signIn(CODE)).ok).toBe(true);
        await account.signOut();
        const again = await account.signIn(CODE);
        expect(again).toEqual({ ok: false, reason: 'That code was already used. Open Tynn again for a fresh sign-in code.' });
        expect(account.status()).toEqual({ signedIn: false });
        expect(t.jar.has('genie_token')).toBe(false);
    });

    it('something that is not a code is refused before any request', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        const before = t.calls.length;
        expect((await account.signIn('my-password')).ok).toBe(false);
        expect(t.calls.length).toBe(before);
    });

    it('Tynn unreachable: said in words, nothing pretends', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        t.state.reachable = false;
        expect(await account.signIn(CODE)).toEqual({ ok: false, reason: 'Tynn pairing could not be completed. Check your connection and OS keychain, then try again.' });
        expect(account.status()).toEqual({ signedIn: false });
    });

    it('NO KEYRING: refused before any request, the code is not spent, nothing is written, and it says keyring (2026-11-01)', async () => {
        const t = fakeTynn();
        const ports = { ...t.ports, secrets: { ...t.ports.secrets, probe: async () => ({ ok: false as const, reason: 'no keyring' }), set: async () => { throw new Error('must not store'); } } };
        const account = await TynnAccount.open(ports);
        const before = t.calls.length;
        const r = await account.signIn(CODE);
        expect(r).toEqual({ ok: false, reason: 'Genie needs a keyring to keep your sign-in safe, and this computer has none running. Set one up in the card above, then sign in again.' });
        expect(t.calls.length).toBe(before);
        expect(t.jar.size).toBe(0);
        // Positive control: the same code, with a keyring, signs in — the refusal above did not spend it.
        const ok = await TynnAccount.open(t.ports);
        expect((await ok.signIn(CODE)).ok).toBe(true);
    });
});

describe('TynnAccount across launches', () => {
    it('a later launch restores the encrypted bearer and verifies it at /api/v1/me', async () => {
        const t = fakeTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        const next = await TynnAccount.open(t.ports);
        expect(next.status()).toEqual({ signedIn: true, host: HOST, user: { name: 'Ada', email: 'ada@example.com' } });
    });

    it('CONTROL: a session Tynn ended (expired, signed out elsewhere) opens signed out', async () => {
        const t = fakeTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        t.endSession();
        expect((await TynnAccount.open(t.ports)).status()).toEqual({ signedIn: false });
    });

    it('Tynn unreachable at launch: signed out for now, while the encrypted credential is kept for recheck', async () => {
        const t = fakeTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        t.state.reachable = false;
        const offline = await TynnAccount.open(t.ports);
        expect(offline.status()).toEqual({ signedIn: false });
        expect(t.jar.size).toBe(0);
        t.state.reachable = true;
        expect(await offline.recheck()).toEqual({ signedIn: true, host: HOST, user: { name: 'Ada', email: 'ada@example.com' } });
    });
});

describe('TynnAccount.signOut', () => {
    it('revokes the scoped bearer at Tynn, then stays durably signed out', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));

        expect(await account.signOut()).toEqual({ ok: true, revoked: true });
        expect(t.calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/v1/pairing-token', headers: { Authorization: `Bearer ${PAIRING_TOKEN}`, 'X-Requested-With': 'XMLHttpRequest' } });
        expect(t.jar.size).toBe(0);
        expect(account.status()).toEqual({ signedIn: false });
        expect(changes).toEqual([false]);
    });

    it('Tynn unreachable: local sign-out is durable and remote revocation is reported unconfirmed', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        t.state.reachable = false;
        expect(await account.signOut()).toEqual({ ok: true, revoked: false, reason: 'This Genie is signed out. Tynn credential revocation could not be confirmed; revoke this device in Tynn if it remains listed.' });
        expect(t.jar.size).toBe(0);
    });
});

describe('TynnAccount.request — every call uses the scoped bearer', () => {
    it('a write carries the scoped bearer and JSON body; a read carries no content type', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        const res = await account.request('/api/v1/user/issue-watch/refresh', { method: 'POST', body: { project_id: 'p1' } });
        expect(res.status).toBe(200);
        expect(t.calls.at(-1)).toEqual({ method: 'POST', path: '/api/v1/user/issue-watch/refresh', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Tynn-Version': '2026-12-01', 'Content-Type': 'application/json', Authorization: `Bearer ${PAIRING_TOKEN}` }, body: { project_id: 'p1' } });
        await account.request('/api/v1/projects', { method: 'GET' });
        expect(t.calls.at(-1)!.headers).toEqual({ Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Tynn-Version': '2026-12-01', Authorization: `Bearer ${PAIRING_TOKEN}` });
    });

    // Tynn #839: revoking a share link is a DELETE (Genie 1's revokeWorkspaceShareLink) — a write, so it carries the token.
    it('a DELETE uses the scoped bearer without a browser CSRF cookie', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        await account.request('/api/v1/workstations/ws_1/share-links/inv_1', { method: 'DELETE' });
        expect(t.calls.find((c) => c.method === 'DELETE')).toMatchObject({ path: '/api/v1/workstations/ws_1/share-links/inv_1', headers: { Authorization: `Bearer ${PAIRING_TOKEN}` } });
    });

    it('Tynn answering 401 means the session is gone: this Genie shows signed out', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));
        t.endSession();
        expect((await account.request('/api/v1/projects', { method: 'GET' })).status).toBe(401);
        expect(account.status()).toEqual({ signedIn: false });
        expect(changes).toEqual([false]);
    });

    /*
     * A 404 FROM /me IS "NOT AUTHORIZED" — AND MAYBE A DEPLOY (genie#1234; the owner on PR #1236). Tynn answers EVERY
     * unauthorized request with 404 by design, so bots get nothing but 400/404, and that will not change. A deploy or a
     * routing fault answers 404 too, and nothing tells the two apart. So a 404 shows SIGNED OUT now, KEEPS the saved
     * credential, and asks again on the backoff: a passing 404 heals itself with no new sign-in; a real revocation stays
     * signed out until the person pairs again, and the new pairing replaces the credential.
     */
    function retries() {
        const timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];
        return {
            timers,
            schedule: (ms: number, fn: () => void) => { const x = { ms, fn, live: true }; timers.push(x); return () => { x.live = false; }; },
            async fire() { const x = timers.find((y) => y.live); if (!x) return false; x.live = false; x.fn(); for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); return true; },
        };
    }

    it('a 404 at /me after a 404 elsewhere: signed out NOW, the credential kept, a re-check scheduled (genie#1234)', async () => {
        const t = fakeTynn({ authFail: 404 }); const s = retries();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));
        t.endSession();
        expect((await account.request('/api/v1/projects', { method: 'GET' })).status).toBe(404);
        expect(t.calls.at(-1)).toMatchObject({ method: 'GET', path: '/api/v1/me' });
        expect(account.status(), 'the UI shows signed out').toEqual({ signedIn: false });
        expect(changes).toEqual([false]);
        expect(account.savedUserId(), 'the credential is kept').toBe('7');
        expect(JSON.parse(await readFile(t.ports.file, 'utf8')), 'and kept on disk').toMatchObject({ state: 'signed-in' });
        expect(s.timers.filter((x) => x.live).map((x) => x.ms), 'a second look, and the backoff re-check').toEqual([5_000, 30_000]);
    });

    it('then Tynn answers 200 for the same account: signed in again by the re-check, with no new pairing (genie#1234)', async () => {
        const t = fakeTynn({ authFail: 404 }); const s = retries();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        t.endSession();
        await account.request('/api/v1/projects', { method: 'GET' });
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));
        t.reviveSession();
        expect(await s.fire()).toBe(true);
        expect(account.status()).toMatchObject({ signedIn: true, user: { name: 'Ada' } });
        expect(changes, 'announced, so agents without Tynn recover').toEqual([true]);
        // The pairing exchange is the one /me call with no bearer. (/api/meta also goes without one, by design: it is the
        // dated-API check, PM GC-1, asked after each confirmed /me, and is not an exchange.)
        expect(t.calls.filter((c) => c.path === '/api/v1/me' && c.headers.Authorization === undefined), 'no new pairing exchange').toHaveLength(1);
        expect(t.calls.filter((c) => c.headers.Authorization === undefined).map((c) => c.path), 'nothing else went without the bearer').toEqual(['/api/v1/me', '/api/meta', '/api/meta']);
        expect((await TynnAccount.open(t.ports)).status().signedIn, 'and the next launch restores it').toBe(true);
    });

    it('a 404 at /me that stays: the backoff still stops after its four tries, never a poll (genie#1234)', async () => {
        const t = fakeTynn({ authFail: 404 }); const s = retries();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        t.endSession();
        await account.request('/api/v1/projects', { method: 'GET' });
        let fired = 0; while (await s.fire()) { if (++fired > 10) break; }
        // The one second look after the first no (Tynn #1587), then the backoff.
        expect(s.timers.map((x) => x.ms)).toEqual([5_000, 30_000, 120_000, 600_000, 1_800_000]);
        expect(account.savedUserId()).toBe('7');
    });

    /* WHY A KEPT SIGN-IN DOES NOT COUNT (Tynn #1574): said when it ended by itself or Tynn was not reached, never of a person who signed out. */
    const ENDED = { reason: 'Signed out of Tynn.', signIn: true, retries: false }, AWAY = { reason: 'Tynn could not be reached.', signIn: false, retries: true };
    it('ended elsewhere: said once Tynn has refused it twice, not for one 404 that may be a deploy; also after a restart; over once signed in', async () => {
        const t = fakeTynn({ authFail: 404 }), s = retries();
        const ports = { ...t.ports, schedule: s.schedule };
        const account = await TynnAccount.open(ports);
        expect(account.signInLost(), 'never signed in').toBeNull();
        await account.signIn(CODE);
        expect(account.signInLost()).toBeNull();
        t.endSession();
        await account.request('/api/v1/projects', { method: 'GET' });
        await account.recheck();
        expect(account.signInLost(), 'twice at once is once').toBeNull();
        const told: unknown[] = [];
        account.onChange(() => told.push(account.signInLost()));
        await s.fire();
        expect(account.signInLost(), 'the second look').toEqual(ENDED);
        expect(told, 'and its listeners hear it').toEqual([ENDED]);
        const again = retries(), later = await TynnAccount.open({ ...ports, schedule: again.schedule });
        expect(later.signInLost(), 'one no is not an end yet').toBeNull();
        await again.fire();
        expect(later.signInLost()).toEqual(ENDED);
        t.reviveSession();
        await later.recheck();
        expect(later.signInLost()).toBeNull();
        expect(later.status().signedIn).toBe(true);
    });
    it('taken back in so many words (401), or gone from the keychain: said, and still at the next start', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        t.endSession();
        await account.recheck();
        expect(account.signInLost()).toEqual(ENDED);
        expect((await TynnAccount.open(t.ports)).signInLost()).toEqual(ENDED);
        const u = fakeTynn();
        await (await TynnAccount.open(u.ports)).signIn(CODE);
        const without = (kind: 'missing' | 'unavailable') => ({ ...u.ports, secrets: { ...u.ports.secrets, get: async () => (kind === 'missing' ? { kind } : { kind, reason: 'locked' }) } }) as TynnAccountPorts;
        expect((await TynnAccount.open(without('missing'))).signInLost()).toEqual(ENDED);
        expect((await TynnAccount.open(without('unavailable'))).signInLost()).toMatchObject({ reason: expect.stringContaining('keychain'), signIn: true });
    });
    it('signed out by the person: nothing is said, now or at the next start, also when it had ended before', async () => {
        const t = fakeTynn(), account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        await account.signOut();
        expect(account.signInLost()).toBeNull();
        expect((await TynnAccount.open(t.ports)).signInLost()).toBeNull();
        const u = fakeTynn(), other = await TynnAccount.open(u.ports);
        await other.signIn(CODE);
        u.endSession();
        await other.recheck();
        await other.signOut();
        expect(other.signInLost()).toBeNull();
        expect((await TynnAccount.open(u.ports)).signInLost()).toBeNull();
    });
    it('Tynn not reached since the start: said as that and that Genie asks again, for as long as it does; a network that goes later is not', async () => {
        const t = fakeTynn(), s = retries();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        t.state.reachable = false;
        await account.recheck();
        expect(account.status().signedIn, 'CONTROL: it was confirmed before').toBe(true);
        expect(account.signInLost()).toBeNull();
        const r = retries(), next = await TynnAccount.open({ ...t.ports, schedule: r.schedule });
        expect(next.signInLost()).toEqual(AWAY);
        const told: unknown[] = [];
        next.onChange(() => told.push(next.signInLost()));
        for (let i = 0; i < 8; i++) expect(await r.fire()).toBe(true);
        expect([next.signInLost(), told], 'and nobody is told the same again').toEqual([AWAY, []]);
        const alone = await TynnAccount.open(t.ports);
        expect(alone.signInLost(), 'with no timer nothing asks again, and it does not say so').toEqual({ ...AWAY, retries: false });
        t.state.reachable = true;
        await r.fire();
        expect(next.status().signedIn).toBe(true);
        expect(next.signInLost()).toBeNull();
    });

    it('CONTROL: a 200 path leaves the account alone — signed in, no /me, nothing scheduled', async () => {
        const t = fakeTynn({ authFail: 404 }); const s = retries();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));
        expect((await account.request('/api/v1/projects', { method: 'GET' })).status).toBe(200);
        expect(t.calls.at(-1)).toMatchObject({ path: '/api/v1/projects' });
        expect(account.status().signedIn).toBe(true);
        expect(changes).toEqual([]); expect(s.timers).toEqual([]);
    });

    it.each([404, 500, 503])('a %s from /me at launch keeps the saved credential (genie#1234)', async (status) => {
        const t = fakeTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        const answer = t.ports.fetch;
        const flaky = await TynnAccount.open({ ...t.ports, fetch: async (url, init) => url.endsWith('/api/v1/me') ? { ok: false, status, text: async () => '{}' } : answer(url, init) });
        expect(flaky.status().signedIn, 'not confirmed this time').toBe(false);
        expect((await TynnAccount.open(t.ports)).status().signedIn, 'the next answer from Tynn signs in').toBe(true);
    });

    it.each([401, 419])('CONTROL: a %s from /me is a definite revocation and clears the credential', async (status) => {
        const t = fakeTynn();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        const answer = t.ports.fetch;
        await TynnAccount.open({ ...t.ports, fetch: async (url, init) => url.endsWith('/api/v1/me') ? { ok: false, status, text: async () => '{}' } : answer(url, init) });
        expect((await TynnAccount.open(t.ports)).status().signedIn).toBe(false);
    });

    it('a path that keeps answering 404 while /me answers 200 re-checks /me once per 10 minutes, not on every call (Tynn #755)', async () => {
        const t = fakeTynn({ authFail: 404 });
        let clock = 1_000_000;
        const account = await TynnAccount.open({ ...t.ports, now: () => clock });
        await account.signIn(CODE);
        const meChecks = () => t.calls.filter((c) => c.path === '/api/v1/me' && c.headers.Authorization !== undefined).length;
        const before = meChecks();

        expect((await account.request('/api/v1/pod/host-keys', { method: 'POST', body: {} })).status).toBe(404);
        expect(meChecks() - before, 'the first 404 on the path asks /me').toBe(1);
        for (let i = 0; i < 9; i++) {
            clock += 60_000;
            expect((await account.request('/api/v1/pod/host-keys', { method: 'POST', body: {} })).status).toBe(404);
        }
        expect(meChecks() - before, 'nine more a minute apart do not').toBe(1);
        clock += 60_000;
        await account.request('/api/v1/pod/host-keys', { method: 'POST', body: {} });
        expect(meChecks() - before, 'ten minutes on, it asks again').toBe(2);

        // CONTROL: another path's first 404 still asks /me, so a revocation is still found from anywhere.
        await account.request('/api/v1/nothing-here', { method: 'GET' });
        expect(meChecks() - before).toBe(3);
        expect(account.status().signedIn).toBe(true);
    });

    it('CONTROL: a 404 for a path that is not there, with the session live, leaves this Genie signed in', async () => {
        const t = fakeTynn({ authFail: 404 });
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        const changes: boolean[] = [];
        account.onChange(() => changes.push(account.status().signedIn));
        expect((await account.request('/api/v1/nothing-here', { method: 'GET' })).status).toBe(404);
        expect(account.status().signedIn).toBe(true);
        expect(changes).toEqual([]);
    });

    it('the person’s id for their own push channel — only while signed in', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        expect(account.userId()).toBeNull();
        await account.signIn(CODE);
        expect(account.userId()).toBe('7');
    });

    it('the saved account id is known before Tynn confirms it, so a stored agent key works off grid (genie#1234)', async () => {
        const t = fakeTynn();
        expect((await TynnAccount.open(t.ports)).savedUserId()).toBeNull();
        await (await TynnAccount.open(t.ports)).signIn(CODE);
        t.state.reachable = false;
        const offline = await TynnAccount.open(t.ports);
        expect(offline.userId(), 'not confirmed: no live identity').toBeNull();
        expect(offline.savedUserId()).toBe('7');
        await offline.signOut();
        expect(offline.savedUserId(), 'signing out forgets it').toBeNull();
    });
});

describe('TynnAccount.projects — Genie 1’s GET /api/v1/projects', () => {
    it('lists the person’s projects over the session', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        await account.signIn(CODE);
        expect(await account.projects()).toEqual([{ id: '42', name: 'Tynn.ai', slug: 'tynn' }]);
        expect(t.calls.at(-1)).toMatchObject({ method: 'GET', path: '/api/v1/projects' });
    });

    it('signed out is refused before any request', async () => {
        const t = fakeTynn();
        const account = await TynnAccount.open(t.ports);
        const before = t.calls.length;
        await expect(account.projects()).rejects.toThrow(/Sign in to Tynn first/);
        expect(t.calls.length).toBe(before);
    });
});

/**
 * UNREACHABLE AT LAUNCH IS NOT SIGNED OUT FOR GOOD (the owner, 2026-10-21: an issue was filed and no agent was told).
 * MEASURED: Genie checks the session once at launch; if Tynn cannot be reached then, it shows signed out and keeps the
 * cookies "for recheck" — and nothing ever called `recheck`, so IssueWatch stayed signed-out until a fresh sign-in.
 * Now an unreachable check is retried on a short backoff (30 s, 2 min, 10 min, 30 min) and then every half hour for as long as
 * Tynn is unreachable (Tynn #1574): it cannot push that it is back. A Tynn that ANSWERS ends that, whatever it says.
 */
describe('TynnAccount — a launch with Tynn unreachable', () => {
    function scheduler() {
        const timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];
        return {
            timers,
            schedule: (ms: number, fn: () => void) => { const t = { ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
            /** Run the oldest live timer, as time passing would. */
            async fire() { const t = timers.find((x) => x.live); if (!t) return false; t.live = false; t.fn(); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); return true; },
        };
    }
    async function signedInSession() {
        const t = fakeTynn();
        const first = await TynnAccount.open(t.ports);
        expect((await first.signIn(CODE)).ok).toBe(true);
        return t;
    }

    it('retries once Tynn answers again: signed in, and the change is announced (IssueWatch restarts on it)', async () => {
        const t = await signedInSession();
        t.state.reachable = false;
        const s = scheduler();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        expect(account.status().signedIn).toBe(false);
        expect(s.timers.map((x) => x.ms)).toEqual([30_000]);
        let changed = 0;
        account.onChange(() => { changed += 1; });
        t.state.reachable = true;
        await s.fire();
        expect(account.status()).toMatchObject({ signedIn: true, user: { name: 'Ada' } });
        expect(changed).toBe(1);
    });

    /** Unreachable since the start; every /me asked for is counted. `slow`: the four tries of the backoff have been, and the slow ones have begun. */
    async function away({ slow = true, random = [0], fetch = null as TynnAccountPorts['fetch'] | null } = {}) {
        const t = await signedInSession(), s = scheduler(), lines: string[] = [], asked: string[] = [];
        t.state.reachable = false;
        let n = 0;
        const say: { answer: TynnAccountPorts['fetch'] | null } = { answer: fetch };
        const account = await TynnAccount.open({
            ...t.ports, tooOld: new TynnTooOldLatch(), schedule: s.schedule, random: () => random[n++ % random.length]!, log: (line) => lines.push(line),
            fetch: (url, init) => { if (url.endsWith('/api/v1/me')) asked.push(url); return (say.answer ?? t.ports.fetch)(url, init); },
        });
        if (slow) for (let i = 0; i < 4; i++) await s.fire();
        return { t, s, lines, asked, account, say, live: () => s.timers.filter((x) => x.live).map((x) => x.ms) };
    }
    const answers = (status: number, body: unknown): TynnAccountPorts['fetch'] => async () => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });

    it('asks after 30 s, 2, 10 and 30 minutes, then every half hour and a little, at random, for as long as Tynn is unreachable: one timer, one request a try', async () => {
        const a = await away({ slow: false, random: [0, 0.5, 0.999] });
        expect(a.asked).toHaveLength(1);
        for (let i = 0; i < 9; i++) {
            expect(a.live(), 'one timer').toHaveLength(1);
            await a.s.fire();
            expect(a.asked, 'one request').toHaveLength(i + 2);
        }
        expect(a.s.timers.map((x) => x.ms)).toEqual([30_000, 120_000, 600_000, 1_800_000, 1_800_000, 1_950_000, 2_099_700, 1_800_000, 1_950_000, 2_099_700]);
    });

    it('one log line when it goes over to the slow tries and one when Tynn has answered, none for a try', async () => {
        const a = await away({ slow: false });
        for (let i = 0; i < 3; i++) await a.s.fire();
        expect(a.lines).toEqual([]);
        for (let i = 0; i < 5; i++) await a.s.fire();
        await a.account.recheck();
        for (let i = 0; i < 6; i++) await a.s.fire();
        expect(a.lines, 'also when somebody asked in between').toEqual([expect.stringContaining('still not reached')]);
        a.t.state.reachable = true;
        await a.s.fire();
        expect(a.lines).toEqual([expect.stringContaining('still not reached'), expect.stringContaining('Tynn answered')]);
    });

    it('the host hands the account its log', () => {
        const log = () => {};
        expect(hostTynnPorts({ file: 'x', host: () => HOST, secrets: fakeTynnStorage().secrets, log }).log).toBe(log);
    });

    it('a yes ends the slow tries', async () => {
        const a = await away();
        expect(a.live()).toEqual([1_800_000]);
        a.t.state.reachable = true;
        await a.s.fire();
        expect(a.account.status().signedIn).toBe(true);
        expect(a.live()).toEqual([]);
    });

    it('a no ends them: it is asked again on the backoff, which ends', async () => {
        const a = await away();
        a.say.answer = answers(404, {});
        await a.s.fire();
        expect(a.lines.at(-1)).toContain('Tynn answered');
        const from = a.s.timers.length - 2;
        for (let i = 0; i < 10 && await a.s.fire(); i++) { /* time passes */ }
        expect(a.s.timers.slice(from).map((x) => x.ms), 'the second look, then the backoff').toEqual([5_000, 30_000, 120_000, 600_000, 1_800_000]);
        expect(a.live()).toEqual([]);
    });

    it('a no in so many words, "too old" and "another version" end them, and nothing says that Genie tries again', async () => {
        for (const [status, body, left] of [[401, {}, []], [426, { code: 'update_genie' }, [TYNN_TOO_OLD_RECHECK_MS]], [400, { code: 'version', supported: ['2020-01-01'] }, []]] as const) {
            const a = await away();
            expect(a.account.signInLost()?.retries, 'CONTROL').toBe(true);
            a.say.answer = answers(status, body);
            await a.s.fire();
            expect(a.live(), String(status)).toEqual(left);
            expect(a.lines.at(-1), String(status)).toContain('Tynn answered');
            expect(a.account.signInLost()?.retries ?? false, String(status)).toBe(false);
        }
    });

    it('the versions match again: the sign-in that was never confirmed is asked for', async () => {
        const a = await away();
        a.say.answer = answers(400, { code: 'version', supported: ['2020-01-01'] });
        await a.s.fire();
        expect(a.live(), 'CONTROL').toEqual([]);
        a.say.answer = null;
        a.t.state.reachable = true;
        await a.account.request('/api/v1/projects', { method: 'GET' });
        expect(a.live()).toEqual([30_000]);
        await a.s.fire();
        expect(a.account.status().signedIn).toBe(true);
    });

    it('a no to something else ends them, too', async () => {
        const a = await away();
        a.say.answer = answers(404, {});
        await a.account.request('/api/v1/projects', { method: 'GET' });
        expect(a.live(), 'the second look, and the backoff').toEqual([5_000, 30_000]);
    });

    it('signing out ends them', async () => {
        const a = await away();
        await a.account.signOut();
        expect(a.live()).toEqual([]);
        expect(a.lines.at(-1)).toContain('signed out here');
        expect(a.account.signInLost()).toBeNull();
    });

    it('a sign-in that Tynn had confirmed does not go over to them: nothing is cut off', async () => {
        const t = fakeTynn(), s = scheduler(), account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        await account.signIn(CODE);
        t.state.reachable = false;
        await account.recheck();
        for (let i = 0; i < 10 && await s.fire(); i++) { /* time passes */ }
        expect(s.timers.map((x) => x.ms)).toEqual([30_000, 120_000, 600_000, 1_800_000]);
        expect(account.status().signedIn).toBe(true);
    });

    it('never two at once: whoever asks while Tynn is being asked waits for that answer, and one timer is left', async () => {
        const a = await away();
        let fail!: () => void;
        a.say.answer = () => new Promise((_resolve, reject) => { fail = () => reject(new Error('timed out')); });
        const before = a.asked.length;
        await a.s.fire();
        const woke = a.account.recheck(), agent = a.account.recheck();
        await new Promise((r) => setTimeout(r, 0));
        expect(a.asked).toHaveLength(before + 1);
        fail();
        await Promise.all([woke, agent]);
        await new Promise((r) => setTimeout(r, 0));
        expect(a.live()).toEqual([30_000]);
        // And it is over with that one: the next is asked.
        a.say.answer = null;
        await a.s.fire();
        expect(a.asked).toHaveLength(before + 2);
    });

    it('asked for (the computer woke, an agent asks): the timer moves, no second one', async () => {
        const a = await away();
        await a.account.recheck();
        expect(a.live()).toEqual([30_000]);
    });

    it('a sign-in that does not work leaves the kept one asked for', async () => {
        const a = await away();
        expect((await a.account.signIn('zZ9'.repeat(21) + 'y')).ok).toBe(false);
        expect(a.live()).toEqual([30_000]);
        expect(a.account.signInLost()).toEqual({ reason: 'Tynn could not be reached.', signIn: false, retries: true });
        a.t.state.reachable = true;
        await a.s.fire();
        expect(a.account.status().signedIn).toBe(true);
    });

    it('CONTROL: Tynn answered "not you" — signed out, and nothing is scheduled', async () => {
        const t = fakeTynn();
        const s = scheduler();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        expect(account.status().signedIn).toBe(false);
        expect(s.timers).toEqual([]);
    });

    it('an asked-for recheck (waking from sleep, an agent asking IssueWatch) signs in at once and drops the pending retry', async () => {
        const t = await signedInSession();
        t.state.reachable = false;
        const s = scheduler();
        const account = await TynnAccount.open({ ...t.ports, schedule: s.schedule });
        t.state.reachable = true;
        expect((await account.recheck()).signedIn).toBe(true);
        expect(s.timers.filter((x) => x.live)).toEqual([]);
    });
});
