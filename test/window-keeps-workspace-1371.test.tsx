// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { formKey, type FormWords } from '../src/core/form-drafts.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { keepFormsWith, useKeptForm } from '../src/renderer/kept-forms.js';

/**
 * A WINDOW STAYS WITH ITS WORKSPACE (Tynn #1371). Two workspaces are called Web: `web` and `web-2`. The window kept the address alone and
 * looked the name up again in every new list, so once the first was removed or renamed it stood on the second one's page, with Hibernate
 * and Remove at the same place. The real App here, at the address a person's window has, over a host whose lists this test sends.
 */
registerAppIcons();
const FIRST = 'ws_first', SECOND = 'ws_second', KESTREL = `agent_${'a'.repeat(32)}`, OTHER = `agent_${'b'.repeat(32)}`;
const agent = (id: string, workspaceId: string) => ({ id, name: 'kestrel', provider: 'claude', workspaceId, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null }) as AgentRow;
const web = (id: string, name = 'Web') => ({ id, path: `/${id}`, name });
type Listed = ReturnType<typeof web>;
const listOf = (workspaces: readonly Listed[], hibernated: readonly (Listed & { place: number })[] = []): GenieSnapshot => ({
    ...EMPTY_SNAPSHOT, workstation: { name: 'desk', healthy: true }, workspaces: workspaces as never,
    ...(hibernated.length > 0 ? { hibernatedWorkspaces: hibernated.map((w) => ({ ...w, asleep: true as const })) } : {}),
    agents: [agent(KESTREL, FIRST), agent(OTHER, SECOND)].filter((a) => workspaces.some((w) => w.id === a.workspaceId)),
});
const BOTH = listOf([web(FIRST), web(SECOND)]), FIRST_GONE = listOf([web(SECOND)]), FIRST_RENAMED = listOf([web(FIRST, 'Shop'), web(SECOND)]);
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, page: HTMLDivElement;
/** Which agents' pages the window asked its host for, in order. */
let asked: string[];
const start = () => { asked = []; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); };
const close = () => { act(() => root.unmount()); page.remove(); };
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; start(); });
afterEach(() => { vi.useRealTimers(); close(); window.history.replaceState(null, ''); window.location.hash = ''; });
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
const hash = () => window.location.hash.slice(1);
const go = async (address: string) => { window.location.hash = `#${address}`; await settle(); };
/** The workspace whose page is on the screen, or whose agent's page was asked for last; null: neither. */
const shown = () => page.querySelector('[data-surface="workspace"]')?.getAttribute('data-workspace') ?? null;
const at = (tab: string) => (tab === 'kestrel' ? (asked.at(-1) === KESTREL ? FIRST : asked.at(-1) === OTHER ? SECOND : null) : shown());
const gone = () => page.querySelector('[data-workspace-gone]')?.textContent ?? null;

/** The App at `address`, with both workspaces listed. */
async function open(address: string, remove: () => Promise<{ ok: true } | { ok: false; reason: string }> = () => new Promise(() => {})) {
    let push!: (s: GenieSnapshot) => void;
    const bridge = {
        snapshot: async () => BOTH, subscribe: (hear: typeof push) => { push = hear; return () => {}; }, onWorkspacePulse: () => () => {},
        agentDetail: (id: string) => { asked.push(id); return new Promise(() => {}); }, subscribeAgent: () => () => {},
        workspaces: quiet({ remove }), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES,
    } as unknown as GenieBridge;
    window.location.hash = `#${address}`;
    await act(async () => { root.render(<App bridge={bridge} />); });
    await settle();
    return async (list: GenieSnapshot) => { await act(async () => { push(list); }); await settle(); };
}

describe('the first of two workspaces called Web is removed', () => {
    it.each(['settings', 'dashboard', 'kestrel'])('CONTROL: %s of each is its own', async (tab) => {
        await open(`genie://desk/web/${tab}`);
        expect([hash(), at(tab)]).toEqual([`genie://desk/web/${tab}`, FIRST]);
        await go(`genie://desk/web-2/${tab}`);
        expect([hash(), at(tab)]).toEqual([`genie://desk/web-2/${tab}`, SECOND]);
    });

    it.each(['settings', 'dashboard', 'kestrel', 'terminals?files=notes.md'])('a window on its %s goes to the Dashboard and says it is gone, and never shows the second one’s', async (tab) => {
        const list = await open(`genie://desk/web/${tab}`);
        await list(FIRST_GONE);
        expect([hash(), shown()]).toEqual(['genie://desk/dashboard', null]);
        expect(asked).not.toContain(OTHER);
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed from Genie/);
    });

    it('that is said until the person closes it, also on another page', async () => {
        const list = await open('genie://desk/web/settings');
        await list(FIRST_GONE);
        await go('genie://desk/settings');
        await go('genie://desk/dashboard');
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed/);
        await act(async () => { page.querySelector<HTMLElement>('[data-action="dismiss-workspace-gone"]')!.click(); });
        expect(gone()).toBeNull();
    });

    it('no time takes it away', async () => {
        const list = await open('genie://desk/web/settings');
        // The clock runs by itself as well, so one thing is waited for at a time.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'], shouldAdvanceTime: true });
        await list(FIRST_GONE);
        for (let i = 0; i < 20; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed/);
    });

    it('a window on the second one stays there, at its new address, and is told nothing', async () => {
        const list = await open('genie://desk/web-2/settings');
        await list(FIRST_GONE);
        expect([hash(), shown(), gone()]).toEqual(['genie://desk/web/settings', SECOND, null]);
    });

    it('Back to a page of the first one leads to the Dashboard, not to the second one', async () => {
        const list = await open('genie://desk/web/settings');
        const entry = { address: hash(), state: window.history.state as unknown };
        await go('genie://desk/hosting');
        await list(FIRST_GONE);
        expect([hash(), gone()]).toEqual(['genie://desk/hosting', null]);
        // Back: the entry's address and what was kept with it.
        window.location.hash = `#${entry.address}`; window.history.replaceState(entry.state, ''); await settle();
        expect([hash(), shown()]).toEqual(['genie://desk/dashboard', null]);
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed/);
    });

    it('Back from the second one’s page to one of the first at the same address: that one is gone, and the second one’s is not taken for it', async () => {
        const list = await open('genie://desk/web/settings');
        const entry = window.history.state as unknown;
        await go('genie://desk/web-2/settings');
        await list(FIRST_GONE);
        expect([hash(), shown(), gone()]).toEqual(['genie://desk/web/settings', SECOND, null]);
        // Two entries, one address: the browser says that it went back (popstate), and no address changed.
        await act(async () => { window.history.replaceState(entry, ''); window.dispatchEvent(new PopStateEvent('popstate', { state: entry })); });
        await settle();
        expect([hash(), shown()]).toEqual(['genie://desk/dashboard', null]);
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed/);
    });

    it('the window’s page loaded again after that keeps to its workspace as well', async () => {
        await open('genie://desk/web/settings');
        const state = window.history.state as unknown;
        close(); start();
        window.location.hash = '#genie://desk/web/settings'; window.history.replaceState(state, '');
        const bridge = { snapshot: async () => FIRST_GONE, subscribe: () => () => {}, onWorkspacePulse: () => () => {}, agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES } as unknown as GenieBridge;
        await act(async () => { root.render(<App bridge={bridge} />); });
        await settle();
        expect([hash(), shown()]).toEqual(['genie://desk/dashboard', null]);
        expect(gone() ?? 'nothing is said').toMatch(/^Web was removed/);
    });

    it('a window kept from before, with no id beside its address, finds it by its name once and keeps to it from then on', async () => {
        window.history.replaceState({ mine: 1 }, '');
        const list = await open('genie://desk/web/settings');
        expect(shown()).toBe(FIRST);
        expect(window.history.state).toMatchObject({ mine: 1 });
        await list(FIRST_RENAMED);
        expect([hash(), shown()]).toEqual(['genie://desk/shop/settings', FIRST]);
    });

    it('its files, in a window of their own, say it is not in Genie any more', async () => {
        const list = await open(`genie://files/${FIRST}`);
        expect(hash()).toBe('genie://desk/web/files');
        await list(FIRST_GONE);
        expect(page.querySelector('[data-surface="files"]')?.textContent).toMatch(/not in Genie any more/);
    });

    it('the window it was removed in is told by its own press, not once more', async () => {
        let answer!: (r: { ok: true }) => void;
        const list = await open('genie://desk/web/dashboard', () => new Promise((ok) => { answer = ok; }));
        await act(async () => { page.querySelector<HTMLElement>('[data-action="remove-workspace"]')!.click(); });
        await act(async () => { page.querySelector<HTMLElement>('[data-action="confirm-remove"]')!.click(); });
        await list(FIRST_GONE);
        await act(async () => { answer({ ok: true }); });
        await settle();
        expect([hash(), gone()]).toEqual(['genie://desk/dashboard', null]);
    });

    it.each([['goes with it on a yes', { ok: true } as const, {}], ['stays on a no', { ok: false, reason: 'It is busy.' } as const, { title: 'Ship it' }]])('what was typed in a form of it %s; the second one’s stays', async (_what, answer, left) => {
        const key = (id: string) => formKey(id, 'new-slice', '');
        const typed = (id: string) => { let words: FormWords = {}; const Read = () => { words = useKeptForm(key(id)).words; return null; }; renderToStaticMarkup(<Read />); return words; };
        await keepFormsWith({ load: async () => ({ '': { [key(FIRST)]: { title: 'Ship it' }, [key(SECOND)]: { title: 'Mine' } } }), save: () => {} });
        await open('genie://desk/web/dashboard', async () => answer);
        expect([typed(FIRST), typed(SECOND)]).toEqual([{ title: 'Ship it' }, { title: 'Mine' }]);
        await act(async () => { page.querySelector<HTMLElement>('[data-action="remove-workspace"]')!.click(); });
        await act(async () => { page.querySelector<HTMLElement>('[data-action="confirm-remove"]')!.click(); });
        await settle();
        expect([typed(FIRST), typed(SECOND)]).toEqual([left, { title: 'Mine' }]);
    });
});

describe('the first one is renamed', () => {
    it.each(['settings', 'dashboard', 'kestrel'])('a window on its %s stays, and only the address changes', async (tab) => {
        const list = await open(`genie://desk/web/${tab}`);
        await list(FIRST_RENAMED);
        expect([hash(), at(tab), gone()]).toEqual([`genie://desk/shop/${tab}`, FIRST, null]);
    });

    it('two windows on it, and one on the second: each stays where it is', async () => {
        for (const [address, after, stays] of [['web/settings', 'shop/settings', FIRST], ['web/dashboard', 'shop/dashboard', FIRST], ['web-2/settings', 'web/settings', SECOND]] as const) {
            const list = await open(`genie://desk/${address}`);
            await list(FIRST_RENAMED);
            expect([hash(), shown()]).toEqual([`genie://desk/${after}`, stays]);
            close(); start(); window.history.replaceState(null, '');
        }
    });

    it('CONTROL: an address that is typed is read by its name as it is now', async () => {
        const list = await open('genie://desk/shop/settings');
        await list(FIRST_RENAMED);
        await go('genie://desk/web/settings');
        expect(shown()).toBe(SECOND);
    });
});

describe('the first one hibernates', () => {
    it('its window shows no other one’s page meanwhile, is not told that it was removed, and is back when it wakes', async () => {
        const list = await open('genie://desk/web/settings');
        await list(listOf([web(SECOND)], [{ ...web(FIRST), place: 0 }]));
        expect([shown(), gone()]).toEqual([null, null]);
        await list(BOTH);
        expect([hash(), shown()]).toEqual(['genie://desk/web/settings', FIRST]);
    });
});
