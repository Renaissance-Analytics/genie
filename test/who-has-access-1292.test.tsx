// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ACCESS_METHODS, capabilityOf, inMemoryPair, RESTRICTED_CALL_CONTEXT, type CallContext } from '../src/core/remote-protocol.js';
import { navGroupsFor } from '../src/core/settings-nav.js';
import { dayWords, linkEnds, linkTitle, machineAccessOf, personWords, reachWords, tynnUrlOf, type AccessReading, type LinkWithAccess, type NewLinkAnswer, type PersonWithAccess, type WhoHasAccessApi } from '../src/core/who-has-access.js';
import { accessOwnAnswers, GONE, SIGNED_OUT, whoHasAccess } from '../src/main/who-has-access.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';

/**
 * WHO HAS ACCESS TO THIS MACHINE (Tynn #1292): one page in Settings, for the machine Genie runs on, with what Tynn says and nothing
 * else. Tynn's answers here have the shape of tynn.ai's ThisWorkstationController; the names are made up.
 */
const NOW = new Date(2026, 11, 25, 9).getTime();
const HOST = 'https://tynn.example', MANAGE = `${HOST}/workstations/ws_own?tab=access`;
const share = (over: object = {}) => ({ id: 'sh_1', grantee_name: 'Mara Lindqvist', grantee_email: 'mara@example.com', capability: 'control', all_workspaces: true, workspace_ids: [], created_at: new Date(2026, 8, 12, 12).toISOString(), ...over });
const invite = (over: object = {}) => ({ id: 'inv_9', email: 'ines@example.com', capability: 'readonly', all_workspaces: false, workspace_ids: ['shop'], created_at: new Date(2026, 9, 3, 12).toISOString(), claimed: false, ...over });
const link = (over: object = {}) => ({ id: 'ln_1', email: null, capability: 'readonly', all_workspaces: false, workspace_ids: ['desk'], expires_at: new Date(2026, 11, 31, 12).toISOString(), claimed: false, ...over });
const own = (over: object = {}, machine: object = {}) => ({ workstation: { id: 'ws_own', name: 'Studio PC', is_local: true, status: 'active', role: 'pilot', ...machine }, manage_url: MANAGE, shares: [share()], accepted_invites: [invite()], links: [link()], ...over });

type Said = { status: number; body?: unknown } | 'no-answer';
const OWN = '/api/v1/this-workstation', OLDER = '/api/v1/workstations/ws_own/share-links';
function host(answers: Record<string, Said>, over: { opens?: Promise<unknown>; signedIn?: boolean; registered?: boolean; becomes?: boolean; tooOld?: string; endSessions?: () => Promise<void> } = {}) {
    const asked: string[] = [], bodies: unknown[] = [], ended = vi.fn(over.endSessions ?? (async () => {}));
    let registered = over.registered ?? true;
    const register = vi.fn(async () => { if (over.becomes) registered = true; });
    let open = over.opens === undefined;
    const api = whoHasAccess({
        ready: async () => { await over.opens?.catch(() => {}); open = true; },
        account: () => (!open ? null : { host: () => HOST, signedIn: () => over.signedIn ?? true, tooOld: () => over.tooOld ?? null, request: async (path, init) => {
            asked.push(`${init.method} ${path}`);
            if (init.body !== undefined) bodies.push(init.body);
            const said = answers[`${init.method} ${path}`] ?? { status: 404 };
            if (said === 'no-answer') throw new Error('the network is not there');
            return { ok: said.status < 300, status: said.status, json: async () => { if (said.body === undefined) throw new Error('not JSON'); return said.body; } };
        } }),
        workstation: () => (registered ? { registered: true, workstationId: 'ws_own' } : { registered: false, reason: 'its key could not be read' }),
        register, endSessions: ended, removed: async () => {}, addAgain: async () => ({ ok: true }), nowRestricted: () => {}, locked: async () => {},
    });
    return { api, asked, bodies, ended, register };
}

describe('what Tynn says, read', () => {
    it('people and links, each with what they reach and whether they only look', () => {
        const m = machineAccessOf(own({ shares: [share(), share({ id: 'sh_2', capability: 'something new' })] }))!;
        expect(m).toMatchObject({ name: 'Studio PC', cloud: false, held: null, role: 'pilot' });
        expect(m.people.map((p) => [p.id, p.by, p.name, p.email, p.onlyLooks, p.whole, p.workspaceIds])).toEqual([
            ['sh_1', 'share', 'Mara Lindqvist', 'mara@example.com', false, true, []],
            // What Genie does not know is never said to be less than it may be.
            ['sh_2', 'share', 'Mara Lindqvist', 'mara@example.com', false, true, []],
            ['inv_9', 'invite', null, 'ines@example.com', true, false, ['shop']],
        ]);
        expect(m.links).toEqual([{ id: 'ln_1', onlyLooks: true, whole: false, workspaceIds: ['desk'], endsAt: link().expires_at, state: 'unopened', holder: null }]);
    });
    it('half an answer is no answer: nobody is never said for "not read"', () => {
        for (const raw of [null, 'a page', [], own({ shares: undefined }), own({ accepted_invites: null }), own({ links: 'x' }), own({ shares: [share(), { ...share(), id: undefined }] }), own({ links: [null] }), { ...own(), workstation: null }, own({}, { name: '' })]) expect(machineAccessOf(raw)).toBeNull();
    });
    it('the line under a person says only what Tynn knows', () => {
        const [mara, ines] = machineAccessOf(own())!.people as [PersonWithAccess, PersonWithAccess];
        expect(personWords(mara, NOW)).toBe('mara@example.com, since 12 Sep');
        expect(personWords(ines, NOW)).toBe('invited by email, since 3 Oct');
        expect(personWords({ ...mara, since: null }, NOW)).toBe('mara@example.com');
        expect(dayWords(new Date(2025, 0, 2, 12).toISOString(), NOW)).toBe('2 Jan 2025');
        expect(dayWords('soon', NOW)).toBeNull();
    });
    it.each([
        ['an older Tynn, not opened', {}, 'Not opened yet'],
        ['an older Tynn, opened: by whom it does not say', { claimed: true }, 'In use'],
        ['not opened', { state: 'unclaimed', claimed_by: null }, 'Not opened yet'],
        ['opened, not in use now', { state: 'claimed', claimed: true, claimed_by: { id: 'u', name: 'Rosa Quill', email: 'rosa@example.com' } }, 'Opened by Rosa Quill'],
        ['in use', { state: 'connected', claimed: true, claimed_by: { id: 'u', name: 'Rosa Quill', email: 'rosa@example.com' } }, 'In use by Rosa Quill'],
        ['in use by one with no name', { state: 'connected', claimed: true, claimed_by: { id: 'u', name: '', email: 'rosa@example.com' } }, 'In use by rosa@example.com'],
        ['a state not known here, held by somebody', { state: 'resting', claimed_by: { id: 'u', name: 'Rosa Quill', email: null } }, 'Opened by Rosa Quill'],
        ['in use, by whom is not said', { state: 'connected', claimed_by: null }, 'In use'],
    ])('a link: %s', (_name, over, words) => {
        const l = machineAccessOf(own({ links: [link(over)] }))!.links[0]!;
        expect([linkTitle(l), linkEnds(l, NOW)]).toEqual([words, 'ends 31 Dec']);
        expect(linkEnds({ ...l, endsAt: null }, NOW)).toBe('until you end it');
    });
    it.each(['ended', 'expired', 'cancelled'])('a link that is %s is nobody\'s access', (state) => { expect(machineAccessOf(own({ links: [link({ state })] }))!.links).toEqual([]); });
    it('what is reached, by the names here', () => {
        const nameOf = (id: string) => ({ shop: 'Shop front', desk: 'Booking desk' })[id] ?? null, of = (...workspaceIds: string[]) => reachWords({ whole: false, workspaceIds }, nameOf);
        expect([reachWords({ whole: true, workspaceIds: ['shop'] }, nameOf), of('shop'), of('shop', 'desk'), of('x'), of('shop', 'x', 'y'), of()]).toEqual(['Whole machine', 'Shop front', 'Shop front, Booking desk', 'A workspace not on this machine', 'Shop front, 2 workspaces not on this machine', 'Nothing']);
    });
    it('only Tynn\'s own address is opened', () => {
        expect(tynnUrlOf(MANAGE, HOST)).toBe(MANAGE);
        for (const bad of ['https://elsewhere.example/workstations/ws_own', 'javascript:alert(1)', 'x', null, 7]) expect(tynnUrlOf(bad, HOST)).toBe(`${HOST}/workstations`);
    });
});

describe('genie-host asks Tynn', () => {
    const read = async (answers: Record<string, Said>, over: Parameters<typeof host>[1] = {}) => { const h = host(answers, over); return { ...h, got: await h.api.read() }; };
    it('of the machine it is paired as: no machine is named', async () => {
        const { got, asked } = await read({ [`GET ${OWN}`]: { status: 200, body: own() } });
        expect(got).toMatchObject({ state: 'read', tynnUrl: MANAGE, machine: { name: 'Studio PC' } });
        expect(asked).toEqual([`GET ${OWN}`]);
    });
    it('a Tynn without these calls: its share links, from the call it has', async () => {
        const { got, asked } = await read({ [`GET ${OLDER}`]: { status: 200, body: { links: [link()] } } });
        expect(got).toMatchObject({ state: 'links-only', tynnUrl: `${HOST}/workstations`, links: [{ id: 'ln_1' }] });
        expect(asked).toEqual([`GET ${OWN}`, `GET ${OLDER}`]);
    });
    it('both refuse: Tynn does not show this machine, which is not "signed out"', async () => { expect((await read({})).got).toEqual({ state: 'not-shown', tynnUrl: `${HOST}/workstations` }); });
    it('signed out, by what is known here or by its answer', async () => {
        const here = await read({}, { signedIn: false });
        expect([here.got, here.asked]).toEqual([{ state: 'signed-out' }, []]);
        for (const status of [401, 419]) expect((await read({ [`GET ${OWN}`]: { status } })).got).toEqual({ state: 'signed-out' });
    });
    it('while the account is still opening it is waited for, not said to be signed out', async () => {
        let opened!: () => void;
        const h = host({ [`GET ${OWN}`]: { status: 200, body: own() } }, { opens: new Promise<void>((r) => { opened = r; }) }), asked = h.api.read();
        opened();
        expect(await asked).toMatchObject({ state: 'read' });
        expect((await read({ [`GET ${OWN}`]: { status: 200, body: own() } }, { opens: Promise.reject(new Error('no keychain')) })).got).toMatchObject({ state: 'read' });
    });
    it('not on Tynn yet: it is added now, and why not is said', async () => {
        const not = await read({}, { registered: false });
        expect([not.got, not.asked, not.register.mock.calls.length]).toEqual([{ state: 'not-registered', why: 'its key could not be read' }, [], 1]);
        expect((await read({ [`GET ${OWN}`]: { status: 200, body: own() } }, { registered: false, becomes: true })).got).toMatchObject({ state: 'read' });
    });
    it.each<[string, Record<string, Said>, string]>([
        ['no answer', { [`GET ${OWN}`]: 'no-answer' }, 'the network is not there'],
        ['Tynn is down', { [`GET ${OWN}`]: { status: 503 } }, 'Tynn answered 503'],
        ['its own words', { [`GET ${OWN}`]: { status: 429, body: { message: 'Too many requests.' } } }, 'Too many requests.'],
        ['a page instead of an answer', { [`GET ${OWN}`]: { status: 200 } }, 'Tynn’s answer could not be read'],
        ['half an answer', { [`GET ${OWN}`]: { status: 200, body: own({ shares: undefined }) } }, 'Tynn’s answer could not be read'],
        ['the older call is down', { [`GET ${OLDER}`]: { status: 500 } }, 'Tynn answered 500'],
        ['the older call says nothing', { [`GET ${OLDER}`]: { status: 200, body: {} } }, 'Tynn answered 200'],
    ])('%s: offline, never "nobody"', async (_name, answers, why) => { expect((await read(answers)).got).toEqual({ state: 'offline', why }); });
    it('too old for Tynn is said as that', async () => { expect((await read({}, { signedIn: false, tooOld: 'Update Genie to use Tynn.' })).got).toEqual({ state: 'offline', why: 'Update Genie to use Tynn.', tooOld: true }); });
});

describe('genie-host changes it at Tynn', () => {
    it.each<[string, (api: WhoHasAccessApi) => Promise<unknown>, string]>([
        ['a share', (a) => a.takeAway({ id: 'sh_1', by: 'share' }), `DELETE ${OWN}/shares/sh_1`],
        ['an old invite', (a) => a.takeAway({ id: 'inv_9', by: 'invite' }), `DELETE ${OWN}/accepted-invites/inv_9`],
        ['a link', (a) => a.endLink('ln_1'), `DELETE ${OWN}/share-links/ln_1`],
    ])('%s: gone at Tynn, then every connection is asked about at once', async (_name, act, call) => {
        const h = host({ [call]: { status: 200, body: { ok: true } } });
        expect(await act(h.api)).toEqual({ ok: true });
        expect([h.asked, h.ended.mock.calls.length]).toEqual([[call], 1]);
        const refused = host({ [call]: { status: 500, body: { message: 'Not now.' } } });
        expect(await act(refused.api)).toEqual({ ok: false, reason: 'Not now.' });
        expect(refused.ended).not.toHaveBeenCalled();
    });
    it('gone at Tynn stays done when the connections could not be looked at', async () => {
        const h = host({ [`DELETE ${OWN}/shares/sh_1`]: { status: 200, body: {} } }, { endSessions: async () => { throw new Error('no relay'); } });
        expect(await h.api.takeAway({ id: 'sh_1', by: 'share' })).toEqual({ ok: true });
    });
    it('one Tynn no longer has; and signed out', async () => {
        expect(await host({}).api.takeAway({ id: 'sh_1', by: 'share' })).toEqual({ ok: false, reason: GONE });
        expect(await host({}, { signedIn: false }).api.endLink('ln_1')).toEqual({ ok: false, reason: SIGNED_OUT });
    });
    it('a new link: what it opens, how much and for how long; its address comes back this once', async () => {
        const made = { status: 201, body: { link: { ...link(), url: `${HOST}/invites/accept/tok` } } };
        const h = host({ [`POST ${OWN}/share-links`]: made });
        expect(await h.api.newLink({ workspaceId: 'desk', capability: 'readonly', expiresInDays: 6 })).toMatchObject({ ok: true, url: `${HOST}/invites/accept/tok`, link: { id: 'ln_1', workspaceIds: ['desk'] } });
        await h.api.newLink({ workspaceId: null, capability: 'control', expiresInDays: 400 });
        expect(h.bodies).toEqual([{ workspace: 'desk', capability: 'readonly', expires_in_days: 6 }, { all_workspaces: true, capability: 'control', expires_in_days: 7 }]);
        expect(await host({ [`POST ${OWN}/share-links`]: { status: 409, body: { error: 'workstation_held', message: 'This machine is locked. Unlock it on tynn.ai first.' } } }).api.newLink({ workspaceId: null, capability: 'control', expiresInDays: 7 }))
            .toEqual({ ok: false, reason: 'This machine is locked. Unlock it on tynn.ai first.' });
    });
    it('a Tynn without these calls: the links by the call it has, a person not at all', async () => {
        const h = host({ [`POST ${OLDER}`]: { status: 201, body: { link: { ...link(), url: `${HOST}/i/t` } } }, [`DELETE ${OLDER}/ln_1`]: { status: 200, body: {} } });
        expect(await h.api.newLink({ workspaceId: 'desk', capability: 'readonly', expiresInDays: 7 })).toMatchObject({ ok: true });
        expect(await h.api.endLink('ln_1')).toEqual({ ok: true });
        await h.api.takeAway({ id: 'sh_1', by: 'share' });
        expect(h.asked.filter((a) => a.includes('ws_own'))).toEqual([`POST ${OLDER}`, `DELETE ${OLDER}/ln_1`]);
    });
});

describe('only this machine\'s own window', () => {
    const me: CallContext = { connectionId: 'c1', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'here' };
    const calls = () => { const api = { read: vi.fn(async () => ({ state: 'signed-out' as const })), newLink: vi.fn(async () => ({ ok: false as const, reason: 'x' })), endLink: vi.fn(async () => ({ ok: true as const })), takeAway: vi.fn(async () => ({ ok: true as const })), lock: vi.fn(async () => ({ ok: true as const })), letFewerIn: vi.fn(async () => ({ ok: true as const })), remove: vi.fn(async () => ({ ok: true as const })), addAgain: vi.fn(async () => ({ ok: true as const })) }; return { api, own: accessOwnAnswers(() => api) }; };
    it('every call is `local`: no other machine, phone or guest gets them, whatever control it has', () => { for (const m of ACCESS_METHODS) expect(capabilityOf(m), m).toBe('local'); });
    it('and genie-host refuses one from anywhere else itself', async () => {
        const { api, own: answers } = calls();
        for (const context of [undefined, RESTRICTED_CALL_CONTEXT, { ...me, origin: 'remote-window' as const }, { ...me, origin: 'device' as const }, { ...me, origin: 'relay' as const }])
            for (const m of ACCESS_METHODS) await expect(answers[m]!([{ id: 'sh_1', by: 'share' }], context), m).rejects.toThrow(/its own window/);
        expect(Object.values(api).every((f) => f.mock.calls.length === 0)).toBe(true);
        expect(await answers['access.read']!([], me)).toEqual({ state: 'signed-out' });
    });
    it('nothing is shared wider than was said', async () => {
        const { api, own: answers } = calls();
        for (const bad of [undefined, {}, { workspaceId: '' }, { workspaceId: 7 }]) expect(await answers['access.newLink']!([bad], me)).toMatchObject({ ok: false });
        expect(api.newLink).not.toHaveBeenCalled();
        await answers['access.newLink']!([{ workspaceId: 'shop' }], me);
        expect(api.newLink).toHaveBeenCalledWith({ workspaceId: 'shop', capability: 'readonly', expiresInDays: 7 });
        for (const bad of [[], [{}], [{ id: 'x' }], [{ id: '', by: 'share' }], [{ id: 'x', by: 'grant' }]]) expect(await answers['access.takeAway']!(bad, me)).toMatchObject({ ok: false });
        expect(api.takeAway).not.toHaveBeenCalled();
    });
    it('a client of another machine has no such calls at all; this window\'s own has', () => {
        const mine = connectRemote(inMemoryPair().client, { kind: 'local' }, 'own'), other = connectRemote(inMemoryPair().client, { kind: 'relay' }, 'other');
        expect([mine.bridge.access !== undefined, other.bridge.access]).toEqual([true, undefined]);
        mine.close(); other.close();
        // The window that shows another machine hands the page nothing.
        expect(readFileSync(join(__dirname, '..', 'src/renderer/App.tsx'), 'utf8')).toMatch(/access=\{remote\.state\?\.connected === true \? undefined : ownWindowBridge\(\)\?\.access\}/);
    });
    it('the menu has it only here', () => {
        const ids = (here: boolean) => navGroupsFor(here).find((g) => g.label === 'Network')!.items.map((i) => i.label);
        expect([ids(true), ids(false)]).toEqual([['Remote access', 'Who has access'], ['Remote access']]);
    });
});

describe('Settings', () => {
    const settings = (access: WhoHasAccessApi | undefined) => renderToStaticMarkup(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} } }} onAction={() => {}} onNavigate={() => {}} section="access" access={access} />);
    it('its page is there in this machine\'s own window; one that shows another machine lands on Remote access', () => {
        const mine = settings({ read: () => new Promise<AccessReading>(() => {}) } as unknown as WhoHasAccessApi);
        expect(mine).toMatch(/data-settings-nav="access"[^>]*aria-current="page"/);
        expect(mine).toContain('data-who-has-access="reading"');
        // Settings writes the page's name above it: once.
        expect(mine.match(/<h[1-6][^>]*>Who has access</g)).toHaveLength(1);
        const other = settings(undefined);
        expect(other).not.toMatch(/data-who-has-access|data-settings-nav="access"/);
        expect(other).toContain('data-settings-page="remote"');
    });
});

describe('the page', () => {
    let box: HTMLDivElement, root: Root;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.useRealTimers(); });
    const reading = (over: object = {}, machine: object = {}): AccessReading => ({ state: 'read', tynnUrl: MANAGE, machine: machineAccessOf(own(over, machine))! });
    const words = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
    const q = <T extends HTMLElement = HTMLButtonElement>(s: string) => document.body.querySelector(s) as T | null;
    const press = (s: string) => act(async () => { q(s)!.click(); });
    const signIn = vi.fn();
    async function page(reads: AccessReading | (() => Promise<AccessReading>), over: Partial<WhoHasAccessApi> = {}, signedInAs: string | null = 'me@example.com') {
        const api: { [K in keyof WhoHasAccessApi]: Mock<WhoHasAccessApi[K]> } = { read: vi.fn(typeof reads === 'function' ? reads : async () => reads), newLink: vi.fn(async (): Promise<NewLinkAnswer> => ({ ok: false, reason: 'x' })), endLink: vi.fn(async () => ({ ok: true as const })), takeAway: vi.fn(async () => ({ ok: true as const })), lock: vi.fn(async () => ({ ok: true as const })), letFewerIn: vi.fn(async () => ({ ok: true as const })), remove: vi.fn(async () => ({ ok: true as const })), addAgain: vi.fn(async () => ({ ok: true as const })), ...(over as object) };
        const draw = (as: string | null) => act(async () => { root.render(<WhoHasAccess api={api} signedInAs={as} onSignIn={signIn} now={() => NOW} workspaces={[{ id: 'shop', name: 'Shop front' }, { id: 'desk', name: 'Booking desk' }]} />); });
        await draw(signedInAs);
        return { api, draw };
    }
    it('people and links together, with one line about the other machines', async () => {
        await page(reading());
        expect([...document.querySelectorAll('[data-access-row]')].map((r) => (r.textContent ?? ''))).toEqual([
            expect.stringMatching(/Mara Lindqvist.*mara@example\.com, since 12 Sep.*Whole machine.*Full control.*Take away/),
            expect.stringMatching(/ines@example\.com.*invited by email, since 3 Oct.*Shop front.*Only looks.*Take away/),
            expect.stringMatching(/Not opened yet.*ends 31 Dec.*Booking desk.*Only looks.*End link/),
        ]);
        expect(words()).toMatch(/To Studio PC, the machine this Genie runs on/);
        expect(q<HTMLAnchorElement>('[data-access-others] a')?.href).toBe(`${HOST}/workstations`);
        expect(words()).not.toMatch(/invite somebody|send an invite/i);
    });
    it('taking access away: one confirmation, working at once, what became of it, and the list as Tynn has it now', async () => {
        let left = [share(), share({ id: 'sh_2', grantee_name: 'Tobias Renner' })], answer!: (a: { ok: true }) => void;
        const { api } = await page(async () => reading({ shares: left, accepted_invites: [] }), { takeAway: vi.fn(() => new Promise<{ ok: true }>((r) => { answer = r; })) });
        await press('[data-access-id="sh_2"] [data-action="take-away"]');
        expect(api.takeAway).not.toHaveBeenCalled();
        expect(q('[data-access-confirm]')?.textContent).toMatch(/Tobias Renner is cut off at once, and can no longer open Studio PC/);
        await press('[data-access-confirm] [data-action="access-confirm"]');
        expect([q('[data-action="access-confirm"]')!.getAttribute('aria-busy'), q('[data-action="access-confirm"]')!.disabled]).toEqual(['true', true]);
        left = [share()];
        await act(async () => { answer({ ok: true }); });
        expect(api.takeAway.mock.calls).toEqual([[{ id: 'sh_2', by: 'share' }]]);
        expect(q('[data-access-id="sh_2"]')).toBeNull();
        expect(words()).toMatch(/Tobias Renner can no longer open Studio PC/);
    });
    it('Keep changes nothing; a refusal is said at the button', async () => {
        const { api } = await page(reading(), { endLink: vi.fn(async () => ({ ok: false as const, reason: 'Tynn could not be reached (offline)' })) });
        await press('[data-action="end-link"]'); await press('[data-action="access-keep"]');
        expect([q('[data-access-confirm]'), api.endLink.mock.calls.length]).toEqual([null, 0]);
        await press('[data-action="end-link"]'); await press('[data-action="access-confirm"]');
        expect(document.querySelector('[data-action-refused="access.end-link"]')?.textContent).toContain('Tynn could not be reached (offline)');
        expect(q('[data-access-id="ln_1"]')).not.toBeNull();
    });
    it('a new link is made here with the same form, shown once, and then in the list', async () => {
        vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); // the sentence leaves this year out
        const made: NewLinkAnswer = { ok: true, url: `${HOST}/invites/accept/tok`, link: machineAccessOf(own())!.links[0] as LinkWithAccess };
        const { api } = await page(reading(), { newLink: vi.fn(async () => made) });
        await press('[data-action="new-share-link"]');
        expect(q('[data-new-share-link] [data-share-reach]')).not.toBeNull();
        await press('[data-action="mint-share-link"]');
        // The first workspace, never the whole machine unless it is chosen.
        expect(api.newLink.mock.calls).toEqual([[{ workspaceId: 'shop', capability: 'control', expiresInDays: 7 }]]);
        expect(words()).toMatch(/Your share link/);
        expect(q('[data-share-minted]')?.textContent).toMatch(/invites\/accept\/tok.*Opens Booking desk on Studio PC, only to look\. It ends on 31 Dec\..*Copy it now: it is shown this once\./);
        expect(api.read).toHaveBeenCalledTimes(2);
        await press('[data-action="share-link-done"]');
        expect(words()).not.toContain('invites/accept/tok');
    });
    it('a link made without its address: the refusal stays at the button, though the list has the link now', async () => {
        let there: object[] = [];
        await page(async () => reading({ links: there }), { newLink: vi.fn(async () => { there = [link()]; return { ok: false as const, reason: 'Tynn answered without the link.' }; }) });
        await press('[data-action="new-share-link"]');
        await press('[data-action="mint-share-link"]');
        expect(q('[data-access-row="link"]')).not.toBeNull();
        expect(document.querySelector('[data-action-refused="access.new-link"]')?.textContent).toContain('Tynn answered without the link.');
    });
    it.each([['locked', /Studio PC is locked/, /Unlock on tynn\.example/], ['suspended', /Studio PC is suspended/, /See tynn\.example/]] as const)('%s: no way in is made, and access can still be taken away', async (status, said, button) => {
        await page(reading({}, { status }));
        expect(words()).toMatch(said);
        expect(words()).toMatch(button);
        expect([q('[data-action="new-share-link"]')!.disabled, q('[data-action="take-away"]')!.disabled, q('[data-action="end-link"]')!.disabled]).toEqual([true, false, false]);
        expect((q<HTMLAnchorElement>('[data-action="access-unlock"]'))?.getAttribute('href')).toBe(MANAGE);
    });
    it('Tynn not reached: what was read stays, with when that was, and nothing can be pressed', async () => {
        let now: AccessReading = reading();
        const { draw, api } = await page(async () => now, {}, null);
        now = { state: 'offline', why: 'the network is not there' };
        await draw('me@example.com');
        expect(words()).toMatch(/Tynn could not be reached.*the network is not there\. This is what it said at/);
        expect(words()).toContain('Mara Lindqvist');
        for (const b of ['new-share-link', 'take-away', 'end-link']) expect(q(`[data-action="${b}"]`)!.disabled, b).toBe(true);
        now = reading({ shares: [] });
        await press('[data-action="access-try-again"]');
        expect([api.read.mock.calls.length, words().includes('Mara Lindqvist'), q('[data-action="take-away"]')!.disabled]).toEqual([3, false, false]);
    });
    it('another person signed in: the first one\'s list is gone at once', async () => {
        let slow: AccessReading | null = reading();
        const { draw } = await page(() => (slow ? Promise.resolve(slow) : new Promise<AccessReading>(() => {})));
        slow = null;
        await draw('other@example.com');
        expect(words()).not.toContain('Mara Lindqvist');
    });
    it.each<[string, AccessReading, RegExp, string | null]>([
        ['signed out', { state: 'signed-out' }, /You are signed out of Tynn.*Sign in to see it/, 'access-sign-in'],
        ['not on Tynn', { state: 'not-registered', why: 'its key could not be read' }, /not on Tynn yet.*its key could not be read\./, 'access-try-again'],
        ['not shown', { state: 'not-shown', tynnUrl: `${HOST}/workstations` }, /Tynn does not show this machine to this Genie.*It may have been removed there/, 'access-try-again'],
        ['an older Tynn', { state: 'links-only', tynnUrl: `${HOST}/workstations`, links: machineAccessOf(own())!.links }, /tynn\.example cannot show everybody with access here yet.*Not opened yet/, null],
    ])('%s: said plainly, never as an empty list', async (_name, now, said, action) => {
        await page(now);
        expect(words()).toMatch(said);
        expect(words()).not.toMatch(/Nobody but you/);
        if (action) expect(q(`[data-action="${action}"]`)).not.toBeNull();
        if (action === 'access-sign-in') { await press('[data-action="access-sign-in"]'); expect(signIn).toHaveBeenCalled(); }
    });
});
