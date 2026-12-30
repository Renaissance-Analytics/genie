// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { workspacePress } from '../src/core/feature-press.js';
import { handoffWords } from '../src/core/handoff-words.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE PAGE OF A HIBERNATED WORKSPACE (Tynn #1285): it says so by its name, with the way back, and what came of asking its agents for
 * a handoff. It is reached by the press or by a link; a hibernated workspace is still in no list but the sidebar's own of them.
 */
registerAppIcons();
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
const WS = 'ws_1f3a', NAME = 'orbit-api', HOME = `genie://workspace/${WS}`;
const PAGE = '[data-surface="workspace-hibernated"]', WAKE = `${PAGE} [data-action="wake-from-page"]`, DASHBOARD = `${PAGE} [data-nav="genie://dashboard"]`, SAID = `${PAGE} [data-hibernate-said]`;
const agent = (id: string, name: string) => ({ id, name, provider: 'claude', workspaceId: WS, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null }) as AgentRow;
const TEAM = [agent('agent_1', 'atlas'), agent('agent_2', 'nova'), agent('agent_3', 'kestrel')];
const desk = { ...EMPTY_SNAPSHOT, workstation: { name: 'desk', healthy: true }, deckItems: [] };
const other = { id: 'ws_other', path: '/other', name: 'meadow', agentsKnown: true, asleep: false };
const awake = { ...desk, workspaces: [other, { ...other, id: WS, path: '/w', name: NAME }], agents: TEAM } as unknown as GenieSnapshot;
const asleep = { ...desk, workspaces: [other], hibernatedWorkspaces: [{ id: WS, path: '/w', name: NAME, asleep: true }], agents: [] } as unknown as GenieSnapshot;

let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [], workspaces: [] }); root.unmount(); }); box.remove(); document.body.innerHTML = ''; window.location.hash = ''; });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };

describe('what is said of the handoffs', () => {
    it.each([
        [['agent_1', 'agent_2'], ['agent_3'], 'Handoffs from atlas and nova. None from kestrel.'],
        [['agent_1', 'agent_2', 'agent_3'], [], 'Handoffs from atlas, nova and kestrel.'],
        [['agent_1'], [], 'Handoff from atlas.'],
        [['agent_1'], ['agent_2', 'agent_3'], 'Handoff from atlas. None from nova or kestrel.'],
        [[], ['agent_3'], 'No handoff from kestrel.'],
        [[], ['agent_2', 'agent_3'], 'No handoff from nova or kestrel.'],
        [[], [], null],
        // One that is not listed any more: never its id.
        [['agent_9'], [], 'Handoff from an agent.'],
        [['agent_1', 'agent_8', 'agent_9'], [], 'Handoffs from atlas and 2 other agents.'],
        [['agent_8', 'agent_9'], [], 'Handoffs from 2 agents.'],
        [['agent_1', 'agent_9'], [], 'Handoffs from atlas and another agent.'],
    ])('landed %j, missing %j: %s', (landed, missing, said) => {
        expect(handoffWords({ landed, missing }, TEAM)).toBe(said);
    });
});

describe('the page', () => {
    const shell = (over: Partial<Parameters<typeof Shell>[0]> = {}) => draw(<Shell route={HOME} snapshot={asleep} servable={['dashboard', 'agent', 'workspace', 'flows', 'knowledge', 'settings']}
        agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onWakeWorkspace={() => {}}
        onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} {...over} />);
    it('says which workspace hibernates, by its name, with Wake and Dashboard', async () => {
        const went: string[] = []; await shell({ onNavigate: (r) => { went.push(r); } });
        expect(text(PAGE)).toContain(`${NAME} is hibernated. Nothing starts here until you wake it.`);
        expect([text(PAGE)?.includes(WS), text(WAKE), find(SAID), find('[data-surface="workspace-unknown"]')]).toEqual([false, 'Wake', null, null]);
        await click(DASHBOARD);
        expect(went).toEqual(['genie://dashboard']);
    });
    it('an id of no workspace at all is still said not to be registered', async () => {
        await shell({ route: 'genie://workspace/ws_gone' });
        expect([find(PAGE), text('[data-surface="workspace-unknown"]')?.includes('No workspace is registered as ws_gone')]).toEqual([null, true]);
    });
    it('Wake works until its answer, takes one press, and says why not there', async () => {
        const asked: string[] = []; let answer!: (r: unknown) => void;
        await shell({ onWakeWorkspace: (id) => { asked.push(id); return new Promise((ok) => { answer = ok; }); } });
        await click(WAKE); await click(WAKE);
        expect([find(WAKE)?.getAttribute('aria-busy'), asked]).toEqual(['true', [WS]]);
        await act(async () => { answer({ ok: false, reason: 'The disk is full.' }); });
        expect([find(WAKE)?.disabled, text('[data-action-refused] span')]).toEqual([false, 'The disk is full.']);
    });
    it('it is the press of its row in the sidebar: woken in another window, it works here', async () => {
        await shell(); await act(async () => { hostSays({ featuresAtWork: [workspacePress('workspace.wake', WS)] }); });
        expect(find(WAKE)?.getAttribute('aria-busy')).toBe('true');
    });
    it('who may only look sees the page without Wake', async () => {
        await shell({ remote: { host: 'studio', driver: null, driving: false, locked: false, viewOnly: true, readonly: false, isOwner: false, onTakeControl: () => {}, onDisconnect: () => {} } });
        expect([text(PAGE)?.includes(`${NAME} is hibernated. Nothing starts here until it is woken.`), find(WAKE), find(DASHBOARD) !== null]).toEqual([true, null, true]);
    });
    it('nor does a guest of this one workspace, who has no Dashboard either', async () => {
        await shell({ windowScope: { kind: 'workspace', workspaceId: WS, readonly: false } });
        expect([text(PAGE)?.includes(`${NAME} is hibernated.`), find(WAKE), find(DASHBOARD)]).toEqual([true, null, null]);
    });
});

describe('in the window', () => {
    const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
        get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
    }) as T;
    const CONTEXT = { workstation: 'desk', workspaces: awake.workspaces!, agents: TEAM };
    async function open(at: string, first: GenieSnapshot, names: Parameters<typeof addressOf>[1] = CONTEXT) {
        let push: (s: GenieSnapshot) => void = () => {}, answer!: (r: unknown) => void;
        const bridge = {
            snapshot: async () => first, subscribe: (hear: typeof push) => { push = hear; return () => {}; }, subscribeAgent: () => () => {}, agentDetail: () => new Promise(() => {}),
            workspaces: quiet({ hibernate: () => new Promise((ok) => { answer = ok; }) }), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES,
        } as unknown as GenieBridge;
        window.location.hash = `#${addressOf(at, names)}`;
        await draw(<App bridge={bridge} />); await settle();
        return { lists: async (s: GenieSnapshot) => { await act(async () => { push(s); }); await settle(); }, answers: async (handoffs: object) => { await act(async () => { answer({ ok: true, asleep: true, handoffs }); }); await settle(); } };
    }
    it('Hibernate leads to it, on the address the person was at, and it says from whom a handoff came', async () => {
        const w = await open(`${HOME}?view=settings`, awake);
        await click('[data-action="hibernate"]');
        await w.lists(asleep);
        expect([text(PAGE)?.includes(`${NAME} is hibernated.`), find(SAID)]).toEqual([true, null]);
        await w.answers({ landed: ['agent_1', 'agent_2'], missing: ['agent_3'] });
        expect(text(SAID)).toBe('Handoffs from atlas and nova. None from kestrel.');
        // Woken again, wherever that was asked: nothing of it is left, neither on its page nor the next time.
        await w.lists(awake);
        expect([find(PAGE), document.body.textContent?.includes('Handoffs from')]).toEqual([null, false]);
        await w.lists(asleep);
        expect([find(PAGE) !== null, find(SAID)]).toEqual([true, null]);
    });
    it('the answer that comes before the list says the same, and nothing when there were no agents to ask', async () => {
        const w = await open(`${HOME}?view=settings`, awake);
        await click('[data-action="hibernate"]');
        await w.answers({ landed: [], missing: ['agent_3'] }); await w.lists(asleep);
        expect(text(SAID)).toBe('No handoff from kestrel.');
        await w.lists(awake); await click('[data-action="hibernate"]');
        await w.answers({ landed: [], missing: [] }); await w.lists(asleep);
        expect([find(PAGE) !== null, find(SAID)]).toEqual([true, null]);
    });
    it('it is said of that workspace alone, however long its answer took', async () => {
        const w = await open(`${HOME}?view=settings`, awake), both = { ...asleep, workspaces: [], hibernatedWorkspaces: [...asleep.hibernatedWorkspaces!, { id: other.id, path: other.path, name: other.name, asleep: true }] } as GenieSnapshot;
        await click('[data-action="hibernate"]'); await w.lists(both);
        await act(async () => { window.location.hash = `#genie://workspace/${other.id}`; window.dispatchEvent(new Event('hashchange')); }); await settle();
        await w.answers({ landed: ['agent_1'], missing: [] });
        expect([text(PAGE)?.includes('meadow is hibernated.'), find(SAID)]).toEqual([true, null]);
        await act(async () => { window.location.hash = `#${HOME}`; window.dispatchEvent(new Event('hashchange')); }); await settle();
        expect(text(SAID)).toBe('Handoff from atlas.');
    });
    describe('two of the same name', () => {
        const FIRST = { ...other, id: 'ws_first', path: '/first', name: 'web' }, SECOND = { ...other, id: 'ws_second', path: '/second', name: 'web' };
        const both = { ...desk, workspaces: [FIRST, SECOND], agents: [] } as unknown as GenieSnapshot;
        const one = { ...desk, workspaces: [SECOND], hibernatedWorkspaces: [{ id: FIRST.id, path: FIRST.path, name: 'web', asleep: true, place: 0 }], agents: [] } as unknown as GenieSnapshot;
        const names = { workstation: 'desk', workspaces: [FIRST, SECOND], agents: [] };
        const at = () => window.location.hash.slice(1), shown = () => document.querySelector('[data-surface="workspace"]')?.getAttribute('data-workspace') ?? null;
        it('the first, hibernated from its Settings: its own page, never the second one; woken, the same address', async () => {
            const w = await open(`genie://workspace/${FIRST.id}?view=settings`, both, names), was = at();
            expect([shown(), was]).toEqual([FIRST.id, 'genie://desk/web/settings']);
            await click('[data-action="hibernate"]'); await w.lists(one);
            expect([shown(), text(PAGE)?.includes('web is hibernated.'), at()]).toEqual([null, true, was]);
            await w.answers({ landed: [], missing: [] });
            await w.lists(both);
            expect([shown(), at()]).toEqual([FIRST.id, was]);
        });
        it('a window on the second stays on it through both', async () => {
            const w = await open(`genie://workspace/${SECOND.id}?view=settings`, both, names), was = at();
            expect([shown(), was]).toEqual([SECOND.id, 'genie://desk/web-2/settings']);
            for (const next of [one, both]) { await w.lists(next); expect([shown(), at()]).toEqual([SECOND.id, was]); }
        });
    });
    it('a link to it opens it, and it is listed nowhere for that', async () => {
        await open(HOME, asleep);
        expect([text(PAGE)?.includes(`${NAME} is hibernated.`), find(`[data-rail] [data-workspace="${WS}"]`), routeOfAddress(window.location.hash.slice(1), CONTEXT)?.startsWith(HOME)]).toEqual([true, null, true]);
    });
});
