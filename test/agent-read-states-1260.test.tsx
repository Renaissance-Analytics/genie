// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { useAgentDetail } from '../src/renderer/App.js';
import { useSnapshot, type SnapshotProblem } from '../src/renderer/use-snapshot.js';
import { EMPTY_SNAPSHOT, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { AgentReadProblem } from '../src/renderer/components/AgentReadState.js';
import { ChatMessages, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * AN AGENT THAT IS STILL READ, OR COULD NOT BE (Tynn #1260): its page was blank and its chat drew loading bars for good.
 * In words, in the chat and on the page: what is waited for, or why it did not come, with Retry.
 */
const WHY = 'the machine refused it';
let serial = 0, id = '', host: HTMLDivElement, root: Root;
const detail = (over: Partial<AgentDetail> = {}): AgentDetail => ({ agent: { id, name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'docs' }, session: null, rows: [], turns: 0, cost: null, refusal: null, ...over } as AgentDetail);
const at = (selector: string): HTMLElement | null => host.querySelector(selector);
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    id = `agent_read1260_${++serial}`;
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('what a window knows of a read', () => {
    let shown: ReturnType<typeof useAgentDetail>;
    function Probe({ bridge }: { bridge: GenieBridge }) { shown = useAgentDetail(bridge, id, false); return null; }

    it('a refused read says why, and Retry reads again', async () => {
        const agentDetail = vi.fn<(a: string) => Promise<AgentDetail | null>>().mockRejectedValueOnce(new Error(WHY)).mockResolvedValue(detail());
        await draw(<Probe bridge={{ agentDetail, subscribe: () => () => {}, subscribeAgent: () => () => {} } as unknown as GenieBridge} />);
        expect([shown.detail, shown.resolved, shown.problem?.reason]).toEqual([null, false, WHY]);
        await act(async () => { shown.problem!.retry(); });
        expect(agentDetail).toHaveBeenCalledTimes(2);
        expect([shown.detail?.agent.id, shown.resolved, shown.problem]).toEqual([id, true, undefined]);
    });

    it('Retry in one place reads it in the other too: the chat and the page never say two things of one agent', async () => {
        const seen: Record<string, ReturnType<typeof useAgentDetail>> = {};
        function Place({ bridge, name, of }: { bridge: GenieBridge; name: string; of: string }) { seen[name] = useAgentDetail(bridge, of, false); return null; }
        const other = `${id}_other`;
        let refused = true;
        const agentDetail = vi.fn(async (a: string) => { if (refused || a === other) throw new Error(WHY); return detail(); });
        const bridge = { agentDetail, subscribe: () => () => {}, subscribeAgent: () => () => {} } as unknown as GenieBridge;
        await draw(<><Place bridge={bridge} name="page" of={id} /><Place bridge={bridge} name="chat" of={id} /><Place bridge={bridge} name="other" of={other} /></>);
        expect([seen.page?.problem?.reason, seen.chat?.problem?.reason, seen.other?.problem?.reason]).toEqual([WHY, WHY, WHY]);
        refused = false;
        await act(async () => { seen.chat!.problem!.retry(); });
        expect([seen.chat?.detail?.agent.id, seen.chat?.problem]).toEqual([id, undefined]);
        expect([seen.page?.detail?.agent.id, seen.page?.problem]).toEqual([id, undefined]);
        // CONTROL: another agent's is left as it is, and nothing is read twice.
        expect(seen.other?.problem?.reason).toBe(WHY);
        expect(agentDetail.mock.calls.map(([a]) => a)).toEqual([id, id, other, id, id]);
    });

    it('what is shown stays when it is not kept up any more, with why, until it is again', async () => {
        let say: (reason: string | null) => void = () => {};
        const bridge = { agentDetail: async () => detail(), subscribe: () => () => {}, subscribeAgent: (_a: string, _c: unknown, onProblem: typeof say) => { say = onProblem; return () => {}; } } as unknown as GenieBridge;
        await draw(<Probe bridge={bridge} />);
        await act(async () => { say(WHY); });
        expect([shown.detail?.agent.id, shown.problem?.reason]).toEqual([id, WHY]);
        await act(async () => { say(null); });
        expect([shown.detail?.agent.id, shown.problem]).toEqual([id, undefined]);
    });
});

describe('what a window knows of the list of agents', () => {
    let problem: SnapshotProblem | null = null;
    function List({ bridge }: { bridge: Pick<GenieBridge, 'snapshot' | 'subscribe'> }) { const s = useSnapshot(bridge, (p) => { problem = p; }); return <output>{s.workspaces?.length ?? 'none'}</output>; }
    it('a refused read is said, and Retry reads again; a closed link is not said, as before', async () => {
        const snapshot = vi.fn<() => Promise<GenieSnapshot>>().mockRejectedValueOnce(new Error(WHY)).mockResolvedValue({ ...EMPTY_SNAPSHOT, workspaces: [] });
        await draw(<List bridge={{ snapshot, subscribe: () => () => {} }} />);
        expect([problem?.reason, host.textContent]).toEqual([WHY, 'none']);
        await act(async () => { problem!.retry(); });
        expect([problem, host.textContent]).toEqual([null, '0']);
        await draw(<List bridge={{ snapshot: async () => { throw new Error('the connection closed'); }, subscribe: () => () => {} }} />);
        expect(problem).toBeNull();
    });
});

describe('the agent’s page', () => {
    const row = (): AgentRow => ({
        id, name: 'atlas', provider: 'claude', workspaceId: 'docs', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [],
        step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
    });
    const page = (over: { detail?: AgentDetail; problem?: AgentReadProblem; list?: AgentReadProblem; unread?: true }) => (
        <Shell route={over.unread ? 'genie://dashboard' : `genie://agent/${id}?tab=stream`} listProblem={over.list} snapshot={over.unread ? EMPTY_SNAPSHOT : { ...EMPTY_SNAPSHOT, agents: [row()], workspaces: [{ id: 'docs', path: '/w', agentsKnown: true }] }} servable={['dashboard', 'agent']}
            agentDetail={over.detail ?? null} agentResolved={over.detail !== undefined} agentProblem={over.problem} selectedRowId={null} chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}}
            onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />);

    it('is never blank while it is read: it says so', async () => {
        await draw(page({}));
        await wait(300);
        expect(at('[data-surface="agent-reading"]')?.textContent).toContain('Reading atlas’s chat and work…');
    });

    it('says why it could not be read, and Retry asks again', async () => {
        const retry = vi.fn();
        await draw(page({ problem: { reason: WHY, retry } }));
        const said = at('[data-surface="agent-reading"] [role="alert"]')!;
        expect(said.textContent).toContain('atlas’s chat and work could not be read');
        expect(said.textContent).toContain(WHY);
        await act(async () => { said.querySelector<HTMLElement>('[data-action="agent-read-retry"]')!.click(); });
        expect(retry).toHaveBeenCalledTimes(1);
    });

    it('keeps what it shows and says it may be old', async () => {
        await draw(page({ detail: detail(), problem: { reason: WHY, retry: () => {} } }));
        expect(at('[data-agent-read="stale"]')?.textContent).toContain(WHY);
        expect(at('[data-surface="agent-reading"]')).toBeNull();
    });

    it('a list of agents that could not be read is said in place of loading, with Retry; one that stands still, over it', async () => {
        const retry = vi.fn();
        await draw(page({ unread: true, list: { reason: WHY, retry } }));
        expect(at('[data-dashboard="loading"]')).toBeNull();
        expect(at('[data-surface="agents-unread"]')?.textContent).toContain(WHY);
        await act(async () => { at('[data-surface="agents-unread"] [data-action="agent-read-retry"]')!.click(); });
        expect(retry).toHaveBeenCalledTimes(1);
        await draw(page({ detail: detail(), list: { reason: WHY, retry } }));
        expect(at('[data-surface="agents-stale"]')?.textContent).toContain(WHY);
        // CONTROL: with nothing wrong it is loading, as before.
        await draw(page({ unread: true }));
        expect(at('[data-dashboard="loading"]')).not.toBeNull();
    });

    it('says its earlier work is still read; CONTROL: nothing once it is there', async () => {
        await draw(page({ detail: detail({ rowsPending: true }) }));
        await wait(300);
        expect(at('[data-agent-read="reading"]')?.textContent).toContain('Reading atlas’s earlier work…');
        await draw(page({ detail: detail() }));
        await wait(300);
        expect(at('[data-agent-read]')).toBeNull();
    });
});

describe('the chat', () => {
    const chat = (loaded: boolean, problem?: AgentReadProblem) => {
        const thread: ChatThread = { agentId: id, name: 'atlas', fidelity: 'declared', unread: null, messages: [], loaded };
        return <ChatMessages messages={[]} thread={thread} refs={{ files: false, agents: [], workspaces: [] }} mailOnly={false} readProblem={problem} />;
    };

    it('says why there is no conversation in place of the loading bars, and Retry asks again', async () => {
        const retry = vi.fn();
        await draw(chat(false, { reason: WHY, retry }));
        expect(at('[data-chat-loading]')).toBeNull();
        expect(at('[data-agent-read="problem"]')?.textContent).toContain(WHY);
        await act(async () => { at('[data-action="agent-read-retry"]')!.click(); });
        expect(retry).toHaveBeenCalledTimes(1);
        // CONTROL: with nothing wrong it is loading, as before.
        await draw(chat(false));
        expect(at('[data-chat-loading]')).not.toBeNull();
    });

    it('a conversation that stands still says so under its messages', async () => {
        await draw(chat(true, { reason: WHY, retry: () => {} }));
        expect(at('[data-agent-read="stale"]')?.textContent).toContain(WHY);
        await draw(chat(true));
        expect(at('[data-agent-read]')).toBeNull();
    });

    it('a phone’s chat says it too', async () => {
        const phone = (problem?: AgentReadProblem) => <MobileAgent detail={detail({ rowsPending: true })} readProblem={problem} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} />;
        await draw(phone({ reason: WHY, retry: () => {} }));
        expect(at('[data-mobile-chat-loading]')).toBeNull();
        expect(at('[data-agent-read="problem"]')?.textContent).toContain(WHY);
        await draw(phone());
        expect(at('[data-mobile-chat-loading]')).not.toBeNull();
    });
});
