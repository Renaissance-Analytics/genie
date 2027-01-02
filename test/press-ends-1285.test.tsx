// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askedOf } from '../src/core/account-settings.js';
import { turnNamed } from '../src/core/agent-view.js';
import { workspacePress } from '../src/core/feature-press.js';
import { HOST_ACTIONS, type HostActionName } from '../src/core/host-actions.js';
import { everyWorkspace, pressOver, type HostSays } from '../src/core/press-over.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { HostButton, hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { TurnStop } from '../src/renderer/components/TurnStop.js';

/**
 * A PRESS ENDS WITH WHAT IT WAS ABOUT (Tynn #1285): a stop with its turn, a start once the agent runs, and so on, answered or
 * not. The wait for the host does not count the person's own time, and a refusal is said at one button.
 */
function gate<T>() { let settle: (v: T) => void = () => {}; const answer = new Promise<T>((ok) => { settle = ok; }); return { settle, answer }; }
let root: Root; let box: HTMLElement; let n = 0;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); n += 1; });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const button = (i = 0) => [...box.querySelectorAll<HTMLButtonElement>('[data-host-action]')][i]!;
const press = (i = 0) => act(async () => { button(i).click(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const says = (s: HostSays) => act(async () => { hostSays(s); });
const refusals = () => [...document.querySelectorAll<HTMLElement>('[data-action-refused]')];
/** The button a refusal hangs at. */
const at = (one: HTMLElement) => { const id = one.querySelector('[id]')?.id; return [...box.querySelectorAll('[data-host-action]')].findIndex((b) => id !== undefined && b.getAttribute('aria-describedby') === id); };
const session = (over: Partial<LiveSession>): LiveSession => ({ running: true, turnState: 'working', cancelTurn: true, failure: null, startedAt: 1_000, turnsEnded: 0, ...over }) as LiveSession;
const agentSays = (id: string, s: LiveSession | null): HostSays => ({ sessions: new Map([[id, s]]) });

describe('a stop belongs to its turn', () => {
    const one = session({}), two = session({ turnsEnded: 1 });
    const stop = (s: LiveSession, onStop: () => unknown) => draw(<TurnStop of={`t${n}`} turn={turnNamed(s)} onStop={onStop} />);

    it('a refusal from turn 1 is not on turn 2’s button', async () => {
        await stop(one, () => Promise.resolve({ ok: false, reason: 'no-turn' }));
        await press();
        expect(refusals()).toHaveLength(1);
        await stop(two, () => undefined);
        expect(refusals()).toHaveLength(0);
    });

    it('an unanswered stop of turn 1 leaves turn 2’s Stop pressable, and its late answer is not said there', async () => {
        const g = gate<unknown>();
        await stop(one, () => g.answer);
        await press();
        await pass(NO_ANSWER_MS + 100);
        expect(button().disabled).toBe(true);
        const second = vi.fn(() => new Promise(() => {}));
        await stop(two, second);
        expect(button().disabled).toBe(false);
        expect(button().textContent).toContain('Stop this turn');
        await act(async () => { g.settle({ ok: false, reason: 'no-turn' }); });
        expect(refusals()).toHaveLength(0);
        await press();
        expect(second).toHaveBeenCalledTimes(1);
    });

    it('each turn, each run and a retry that waits have names of their own; one turn keeps its name', () => {
        const names = [one, two, session({ startedAt: 2_000 }), session({ overloadRetry: { attempt: 1 } as unknown as NonNullable<LiveSession['overloadRetry']> })].map(turnNamed);
        expect(new Set(names).size).toBe(4);
        expect(turnNamed(session({ stopAsked: true, contextUsed: 5 }))).toBe(names[0]);
    });
});

describe('a press the host never answered ends when the host shows its outcome', () => {
    const start = (run: () => unknown) => draw(<HostButton action="agent.start" of={`t${n}`} run={run}>Start</HostButton>);

    it('an unanswered Start, the agent runs and stops again: Start can be pressed', async () => {
        const run = vi.fn(() => new Promise(() => {}));
        await says(agentSays(`t${n}`, null));
        await start(run);
        await press();
        await pass(NO_ANSWER_MS + 100);
        expect(button().disabled).toBe(true);
        // The phone draws no Start while the agent runs.
        await draw(null);
        await says(agentSays(`t${n}`, session({})));
        await says(agentSays(`t${n}`, session({ running: false })));
        await start(run);
        expect(button().disabled).toBe(false);
        await press();
        expect(run).toHaveBeenCalledTimes(2);
    });

    it('why it did not start goes once the agent runs', async () => {
        await says(agentSays(`t${n}`, null));
        await start(() => Promise.resolve({ ok: false, reason: 'Not now.' }));
        await press();
        expect(refusals()).toHaveLength(1);
        await says(agentSays(`t${n}`, null));
        expect(refusals()).toHaveLength(1);
        await says(agentSays(`t${n}`, session({})));
        expect(refusals()).toHaveLength(0);
    });

    // Every action that is not safe to repeat: what the host said before, and what it says when the press is over.
    const row = (r: object): HostSays => ({ rows: [{ id: 'a', ...r }] });
    const places = (of: string, ...list: { id: string; working?: boolean; plans?: string[] }[]): HostSays => ({ places: { of, list: list.map((p) => ({ working: false, plans: [], ...p })) } });
    const ENDS: Partial<Record<HostActionName, readonly [HostSays, HostSays]>> = {
        'contacts.invite': [{ invitations: { of: 'a', ids: ['1'] } }, { invitations: { of: 'a', ids: ['1', '2'] } }],
        'agent.mount': [{ rows: [] }, { rows: [{ id: 'agent_1', workspaceId: 'ws', name: 'a' }] }],
        'agent.unmount': [row({}), { rows: [] }],
        'agent.delete': [row({}), { rows: [] }],
        'agent.start': [agentSays('a', null), agentSays('a', session({}))],
        'agent.start-fix': [agentSays('a', null), agentSays('a', session({}))],
        'queue.send-all': [agentSays('a', null), agentSays('a', session({}))],
        'agent.stop': [agentSays('a', session({})), agentSays('a', session({ running: false }))],
        'agent.restart': [agentSays('a', session({})), agentSays('a', session({ startedAt: 2_000 }))],
        'agent.switch-provider': [row({ provider: 'claude' }), row({ provider: 'codex' })],
        'agent.stop-turn': [agentSays('a', session({})), agentSays('a', session({ turnState: 'idle' }))],
        'agent.resume-limit': [row({ limit: { state: 'needs-person' } }), row({ limit: { state: 'open' } })],
        'agent.account-retry': [row({ accountPaused: { reason: 'billing_error' } }), row({ accountPaused: null })],
        'access.new-link': [{ links: { of: 'a', ids: ['1'] } }, { links: { of: 'a', ids: ['1', '2'] } }],
        'accounts.switch': [{ accounts: [{ id: 'a', label: 'One', active: false }] }, { accounts: [{ id: 'a', label: 'One', active: true }] }],
        'accounts.read-usage': [{ accounts: [{ id: 'a', label: 'One', active: false }] }, { accounts: [{ id: 'a', label: 'One', active: false, usage: { state: 'reading' } }] }],
        'accounts.test': [{ accounts: [{ id: 'a', label: 'One', active: false }] }, { accounts: [{ id: 'a', label: 'One', active: false, test: { state: 'running' } }] }],
        'accounts.keep-key': [{ accounts: [] }, { accounts: [{ id: 'x', label: 'One', active: false }] }],
        'accounts.dismiss-offer': [{ offers: [{ id: 'a' }] }, { offers: [] }],
        'deploy.plan': [places('w', { id: 'a', plans: ['1'] }), places('w', { id: 'a', plans: ['1', '2'] })],
        'deploy.forget': [places('w', { id: 'a' }, { id: 'b' }), places('w', { id: 'b' })],
        'flow.stop': [{ flows: [{ flowId: 'a', at: '1' }] }, { flows: [{ flowId: 'a', at: '2' }] }],
        'workspace.hibernate': [{ workspaces: [{ id: 'a' }] }, { workspaces: [{ id: 'a', asleep: true }] }],
        'workspace.remove': [{ workspaces: [{ id: 'a' }, { id: 'b' }] }, { workspaces: [{ id: 'b' }] }],
        'mcp.retry': [{ mcp: { trying: true } }, { mcp: { trying: false } }],
        'update.download': [{ update: { phase: 'available' } }, { update: { phase: 'downloading' } }],
        'update.install': [{ update: { phase: 'downloaded' } }, { update: { phase: 'installing' } }],
        'update.force': [{ update: { phase: 'installing', installing: { step: 'waiting' } } }, { update: { phase: 'installing', installing: { step: 'agents' } } }],
    };

    it('each action that cannot be repeated has its outcome', () => {
        // `feature.once` is over when the host no longer lists it: test/act-button-1285.test.tsx.
        expect([...Object.keys(ENDS), 'feature.once'].sort()).toEqual((Object.keys(HOST_ACTIONS) as HostActionName[]).filter((a) => !HOST_ACTIONS[a].again).sort());
    });

    it('a workspace that is hibernated is listed apart by the host: hibernating it is over, and it was not removed', () => {
        const before = { workspaces: everyWorkspace({ workspaces: [{ id: 'a' }, { id: 'b' }] }) }, slept = { workspaces: everyWorkspace({ workspaces: [{ id: 'b' }], hibernatedWorkspaces: [{ id: 'a', asleep: true }] }) };
        const of = workspacePress('workspace.hibernate', 'a').of;
        expect([pressOver('workspace.hibernate', of, before, slept), pressOver('workspace.remove', of, before, slept), pressOver('workspace.remove', of, before, { workspaces: everyWorkspace({ workspaces: [{ id: 'b' }], hibernatedWorkspaces: [] }) })]).toEqual([true, false, true]);
        expect(everyWorkspace({ workspaces: null, hibernatedWorkspaces: [] })).toBeUndefined();
    });

    it.each(Object.entries(ENDS) as [HostActionName, readonly [HostSays, HostSays]][])('%s: its outcome ends it; the same said again, another one’s, or nothing said, does not', (action, [before, now]) => {
        // An agent is mounted by its workspace and name: it has no id before.
        // An account being added goes by a mark of the name it was given: it has no id before either (Tynn #1452).
        const of = (id: string) => (action === 'agent.mount' ? `ws/${id}` : action === 'accounts.keep-key' ? askedOf({ kind: 'use-another', method: 'console', label: id === 'a' ? 'One' : 'Other' }) : action === 'workspace.hibernate' || action === 'workspace.remove' ? workspacePress(action, id).of : id);
        expect(pressOver(action, of('a'), before, now)).toBe(true);
        expect(pressOver(action, of('a'), before, before)).toBe(false);
        // Pressed while it already read so: that is not this press's outcome.
        expect(pressOver(action, of('a'), now, now)).toBe(false);
        expect(pressOver(action, of('a'), before, {})).toBe(false);
        if (!action.startsWith('update.') && action !== 'mcp.retry') expect(pressOver(action, of('b'), before, now)).toBe(false);
    });

    it('"Move now" refused because Genie is about to stop: that goes once it no longer is, and not before (Tynn #1542)', async () => {
        const waits = (id: string, on: boolean) => ({ id, ...(on ? { waitsForUpdate: true as const } : {}) });
        await says({ rows: [waits('x', true), waits('y', true)] });
        await draw(<HostButton action="accounts.move-now" of={`t${n}`} run={() => Promise.resolve({ ok: false, reason: 'Genie is about to stop, so nothing was moved. Try again once it is back.' })}>Move now</HostButton>);
        await press();
        expect(refusals()).toHaveLength(1);
        // One of them is stopped, the other still waits.
        await says({ rows: [waits('x', false), waits('y', true)] });
        await says({ accounts: [] });
        expect(refusals()).toHaveLength(1);
        await says({ rows: [waits('x', false), waits('y', false)] });
        expect(refusals()).toHaveLength(0);
        expect(button().disabled).toBe(false);
        // Refused for another reason, with no update in sight: it stays until it is read.
        await press();
        await says({ rows: [waits('x', false)] });
        expect(refusals()).toHaveLength(1);
    });

    it('and the row of each agent says that Genie waits to update', () => {
        const live = { ...session({}), pendingApproval: null, waitsForUpdate: true } as LiveSession, agent = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
        expect(agentRowFor(agent, live, () => 2_000).waitsForUpdate).toBe(true);
        expect(agentRowFor(agent, { ...live, waitsForUpdate: undefined }, () => 2_000).waitsForUpdate).toBeUndefined();
    });

    it('what one part of the window passes on leaves what another said as it was', async () => {
        // Pressed on a page that is a moment behind the list: the list already reads as if nothing held the agent.
        const open = { rows: [{ id: `t${n}`, limit: { state: 'open' } }] };
        await says(open);
        await draw(<HostButton action="agent.resume-limit" of={`t${n}`} run={() => new Promise(() => {})}>Resume now</HostButton>);
        await press();
        await says({ update: { phase: 'available' } });
        await says(open);
        expect(button().disabled).toBe(true);
        await says({ rows: [{ id: `t${n}`, limit: { state: 'paused' } }] });
        await says(open);
        expect(button().disabled).toBe(false);
    });

    it('a new link is told from what another list has, and from one that ended (Tynn #1292)', () => {
        const links = (of: string, ...ids: string[]): HostSays => ({ links: { of, ids } });
        expect(pressOver('access.new-link', 'a', links('a', '1'), links('b', '1', '2'))).toBe(false);
        expect(pressOver('access.new-link', 'a', links('b', '1'), links('a', '1', '2'))).toBe(false);
        expect(pressOver('access.new-link', 'a', links('a', '1', '2'), links('a', '1'))).toBe(false);
        expect(pressOver('access.new-link', 'a', links('a'), links('a', '1'))).toBe(true);
    });

    it('a deployment that was asked for: its plan waits, or it is under way; of another place or workspace it says nothing (Tynn #883)', () => {
        const was = places('w', { id: 'a', plans: ['1'] }, { id: 'b' });
        expect(pressOver('deploy.plan', 'a', was, places('w', { id: 'a', working: true }, { id: 'b' }))).toBe(true);
        expect(pressOver('deploy.plan', 'a', was, places('w', { id: 'a' }, { id: 'b', working: true, plans: ['2'] }))).toBe(false);
        expect(pressOver('deploy.plan', 'a', places('w', { id: 'a', working: true }), places('w', { id: 'a', working: true }))).toBe(false);
        expect(pressOver('deploy.plan', 'a', places('v'), places('w', { id: 'a', plans: ['1'] }))).toBe(false);
        expect(pressOver('deploy.forget', 'a', was, places('v'))).toBe(false);
        expect(pressOver('deploy.forget', 'a', was, was)).toBe(false);
    });

    it('an account that was added is there: the yes to it is over (Tynn #1205)', () => {
        const one = { id: 'x', label: 'Studio', active: false }, adding = (label: string) => askedOf({ kind: 'use-another', method: 'console', label });
        expect(pressOver('accounts.switch', adding('Studio'), { accounts: [] }, { accounts: [one] })).toBe(true);
        expect(pressOver('accounts.switch', adding('Other'), { accounts: [] }, { accounts: [one] })).toBe(false);
    });

    it('a restart is over when the new run is coming up, not when the old one stops', () => {
        const was = agentSays('a', session({}));
        expect(pressOver('agent.restart', 'a', was, agentSays('a', session({ running: false })))).toBe(false);
        expect(pressOver('agent.restart', 'a', was, agentSays('a', session({ starting: true })))).toBe(true);
    });

    it('Genie’s own tools serve again: Try again is over', () => {
        expect(pressOver('mcp.retry', '', { mcp: { trying: false } }, { mcp: null })).toBe(true);
    });
});

describe('the person’s own time', () => {
    it('while they choose a folder no clock runs and no second picker opens; the wait starts when it is chosen', async () => {
        const picker = gate<string | null>(), host = gate<unknown>(); const open = vi.fn(() => picker.answer), asked = vi.fn(() => host.answer);
        await draw(<HostButton action="repo.locate" of={`t${n}`} run={async (theirs) => { const path = await theirs(open()); return path === null ? undefined : asked(); }}>Locate repo</HostButton>);
        await press();
        await pass(NO_ANSWER_MS * 3);
        expect(button().textContent).not.toContain('No answer yet');
        await press();
        expect(open).toHaveBeenCalledTimes(1);
        await act(async () => { picker.settle('/repos/one'); });
        expect(asked).toHaveBeenCalledTimes(1);
        await pass(NO_ANSWER_MS - 100);
        expect(button().textContent).not.toContain('No answer yet');
        await pass(200);
        expect(button().textContent).toContain('No answer yet');
        await act(async () => { host.settle({ ok: true }); });
        expect(button().textContent).toContain('Locate repo');
    });

    it('a picker that is cancelled leaves the button as it was', async () => {
        const picker = gate<string | null>();
        await draw(<HostButton action="repo.locate" of={`t${n}`} run={async (theirs) => { await theirs(picker.answer); }}>Locate repo</HostButton>);
        await press();
        await act(async () => { picker.settle(null); });
        await pass(NO_ANSWER_MS * 2);
        expect(button().disabled).toBe(false);
        expect(button().textContent).toBe('Locate repo');
        expect(refusals()).toHaveLength(0);
    });
});

describe('a refusal is said once', () => {
    const g = () => gate<unknown>();
    const bar = (run: () => unknown) => <HostButton key="bar" action="agent.stop" of={`t${n}`} run={run}>Bar</HostButton>;
    const chat = (run: () => unknown) => <HostButton key="chat" action="agent.stop" of={`t${n}`} run={run}>Chat</HostButton>;

    it.each([[0, 1], [1, 0]])('at the button that was pressed (%i), and at the other only when that one is gone', async (pressed, other) => {
        const answer = g(); const run = () => answer.answer;
        await draw([bar(run), chat(run)]);
        await press(pressed);
        // Both show the work.
        expect([button(0), button(1)].map((b) => b.getAttribute('aria-busy'))).toEqual(['true', 'true']);
        await act(async () => { answer.settle({ ok: false, reason: 'Not now.' }); });
        expect(refusals()).toHaveLength(1);
        expect(at(refusals()[0]!)).toBe(pressed);
        await draw([other === 0 ? bar(run) : chat(run)]);
        expect(refusals()).toHaveLength(1);
        expect(at(refusals()[0]!)).toBe(0);
        await act(async () => { document.querySelector<HTMLElement>('[data-action="refusal-dismiss"]')!.click(); });
        expect(refusals()).toHaveLength(0);
    });
});

describe('a refusal nobody has put away yet', () => {
    it('is said by the button that is drawn next, when none was', async () => {
        const one = <HostButton action="agent.stop" of={`t${n}`} run={() => Promise.resolve({ ok: false, reason: 'Not now.' })}>Stop</HostButton>;
        await draw(one);
        await press();
        await draw(null);
        expect(refusals()).toHaveLength(0);
        await draw(one);
        expect(refusals()).toHaveLength(1);
        expect(at(refusals()[0]!)).toBe(0);
    });
});

describe('where it is wired', () => {
    const read = (file: string) => readFileSync(`src/renderer/${file}`, 'utf8');
    it('both Stops name their turn', () => {
        expect(read('Shell.tsx')).toContain('turnName={turnNamed(chatSession)}');
        expect(read('components/ChatFlyout.tsx')).toContain('turn={turnName}');
        expect(read('components/AgentView.tsx')).toContain('turn={turnNamed(session)}');
    });
    it('the window and the phone pass on what the host says', () => {
        expect(read('App.tsx').match(/useHostSays\(/g)).toHaveLength(2);
        expect(read('Shell.tsx')).toContain('useHostSays({ update: updateState ?? undefined })');
    });
    it('the window passes on its accounts (Tynn #1205)', () => {
        expect(read('App.tsx')).toContain('offers: accountsSnapshot?.offers, accounts: knownAccounts,');
    });
    it('the folder a repo is in now is the person’s to choose', () => {
        expect(read('App.tsx')).toContain('theirs(pickFolder(`Where is ${slug} now?');
        expect(read('components/Dashboard.tsx').match(/run=\{\(theirs\) => onLocateRepo\?\.\([^}]*, theirs\)\}/g)).toHaveLength(2);
    });
});
