import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { agentShells } from '../src/core/agent-shells.js';
import { statePill } from '../src/core/agent-view.js';
import { BackgroundCount, mayStillRun } from '../src/core/background-count.js';
import { chatContext } from '../src/core/chat-view.js';
import { cutWork } from '../src/core/cut-work.js';
import { statusOf } from '../src/core/dashboard-view.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { toStreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { ShellsPanel } from '../src/renderer/components/ShellsPanel.js';

/**
 * "N IN THE BACKGROUND" COUNTS WHAT RUNS IN THE BACKGROUND (Tynn #1624). An agent's bar said "3 in the background" while less ran there: the
 * number also counted a command that its helper waited for. One helper that is in a command is 1, in the agent's bar, the chat and on the Dashboard.
 */
let n = 0;
const wire = (update: Record<string, unknown>): TimedEvent => ({ id: `r${n += 1}`, event: toStreamEvent(update)!, at: 1_000 + n });
const task = (payload: Record<string, unknown>) => wire({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const live = (tasks: readonly Record<string, unknown>[]) => wire({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'background tasks' }, _meta: { 'particle.academy/background_tasks': tasks } });
const helper = (id: string, more: Record<string, unknown> = {}) => task({ event: 'started', taskId: id, toolUseId: `call-${id}`, taskType: 'local_agent', description: `helper ${id}`, isBackgrounded: true, ...more });
const command = (id: string, background: boolean, owner?: string) => task({ event: 'started', taskId: id, toolUseId: `call-${id}`, taskType: 'local_bash', description: `command ${id}`, isBackgrounded: background, ...(owner ? { parentTaskId: owner } : {}) });
const ended = (id: string) => task({ event: 'ended', taskId: id, toolUseId: `call-${id}`, status: 'completed' });

const session = (background: number): LiveSession => ({ running: true, turnState: 'idle', startedAt: 1, pendingApproval: null, failure: null, background } as unknown as LiveSession);
/** The number as each place says it, from the one the host gives. */
function places(rows: readonly TimedEvent[]): (string | null)[] {
    const s = session(new BackgroundCount().count(rows));
    const said = (text: string | null | undefined): string | null => /(\d+) in the background/.exec(text ?? '')?.[1] ?? null;
    return [
        said(statePill(s, () => 0).word),
        said(chatContext({ agent: { fidelity: 'declared', provider: 'claude' }, session: s, rows: [] } as never)?.text),
        said(statusOf(agentRowFor({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'ws' } as never, s, () => 2)).detail),
    ];
}

describe('the number', () => {
    it('ONE HELPER THAT IS IN A COMMAND IS ONE, in all three places', () => {
        const rows = [helper('h1'), command('c1', false, 'h1')];
        expect(places(rows)).toEqual(['1', '1', '1']);
        expect(agentShells(rows).count).toBe(1);
    });

    it('three helpers, each in a command, are three; the command each has in the background counts', () => {
        const rows = ['h1', 'h2', 'h3'].flatMap((h) => [helper(h), command(`${h}-c`, false, h)]);
        expect(places(rows)).toEqual(['3', '3', '3']);
        expect(places([...rows, command('b1', true, 'h1'), command('b2', true)])).toEqual(['5', '5', '5']);
    });

    it('a command put in the background while it runs counts from then on, whichever way it is said', () => {
        const rows = [helper('h1'), command('c1', false, 'h1')];
        expect(places([...rows, task({ event: 'updated', taskId: 'c1', patch: { isBackgrounded: true } })])).toEqual(['2', '2', '2']);
        expect(places([...rows, live([{ taskId: 'h1', taskType: 'local_agent' }, { taskId: 'c1', taskType: 'local_bash' }])])).toEqual(['2', '2', '2']);
    });

    it('a helper the agent waits for is at work like any other', () => {
        expect(places([helper('h1', { isBackgrounded: false }), command('c1', false, 'h1')])).toEqual(['1', '1', '1']);
    });

    it('CONTROL: once the helper is done nothing is said, and Claude Code’s own is left out as before', () => {
        expect(places([helper('h1'), command('c1', false, 'h1'), ended('c1'), ended('h1')])).toEqual([null, null, null]);
        expect(places([task({ event: 'started', taskId: 'own', taskType: 'local_bash', ambient: true, isBackgrounded: true })])).toEqual([null, null, null]);
        expect(places([command('b1', true)])).toEqual(['1', '1', '1']);
    });
});

describe('it agrees with what decides about a move and a restart', () => {
    it.each([
        ['a helper in a command', [helper('h1'), command('c1', false, 'h1')]],
        ['a command somebody waits for, alone', [command('c1', false)]],
        ['a helper, its own background command and one of the agent', [helper('h1'), command('b1', true, 'h1'), command('b2', true)]],
        ['nothing', [helper('h1'), ended('h1')]],
    ])('%s', (_what, rows) => {
        const cut = cutWork(rows, 9_000), count = agentShells(rows).count;
        expect(count).toBe(cut.subagents.length + cut.tasks.length);
        expect(mayStillRun(rows)).toHaveLength(count);
    });
});

/**
 * CAN IT GO ON ONCE ITS WAITER IS GONE, in no number, and be cut unseen? Measured with Claude Code 2.1.358 (2026-12-30), the command writing
 * a line a second: whoever stops the waiter ends the command too, and Claude reports it `stopped`. One that runs into its own timeout goes
 * on, and Claude says that it is in the background now. The rows are those it sent, in its order.
 */
describe('a command whose waiter is gone', () => {
    const stopped = (id: string) => task({ event: 'ended', taskId: id, toolUseId: `call-${id}`, status: 'stopped', summary: 'bash tick.sh' });
    const killed = (id: string) => task({ event: 'updated', taskId: id, patch: { status: 'killed', endTime: 5_000 } });
    const background = (id: string) => task({ event: 'updated', taskId: id, patch: { isBackgrounded: true } });
    const h1 = { taskId: 'h1', taskType: 'local_agent', description: 'helper h1' }, c1 = { taskId: 'c1', taskType: 'local_bash', description: 'command c1' };
    const inFront = () => [live([h1]), helper('h1'), command('c1', false, 'h1')];

    it.each([
        ['the person stops the turn, and it is the agent’s own', [command('c1', false), stopped('c1')]],
        ['the person stops the turn, and it is of a helper the agent waited for', [helper('h1', { isBackgrounded: false }), command('c1', false, 'h1'), stopped('c1'), killed('h1'), stopped('h1')]],
        ['its helper is stopped, by the person, by the agent, or with the agent’s next turn', [...inFront(), killed('h1'), stopped('h1'), live([]), stopped('c1')]],
    ])('%s: it ends too, and nothing runs', (_what, rows) => {
        expect(mayStillRun(rows)).toEqual([]);
        expect(places(rows)).toEqual([null, null, null]);
        expect(agentShells(rows).running).toEqual([]);
    });

    it('the limit strikes in the middle of the reply that asked for it: it goes on, and so does its waiter, which counts', () => {
        // Claude Code waits for the command first: for as long as it ran (40 s after the limit) it reported no end of the helper, nor of the turn.
        expect(mayStillRun(inFront())).toEqual(['subagent']);
        expect(places(inFront())).toEqual(['1', '1', '1']);
    });

    it('it runs into its own timeout: it goes on in the background, and counts, also once its helper is done', () => {
        const own = [command('c1', false), live([c1]), background('c1')];
        expect(places(own)).toEqual(['1', '1', '1']);
        const both = [...inFront(), live([h1, { ...c1, parentTaskId: 'h1' }]), background('c1')];
        expect(places(both)).toEqual(['2', '2', '2']);
        const alone = [...both, task({ event: 'updated', taskId: 'h1', patch: { status: 'completed', endTime: 5_000 } }), ended('h1'), live([{ ...c1, parentTaskId: 'h1' }])];
        expect(places(alone)).toEqual(['1', '1', '1']);
        expect(mayStillRun(alone)).toEqual(['shell']);
        expect(cutWork(alone, 9_000).tasks.map((t) => t.id)).toEqual(['c1']);
    });
});

describe('the Shells tab', () => {
    const html = (rows: readonly TimedEvent[]) => renderToStaticMarkup(<ShellsPanel shells={agentShells(rows)} agentName="atlas" provider="claude" />);

    it('still lists the command, and says why it is not in the number', () => {
        const out = html([helper('h1'), command('c1', false, 'h1')]);
        expect(out).toContain('data-shell="c1"');
        expect(out).toContain('data-agent-shells="1"');
        expect(/data-shell="c1".*?<\/li>/s.exec(out)?.[0]).toContain('· not in the background');
        expect(/data-shell="h1".*?<\/li>/s.exec(out)?.[0]).not.toContain('not in the background');
    });

    it('CONTROL: nothing of the kind on a command in the background, nor on one that has ended', () => {
        expect(html([command('b1', true)])).not.toContain('not in the background');
        expect(html([command('c1', false), ended('c1')])).not.toContain('not in the background');
    });
});
