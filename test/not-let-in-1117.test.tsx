// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TYNN_API_VERSION } from '../src/core/tynn-api-version.js';
import { machineAccessOf, type AccessReading, type WhoHasAccessApi } from '../src/core/who-has-access.js';
import { PairPrompt } from '../src/renderer/components/PairPrompt.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { WhoHasAccess } from '../src/renderer/components/WhoHasAccess.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';

/** SOMEBODY ON THE LIST WHO IS NOT LET IN YET (Tynn #1117) is said so: on the page, in Settings' menu and in the sidebar. */
const MANAGE = 'https://tynn.example/workstations/ws_own?tab=access';
const share = (over: object = {}) => ({ id: 'sh_1', grantee_name: 'Mara Lindqvist', grantee_email: 'mara@example.com', capability: 'control', all_workspaces: true, workspace_ids: [], created_at: null, held: false, several_workspaces: false, ...over });
const body = (over: object = {}) => ({ workstation: { id: 'ws_own', name: 'Studio PC', is_local: true, status: 'active' }, manage_url: MANAGE, shares: [share(), share({ id: 'sh_2', grantee_name: 'Jonas Reuter', held: true })],
    accepted_invites: [{ id: 'inv_1', email: 'ines@example.com', capability: 'readonly', all_workspaces: false, workspace_ids: ['shop'], created_at: null, held: true }], links: [], ...over });
const reading = (raw: unknown): AccessReading => ({ state: 'read', tynnUrl: MANAGE, machine: machineAccessOf(raw)! });
const no = async () => ({ ok: false as const, reason: 'not here' });
const apiOf = (read: () => Promise<AccessReading>) => ({ read, newLink: no, endLink: no, takeAway: no, lock: no, remove: no, addAgain: no }) as unknown as WhoHasAccessApi;

describe('read from Tynn', () => {
    it('who is not let in, a share or an old invitation', () => {
        expect(machineAccessOf(body())!.people.map((p) => [p.id, p.notLetIn])).toEqual([['sh_1', false], ['sh_2', true], ['inv_1', true]]);
        // A Tynn that does not say it holds nobody; what it says in any other way than "no" is taken as held.
        expect(machineAccessOf(body({ shares: [share({ held: undefined }), share({ id: 'sh_3', held: 'yes' })] }))!.people.map((p) => p.notLetIn)).toEqual([false, true, true]);
    });
});

describe('on the page', () => {
    let root: Root, at: HTMLElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; at = document.createElement('div'); document.body.append(at); root = createRoot(at); });
    afterEach(async () => { await act(async () => { root.unmount(); }); at.remove(); });
    const draw = async (read: () => Promise<AccessReading>) => { await act(async () => { root.render(<WhoHasAccess api={apiOf(read)} workspaces={[{ id: 'shop', name: 'Shop front' }]} signedInAs="r@example.com" onSignIn={() => {}} />); }); };

    it('their rows say "Not let in"; one line says how many, and leads to where they are let in', async () => {
        await draw(async () => reading(body()));
        const rows = [...at.querySelectorAll('[data-access-row="person"]')];
        expect(rows.map((r) => r.querySelector('[data-access-not-let-in]')?.textContent ?? null)).toEqual([null, 'Not let in', 'Not let in']);
        const line = at.querySelector('[data-access-waiting]')!;
        expect(line.textContent).toContain('2 people on this list are not let in yet.');
        expect(line.querySelector('a')!.getAttribute('href')).toBe(MANAGE);
        expect(line.querySelector('a')!.textContent).toBe('Let in on tynn.example');
    });

    it('one of them is said as one, nobody as nothing', async () => {
        await draw(async () => reading(body({ accepted_invites: [] })));
        expect(at.querySelector('[data-access-waiting]')!.textContent).toContain('1 person on this list is not let in yet.');
        await act(async () => { root.unmount(); });
        root = createRoot(at);
        await draw(async () => reading(body({ shares: [share()], accepted_invites: [] })));
        expect(at.querySelector('[data-access-waiting]')).toBeNull();
        expect(at.querySelector('[data-access-not-let-in]')).toBeNull();
    });

    it('access to several workspaces is said as what it is, as on Tynn: letting them in would not help', async () => {
        const several = { all_workspaces: false, workspace_ids: ['shop', 'books'], several_workspaces: true };
        const line = () => at.querySelector('[data-access-waiting-words]')?.textContent ?? null, button = () => at.querySelector('[data-access-waiting] a')?.textContent ?? null;
        const warned = () => [...at.querySelectorAll('[data-access-row="person"]')].map((r) => r.querySelector('[data-access-several]')?.textContent ?? null);
        const WARNING = 'Access to several workspaces does not work yet, so this person cannot connect. Take it away, and give them one workspace on tynn.example instead.';
        await draw(async () => reading(body({ shares: [share({ held: true, ...several })], accepted_invites: [] })));
        expect(line()).toBe('1 person on this list is not let in yet.');
        expect(button()).toBe('See on tynn.example');
        expect(warned()).toEqual([WARNING]);
        await act(async () => { root.unmount(); });
        root = createRoot(at);
        await draw(async () => reading(body({ shares: [share({ held: true, ...several }), share({ id: 'sh_2', held: true }), share({ id: 'sh_3', ...several })], accepted_invites: [] })));
        expect(line()).toBe('2 people on this list are not let in yet. 1 of them can connect once you let them in.');
        expect(button()).toBe('Let in on tynn.example');
        // Let in or not, that access does not work.
        expect(warned()).toEqual([WARNING, null, WARNING]);
    });

    it('a Tynn that does not say so is read by what they reach', () => {
        const of = (over: object) => machineAccessOf(body({ shares: [share({ several_workspaces: undefined, ...over })], accepted_invites: [] }))!.people[0]!.several;
        expect([of({ all_workspaces: false, workspace_ids: ['a', 'b'] }), of({ all_workspaces: false, workspace_ids: ['a'] }), of({})]).toEqual([true, false, false]);
        // Two named, one of them gone from the machine: Tynn counts what is there.
        expect(machineAccessOf(body({ shares: [share({ all_workspaces: false, workspace_ids: ['a', 'b'] })] }))!.people[0]!.several).toBe(false);
    });

    it('is read again when the window is looked at again, as they are let in somewhere else', async () => {
        const answers = [reading(body()), reading(body({ shares: [share()], accepted_invites: [] }))];
        const read = vi.fn(async () => answers.shift() ?? reading(body({ shares: [share()], accepted_invites: [] })));
        await draw(read);
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(read).toHaveBeenCalledTimes(2);
        expect(at.querySelector('[data-access-waiting]')).toBeNull();
    });

    it('whom it lets in is that list: nothing else is chosen here', async () => {
        await draw(async () => reading(body()));
        expect(at.textContent).not.toMatch(/Who it lets in/);
        expect(at.querySelector('[data-action="let-in-change"]')).toBeNull();
    });
});

const features = (notLetIn?: number): FeatureData => ({ ...EMPTY_FEATURES, remote: { host: 'studio', url: null, unavailable: null, locked: false, pin: null, devices: [], connections: [], enabled: true, firewall: false,
    tynnWorkstation: { registered: true, host: 'https://tynn.example', workstationId: 'ws_own', ...(notLetIn === undefined ? {} : { notLetIn }) } } }) as unknown as FeatureData;
const settings = (notLetIn: number | undefined, mine = true) => renderToStaticMarkup(<SettingsSurface data={features(notLetIn)} onAction={() => undefined} onNavigate={() => {}} section={null} {...(mine ? { access: apiOf(async () => reading(body())) } : {})} />);
const rail = (notLetIn: number | null, collapsed = false) => renderToStaticMarkup(<Sidebar route="genie://dashboard" workspaces={[]} deckCount={0} notLetIn={notLetIn} available={['dashboard', 'settings']} onNavigate={() => {}} railStorage={{ getItem: () => (collapsed ? '1' : null), setItem: () => {} }} />);

describe('when Settings is opened', () => {
    it('the number is asked for again, once, and not where the page itself asks or another machine is shown', async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const at = document.createElement('div'); document.body.append(at);
        const reads = async (section: 'keyboard' | 'access' | null, mine = true) => {
            const read = vi.fn(async () => reading(body())), root = createRoot(at);
            const draw = () => act(async () => { root.render(<SettingsSurface data={features(2)} onAction={() => undefined} onNavigate={() => {}} section={section} {...(mine ? { access: apiOf(read) } : {})} />); });
            await draw(); await draw();
            await act(async () => { root.unmount(); });
            return read.mock.calls.length;
        };
        expect([await reads(null), await reads('keyboard'), await reads('access'), await reads(null, false)]).toEqual([1, 1, 1, 0]);
        at.remove();
    });
});

describe('the signs that lead there', () => {
    it('Settings’ menu says it in amber at Who has access, and only on this machine’s own window', () => {
        expect(settings(2)).toMatch(/data-not-let-in="2"[^>]*>2 not let in</);
        for (const nobody of [settings(0), settings(undefined), settings(2, false)]) expect(nobody).not.toContain('data-not-let-in');
    });
    it('the sidebar says it at Settings; folded to its icons it is a small red count', () => {
        expect(rail(2)).toMatch(/data-not-let-in="2"[^>]*>2 not let in</);
        const folded = rail(2, true);
        expect(folded).toMatch(/data-not-let-in="2"[^>]*>2</);
        expect(folded).toContain('bg-[var(--danger)]');
        expect(folded).toMatch(/aria-label="Settings, 2 not let in"/);
        for (const nobody of [rail(0), rail(null), rail(0, true)]) expect(nobody).not.toContain('data-not-let-in');
    });
});

describe('the card that asks', () => {
    const ask = { id: 'p1', label: 'Robin', from: 'relay:Robin', host: 'aion', replaces: null, raisedAt: 0, expiresAt: 120_000 };
    const card = (over: object, elsewhere?: boolean) => renderToStaticMarkup(<PairPrompt requests={[{ ...ask, ...over }]} onAnswer={async () => ({})} now={0} elsewhere={elsewhere} />);
    it('an own device is asked about as that', () => {
        const words = card({ own: true });
        expect(words).toContain('Let this device in?');
        expect(words).toContain('It is signed in to Tynn as Robin and is not one of your registered computers.');
        expect(words).toContain('Allow only if this is you.');
        expect(words).not.toContain('share link');
        expect(words).not.toContain('PIN');
    });
    it('somebody who was given access did not open a share link', () => {
        expect(card({ guest: { workspace: 'Design', readonly: false, given: true } })).toContain('Robin wants to connect to aion, with the access you gave.');
        expect(card({ guest: { workspace: 'Design', readonly: false } })).toContain('Robin opened a share link to aion.');
    });
    it('answered from another computer, it names the one that is meant', () => {
        expect(card({ own: true }, true)).toContain('It would have full control of aion:');
        expect(card({ own: true })).toContain('It would have full control of this computer:');
        expect(card({ guest: { workspace: null, readonly: false } }, true)).toContain('They would have full control of aion:');
    });
});

describe('the contract', () => {
    it('Genie speaks the date without the old value', () => { expect(TYNN_API_VERSION).toBe('2026-12-31'); });
    it('nothing in src reads it', () => {
        const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []; });
        const found = files(join(__dirname, '../src')).filter((f) => /aud_role|audRole|tynn-role|TYNN_ROLE|workstationRole|\bworkstation[?.]*\.role\b/.test(readFileSync(f, 'utf8')));
        expect(found).toEqual([]);
    });
});
