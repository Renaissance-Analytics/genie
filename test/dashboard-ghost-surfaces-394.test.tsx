// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// The whole sidebar: under 1068 px it is its icons (Tynn #1306).
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
const ghost = { id: 'ghost', name: 'Hibernated project', path: '/ghost', asleep: true, agentsKnown: false };
const snapshot = { ...EMPTY_SNAPSHOT, agents: [], workspaces: [{ id: 'awake', name: 'Active project', path: '/awake', asleep: false, agentsKnown: true }], hibernatedWorkspaces: [ghost], deckItems: [], workstation: { name: 'test', healthy: true } } as GenieSnapshot;
let root: Root | null = null;
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ''; localStorage.clear(); });
const shell = (route: string) => <Shell route={route} snapshot={snapshot} servable={['dashboard', 'agent', 'workspace', 'flows', 'knowledge', 'settings']}
    agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
    onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}}
    onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />;

describe('story394: the sidebar is the only ghost-workspace surface', () => {
    it('hides an agent page already cached when its workspace hibernates, including a stopped agent with no new events', () => {
        const detail = { agent: { id: 'dormant', name: 'Dormant cached agent', workspaceId: 'ghost', provider: 'codex', fidelity: 'declared', cwd: '/ghost' }, session: null, rows: [], turns: 0, cost: null, refusal: null };
        const props = { ...shell('genie://agent/dormant').props, agentDetail: detail as never, agentResolved: true };
        const html = renderToStaticMarkup(<Shell {...props} />);
        expect(html).not.toContain('data-agent-in-workspace');
        expect(html).not.toContain('Dormant cached agent');
    });
    it.each(['genie://dashboard', 'genie://deck', 'genie://flows', 'genie://knowledge', 'genie://settings'])('%s only renders a ghost in the explicitly expanded sidebar', (route) => {
        localStorage.setItem('genie.rail.showHibernated', '1');
        const container = document.createElement('div'); container.innerHTML = renderToStaticMarkup(shell(route));
        const rail = container.querySelector('[data-rail]');
        expect(rail?.textContent).toContain('Hibernated project');
        rail?.remove();
        expect(container.textContent).not.toContain('Hibernated project');
        expect(container.querySelector('[data-workspace="ghost"], [data-agent-workspace="ghost"]')).toBeNull();
    });
    it('does not force an asleep workspace into the sidebar merely because its old route is current', () => {
        const html = renderToStaticMarkup(<Sidebar route="genie://workspace/ghost" deckCount={0} workspaces={[ghost as never]} available={['dashboard', 'workspace']} onNavigate={() => {}} />);
        expect(html).not.toContain('data-workspace="ghost"');
        expect(html).toContain('data-rail-tool="hibernated"');
    });
    it('redocks an explicitly shown ghost through its callback instead of navigating into stale data', () => {
        localStorage.setItem('genie.rail.showHibernated', '1');
        const navigate = vi.fn(), wake = vi.fn();
        const container = document.createElement('div'); document.body.append(container); root = createRoot(container);
        const props = { route: 'genie://dashboard', deckCount: 0, workspaces: [ghost], available: ['dashboard', 'workspace'], onNavigate: navigate, onWakeWorkspace: wake } as unknown as Parameters<typeof Sidebar>[0];
        act(() => root!.render(<Sidebar {...props} />));
        const entry = container.querySelector<HTMLElement>('[data-workspace="ghost"]'); expect(entry).not.toBeNull();
        act(() => entry!.click());
        expect(wake).toHaveBeenCalledWith('ghost');
        expect(navigate).not.toHaveBeenCalled();
    });
    it('the phone’s workspace picker rejects ghost records, including an older host’s asleep rows', () => {
        const html = renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={[]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} workspaces={[...snapshot.workspaces!, ghost]} onSelectWorkspace={() => {}} />);
        expect(html).toContain('Active project');
        expect(html).not.toContain('Hibernated project');
    });
    it('on the phone too, what a sleeping workspace waits for is shown; its other questions are not (Tynn #1778)', () => {
        const item = (id: string, title: string, more = {}) => ({ id, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: 'ghost', title, blocking: false, priority: 'normal', at: 1, forwardedFrom: null, answer: { kind: 'inline', options: [{ id: 'go', label: 'Go on with it', tone: 'neutral' }] }, ...more });
        const html = renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={[item('a', 'Its move waits', { whileAsleep: true }), item('b', 'Its old question')] as never} answering={null} onAnswer={() => {}} onDisconnect={() => {}} workspaces={[...snapshot.workspaces!, ghost]} onSelectWorkspace={() => {}} />);
        expect(html).toContain('Its move waits');
        expect(html).not.toContain('Its old question');
    });
    it('an estate with only ghosts is not first-run onboarding', () => {
        const empty = { ...snapshot, workspaces: [] };
        const props = { ...shell('genie://dashboard').props, snapshot: empty };
        const html = renderToStaticMarkup(<Shell {...props} />);
        expect(html).not.toContain('Nothing is being worked on yet');
        expect(html).toContain('data-dashboard-no-active-workspaces');
    });
});
