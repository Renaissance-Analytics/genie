// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { filterSnapshotForWorkspace } from '../src/core/remote-protocol.js';
import { terminalAskItem } from '../src/core/terminal-surface.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * A TERMINAL THAT WAITS, ON THE PAGE THAT SHOWS IT (Tynn #1821): its card lay over the line the person was to type on. While that terminal is
 * in front it is a line of the page, with Done, and no card; anywhere else the card is there. The real window over a made-up host.
 */
vi.mock('../src/renderer/alert-sound.js', async (real) => ({ ...(await real<object>()), playAlertSound: vi.fn() }));
vi.mock('../src/renderer/components/TerminalPane.js', () => ({ TerminalPane: ({ paneId }: { paneId?: string }) => <div data-made-up-pane={paneId} /> }));
registerAppIcons();
const row = { id: 'agent_atlas', name: 'atlas', provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as unknown as AgentRow;
const asks = terminalAskItem({ terminalId: 't_atlas', workspaceId: 'ws_1', agentId: 'agent_atlas', agentName: 'atlas', since: 5 });
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
const settled = () => act(async () => { await new Promise((r) => { setTimeout(r, 20); }); });

function hostWith(terminals: Partial<GenieBridge['terminals']>) {
    const link = { phase: 'ready', reason: null, revision: 0 }, acted: Array<Record<string, unknown>> = [];
    const estate = (deckItems: DeckItem[]) => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }, { id: 'ws_2', path: '/v', name: 'lunar' }], agents: [row], deckItems }) as unknown as GenieSnapshot;
    let refuses: string | null = null;
    const bridge = {
        localProtocol: { state: () => link, onState: () => () => {}, retry: () => {} },
        snapshot: async () => estate([asks]), subscribe: () => () => {}, agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {},
        workspaces: quiet(), agents: quiet(), files: NO_FILES, updates: NO_UPDATES, terminals: { ...NO_TERMINALS, ...terminals }, onAction: () => () => {},
        accounts: async () => ({ providers: [], offers: [], signInFailures: [] }),
        features: {
            ...NO_FEATURES, snapshot: async () => ({ ...EMPTY_FEATURES, settings: { values: { do_not_disturb: false } } }), subscribe: () => () => {},
            act: async (a: Record<string, unknown>) => { if (!String(a.kind).startsWith('deck.')) return {}; acted.push(a); if (refuses) throw new Error(refuses); return {}; },
        },
    } as unknown as GenieBridge;
    return { bridge, acted, refuse: (why: string) => { refuses = why; } };
}
let root: Root, page: HTMLDivElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.location.hash = '#genie://dashboard'; page = document.createElement('div'); document.body.append(page); root = createRoot(page); });
afterEach(() => { act(() => { root.unmount(); }); page.remove(); window.location.hash = ''; });
const open = async (bridge: GenieBridge) => { await act(async () => { root.render(<App bridge={bridge} />); }); await settled(); };
const go = async (route: string) => { await act(async () => { window.location.hash = route; window.dispatchEvent(new Event('hashchange')); }); await settled(); };
const card = () => page.querySelector(`[data-notice-toast="${asks.id}"]`), line = () => page.querySelector(`[data-terminal-waits="${asks.id}"]`);
const press = async (at: Element | null, label: string) => {
    const b = [...(at?.querySelectorAll('button') ?? [])].find((x) => x.textContent?.trim() === label);
    expect(b, `the button ${label}`).toBeTruthy();
    // A card that has just come up rests a moment first (approval-hold.ts).
    await vi.waitFor(async () => { await settled(); expect(b!.disabled, `${label} is not off`).toBe(false); }, { timeout: 5_000, interval: 50 });
    await act(async () => { b!.click(); });
    await settled();
};
const has = (id: string) => ({ id, pid: 1, shell: 'bash', scrollback: 'Password: ' });
const two = { list: async () => [has('t_atlas'), has('t_other')], attach: async (_w: string | null, id: string) => has(id) } as unknown as GenieBridge['terminals'];

it('in front it is a line of the page with Done, and no card; on any other page the card is there again', async () => {
    const host = hostWith(two);
    await open(host.bridge);
    expect([card() !== null, line()], 'CONTROL: a card on the Dashboard').toEqual([true, null]);
    await press(card(), 'Show terminal');
    expect(page.querySelector('[data-terminal-tab="t_atlas"]')?.getAttribute('data-active'), 'CONTROL: it is in front').toBe('true');
    expect([card(), line()?.textContent?.includes('atlas')]).toEqual([null, true]);
    // Another terminal in front: nothing of it is on the page, so the card says it.
    await act(async () => { page.querySelector<HTMLElement>('[data-terminal-tab="t_other"] button')!.click(); });
    await settled();
    expect([card() !== null, line()]).toEqual([true, null]);
    await press(card(), 'Show terminal');
    await go('#genie://dashboard');
    expect([card() !== null, line()]).toEqual([true, null]);
});

it('Done on the page is the same answer as on the card, and what the computer refuses is said there', async () => {
    const host = hostWith(two);
    await open(host.bridge);
    await press(card(), 'Show terminal');
    await press(line(), 'Done');
    expect(host.acted).toEqual([expect.objectContaining({ kind: 'deck.answer', optionId: 'done', item: expect.objectContaining({ id: asks.id }) })]);
    host.refuse('the line closed');
    await press(line(), 'Done');
    expect(line()?.textContent).toContain('the line closed');
});

it('the person went to another workspace before the computer answered: it is not asked for there, and nothing is said to have ended', async () => {
    const asked: string[] = [];
    const host = hostWith({ list: async () => [], attach: ((w: string, id: string) => { asked.push(`${w} ${id}`); return w === 'ws_1' ? new Promise(() => {}) : Promise.resolve(null); }) as never });
    await open(host.bridge);
    await press(card(), 'Show terminal');
    expect(asked, 'CONTROL').toEqual(['ws_1 t_atlas']);
    await go('#genie://workspace/ws_2?view=terminals');
    expect(asked).toEqual(['ws_1 t_atlas']);
    expect(page.textContent).not.toContain('That terminal has ended.');
});

it.each([['CONTROL: may act', false], ['may only look', true]] as const)('a window that %s: the terminal comes to the front; only who may act is offered Done', async (_who, looks) => {
    const sent: string[] = [], shown = vi.fn(), watched = (name: string) => () => { sent.push(name); return new Promise<never>(() => {}); };
    const terminals = { ...NO_TERMINALS, ...two, open: watched('open'), write: watched('write'), close: watched('close') } as unknown as GenieBridge['terminals'];
    const snapshot = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }], agents: [row], deckItems: [asks] } as unknown as GenieSnapshot;
    const remote = { host: 'studio', driver: null, driving: false, locked: false, viewOnly: true, readonly: false, isOwner: false, onTakeControl: () => {}, onDisconnect: () => {} };
    await act(async () => { root.render(<Shell route="genie://workspace/ws_1?view=terminals" snapshot={snapshot} servable={['dashboard', 'agent', 'workspace', 'settings']} terminals={terminals}
        terminalAsked={{ id: 't_atlas', workspaceId: 'ws_1' }} onTerminalShown={shown} {...(looks ? { remote } : {})}
        agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}}
        onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={watched('answer')} onFeature={watched('feature')} />); });
    await settled();
    expect(page.querySelector('[data-terminal-tab="t_atlas"]')?.getAttribute('data-active')).toBe('true');
    expect(shown).toHaveBeenCalled();
    expect(sent, 'brought to the front, nothing is answered or written').toEqual([]);
    expect(line()?.textContent, 'it waits still').toContain('atlas waits for you');
    expect(line()!.querySelector('[data-action="terminal-done"]') !== null).toBe(!looks);
});

it('a guest of one workspace is not offered Done, which that computer refuses them; Show terminal it is', () => {
    const { terminal: _none, ...plain } = asks, question = { ...plain, id: 'q_1', source: 'agent-question' } as DeckItem;
    const shown = filterSnapshotForWorkspace({ agents: [], workspaces: [], deckItems: [asks, question] } as never, 'ws_1') as unknown as { deckItems: DeckItem[] };
    expect(shown.deckItems.map((i) => (i.answer.kind === 'inline' ? i.answer.options.map((o) => o.label) : []))).toEqual([['Show terminal'], ['Show terminal', 'Done']]);
});
