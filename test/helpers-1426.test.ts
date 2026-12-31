import { describe, expect, it } from 'vitest';
import { agentShells } from '../src/core/agent-shells.js';
import { BackgroundCount } from '../src/core/background-count.js';
import { FAILED_AFTER_MS, FINISHED_AFTER_MS, helperEndWords, Helpers } from '../src/core/helpers.js';
import { cutWords, lastDid, LINE_REPORT, RAN_A_COMMAND, REPORT_START, reportStart } from '../src/core/helper-words.js';
import { toStreamEvent, type StreamEvent } from '../src/core/stream-event.js';

/**
 * AN AGENT'S HELPERS (Tynn #1426; the owner: "i do want status updates on what your helpers are doing since they are nto
 * reporting to chat. This should be a mechnism built into genie"). The rows are as prism-acp 0.48.0 sends them and in Claude
 * Code's real order: the list of what runs names a helper BEFORE its own `started`, every step of a helper's carries the id of
 * the call that first started it, through every resume, and a resume's `started` names the `SendMessage` call.
 */
const MIN = 60_000;
const wire = (update: Record<string, unknown>): StreamEvent => toStreamEvent(update)!;
const task = (payload: Record<string, unknown>) => wire({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const list = (...ids: string[]) => wire({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'background tasks' }, _meta: { 'particle.academy/background_tasks': ids.map((taskId) => ({ taskId, taskType: 'local_agent', description: 'Look into it' })) } });
const under = (parent?: string) => (parent ? { _meta: { 'particle.academy/parent_tool_call_id': parent } } : {});
const call = (toolCallId: string, name: string, parent?: string) => wire({ sessionUpdate: 'tool_call', toolCallId, name, title: name, status: 'pending', ...under(parent) });
const input = (toolCallId: string, rawInput: unknown, parent?: string) => wire({ sessionUpdate: 'tool_call_update', toolCallId, status: 'in_progress', rawInput, ...under(parent) });
const done = (toolCallId: string, parent?: string) => wire({ sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', ...under(parent) });
const you: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'And now?' };

const starts = (id: string, toolUseId: string, description = 'Look into it') => [list(id), task({ event: 'started', taskId: id, toolUseId, taskType: 'local_agent', description })];
const ends = (id: string, status = 'completed', summary = 'All of it is done.') => [list(), task({ event: 'ended', taskId: id, toolUseId: 'x', status, summary })];
function feed(h: Helpers, at: number, ...events: StreamEvent[]): Helpers {
    for (const e of events) h.take(e, at);
    return h;
}
const begun = (description?: string) => feed(new Helpers(), 1000, call('agent-1', 'Agent'), input('agent-1', { description: description ?? 'Look into it' }), ...starts('h1', 'agent-1', description));
/** A command the helper h1 starts in the background. */
const itsCommand = [call('c1', 'Bash', 'agent-1'), task({ event: 'started', taskId: 'sh1', toolUseId: 'c1', taskType: 'local_bash', description: 'tests' })];

describe('the list', () => {
    it('one at work: what it works on, since when, and what it did last and when', () => {
        const h = begun('Check the links');
        expect(h.view()).toEqual([{ id: 'h1', call: 'agent-1', on: 'Check the links', state: 'working', since: 1000, last: null }]);
        feed(h, 2000, call('t1', 'Read', 'agent-1'), input('t1', { file_path: '/home/shop/secret-plan.md' }, 'agent-1'));
        expect(h.view()[0]!.last).toEqual({ words: 'Read a file', at: 2000 });
        feed(h, 3000, done('t1', 'agent-1'));
        expect(h.view()[0]!.last).toEqual({ words: 'Read a file', at: 3000 });
        expect(JSON.stringify(h.view())).not.toContain('secret-plan');
    });

    it('named by the provider’s list before its own start, it is not shown until it is known whose it is', () => {
        const h = feed(new Helpers(), 1000, call('agent-1', 'Agent'), list('h1'));
        expect(h.view()).toEqual([]);
        feed(h, 1001, task({ event: 'started', taskId: 'h1', toolUseId: 'agent-1', taskType: 'local_agent', description: 'Look into it' }));
        expect(h.view().map((v) => v.state)).toEqual(['working']);
    });

    it('the agent’s own steps are no helper’s, and its own background command is no helper', () => {
        const h = feed(begun(), 2000, call('b1', 'Bash'), input('b1', { command: 'x', description: 'Run the tests', run_in_background: true }), task({ event: 'started', taskId: 'sh1', toolUseId: 'b1', taskType: 'local_bash', description: 'Run the tests' }));
        expect(h.view()).toHaveLength(1);
        expect(h.view()[0]!.last).toBeNull();
    });

    it('resumed with a new order, it works on that; its steps still count, under the first call’s id', () => {
        const h = feed(begun('Check the links'), 5000, ...ends('h1'));
        feed(h, 6000, call('sm1', 'SendMessage'), input('sm1', { to: 'h1', summary: 'Now repair the broken ones', message: 'long' }), ...starts('h1', 'sm1', 'Check the links'));
        expect(h.view()).toEqual([{ id: 'h1', call: 'agent-1', on: 'Now repair the broken ones', state: 'working', since: 1000, last: null }]);
        feed(h, 7000, call('t9', 'Edit', 'agent-1'));
        expect(h.view()[0]!.last).toEqual({ words: 'Changed a file', at: 7000 });
    });

    it('a command it started still runs after it reported: it waits for that', () => {
        const h = feed(begun(), 2000, itsCommand[0]!, list('h1', 'sh1'), itsCommand[1]!);
        expect(h.view()).toHaveLength(1);
        feed(h, 3000, list('sh1'), task({ event: 'ended', taskId: 'h1', status: 'completed', summary: 'Waiting for the tests.' }));
        expect(h.view()[0]).toMatchObject({ state: 'waits', waitsFor: 'command' });
        feed(h, 4000, list(), task({ event: 'ended', taskId: 'sh1', status: 'completed' }));
        expect(h.view()[0]).toMatchObject({ state: 'stopped', ended: 'finished' });
    });

    it('an agent a helper started is that helper’s job, and its steps are that helper’s', () => {
        const h = feed(begun(), 2000, call('n1', 'Agent', 'agent-1'), list('h1', 'h2'), task({ event: 'started', taskId: 'h2', toolUseId: 'n1', taskType: 'local_agent', description: 'A part of it' }), call('t5', 'Grep', 'n1'));
        expect(h.view().map((v) => [v.id, v.last?.words])).toEqual([['h1', 'Searched the project']]);
        const byTask = feed(begun(), 2000, task({ event: 'started', taskId: 'h3', parentTaskId: 'h1', taskType: 'local_agent', description: 'A part of it' }), task({ event: 'ended', taskId: 'h1', status: 'completed' }));
        expect(byTask.view()).toMatchObject([{ id: 'h1', state: 'waits', waitsFor: 'helper' }]);
    });

    it('one whose owner is not known is not claimed', () => {
        expect(feed(new Helpers(), 1, task({ event: 'started', taskId: 'h3', parentTaskId: 'gone', taskType: 'local_agent', description: 'x' })).view()).toEqual([]);
    });

    it('left out of the provider’s list without a word, it has stopped, and leaves the list after ten minutes', () => {
        const h = feed(begun(), 5000, list());
        expect(h.view()[0]).toMatchObject({ state: 'stopped' });
        expect(h.view()[0]).not.toHaveProperty('ended');
        expect(h.settle(5000 + 10 * MIN)).toEqual([]);
        expect(h.view()).toEqual([]);
    });

    it('one never in the provider’s list ran inside the turn, so it ends with it; one in the list goes on', () => {
        const h = feed(new Helpers(), 1000, list('h1'), call('a1', 'Agent'), call('a2', 'Agent'),
            task({ event: 'started', taskId: 'h1', toolUseId: 'a1', taskType: 'local_agent', description: 'one' }), task({ event: 'started', taskId: 'h2', toolUseId: 'a2', taskType: 'local_agent', description: 'two' }));
        feed(h, 2000, { kind: 'finished', n: 1 });
        expect(h.view().map((v) => [v.id, v.state])).toEqual([['h1', 'working'], ['h2', 'stopped']]);
    });

    it('Claude Code’s own tasks are nobody’s helpers', () => {
        expect(feed(new Helpers(), 1, task({ event: 'started', taskId: 'm', taskType: 'local_agent', description: 'memory', ambient: true })).view()).toEqual([]);
    });

    it('with its agent’s process gone, none is shown at work', () => {
        expect(begun().view(false).map((v) => v.state)).toEqual(['stopped']);
    });

    it('is the same array while nothing changed, so nothing is sent again', () => {
        const h = begun();
        const before = h.view();
        feed(h, 9000, call('own', 'Read'), { kind: 'think', text: 'hm', tokens: null });
        expect(h.view()).toBe(before);
    });

    it('five at work for an hour are five lines and no row', () => {
        const h = new Helpers();
        for (let i = 0; i < 5; i += 1) feed(h, i, call(`a${i}`, 'Agent'), task({ event: 'started', taskId: `h${i}`, toolUseId: `a${i}`, taskType: 'local_agent', description: `part ${i}` }));
        for (let t = 0; t < 3600; t += 1) feed(h, t * 1000, call(`c${t}`, 'Read', `a${t % 5}`), done(`c${t}`, `a${t % 5}`));
        expect(h.view()).toHaveLength(5);
        expect(h.settle(3600_000)).toEqual([]);
    });
});

describe('the provider’s progress messages', () => {
    const progress = (lastToolName: string) => task({ event: 'progress', taskId: 'h1', toolUseId: 'agent-1', description: 'Look into it', lastToolName });

    it('say what it did where its own steps do not come, and only when, where they do', () => {
        const h = feed(begun(), 2000, progress('Grep'));
        expect(h.view()[0]!.last).toEqual({ words: 'Searched the project', at: 2000 });
        feed(h, 3000, call('t1', 'Bash', 'agent-1'), input('t1', { command: 'x', description: 'Run the start-up test again' }, 'agent-1'));
        feed(h, 4000, progress('Bash'));
        expect(h.view()[0]!.last).toEqual({ words: 'Run the start-up test again', at: 4000 });
    });

    it('start nothing, end nothing, and count for nothing in what runs in the background', () => {
        expect(feed(new Helpers(), 1, progress('Read')).view()).toEqual([]);
        const rows = [...starts('h1', 'agent-1'), progress('Read')].map((event, i) => ({ id: `r${i}`, event, at: i }));
        expect(agentShells(rows)).toEqual(agentShells(rows.slice(0, 2)));
        // One that says how far it is, and one of a task nobody saw start: neither is a line of the list.
        const said = ['h1', 'h9'].map((taskId, i) => ({ id: `s${i}`, event: task({ event: 'progress', taskId, summary: 'Halfway through' }), at: 5 }));
        expect(agentShells([...rows, ...said])).toEqual(agentShells(rows.slice(0, 2)));
        const count = new BackgroundCount();
        expect(count.count(rows)).toBe(1);
        const scans = count.scans;
        count.changed(progress('Read'));
        count.count(rows);
        expect(count.scans).toBe(scans);
    });
});

describe('an end, told once', () => {
    it('a finish after ten quiet minutes, with the start of its report', () => {
        const h = feed(begun('Check the links'), 5000, ...ends('h1', 'completed', '## Done\n\nAll **links** work.'));
        expect(h.nextDue()).toBe(5000 + FINISHED_AFTER_MS);
        expect(h.settle(5000 + FINISHED_AFTER_MS - 1)).toEqual([]);
        const [end, ...more] = h.settle(5000 + FINISHED_AFTER_MS);
        expect(more).toEqual([]);
        expect(end).toEqual({ id: 'h1', call: 'agent-1', on: 'Check the links', outcome: 'finished', since: 1000, at: 5000, report: 'Done All links work.' });
        expect(helperEndWords(end!)).toBe('Helper finished: Check the links. Done All links work.');
        expect(h.settle(1e12)).toEqual([]);
        expect(h.nextDue()).toBeNull();
        expect(h.view()).toEqual([]);
    });

    it('the same end said again, before or after it is told, is no second one', () => {
        const h = feed(begun(), 5000, task({ event: 'updated', taskId: 'h1', patch: { status: 'completed' } }), ...ends('h1', 'completed', 'It is done.'));
        expect(h.settle(5000 + FINISHED_AFTER_MS).map((e) => e.report)).toEqual(['It is done.']);
        feed(h, 5001 + FINISHED_AFTER_MS, ...ends('h1'));
        expect(h.settle(1e12)).toEqual([]);
    });

    it('resumed before that, nothing is told', () => {
        const h = feed(begun(), 5000, ...ends('h1'));
        feed(h, 6000, call('sm1', 'SendMessage'), ...starts('h1', 'sm1'));
        expect(h.nextDue()).toBeNull();
        expect(h.settle(1e12)).toEqual([]);
    });

    it('a finish not while a command it started still runs, and then ten minutes from that command’s end', () => {
        const h = feed(begun(), 2000, ...itsCommand, task({ event: 'ended', taskId: 'h1', status: 'completed', summary: 'x' }));
        expect(h.settle(1e9)).toEqual([]);
        feed(h, 1e9, task({ event: 'ended', taskId: 'sh1', status: 'completed' }));
        expect(h.nextDue()).toBe(1e9 + FINISHED_AFTER_MS);
        expect(h.settle(1e9 + FINISHED_AFTER_MS)).toHaveLength(1);
    });

    it('a failure after one minute, whatever it left running', () => {
        const h = feed(begun(), 2000, ...itsCommand, task({ event: 'ended', taskId: 'h1', status: 'failed', summary: 'It could not be done.' }));
        expect(h.nextDue()).toBe(2000 + FAILED_AFTER_MS);
        expect(h.settle(2000 + FAILED_AFTER_MS)).toMatchObject([{ outcome: 'failed', report: 'It could not be done.' }]);
    });

    it('the start of its report is in the list at once, cleaned and cut there, and leaves it with the end that is told', () => {
        for (const [status, wait] of [['completed', FINISHED_AFTER_MS], ['failed', FAILED_AFTER_MS]] as const) {
            const h = feed(begun(), 5000, ...ends('h1', status, `## Done\n\n**All** links work. ${'And one more thing was looked at. '.repeat(20)}`));
            const line = h.view()[0]!.report!;
            expect(line).toMatch(/^Done All links work[.] And one more/);
            expect(line.length).toBeLessThanOrEqual(LINE_REPORT);
            expect(line.endsWith('…')).toBe(true);
            expect(h.settle(5000 + wait)).toHaveLength(1);
            expect(h.view(), status).toEqual([]);
        }
        // Resumed before that, it is at work, and what it said before is no result.
        const again = feed(begun(), 5000, ...ends('h1'));
        feed(again, 6000, call('sm1', 'SendMessage'), ...starts('h1', 'sm1'));
        expect(again.view()[0]).not.toHaveProperty('report');
        // None to show, or one that looks like it holds a key: nothing is said of it.
        const key = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
        for (const none of ['', `Use ${key} for it.`]) expect(feed(begun(), 5000, ...ends('h1', 'completed', none)).view()[0]).not.toHaveProperty('report');
    });

    it('a failure is said with whatever it does next until the person writes; told in the chat, it leaves the list', () => {
        const h = feed(begun(), 2000, ...ends('h1', 'failed'));
        expect(h.view()).toMatchObject([{ state: 'stopped', ended: 'failed', failedAt: 2000 }]);
        h.settle(2000 + FAILED_AFTER_MS);
        expect(h.view()).toEqual([]);
        feed(h, 200_000, call('sm1', 'SendMessage'), ...starts('h1', 'sm1'));
        expect(h.view()).toMatchObject([{ state: 'working', failedAt: 2000 }]);
        feed(h, 300_000, ...ends('h1'));
        const [end] = h.settle(300_000 + FINISHED_AFTER_MS);
        expect(end).toMatchObject({ outcome: 'finished', failedAt: 2000 });
        expect(helperEndWords(end!)).toMatch(/^Helper finished after a failure: /);
        expect(h.view()).toEqual([]);
        feed(h, 2e6, you, call('sm2', 'SendMessage'), ...starts('h1', 'sm2'));
        expect(h.view()[0]).not.toHaveProperty('failedAt');
    });

    it('one that was stopped is not told: it neither finished nor failed', () => {
        for (const status of ['stopped', 'killed']) expect(feed(begun(), 5000, ...ends('h1', status)).settle(1e12), status).toEqual([]);
    });
});

describe('across a restart', () => {
    it('the list starts empty; a resumed helper is itself again, its steps found by its first call', () => {
        const memo = begun('Check the links').takeMemo()!;
        const after = new Helpers(JSON.parse(JSON.stringify(memo)));
        expect(after.view()).toEqual([]);
        expect(after.nextDue()).toBeNull();
        feed(after, 9000, call('sm1', 'SendMessage'), ...starts('h1', 'sm1', 'Check the links'), call('t1', 'Write', 'agent-1'));
        expect(after.view()).toEqual([{ id: 'h1', call: 'agent-1', on: 'Check the links', state: 'working', since: 9000, last: { words: 'Changed a file', at: 9000 } }]);
    });

    it('an end not told yet is told once after it, one told is not', () => {
        const h = feed(begun(), 5000, ...ends('h1'));
        const after = new Helpers(h.takeMemo()!);
        expect(after.settle(5000 + FINISHED_AFTER_MS)).toHaveLength(1);
        expect(new Helpers(after.takeMemo()!).settle(1e12)).toEqual([]);
    });

    it('a failure by the limit is not told while the helper is brought back, nor with its finish; one that stays is told (Tynn #1542)', () => {
        const failed = () => { const h = new Helpers(feed(begun(), 5000, ...ends('h1', 'failed')).takeMemo()!); h.hold(new Set(), new Set(['h1'])); return h; };
        const back = failed();
        expect([back.view(), back.settle(1e9)]).toEqual([[], []]);
        feed(back, 6000, ...starts('h1', 'sm1'));
        back.release(7000);
        feed(back, 8000, ...ends('h1'));
        expect(back.settle(8000 + FINISHED_AFTER_MS)).toEqual([expect.not.objectContaining({ failedAt: expect.anything() })]);
        const stays = failed();
        stays.release(1e6);
        expect(stays.settle(1e6)).toEqual([expect.objectContaining({ outcome: 'failed' })]);
    });

    it('is written only when what is kept changed: a step is not', () => {
        const h = begun();
        expect(h.takeMemo()).toHaveLength(1);
        feed(h, 2000, call('t1', 'Read', 'agent-1'));
        expect(h.takeMemo()).toBeNull();
    });
});

describe('Codex', () => {
    it('its helpers are not passed on yet, and nothing is claimed: no list and no end', () => {
        const h = feed(new Helpers(), 1000, wire({ sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'spawn_agent', title: 'spawn_agent', status: 'in_progress', rawInput: { message: 'Look into it' } }));
        for (const status of ['running', 'completed', 'failed']) { const e = toStreamEvent({ sessionUpdate: 'subagent_update', agentId: 'x', status, description: 'Look into it' }); if (e) h.take(e, 2000); }
        h.take({ kind: 'finished', n: 1 }, 3000);
        expect(h.view()).toEqual([]);
        expect(h.settle(1e12)).toEqual([]);
        expect(h.takeMemo()).toBeNull();
    });
});

describe('the words', () => {
    it('a step is said by its kind, never by what it was given', () => {
        const at = (name: string) => lastDid(name, null, { file_path: '/srv/x', url: 'https://x.test', pattern: 'k' });
        expect(['Read', 'Edit', 'Write', 'Grep', 'WebFetch', 'mcp__plugin_playwright_playwright__browser_navigate', 'mcp__plugin_playwright_playwright__browser_click', 'mcp__tynn__find', 'mcp__genie__lists', 'Whatever'].map(at)).toEqual([
            'Read a file', 'Changed a file', 'Changed a file', 'Searched the project', 'Read a web page', 'Opened a page in the browser', 'Worked in the browser', 'Worked in Tynn', 'Used a tool', 'Used a tool']);
        expect(lastDid('unheard-of', 'edit', null)).toBe('Changed a file');
    });

    it('a command in the agent’s own words only when they are plainly words', () => {
        const said = (description: unknown) => lastDid('Bash', 'execute', { command: 'x', description });
        expect(said('Run the start-up test again')).toBe('Run the start-up test again');
        expect(said('Prüft die Startzeit')).toBe('Prüft die Startzeit');
        const fakeKey = ['sk', 'A1b2C3d4E5f6G7h8J9k0'].join('-'), back = String.fromCharCode(92);
        for (const no of [undefined, '', 'ls', 'Read src/main', `Open C:${back}work`, 'Check config.json', 'Ping host:80', 'Run with --force', 'Show $HOME', 'Set A=b', 'Mail a@b', 'Edit the Makefile', 'Set the password to hunter', `Use ${fakeKey}`, 'Look at 10.0.0.1', 'Look at commit a1b2c3d4e5', 'Call 004912345678', 'x'.repeat(30), 'word '.repeat(30)]) expect(said(no), String(no)).toBe(RAN_A_COMMAND);
        expect(lastDid('Bash', 'execute', null)).toBe(RAN_A_COMMAND);
    });

    it('the start of a report: plain, short, and nothing of one that looks like it holds a key', () => {
        expect(reportStart('# Title\n\n- **one** [two](https://x.test)\n\n```sh\nrm -rf x\n```\nthree')).toBe('Title one two three');
        const long = reportStart('word '.repeat(200));
        expect(long.length).toBeLessThanOrEqual(REPORT_START);
        expect(long.endsWith('word…')).toBe(true);
        expect(reportStart(`The key is ${['ghp', 'a1B2'.repeat(8)].join('_')}`)).toBe('');
        expect(reportStart(null)).toBe('');
        expect(cutWords('short', 10)).toBe('short');
    });
});
