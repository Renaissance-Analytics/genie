import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    TYNN_API_VERSION,
    TYNN_META_PATH,
    TYNN_VERSION_HEADER,
    compareGenieVersions,
    judgeTynnMeta,
    tynnApiRefusal,
    tynnMetaVerdict,
    TynnVersionMismatch,
    withTynnVersion,
} from '../src/core/tynn-api-version.js';
import { releaseDecisionPath } from '../src/core/release-tag.js';
import { TynnAccount, type TynnAccountPorts } from '../src/main/tynn-account.js';
import { refusal as boardRefusal } from '../src/main/tynn-board-client.js';
import { fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';

/**
 * PM GC-1 (Tynn #1099; spec story #909 part 5 §3.1, part 8 §6.3): GENIE SPEAKS TYNN'S DATED API.
 *
 * Tynn's cutover (C-4) refuses a Genie-family request with no `Tynn-Version` header with 426 `update_genie`, an
 * unsupported date with 400 `{code: "version", supported}`, and a removed path with 410 `{code: "removed", use}`.
 * `GET /api/meta` (no sign-in) lists the dates it speaks. Genie speaks exactly one date, with no older dialect kept.
 */

/** The refusals of 2026-12-01 are pinned; the date Genie speaks left them as they were. */
const FIXTURE_DATE = '2026-12-01';
const fixtureBytes = readFileSync(new URL('../contracts/tynn-rest/2026-12-01/shapes.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const fixture = JSON.parse(fixtureBytes) as {
    contract: string; header: string;
    bodies: Record<string, { request: string; status: number; shape: Record<string, string> }>;
    removed: Array<{ family: string; old: string; use: string }>;
};
const pin = JSON.parse(readFileSync(new URL('../contracts/tynn-rest.pin.json', import.meta.url), 'utf8')) as Record<string, string>;

describe("Tynn's REST fixture, pinned", () => {
    it('is the bytes tynn.ai published for its date', () => {
        expect(pin.repository).toBe('Renaissance-Analytics/tynn.ai');
        expect(pin.contract).toBe('rest');
        expect(pin.version).toBe(FIXTURE_DATE);
        expect(pin.path).toBe(`contracts/rest/${FIXTURE_DATE}/shapes.json`);
        expect(pin.commit).toMatch(/^[0-9a-f]{40}$/);
        expect(createHash('sha256').update(fixtureBytes).digest('hex')).toBe(pin.sha256);
    });

    it("names the date and the header Genie sends", () => {
        expect(fixture.contract).toBe(FIXTURE_DATE);
        expect(fixture.header).toBe(TYNN_VERSION_HEADER);
        expect(TYNN_VERSION_HEADER).toBe('Tynn-Version');
        expect(TYNN_API_VERSION).toBe('2026-12-31');
    });

    it('holds every key Genie reads from a refusal to the shape Tynn serves', () => {
        const update = fixture.bodies.update_genie!;
        expect(update.status).toBe(426);
        for (const key of ['code', 'message', 'min_genie']) expect(update.shape).toHaveProperty([key]);
        const removed = fixture.bodies.removed!;
        expect(removed.status).toBe(410);
        for (const key of ['code', 'message', 'use.method', 'use.path']) expect(removed.shape).toHaveProperty([key]);
    });

    it('moves the release decision to the release, as the fixture lists', () => {
        const moved = fixture.removed.find((r) => r.family === 'genie' && r.old.includes('/release-decision'));
        expect(moved?.use).toBe('GET /api/v1/projects/{project}/releases/{id}/decision');
        expect(fixture.bodies['release_decision.v1']!.request).toBe('GET /releases/{release}/decision');
    });
});

describe('the header', () => {
    it('is added to whatever headers a caller already sends, and replaces a stale value', () => {
        expect(withTynnVersion({ Accept: 'application/json' })).toEqual({ Accept: 'application/json', 'Tynn-Version': '2026-12-31' });
        expect(withTynnVersion({ 'tynn-version': '1999-01-01' })).toEqual({ 'Tynn-Version': '2026-12-31' });
        expect(withTynnVersion()).toEqual({ 'Tynn-Version': '2026-12-31' });
    });
});

describe("judging Tynn's /api/meta", () => {
    const meta = (over: Record<string, unknown> = {}) => ({ current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66', ...over });
    const now = Date.parse('2026-12-02T00:00:00Z');

    it('is satisfied when Tynn lists the date Genie speaks', () => {
        expect(TYNN_META_PATH).toBe('/api/meta');
        expect(judgeTynnMeta(200, meta(), now)).toBeNull();
        expect(judgeTynnMeta(200, meta({ current: '2027-03-01', versions: [{ date: '2026-12-31', sunset: '2027-06-01' }, { date: '2027-03-01', sunset: null }] }), now)).toBeNull();
    });

    it('says a NEWER Tynn no longer speaks this Genie, naming both dates, and the Genie it wants when this one is below it', () => {
        const why = judgeTynnMeta(200, meta({ current: '2027-03-01', versions: [{ date: '2027-03-01', sunset: null }], min_genie: '2.0.0-beta.80' }), now, '2.0.0-beta.67');
        expect(why).toMatch(/needs a matching Tynn/);
        expect(why).toMatch(/2026-12-31/);
        expect(why).toMatch(/2027-03-01/);
        expect(why).toMatch(/Update Genie/);
        expect(why).toMatch(/2\.0\.0-beta\.80/);
    });

    it('says an OLDER Tynn (no /api/meta at all, or only older dates) is older than this Genie', () => {
        expect(tynnMetaVerdict(404, { message: 'Not Found' }, now, null, true)?.reason).toMatch(/needs a matching Tynn.*older than this Genie/s);
        expect(judgeTynnMeta(200, meta({ current: '2026-06-01', versions: [{ date: '2026-06-01', sunset: null }] }), now)).toMatch(/older than this Genie/);
    });

    it('treats a date past its sunset as not spoken', () => {
        expect(judgeTynnMeta(200, meta({ versions: [{ date: '2026-12-31', sunset: '2027-06-01' }] }), Date.parse('2027-06-02T00:00:00Z'))).toMatch(/needs a matching Tynn/);
    });

    it("holds Genie to Tynn's min_genie when Genie knows its own version", () => {
        expect(judgeTynnMeta(200, meta({ min_genie: '2.0.0-beta.80' }), now, '2.0.0-beta.67')).toMatch(/needs Genie 2\.0\.0-beta\.80 or newer.*2\.0\.0-beta\.67.*Update Genie/s);
        expect(judgeTynnMeta(200, meta({ min_genie: '2.0.0-beta.66' }), now, '2.0.0-beta.67')).toBeNull();
        expect(judgeTynnMeta(200, meta({ min_genie: '2.0.0-beta.66' }), now, '2.0.0-beta.66')).toBeNull();
        expect(judgeTynnMeta(200, meta({ min_genie: '2.0.0-beta.66' }), now, '2.0.0')).toBeNull();
    });

    it('orders Genie versions as releases do (beta.9 < beta.10 < the release)', () => {
        expect(compareGenieVersions('2.0.0-beta.9', '2.0.0-beta.10')).toBeLessThan(0);
        expect(compareGenieVersions('2.0.0-beta.67', '2.0.0-beta.66')).toBeGreaterThan(0);
        expect(compareGenieVersions('2.0.0', '2.0.0-beta.99')).toBeGreaterThan(0);
        expect(compareGenieVersions('2.1.0-beta.1', '2.0.0')).toBeGreaterThan(0);
        expect(compareGenieVersions('2.0.0-beta.66', '2.0.0-beta.66')).toBe(0);
        expect(compareGenieVersions('not a version', '2.0.0')).toBeNull();
    });

    it('never guesses from an answer that is not a meta body', () => {
        // It says neither side is too old: the version is not known, and the status it got is said (Tynn #1313).
        for (const body of [null, 'a page', { versions: 'x' }, { versions: [] }, { versions: [{ date: 'soon' }] }]) {
            const v = tynnMetaVerdict(200, body, now, '2.0.0-beta.67', true);
            expect(v?.kind).toBe('unchecked-200');
            expect(v?.reason).toMatch(/Genie could not check Tynn’s version.*\b200\b/);
            expect(v?.reason).not.toMatch(/older|newer|Update Genie/);
        }
        expect(tynnMetaVerdict(403, { versions: [{ date: '2020-01-01' }] }, now, null, true)?.kind).toBe('unchecked-403');
        expect(judgeTynnMeta(500, null, now)).toBeNull(); // a fault is not a verdict: Tynn is asked again later
    });
});

describe('the mismatch says who must update, and quotes min_genie only when this Genie is below it (review 2026-12-13)', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    const newer = (min: string) => ({ current: '2027-03-01', versions: [{ date: '2027-03-01', sunset: null }], min_genie: min });

    it('a newer Tynn, and this Genie already meets min_genie: no min_genie, it says the Tynn is newer and to update', () => {
        const v = tynnMetaVerdict(200, newer('2.0.0-beta.66'), now, '2.0.0-beta.67');
        expect(v?.kind).toBe('update-genie');
        expect(v?.reason).not.toMatch(/beta\.66/);
        expect(v?.reason).toMatch(/This Tynn is newer than this Genie/);
        expect(v?.reason).toMatch(/2027-03-01/);
        expect(v?.reason).toMatch(/Update Genie/);
        expect(judgeTynnMeta(200, newer('2.0.0-beta.66'), now, '2.0.0-beta.67')).toBe(v?.reason);
    });

    it('a newer Tynn and a Genie below min_genie: both versions are named', () => {
        const v = tynnMetaVerdict(200, newer('2.0.0-beta.66'), now, '2.0.0-beta.60');
        expect(v?.kind).toBe('update-genie');
        expect(v?.reason).toMatch(/needs Genie 2\.0\.0-beta\.66 or newer, and this is Genie 2\.0\.0-beta\.60/);
    });

    it('a newer Tynn when this Genie does not know its own version: min_genie is not quoted', () => {
        const v = tynnMetaVerdict(200, newer('2.0.0-beta.66'), now);
        expect(v?.kind).toBe('update-genie');
        expect(v?.reason).not.toMatch(/beta\.66/);
    });

    it('an older Tynn (or one before the dated API) is Tynn\'s to update, not Genie\'s', () => {
        // A 404 alone is any address without that route: it is Tynn's when Tynn has just confirmed the person, and in Tynn's own form.
        expect(tynnMetaVerdict(404, { message: 'Not Found' }, now, null, true)?.kind).toBe('update-tynn');
        expect(tynnMetaVerdict(404, { message: 'Not Found' }, now)?.kind).toBe('unchecked-404');
        expect(tynnMetaVerdict(404, null, now, null, true)?.kind).toBe('unchecked-404');
        const v = tynnMetaVerdict(200, { current: '2026-06-01', versions: [{ date: '2026-06-01', sunset: null }] }, now, '2.0.0-beta.67');
        expect(v?.kind).toBe('update-tynn');
        expect(v?.reason).not.toMatch(/Update Genie/);
    });

    it('the same date and a Genie below min_genie is Genie\'s to update', () => {
        expect(tynnMetaVerdict(200, { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.80' }, now, '2.0.0-beta.67')?.kind).toBe('update-genie');
    });
});

describe('reading a refusal of the dated contract', () => {
    it('426 update_genie: Tynn\'s words, then what to do', () => {
        const r = tynnApiRefusal(426, { code: 'update_genie', message: 'This Genie is older than Tynn. Update Genie to keep using Tynn. Scripts: send a Tynn-Version header.', min_genie: '2.0.0-beta.66' });
        expect(r?.kind).toBe('update-genie');
        expect(r?.reason).toMatch(/This Genie is older than Tynn/);
        expect(r?.reason).toMatch(/2\.0\.0-beta\.66/);
    });

    it('400 code:version: names the dates Tynn speaks', () => {
        const r = tynnApiRefusal(400, { code: 'version', supported: ['2027-03-01'] });
        expect(r?.kind).toBe('update-genie'); // Tynn speaks a newer date: this Genie is the one to update
        expect(tynnApiRefusal(400, { code: 'version', supported: ['2026-06-01'] })?.kind).toBe('update-tynn');
        expect(r?.reason).toMatch(/needs a matching Tynn/);
        expect(r?.reason).toMatch(/2027-03-01/);
    });

    it('410 removed: names the call that replaced it, and is never re-sent there', () => {
        const r = tynnApiRefusal(410, { refused: true, code: 'removed', message: 'Removed.', use: { method: 'POST', path: '/api/v1/projects/p1/slices/s1/run' }, guide: 'x' });
        expect(r?.kind).toBe('removed');
        expect(r?.reason).toMatch(/POST \/api\/v1\/projects\/p1\/slices\/s1\/run/);
        expect(r?.reason).toMatch(/Update Genie/);
    });

    it('anything else is not a contract refusal', () => {
        expect(tynnApiRefusal(400, { message: 'Bad' })).toBeNull();
        expect(tynnApiRefusal(422, { errors: {} })).toBeNull();
        expect(tynnApiRefusal(410, null)).toBeNull();
    });

    it("the Tynn tab's board client shows it in those words", async () => {
        const res = (status: number, body: unknown) => ({ status, json: async () => body });
        const removed = await boardRefusal(res(410, { refused: true, code: 'removed', message: 'Removed.', use: { method: 'GET', path: '/api/v1/projects/p1/board?repo=all' } }));
        expect(removed).toMatchObject({ ok: false, state: 'error' });
        expect(removed.reason).toMatch(/GET \/api\/v1\/projects\/p1\/board\?repo=all/);
        const update = await boardRefusal(res(426, { code: 'update_genie', message: 'This Genie is older than Tynn.', min_genie: '2.0.0-beta.66' }));
        expect(update.reason).toMatch(/This Genie is older than Tynn/);
    });
});

describe('the release-tag gate asks the release', () => {
    it('reads GET …/releases/{id}/decision', () => {
        expect(releaseDecisionPath('p 1', 'r/1', 'abc')).toBe('/api/v1/projects/p%201/releases/r%2F1/decision?commit=abc');
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// TynnAccount against a Tynn that behaves as release/pm-cutover does (C-4).

const HOST = 'https://tynn.example';
const CODE = 'aB3'.repeat(21) + 'x';
const USER = { id: '7', name: 'Ada', email: 'ada@example.com' };

function cutoverTynn(opts: { meta?: { status: number; body: unknown }; genieVersion?: string } = {}) {
    const jar = new Map<string, string>();
    const calls: Array<{ method: string; path: string; headers: Record<string, string>; credentials: string }> = [];
    let sessionLive = false;
    const state = { meta: opts.meta ?? { status: 200, body: { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' } } };
    const ports: TynnAccountPorts = {
        ...fakeTynnStorage(),
        credentials: plainCredentialStore,
        host: () => HOST,
        cookies: {
            set: async (_h, name, value) => { jar.set(name, value); },
            get: async (_h, name) => jar.get(name) ?? null,
            clear: async () => { jar.clear(); },
        },
        now: () => Date.parse('2026-12-02T00:00:00Z'),
        ...(opts.genieVersion ? { genieVersion: opts.genieVersion } : {}),
        fetch: async (url, init) => {
            const path = url.slice(HOST.length);
            calls.push({ method: init.method, path, headers: init.headers, credentials: init.credentials });
            const answer = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
            if (path === '/api/meta') return typeof state.meta.body === 'string' ? { ok: state.meta.status < 300, status: state.meta.status, text: async () => String(state.meta.body) } : answer(state.meta.status, state.meta.body);
            if (init.headers['Tynn-Version'] === undefined) return answer(426, { code: 'update_genie', message: 'This Genie is older than Tynn. Update Genie to keep using Tynn. Scripts: send a Tynn-Version header.', min_genie: '2.0.0-beta.66' });
            if (init.headers['Tynn-Version'] !== '2026-12-31') return answer(400, { code: 'version', supported: ['2026-12-31'] });
            const bearer = init.headers.Authorization === `Bearer ${PAIRING_TOKEN}` && sessionLive;
            if (path === '/api/v1/me') {
                if (init.credentials === 'include' && !sessionLive && jar.get('genie_token') === CODE) {
                    sessionLive = true;
                    return answer(200, { ...USER, pairing_token: PAIRING_TOKEN, pairing_scopes: PAIRING_SCOPES });
                }
                return bearer ? answer(200, USER) : answer(404, { message: 'Not Found' });
            }
            if (!bearer) return answer(404, { message: 'Not Found' });
            if (path === '/api/v1/projects') return answer(200, { data: [{ id: '42', name: 'Tynn.ai' }] });
            return answer(404, { message: 'Not Found' });
        },
    };
    return { ports, calls, state };
}

describe('TynnAccount speaks the dated contract', () => {
    it('sends Tynn-Version on every request, the sign-in exchange included, and works against the cutover', async () => {
        const t = cutoverTynn();
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        expect(await account.signIn(CODE)).toMatchObject({ ok: true });
        expect(await account.projects()).toEqual([{ id: '42', name: 'Tynn.ai' }]);
        const tynnCalls = t.calls.filter((c) => c.path.startsWith('/api/v1/'));
        expect(tynnCalls.length).toBeGreaterThanOrEqual(2);
        for (const c of tynnCalls) expect(c.headers['Tynn-Version']).toBe('2026-12-31');
        expect(account.mismatch()).toBeNull();
    });

    it('reads /api/meta once Tynn has confirmed who is signed in: no credential, no cookies', async () => {
        const t = cutoverTynn();
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        await account.signIn(CODE);
        const meta = t.calls.filter((c) => c.path === '/api/meta');
        expect(meta.length).toBeGreaterThanOrEqual(1);
        for (const c of meta) {
            expect(c.method).toBe('GET');
            expect(c.headers.Authorization).toBeUndefined();
            expect(c.credentials).toBe('omit');
        }
    });

    it('a Tynn that does not speak its date: the verdict says so, and no Tynn call is made in the dark', async () => {
        const t = cutoverTynn({ meta: { status: 200, body: { current: '2027-03-01', versions: [{ date: '2027-03-01', sunset: null }], min_genie: '2.0.0-beta.80' } } });
        const account = await TynnAccount.open(t.ports);
        let changed = 0;
        account.onChange(() => { changed += 1; });
        await account.startSignIn();
        await account.signIn(CODE);
        expect(account.mismatch()).toMatch(/needs a matching Tynn/);
        expect(changed).toBeGreaterThan(0);
        const before = t.calls.length;
        const thrown = await account.request('/api/v1/projects', { method: 'GET' }).then(() => null, (e: unknown) => e);
        expect(thrown).toBeInstanceOf(TynnVersionMismatch);
        expect((thrown as TynnVersionMismatch).kind).toBe('update-genie');
        expect((thrown as Error).message).toMatch(/needs a matching Tynn/);
        expect(account.mismatchKind()).toBe('update-genie');
        expect(t.calls.length).toBe(before);
    });

    it('a Tynn with no /api/meta (older than the cutover) is named older, not "sign in again"', async () => {
        const t = cutoverTynn({ meta: { status: 404, body: { message: 'Not Found' } } });
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        await account.signIn(CODE);
        expect(account.status().signedIn).toBe(true);
        expect(account.mismatch()).toMatch(/older than this Genie/);
        expect(account.mismatchKind()).toBe('update-tynn');
    });

    it.each([
        ['a 403 with a page from a proxy', 403], ['a 200 with a page', 200], ['a 404 with a page, from an address without that route', 404],
    ])('%s: the version could not be checked, with that status, and neither side is called too old', async (_name, status) => {
        const t = cutoverTynn({ meta: { status, body: '<html><body>Access by the proxy</body></html>' } });
        let at = Date.parse('2026-12-02T00:00:00Z');
        const account = await TynnAccount.open({ ...t.ports, now: () => at });
        await account.startSignIn();
        await account.signIn(CODE);
        expect(account.status().signedIn).toBe(true);
        expect(account.mismatchKind()).toBe(`unchecked-${status}`);
        expect(account.mismatch()).toMatch(new RegExp(`Genie could not check Tynn’s version.*${status}`));
        expect(account.mismatch()).not.toMatch(/older|newer|Update Genie|needs a matching/);
        // Asked again soon, not in minutes: "Check again" is on the screen.
        t.state.meta = { status: 200, body: { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }] } };
        at += 20_000;
        expect(await account.projects()).toHaveLength(1);
        expect(account.mismatch()).toBeNull();
    });

    it("a Genie older than Tynn's min_genie is told to update, even when the date matches", async () => {
        const t = cutoverTynn({ genieVersion: '2.0.0-beta.60' });
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        await account.signIn(CODE);
        expect(account.mismatch()).toMatch(/needs Genie 2\.0\.0-beta\.66 or newer.*Update Genie/s);
    });

    it('the host gives the account the Genie version it runs as (read where it runs, never built in: Tynn #1318)', async () => {
        const { hostTynnPorts } = await import('../src/main/host-tynn-account.js');
        const ports = (genieVersion: string | null) => hostTynnPorts({ file: 'x', host: () => HOST, genieVersion, secrets: fakeTynnStorage().secrets, fetch: async () => { throw new Error('no network in this test'); } });
        expect(ports('2.0.0-beta.70').genieVersion).toBe('2.0.0-beta.70');
        expect(ports(null)).not.toHaveProperty('genieVersion');
        // The host's own: the package.json two folders above its bundle, in the folder it runs from.
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toContain("const hostGenieVersion = runningGenieVersion(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), build);");
        expect(host).toContain('genieVersion: hostGenieVersion,');
    });

    it('the verdict clears when Tynn speaks the date again', async () => {
        const t = cutoverTynn({ meta: { status: 404, body: {} } });
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        await account.signIn(CODE);
        expect(account.mismatch()).not.toBeNull();
        t.state.meta = { status: 200, body: { current: '2026-12-31', versions: [{ date: '2026-12-31', sunset: null }], min_genie: '2.0.0-beta.66' } };
        await account.recheck();
        expect(account.mismatch()).toBeNull();
        expect(await account.projects()).toHaveLength(1);
    });

    it('only /api/meta is allowed outside /api/v1/', async () => {
        const t = cutoverTynn();
        const account = await TynnAccount.open(t.ports);
        await account.startSignIn();
        await account.signIn(CODE);
        await expect(account.request('/api/meta/../v1/me', { method: 'GET' })).rejects.toThrow(/Invalid Tynn API/);
        await expect(account.request('/api/other', { method: 'GET' })).rejects.toThrow(/Invalid Tynn API/);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// Every other Genie-family caller of Tynn's /api/v1 sends it too (spec part 5 §3.1: no read window, no exemption for Genie).

const SRC = new URL('../src/', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, SRC), 'utf8');

describe('no Genie caller of Tynn forgets the header', () => {
    /** Files that build an `/api/v1/` URL for their OWN fetch (not TynnAccount.request), and the API they talk to. */
    const OWN_FETCH: Record<string, 'tynn' | 'not-tynn' | 'through-request'> = {
        'main/tynn-account.ts': 'tynn',
        'main/managed-machine.ts': 'tynn', // a cloud workstation asks as itself, with no account (Tynn #1567)
        'main/crash-report-host.ts': 'tynn',
        'main/tynn-network.ts': 'tynn',
        'main/host-contacts.ts': 'tynn', // signed with the workstation's key, nobody has to be signed in (Tynn #1555)
        'main/marketplace-client.ts': 'tynn',
        'main/marketplace-host.ts': 'tynn',
        'main/publish-plugin.ts': 'tynn',
        'main/mailpit-reader.ts': 'not-tynn', // Mailpit's own /api/v1, a local mail catcher, not Tynn
        // Its `fetch` is the board follower's port (catch-up since a cursor), answered through TynnAccount.request; the
        // /api/v1 paths it builds are handed to request() too. It does no HTTP of its own.
        'core/tynn-board.ts': 'through-request',
    };

    it('each of them uses the header helper', () => {
        for (const [file, api] of Object.entries(OWN_FETCH)) {
            if (api === 'tynn') expect(read(file), file).toMatch(/withTynnVersion\(/);
        }
    });

    it('the list is complete: a new file that fetches an /api/v1 URL itself must be named here', async () => {
        const { readdirSync } = await import('node:fs');
        const found: string[] = [];
        for (const dir of ['main', 'core']) {
            for (const name of readdirSync(new URL(`${dir}/`, SRC))) {
                if (!/\.tsx?$/.test(name)) continue;
                const text = read(`${dir}/${name}`);
                if (/\bfetch\(|#fetch\(|\bupload\(/.test(text) && /\/api\/v1\//.test(text) && !/\.request\(/.test(text.replace(/\/\/.*$/gm, '').split('fetch(')[0] ?? '')) found.push(`${dir}/${name}`);
            }
        }
        for (const file of found) expect(Object.keys(OWN_FETCH), `${file} fetches an /api/v1 URL itself`).toContain(file);
    });
});
