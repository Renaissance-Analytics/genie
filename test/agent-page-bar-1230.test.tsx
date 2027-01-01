// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * AN AGENT'S PAGE KEEPS ITS BAR (Tynn #1230): the tabs of its workspace and its menu stand on it, Start in the row under it, and the agent can be read
 * before the workspaces are. What the bar shows is the newest there is, also when nothing else on the page changed.
 */
registerAppIcons();
const AGENT = 'agent_atlas';
const row = (id: string, name: string): AgentRow => ({ id, name, provider: 'claude', workspaceId: 'ws_1', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null }) as unknown as AgentRow;
const detail = { agent: { id: AGENT, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: null, rows: [], turns: 0, cost: null, refusal: null } as unknown as AgentDetail;
const estate = (...agents: AgentRow[]): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'orbit-api' }] as never, agents, deckItems: [] });
const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
    get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, box: HTMLElement, push: (s: GenieSnapshot) => void;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); window.location.hash = ''; });

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => { setTimeout(r, 20); }); });
const send = async (s: GenieSnapshot) => { await act(async () => { push(s); }); await settle(); };
const tabs = () => [...box.querySelectorAll('[data-workspace-tab^="agent:"]')].map((tab) => tab.textContent);
const has = (action: string) => box.querySelector(`[data-top-bar] [data-action="${action}"]`) !== null;
async function open(): Promise<void> {
    const bridge = {
        snapshot: () => new Promise<GenieSnapshot>(() => {}), subscribe: (heard: (s: GenieSnapshot) => void) => { push = heard; return () => {}; },
        agentDetail: async () => detail, subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES, takeOver: () => new Promise(() => {}),
    } as unknown as GenieBridge;
    window.location.hash = `#genie://agent/${AGENT}`;
    await act(async () => { root.render(<App bridge={bridge} />); });
    await settle();
}

it('the agent is read before the workspaces: its page has a bar then, and its workspace’s once they come', async () => {
    await open();
    expect(box.querySelectorAll('[data-surface="agent"] [data-top-bar]').length, 'CONTROL: the page is there, with a bar of its own').toBe(1);
    expect(tabs(), 'CONTROL').toEqual([]);
    await send(estate(row(AGENT, 'atlas')));
    expect(box.querySelectorAll('[data-surface="agent"] [data-top-bar]').length).toBe(1);
    expect(tabs()).toEqual(['atlas']);
    expect([box.querySelector('[data-top-bar] [data-action="start"]') !== null, has('agent-more')]).toEqual([true, true]);
});

it('an agent added to the workspace has its tab at once, with nothing else on the page changed', async () => {
    await open();
    await send(estate(row(AGENT, 'atlas')));
    await send(estate(row(AGENT, 'atlas'), row('agent_kai', 'kai')));
    expect(tabs()).toEqual(['atlas', 'kai']);
    await send(estate(row(AGENT, 'atlas'), row('agent_kai', 'kai'), row('agent_nova', 'nova')));
    expect(tabs()).toEqual(['atlas', 'kai', 'nova']);
});
