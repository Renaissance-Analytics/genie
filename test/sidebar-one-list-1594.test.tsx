// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { RailItem } from '../src/core/rail-view.js';
import type { WindowScope } from '../src/core/workspace-window.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieSnapshot } from '../src/renderer/bridge.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE SIDEBAR HAS ONE LIST, THE WORKSPACES (Tynn #1594; the person using it, 2026-12-30: "get rid of the Agent view for the
 * sidebar. It's not needed now that we have a cleaner dashboard"). What its rows offered is on the Dashboard's rows and the
 * agent's page. A Genie that was closed with that list open has the choice stored still, and shows the workspaces.
 */
const agent = (id: string, workspaceId: string, over: Partial<AgentRow> = {}): AgentRow => ({
    id, name: id.slice(2), workspaceId, state: 'idle', provider: 'claude', fidelity: 'declared', duration: null, ask: null, reason: null, fixes: [],
    step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const ws = (id: string, over: Partial<RailItem> = {}): RailItem => ({ id, path: `/w/${id}`, name: id, count: 1, alert: null, ...over });
const AS_LEFT = { 'genie.rail.view': 'agents' };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    window.localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    window.localStorage.clear();
});
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const listed = () => all('[data-workspace]').map((e) => e.dataset['workspace']);
/** Nothing of the list that was: no switch, no row, no filter for it. */
const nothingOfAgents = () => {
    expect(all('[data-rail-view], [data-rail-view-toggle], [data-rail-agent]')).toEqual([]);
    expect(all('[data-rail] [aria-label="Agents"], [data-rail] [aria-label="Workspaces"][aria-pressed], [data-rail] [aria-label="Filter agents"]')).toEqual([]);
};

describe('the sidebar', () => {
    const draw = (stored: Record<string, string>) => {
        const kept = new Map(Object.entries(stored));
        const pressed: string[] = [];
        act(() => root.render(
            <Sidebar route="genie://dashboard" deckCount={0} workspaces={[ws('alpha'), ws('beta'), ws('zz', { asleep: true })]} available={['dashboard', 'genie', 'workspace', 'settings']}
                onNavigate={(route) => pressed.push(route)} onAddWorkspace={() => pressed.push('add')} onWakeWorkspace={() => {}}
                railStorage={{ getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } }}
                // The whole roster, as it was handed over before: still no agent.
                {...({ agents: [agent('a_atlas', 'alpha')] } as object)} />,
        ));
        return pressed;
    };

    it.each([['whole', {}], ['as its icons', { 'genie.rail.collapsed': '1' }]] as const)('%s: a stored "agents" gives the workspaces, and no way to switch', (_how, more) => {
        draw({ ...AS_LEFT, ...more });
        expect(listed()).toEqual(['alpha', 'beta']);
        nothingOfAgents();
    });

    it.each([['whole', {}, ['collapse', 'system', 'hibernated', 'add-workspace']], ['as its icons', { 'genie.rail.collapsed': '1' }, ['expand', 'hibernated', 'add-workspace']]] as const)('%s: its buttons are these, in this order, and the last two work', (_how, more, tools) => {
        const pressed = draw({ ...AS_LEFT, ...more });
        expect(all('[data-rail] [data-rail-tool]').map((e) => e.dataset['railTool'])).toEqual(tools);
        if (tools[0] === 'collapse') expect(all('[data-rail-tools] button').map((e) => e.dataset['railTool'])).toEqual(tools);
        act(() => host.querySelector<HTMLElement>('[data-rail-tool="hibernated"]')!.click());
        expect(listed()).toEqual(['alpha', 'beta', 'zz']);
        act(() => host.querySelector<HTMLElement>('[data-rail-tool="add-workspace"]')!.click());
        expect(pressed).toEqual(['add']);
    });

    it('the list scrolls by itself, below the rows and the filter, which stay', () => {
        draw(AS_LEFT);
        const list = host.querySelector<HTMLElement>('[data-rail-list]')!;
        for (const name of ['min-h-0', 'flex-1', 'overflow-y-auto']) expect(list.classList.contains(name), name).toBe(true);
        expect(list.querySelectorAll('[data-workspace]')).toHaveLength(2);
        expect(list.querySelector('[data-nav="genie://dashboard"], [data-rail-filter]')).toBeNull();
        expect(all('[data-nav="genie://dashboard"], [data-rail-filter]')).toHaveLength(2);
    });

    it('the filter is the workspaces’, and narrows them', () => {
        draw(AS_LEFT);
        const input = host.querySelector<HTMLInputElement>('[data-rail-filter]')!;
        expect([input.placeholder, input.getAttribute('aria-label')]).toEqual(['Filter workspaces…', 'Filter workspaces']);
        act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'bet'); input.dispatchEvent(new Event('input', { bubbles: true })); });
        expect(listed()).toEqual(['beta']);
    });
});

describe('the window', () => {
    const snapshot: GenieSnapshot = {
        ...EMPTY_SNAPSHOT,
        workspaces: [{ id: 'alpha', name: 'alpha', path: '/w/alpha', agentsKnown: true }, { id: 'beta', name: 'beta', path: '/w/beta', agentsKnown: true }],
        hibernatedWorkspaces: [{ id: 'zz', name: 'zz', path: '/w/zz', asleep: true }],
        agents: [agent('a_atlas', 'alpha'), agent('a_lark', 'beta'), agent('a_ghost', 'zz')], osAgent: agent('a_genie', '__genie__'),
    };
    const draw = (scope: WindowScope, more: object = {}) => {
        const chats: string[] = [], pages: string[] = [];
        window.localStorage.setItem('genie.rail.view', 'agents');
        act(() => root.render(
            <Shell route={scope.kind === 'workspace' ? 'genie://workspace/alpha' : 'genie://dashboard'} snapshot={snapshot} windowScope={scope} servable={['dashboard', 'agent', 'workspace']} agentDetail={null} agentResolved={false}
                selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES} onNavigate={(route) => pages.push(route)} onOpenAgent={() => {}} onChatAgent={(id) => chats.push(id)}
                onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null}
                onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} {...more} />,
        ));
        return { chats, pages };
    };

    it.each([['on this machine', {}], ['on another machine', { remote: { host: 'studio', driver: null, driving: true, locked: false, viewOnly: false, onTakeControl: () => {} } }]] as const)('%s: left with the agents open, it starts with the workspaces; an agent is reached on the Dashboard, which stays', (_where, more) => {
        const { chats, pages } = draw({ kind: 'workstation' }, more);
        expect(all('[data-rail] [data-workspace]').map((e) => e.dataset['workspace'])).toEqual(['alpha', 'beta']);
        nothingOfAgents();
        act(() => host.querySelector<HTMLElement>('[data-dashboard-list] [data-agent="a_lark"]')!.click());
        expect([chats, pages]).toEqual([['a_lark'], []]);
        // One of a hibernated workspace is a ghost on the Dashboard too.
        expect(all('[data-agent="a_ghost"]')).toEqual([]);
    });

    it('held to one workspace: it has no sidebar, and nothing of the list elsewhere', () => {
        draw({ kind: 'workspace', workspaceId: 'alpha', readonly: false } as WindowScope);
        expect(all('main')).toHaveLength(1);
        expect(all('[data-rail]')).toEqual([]);
        nothingOfAgents();
    });
});
