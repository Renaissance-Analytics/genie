// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { TynnTooOldError } from '../src/core/tynn-too-old.js';
import { machineAccessOf, type AccessAnswer, type AccessReading, type WhoHasAccessApi } from '../src/core/who-has-access.js';
import { whoHasAccess } from '../src/main/who-has-access.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/**
 * LOCK THIS MACHINE, TAKE IT OFF TYNN (Tynn #1293), on the page that says who has access to it. Nothing here
 * unlocks it or lets anybody in: that is tynn.ai's. A cloud machine is always reached from somewhere else, so it is never locked from here (the
 * owner). Tynn's answers have the shape of its ThisWorkstationController; the names are made up.
 */
const HOST = 'https://tynn.example', MANAGE = `${HOST}/workstations/ws_own?tab=access`, OWN = '/api/v1/this-workstation';
const GONE = { error: 'workstation_removed', message: 'This machine was removed from Tynn.' };
const person = { id: 'sh_1', grantee_name: 'Mara Lindqvist', grantee_email: 'mara@example.com', capability: 'control', all_workspaces: true, workspace_ids: [], created_at: null };
const link = { id: 'ln_1', capability: 'readonly', all_workspaces: false, workspace_ids: ['desk'], expires_at: null, claimed: false };
const own = (machine: object = {}, over: object = {}) => ({ workstation: { id: 'ws_own', name: 'Studio PC', is_local: true, status: 'active', ...machine }, manage_url: MANAGE, shares: [person], accepted_invites: [], links: [link], ...over });
type Said = { status: number; body?: unknown } | 'no-answer' | Error;

function host(answers: Record<string, Said | Said[]>, over: { removed?: boolean } = {}) {
    const asked: string[] = [], bodies: unknown[] = [], order: string[] = [], lines: string[] = [];
    let off = over.removed ?? false;
    const api = whoHasAccess({
        ready: async () => {}, register: async () => {}, log: (line) => { lines.push(line); },
        account: () => ({ host: () => HOST, signedIn: () => true, tooOld: () => null, request: async (path, init) => {
            asked.push(`${init.method} ${path}`); order.push(`${init.method} ${path}`);
            if (init.body !== undefined) bodies.push(init.body);
            const all = answers[`${init.method} ${path}`], said = (Array.isArray(all) ? all.shift() : all) ?? { status: 404 };
            if (said === 'no-answer') throw new Error('the network is not there');
            if (said instanceof Error) throw said;
            return { ok: said.status < 300, status: said.status, json: async () => { if (said.body === undefined) throw new Error('not JSON'); return said.body; } };
        } }),
        workstation: () => (off ? { registered: false, removed: true, reason: 'removed' } : { registered: true, workstationId: 'ws_own' }),
        endSessions: async () => { order.push('sessions'); }, notLetIn: () => {}, locked: async (id) => { order.push(`locked ${id}`); }, removed: async (id) => { order.push(`removed ${id}`); off = true; }, addAgain: async () => { order.push('add'); off = false; return { ok: true }; }, openSignIn: async () => ({ ok: true }), cancelAddAgain: () => {}, addingAgain: () => ({}),
    });
    return { api, asked, bodies, order, lines };
}
const HERE = { [`GET ${OWN}`]: { status: 200, body: own() } }, CLOUD = { [`GET ${OWN}`]: { status: 200, body: own({ is_local: false }) } }, DONE = { status: 200, body: {} };

describe('genie-host locks this machine', () => {
    it('at Tynn, by its pairing and with no machine named; then everybody\'s right is asked again at once', async () => {
        const h = host({ ...HERE, [`POST ${OWN}/lock`]: DONE });
        expect(await h.api.lock()).toEqual({ ok: true });
        expect(h.order).toEqual([`GET ${OWN}`, `POST ${OWN}/lock`, 'locked ws_own', 'sessions']);
        expect(h.bodies).toEqual([]);
        const no = host({ ...HERE, [`POST ${OWN}/lock`]: { status: 409, body: { message: 'There is nothing to lock.' } } });
        expect(await no.api.lock()).toEqual({ ok: false, reason: 'There is nothing to lock.' });
        // Nobody is cut off by a lock Tynn did not set.
        expect(no.order).toEqual([`GET ${OWN}`, `POST ${OWN}/lock`]);
    });
    it('never a cloud machine, nor one it cannot tell from a cloud machine', async () => {
        const cloud = host({ ...CLOUD, [`POST ${OWN}/lock`]: DONE });
        expect(await cloud.api.lock()).toEqual({ ok: false, reason: expect.stringMatching(/cloud/) });
        expect(cloud.asked).toEqual([`GET ${OWN}`]);
        for (const said of ['no-answer', { status: 503 }, { status: 404 }, { status: 200 }, { status: 200, body: own({ is_local: undefined }) }, { status: 200, body: own({ is_local: 1 }) }] as Said[]) {
            const h = host({ [`GET ${OWN}`]: said, [`POST ${OWN}/lock`]: DONE });
            expect(await h.api.lock()).toEqual({ ok: false, reason: expect.stringMatching(/could not find out/) });
            expect(h.asked).toEqual([`GET ${OWN}`]);
        }
    });
});

describe('genie-host takes this machine off Tynn', () => {
    it('gone at Tynn: kept, so that it stays off; a refusal keeps nothing', async () => {
        const h = host({ ...HERE, [`DELETE ${OWN}`]: DONE });
        expect(await h.api.remove()).toEqual({ ok: true });
        expect(h.order).toEqual([`GET ${OWN}`, `DELETE ${OWN}`, 'removed ws_own']);
        expect(await h.api.read()).toEqual({ state: 'removed', tynnUrl: `${HOST}/workstations` });
        for (const said of [{ status: 409, body: { message: 'This machine is locked.' } }, { status: 500 }, 'no-answer', { status: 404 }] as Said[]) {
            const no = host({ ...HERE, [`DELETE ${OWN}`]: said });
            expect(await no.api.remove()).toMatchObject({ ok: false });
            expect(no.order).toEqual([`GET ${OWN}`, `DELETE ${OWN}`]);
        }
    });
    it('never a cloud machine: removing that one destroys its server', async () => {
        const h = host({ ...CLOUD, [`DELETE ${OWN}`]: DONE });
        expect(await h.api.remove()).toEqual({ ok: false, reason: expect.stringMatching(/cloud/) });
        expect(h.asked).toEqual([`GET ${OWN}`]);
    });
    it('removed there meanwhile is removed', async () => {
        const h = host({ ...HERE, [`DELETE ${OWN}`]: { status: 410, body: GONE } });
        expect(await h.api.remove()).toEqual({ ok: true });
        expect(h.order.at(-1)).toBe('removed ws_own');
    });
    it('whatever this machine asks, 410 with that word is heard as removed', async () => {
        const said = { status: 410, body: GONE }, read = host({ [`GET ${OWN}`]: said });
        expect(await read.api.read()).toMatchObject({ state: 'removed' });
        expect(read.order).toEqual([`GET ${OWN}`, 'removed ws_own']);
        const lock = host({ [`GET ${OWN}`]: said }), away = host({ [`DELETE ${OWN}/shares/sh_1`]: said }), made = host({ [`POST ${OWN}/share-links`]: said });
        for (const [h, act] of [[lock, lock.api.lock()], [away, away.api.takeAway({ id: 'sh_1', by: 'share' })], [made, made.api.newLink({ workspaceId: null, capability: 'control', expiresInDays: 7 })]] as const) {
            expect(await act).toEqual({ ok: false, reason: expect.stringMatching(/not on Tynn any more/) });
            expect(h.order.at(-1)).toBe('removed ws_own');
        }
    });
    it.each<[string, Said]>([['another 410', { status: 410, body: { error: 'link_expired' } }], ['a 410 that says nothing', { status: 410 }], ['a 404', { status: 404 }], ['the word with another status', { status: 409, body: GONE }],
        ['Tynn is down', { status: 503, body: { message: 'Down.' } }], ['no answer', 'no-answer'], ['signed out', { status: 401 }], ['a page', { status: 200 }]])('%s is not', async (_name, said) => {
        const h = host({ [`GET ${OWN}`]: said, [`DELETE ${OWN}/shares/sh_1`]: said });
        expect((await h.api.read()).state).not.toBe('removed');
        await h.api.takeAway({ id: 'sh_1', by: 'share' });
        expect(h.order.filter((o) => o.startsWith('removed'))).toEqual([]);
    });
    it('off Tynn: Tynn is not asked about it, and only adding it again changes that', async () => {
        const h = host(HERE, { removed: true });
        expect(await h.api.read()).toMatchObject({ state: 'removed' });
        expect(h.asked).toEqual([]);
        expect(await h.api.addAgain()).toEqual({ ok: true });
        expect(await h.api.read()).toMatchObject({ state: 'read' });
    });
});

it('a Genie Tynn no longer answers is said to be that, whenever it comes out', async () => {
    for (const said of [new TynnTooOldError({ reason: 'Update Genie to use Tynn.', minGenie: null } as never), { status: 426, body: { message: 'Update Genie to use Tynn.' } }] as Said[])
        expect(await host({ [`GET ${OWN}`]: said }).api.read()).toMatchObject({ state: 'offline', tooOld: true });
    expect(await host({ [`GET ${OWN}`]: 'no-answer' }).api.read()).toEqual({ state: 'offline', why: 'the network is not there' });
});

describe('the page', () => {
    let box: HTMLDivElement, root: Root;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
    const reading = (machine: object = {}, over: object = {}): AccessReading => ({ state: 'read', tynnUrl: MANAGE, machine: machineAccessOf(own(machine, over))! });
    const words = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
    const q = (s: string) => document.body.querySelector<HTMLButtonElement>(s);
    const press = (s: string) => act(async () => { q(s)!.click(); });
    const type = (s: string, value: string) => act(async () => { const i = document.body.querySelector<HTMLInputElement>(s)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, value); i.dispatchEvent(new Event('input', { bubbles: true })); });
    let opened = 0;
    /** Opened anew each time, as it is when a person comes back to it. */
    async function page(reads: AccessReading | (() => Promise<AccessReading>), over: Partial<WhoHasAccessApi> = {}, pairedDevices?: () => void) {
        const yes = () => vi.fn(async (): Promise<AccessAnswer> => ({ ok: true }));
        const api: { [K in keyof WhoHasAccessApi]: Mock<WhoHasAccessApi[K]> } = { read: vi.fn(typeof reads === 'function' ? reads : async () => reads), newLink: vi.fn(), endLink: yes(), takeAway: yes(), lock: yes(), remove: yes(), addAgain: yes(), openSignIn: yes(), cancelAddAgain: yes(), ...over } as never;
        await act(async () => { root.render(<WhoHasAccess key={opened += 1} api={api} signedInAs="me@example.com" onSignIn={() => {}} pairedDevices={pairedDevices} workspaces={[{ id: 'desk', name: 'Booking desk' }]} />); });
        return api;
    }
    const waits = () => { let answer!: (a: AccessAnswer) => void; return { fn: vi.fn(() => new Promise<AccessAnswer>((r) => { answer = r; })), answer: (a: AccessAnswer) => act(async () => { answer(a); }) }; };

    it('lock: says beforehand what it does and that only Tynn undoes it; works until Tynn answered; then the machine as it is now', async () => {
        let status = 'active';
        const w = waits(), api = await page(async () => reading({ status }), { lock: w.fn });
        await press('[data-action="lock-machine"]');
        expect(q('[data-lock-machine]')!.textContent).toMatch(/Everybody connected from somewhere else is cut off now, you included\. Nobody can connect until you unlock it\.You unlock it on tynn\.example, not here/);
        expect(w.fn).not.toHaveBeenCalled();
        await press('[data-action="lock-confirm"]');
        expect([q('[data-action="lock-confirm"]')!.getAttribute('aria-busy'), q('[data-action="lock-confirm"]')!.disabled]).toEqual(['true', true]);
        status = 'locked';
        await w.answer({ ok: true });
        expect([w.fn.mock.calls.length, api.read.mock.calls.length, q('[data-lock-machine]')]).toEqual([1, 2, null]);
        expect(words()).toMatch(/Studio PC is locked/);
        expect(q('[data-action="lock-machine"]')!.textContent).toBe('Locked');
    });
    it('Cancel locks nothing; a refusal is said at the button, and the dialog stays', async () => {
        const api = await page(reading(), { lock: vi.fn(async () => ({ ok: false as const, reason: 'Tynn could not be reached (offline)' })) });
        await press('[data-action="lock-machine"]'); await press('[data-action="dialog-cancel"]');
        expect([q('[data-lock-machine]'), api.lock.mock.calls.length]).toEqual([null, 0]);
        await press('[data-action="lock-machine"]'); await press('[data-action="lock-confirm"]');
        expect(document.querySelector('[data-action-refused="access.lockMachine"]')?.textContent).toContain('Tynn could not be reached (offline)');
        expect(q('[data-lock-machine]')).not.toBeNull();
    });
    it('a locked machine takes access away and nothing else, and the page says why; there is no Unlock in Genie', async () => {
        await page(reading({ status: 'locked' }));
        expect(['lock-machine', 'remove-machine', 'new-share-link', 'take-away'].map((b) => q(`[data-action="${b}"]`)!.disabled)).toEqual([true, true, true, false]);
        expect(q('[data-access-held]')!.textContent).toMatch(/You can still take access away here\. The rest waits until it is unlocked/);
        expect([...document.querySelectorAll('button')].filter((b) => /unlock/i.test(b.textContent ?? ''))).toEqual([]);
    });
    it('a cloud machine has no Lock at all, and is removed on Tynn; an old lock is still shown, with the way to undo it', async () => {
        for (const status of ['active', 'locked']) {
            await page(reading({ is_local: false, status }));
            expect([q('[data-action="lock-machine"]'), q('[data-action="remove-machine"]')]).toEqual([null, null]);
            expect(words()).not.toMatch(/Lock this machine/);
            expect(q('[data-action="remove-on-tynn"]')!.getAttribute('href')).toBe(MANAGE);
            expect(q('[data-action="access-unlock"]') !== null).toBe(status === 'locked');
        }
    });
    it('one person is cut off from a cloud machine by taking their access away: at Tynn, and their connection ends at once (Tynn #1323)', async () => {
        for (const status of ['active', 'locked']) {
            const h = host({ ...CLOUD, [`DELETE ${OWN}/shares/sh_1`]: DONE });
            await page(reading({ is_local: false, status }), { takeAway: vi.fn((who: Parameters<WhoHasAccessApi['takeAway']>[0]) => h.api.takeAway(who)) });
            expect(q('[data-action="take-away"]')!.disabled).toBe(false);
            await press('[data-action="take-away"]'); await press('[data-action="access-confirm"]');
            expect(h.order).toEqual([`DELETE ${OWN}/shares/sh_1`, 'sessions']);
        }
    });
    it('what Tynn does not say is not guessed: neither Lock nor Remove for a machine it does not call one or the other', async () => {
        await page(reading({ is_local: undefined }));
        expect([q('[data-action="lock-machine"]'), q('[data-action="remove-machine"]')]).toEqual([null, null]);
    });
    it('devices paired with a PIN come in without Tynn: removing leaves them, said with the way there to somebody who has one, and to nobody else', async () => {
        const open = vi.fn();
        await page(reading(), {}, open);
        await press('[data-action="remove-machine"]');
        expect(q('[data-access-by-pin]')!.textContent).toBe('Devices paired with a PIN are not affected. See Remote access');
        await press('[data-action="see-remote-access"]'); await press('[data-action="dialog-cancel"]');
        expect(open).toHaveBeenCalledTimes(1);
        await page(reading());
        await press('[data-action="remove-machine"]');
        expect(q('[data-access-by-pin]')).toBeNull();
    });
    it('the lock cuts them off too: said to somebody who has one, and no longer that they are not affected', async () => {
        await page(reading(), {}, () => {});
        await press('[data-action="lock-machine"]');
        expect(q('[data-lock-paired]')!.textContent).toBe('Devices paired with a PIN are cut off too. After the unlock they connect again, without pairing again.');
        expect(q('[data-access-by-pin]')).toBeNull();
        await press('[data-action="dialog-cancel"]');
        await page(reading());
        expect(words()).toMatch(/Cuts off everybody connected from somewhere else, devices paired with a PIN too, and nobody can connect\./);
        await press('[data-action="lock-machine"]');
        expect(q('[data-lock-paired]')).toBeNull();
    });
    it('Settings says whether there is such a device, and leads to Remote access', async () => {
        for (const devices of [[], [{ id: 'd1' }]]) {
            const gone = vi.fn();
            await act(async () => { root.render(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote: { devices } as never }} onAction={() => {}} onNavigate={gone} section="access" access={{ read: async () => reading() } as unknown as WhoHasAccessApi} />); });
            await press('[data-action="remove-machine"]');
            expect(q('[data-access-by-pin]') !== null).toBe(devices.length > 0);
            if (devices.length > 0) { await press('[data-action="see-remote-access"]'); expect(gone.mock.calls).toEqual([['genie://settings/remote']]); }
            await press('[data-action="dialog-cancel"]');
        }
    });
    it('remove: names what ends and what stays, waits for the name, then says that it is off Tynn', async () => {
        let there = true;
        const w = waits(); await page(async () => (there ? reading() : { state: 'removed', tynnUrl: `${HOST}/workstations` }), { remove: w.fn });
        await press('[data-action="remove-machine"]');
        expect(q('[data-remove-machine]')!.textContent).toMatch(/Ends.*Access of 1 person and 1 share link\..*Stays.*Genie on this computer, with its workspaces, agents and files\. Your projects in Tynn\./);
        for (const name of ['', 'studio', 'Studio']) { await type('[data-remove-name] input, input[data-remove-name]', name); expect(q('[data-action="remove-confirm"]')!.disabled, name).toBe(true); }
        await type('[data-remove-name] input, input[data-remove-name]', ' Studio PC ');
        await press('[data-action="remove-confirm"]');
        expect(q('[data-action="remove-confirm"]')!.getAttribute('aria-busy')).toBe('true');
        there = false;
        await w.answer({ ok: true });
        expect(w.fn).toHaveBeenCalledTimes(1);
        expect(words()).toMatch(/This computer was removed from Tynn/);
        expect([q('[data-remove-machine]'), q('[data-access-people]')]).toEqual([null, null]);
    });
    it.each([[0, 0, null], [2, 0, 'Access of 2 people.'], [0, 1, 'Access of 1 share link.'], [1, 2, 'Access of 1 person and 2 share links.']] as const)('what ends is counted: %i and %i', async (people, links, said) => {
        await page(reading({}, { shares: Array.from({ length: people }, (_, i) => ({ ...person, id: `p${i}` })), links: Array.from({ length: links }, (_, i) => ({ ...link, id: `l${i}` })) }));
        await press('[data-action="remove-machine"]');
        const text = q('[data-remove-machine]')!.textContent!;
        if (said) expect(text).toContain(said); else expect(text).not.toMatch(/Access of/);
        expect(text).toMatch(/You can no longer reach this computer through Tynn/);
    });
    it('off Tynn: added again with one press, that works until it is, and then its page is back', async () => {
        let off = true;
        const w = waits(); await page(async () => (off ? { state: 'removed', tynnUrl: `${HOST}/workstations` } : reading({}, { shares: [], links: [] })), { addAgain: w.fn });
        expect(words()).toMatch(/This computer was removed from Tynn/);
        await press('[data-action="access-add-again"]');
        expect(q('[data-action="access-add-again"]')!.getAttribute('aria-busy')).toBe('true');
        off = false;
        await w.answer({ ok: true });
        expect(words()).toMatch(/Nobody but you\./);
    });
    it('Tynn not reached: none of it can be pressed', async () => {
        let now: AccessReading = reading();
        await page(async () => now, { takeAway: vi.fn(async () => { now = { state: 'offline', why: 'the network is not there' }; return { ok: true as const }; }) });
        await press('[data-action="take-away"]'); await press('[data-action="access-confirm"]');
        expect(words()).toMatch(/Tynn could not be reached/);
        for (const b of ['lock-machine', 'remove-machine']) expect(q(`[data-action="${b}"]`)!.disabled, b).toBe(true);
    });
    it('a Genie too old for Tynn is told so: Tynn was reached', async () => {
        await page({ state: 'offline', why: 'This Genie is too old for Tynn', tooOld: true });
        expect(words()).toMatch(/Genie needs an update.*This Genie is too old for Tynn\./);
        expect(words()).not.toMatch(/could not be reached/);
    });
});
