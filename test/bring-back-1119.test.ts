import { describe, expect, it } from 'vitest';
import { askWords, backIn, BringBack, lostWords, mergeCut, reasonsIn, reportWords } from '../src/core/bring-back.js';
import { cutWork, keptCut, type CutWork } from '../src/core/cut-work.js';
import { toStreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';

/**
 * WHAT A NEW CLAUDE PROCESS IS ASKED TO START AGAIN, AND WHAT CAME OF IT (Tynn #1119). The shapes are those Claude Code 2.1.358 sent when
 * it was measured (2026-12-28), as prism-acp carries them: a helper's own background command and a helper's helper name the task they
 * belong to; a command a helper waits on in the foreground is `isBackgrounded: false`; a resumed process reports the agent's own lost
 * work as `stopped`, `unfinished_at_resume`, and nothing of the nested work.
 */
const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const live = (...tasks: Record<string, unknown>[]) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'tasks' }, _meta: { 'particle.academy/background_tasks': tasks } });
const helper = (id: string, description: string, parent?: string) => task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_agent', description, isBackgrounded: true, ...(parent ? { parentTaskId: parent } : {}) });
const shell = (id: string, description: string, more: Record<string, unknown> = {}) => task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_bash', description, isBackgrounded: true, ...more });
const over = (id: string, more: Record<string, unknown> = {}) => task({ event: 'ended', taskId: id, status: 'completed', summary: 'done', ...more });
const lost = (id: string) => over(id, { status: 'stopped', reason: 'unfinished_at_resume', summary: 'didn\'t finish before the previous session ended' });
const ran = (id: string, name: string, input: Record<string, unknown>) => [
    { sessionUpdate: 'tool_call', toolCallId: `toolu_${id}`, name, title: name, status: 'pending' },
    { sessionUpdate: 'tool_call_update', toolCallId: `toolu_${id}`, status: 'in_progress', rawInput: input },
];
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const rows = (...updates: Record<string, unknown>[]): TimedEvent[] => updates.flatMap((u, i) => { const event = toStreamEvent(u); return event ? [{ id: `r${i}`, event, at: 1_000 + i }] : []; });

const ONE = 'acc53ebb16b4f923b', TWO = 'a58910fc1a61abeb9', THREE = 'aac88c455fbca9025', OVER = 'a0000000000000ver';
/** The measured run: two helpers, a helper's helper, a helper's own wait, the agent's wait and its Monitor, and steps in the foreground. */
const measured = rows(
    helper(ONE, 'helper one'),
    shell('bskqtt04x', 'bash waits.sh flag-of-helper-one', { parentTaskId: ONE }),
    helper(TWO, 'helper two'),
    ...ran('bmyymkv3t', 'Bash', { command: 'bash waits.sh flag-of-main', run_in_background: true, description: 'Run waits.sh' }),
    shell('bmyymkv3t', 'Run waits.sh'),
    ...ran('bqpjec5fk', 'Monitor', { command: 'tail -f main.log', description: 'monitor of main', persistent: true }),
    shell('bqpjec5fk', 'monitor of main'),
    helper(THREE, 'helper three', TWO),
    shell('bxxxlalpp', 'bash steps.sh helper-one.steps', { parentTaskId: ONE, isBackgrounded: false }),
    helper(OVER, 'helper over'),
    shell('bwaitover', 'the wait of a helper that is over', { parentTaskId: OVER }),
    over(OVER),
);
const cut: CutWork = cutWork(measured, 5_000);

describe('what the old process had running', () => {
    it('names the nested work with the helper it belongs to, and the command of a Monitor', () => {
        expect(cut.subagents).toEqual([
            { id: ONE, description: 'helper one' }, { id: TWO, description: 'helper two' }, { id: THREE, description: 'helper three', owner: TWO },
        ]);
        expect(cut.tasks).toEqual([
            { id: 'bskqtt04x', kind: 'shell', description: 'bash waits.sh flag-of-helper-one', command: null, owner: ONE },
            { id: 'bmyymkv3t', kind: 'shell', description: 'Run waits.sh', command: 'bash waits.sh flag-of-main' },
            { id: 'bqpjec5fk', kind: 'shell', description: 'monitor of main', command: 'tail -f main.log', watch: true },
            { id: 'bwaitover', kind: 'shell', description: 'the wait of a helper that is over', command: null, owner: OVER },
        ]);
    });
    it('a helper that is over is known by name when its own command was cut', () => {
        expect(cut.over).toEqual([{ id: OVER, description: 'helper over' }]);
    });
    describe('a helper that the limit of its account ended (Tynn #1542)', () => {
        const LIMIT = "Agent terminated early due to an API error: You've hit your 5-hour limit · resets 1:23am (UTC) (error type rate_limit, HTTP 429)";
        const failed = (summary: string) => over(ONE, { status: 'failed', summary });
        const ids = (...more: TimedEvent[]) => cutWork([...rows(helper(ONE, 'helper one'), failed(LIMIT)), ...more], 5_000).subagents.map((s) => s.id);
        const event = (e: TimedEvent['event']): TimedEvent => ({ id: 'later', event: e, at: 2_000 });
        it('is cut too, and the agent is told not to wait for the reset', () => {
            const found = cutWork(rows(helper(ONE, 'helper one'), failed(LIMIT)), 5_000);
            expect(found.subagents).toEqual([{ id: ONE, description: 'helper one', limited: true }]);
            expect(askWords(found, { why: 'W.' })).toContain(`- ${ONE}: helper one (its account had reached its limit; do not wait for the reset, resume it now)`);
        });
        it('is not when the agent had a turn after it that went well: what becomes of it was its choice', () => {
            expect(ids(event({ kind: 'finished', n: 1 }))).toEqual([]);
            expect(ids(event({ kind: 'stopped', n: 1, by: 'you' }))).toEqual([ONE]);
        });
        it('is not when it failed for another reason, or was done after all', () => {
            expect(cutWork(rows(helper(ONE, 'helper one'), failed('The tests are red: the limit is 5.')), 5_000).subagents).toEqual([]);
            expect(ids(...rows(helper(ONE, 'helper one'), over(ONE)))).toEqual([]);
        });
        it('is named once, as running, when it runs again', () => {
            expect(cutWork(rows(helper(ONE, 'helper one'), failed(LIMIT), helper(ONE, 'helper one')), 5_000).subagents).toEqual([{ id: ONE, description: 'helper one' }]);
        });
    });
    it('a helper\'s command in the foreground is not listed; one put in the background later is', () => {
        const steps = shell('bfront', 'steps', { isBackgrounded: false });
        expect(cutWork(rows(steps), 5_000).tasks).toEqual([]);
        expect(cutWork(rows(steps, live({ taskId: 'bfront', taskType: 'local_bash', description: 'steps' })), 5_000).tasks.map((t) => t.id)).toEqual(['bfront']);
        expect(cutWork(rows(steps, task({ event: 'updated', taskId: 'bfront', patch: { isBackgrounded: true } })), 5_000).tasks.map((t) => t.id)).toEqual(['bfront']);
    });
    it('the live set alone names the owner too', () => {
        expect(cutWork(rows(live({ taskId: ONE, taskType: 'local_agent', description: 'helper one' }, { taskId: 'b1', taskType: 'local_bash', description: 'its wait', parentTaskId: ONE })), 5_000).tasks)
            .toEqual([{ id: 'b1', kind: 'shell', description: 'its wait', command: null, owner: ONE }]);
    });
});

describe('what the agent is asked', () => {
    const asked = askWords(cut, { why: 'Genie restarted you.' });
    const lines = asked.split('\n');
    it('every helper by its id, each with its own commands, a finished one too when its command was cut', () => {
        for (const id of [ONE, TWO, THREE, OVER]) expect(lines.filter((l) => l.startsWith(`- ${id}: `))).toHaveLength(1);
        const at = lines.findIndex((l) => l.startsWith(`- ${ONE}: `));
        expect(lines[at + 1]).toContain('bash waits.sh flag-of-helper-one');
        expect(asked).toContain('SendMessage');
    });
    it('its own commands and watches with the exact command, never a helper\'s as its own', () => {
        expect(lines.filter((l) => l.startsWith('- b')).map((l) => l.slice(2, 11))).toEqual(['bqpjec5fk', 'bmyymkv3t']);
        expect(asked).toContain('command: bash waits.sh flag-of-main');
        expect(asked).toContain('command: tail -f main.log');
    });
    it('only that, in this turn, and a line for each one it does not start', () => {
        expect(asked).toMatch(/only this/i);
        expect(asked).toContain('`- id: why`');
        // It is shown in the chat as Markdown, which drops what looks like a tag and joins an indented line to the one above.
        expect(asked).not.toMatch(/<[a-z]+>/);
        expect(lines.filter((l) => l.includes('its command: ')).every((l) => l.startsWith('  - its command: '))).toBe(true);
    });
    it('scheduled jobs are never asked for: Claude Code brings them back itself', () => {
        const job = { id: '7c1d2e3f', cron: '*/10 * * * *', recurring: true, prompt: 'look at the queue' };
        const words = askWords({ ...cut, jobs: [job] }, { why: 'Genie restarted you.' });
        expect(words).toMatch(/scheduled jobs come back by themselves/i);
        expect(words).toMatch(/do not create/i);
        expect(words.split('\n').some((l) => l.startsWith('- 7c1d2e3f'))).toBe(false);
        expect(asked).not.toMatch(/scheduled/i);
    });
    it('the second time names only what is missing', () => {
        const words = askWords(cut, { why: '', again: new Set([TWO, 'bmyymkv3t']) });
        expect(words.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).split(':')[0])).toEqual([TWO, 'bmyymkv3t']);
    });
});

describe('a very long list', () => {
    const heredoc = `cat > notes.txt <<'END'\n${'a line of the notes\n'.repeat(2_600)}END\nbash after.sh`;
    const forty = cutWork(rows(...Array.from({ length: 40 }, (_, i) => [
        ...ran(`b${i}`, 'Bash', { command: i === 7 ? heredoc : `bash chain.sh ${i}`, run_in_background: true, description: `chain ${i}` }), shell(`b${i}`, `chain ${i}`)]).flat()), 5_000);

    it('forty commands, one with 50 KB of text: each is named, the long one is cut, and it says so and where the whole is', () => {
        expect(heredoc.length).toBeGreaterThan(50_000);
        const words = askWords(forty, { why: 'You were restarted.' });
        expect(words.split('\n').filter((l) => /^- b[0-9]+: /.test(l))).toHaveLength(40);
        expect(words.length).toBeLessThan(6_000);
        expect(words).toContain("chain 7, command: cat > notes.txt <<'END'");
        expect(words).toContain('[cut]');
        expect(words).toMatch(/whole of it is in the call that started it, earlier in the conversation/i);
        expect(askWords(cut, { why: '' })).not.toContain('[cut]');
    });
    it('a long description is cut the same way', () => {
        const words = askWords({ subagents: [], tasks: [{ id: 'b1', kind: 'shell', description: 'x'.repeat(50_000), command: null }], jobs: [] }, { why: '' });
        expect(words.length).toBeLessThan(2_000);
        expect(words).toContain('[cut]');
    });
    it('what is kept with the chat is bounded too; of the long one only the beginning is known then, which proves nothing (Tynn #1627)', () => {
        const kept = keptCut(forty);
        expect(JSON.stringify(kept).length).toBeLessThan(10_000);
        const again = rows(...ran('n7', 'Bash', { command: heredoc, run_in_background: true, description: 'again' }), shell('n7', 'again'));
        expect([...backIn(kept, again)]).toEqual([]);
        expect([...backIn(forty, again)]).toEqual(['b7']);
    });
});

describe('what came back', () => {
    it('nothing, by the words of a resumed Claude alone', () => {
        expect([...backIn(cut, rows(lost(ONE), lost(TWO), lost('bmyymkv3t'), lost('bqpjec5fk')))]).toEqual([]);
    });
    it('a helper under its own id; a command by the same command, whatever its new id', () => {
        const now = rows(lost(ONE), lost('bmyymkv3t'), helper(ONE, 'helper one'), helper(THREE, 'helper three', TWO),
            ...ran('bnew1', 'Bash', { command: 'bash  waits.sh flag-of-main', run_in_background: true, description: 'Wait again' }), shell('bnew1', 'Wait again'));
        expect([...backIn(cut, now)].sort()).toEqual([ONE, THREE, 'bmyymkv3t'].sort());
    });
    it('another command of the agent is not taken for the one that was cut', () => {
        const now = rows(...ran('bnew2', 'Bash', { command: 'npm test', run_in_background: true, description: 'Tests' }), shell('bnew2', 'Tests'));
        expect([...backIn(cut, now)]).toEqual([]);
    });
    it('a helper\'s own command by its owner: Claude names it by its description only, which changes', () => {
        expect([...backIn(cut, rows(helper(ONE, 'helper one'), shell('b6jz1a8ao', 'Restart background wait for helper one flag', { parentTaskId: ONE })))].sort()).toEqual([ONE, 'bskqtt04x'].sort());
        expect([...backIn(cut, rows(helper(ONE, 'helper one'), shell('bfg', 'Run steps', { parentTaskId: ONE, isBackgrounded: false })))]).toEqual([ONE]);
        expect([...backIn(cut, rows(shell('bx', 'somebody else\'s', { parentTaskId: 'a_other' })))]).toEqual([]);
    });
    it('one new command brings back one, not two that were alike', () => {
        const twice = cutWork(rows(
            ...ran('b1', 'Bash', { command: 'sleep 9', run_in_background: true }), shell('b1', 'sleep'),
            ...ran('b2', 'Bash', { command: 'sleep 9', run_in_background: true }), shell('b2', 'sleep')), 5_000);
        expect(backIn(twice, rows(...ran('b3', 'Bash', { command: 'sleep 9', run_in_background: true }), shell('b3', 'sleep'))).size).toBe(1);
    });
    it('the agent\'s reasons are read by id, from its own words', () => {
        const said = rows(says('Done.\n- bmyymkv3t: the run it waited for is over\n- `bqpjec5fk`: not needed any more\n- something: else\n`- ' + ONE + ': it is done`\n'));
        expect([...reasonsIn(['bmyymkv3t', 'bqpjec5fk', ONE], said)]).toEqual([['bmyymkv3t', 'the run it waited for is over'], ['bqpjec5fk', 'not needed any more'], [ONE, 'it is done']]);
    });
});

describe('what the person is told', () => {
    it('all of it: how many of each', () => {
        expect(reportWords(cut, new Set([ONE, TWO, THREE, 'bskqtt04x', 'bmyymkv3t', 'bqpjec5fk', 'bwaitover']), () => '')).toBe('Started again after the restart: 3 helpers, 4 background commands.');
    });
    it('what did not, by name and with the reason; never an id', () => {
        const words = reportWords(cut, new Set([ONE, TWO, THREE, 'bskqtt04x', 'bmyymkv3t']), (i) => (i.id === 'bqpjec5fk' ? 'not needed any more' : 'its helper has not started it yet'));
        expect(words).toBe('Started again after the restart: 3 helpers, 2 of 4 background commands. Not started again: monitor of main (not needed any more); the wait of a helper that is over (its helper has not started it yet).');
    });
    it('nothing at all is said as such', () => {
        const words = reportWords({ subagents: [{ id: ONE, description: 'helper one' }], tasks: [], jobs: [] }, new Set(), () => 'the turn failed');
        expect(words).toBe('Nothing that ran in the background before the restart was started again: helper one (the turn failed).');
    });
    it('a new conversation has lost it, jobs too, and says so', () => {
        const words = lostWords({ subagents: [{ id: ONE, description: 'helper one' }], tasks: [], jobs: [{ id: '7c1d2e3f', cron: '*/10 * * * *', recurring: true, prompt: 'look at the queue' }] })!;
        expect(words).toContain('helper one');
        expect(words).toContain('look at the queue');
        expect(lostWords({ subagents: [], tasks: [], jobs: [] })).toBeNull();
    });
});

it('what was still open joins what runs now, each once', () => {
    const now: CutWork = { subagents: [{ id: ONE, description: 'helper one' }], tasks: [], jobs: [] };
    expect(mergeCut(cut, now).subagents.map((s) => s.id)).toEqual([ONE, TWO, THREE]);
    expect(mergeCut(cut, now).tasks).toHaveLength(4);
    expect(mergeCut(cut, now).over).toEqual([{ id: OVER, description: 'helper over' }]);
});

describe('what waits for it', () => {
    it('goes even when the line in the chat cannot be written', () => {
        let ended = 0;
        const released: boolean[] = [];
        const bring = new BringBack(cut, 'You were restarted, in a new Claude process.', {
            letGo: () => {},
            ready: () => true, ask: () => undefined, release: (failed) => { released.push(failed); }, releaseIntoTurn: () => undefined,
            goesOn: () => 'untold', goOn: () => true,
            say: () => { throw new Error('the disk is full'); }, keep: () => undefined, rows: () => [],
            turnsEnded: () => ended, lastEnd: () => 'stopped', lastBegun: () => true, inTurn: () => false, later: () => () => undefined,
        });
        bring.step();
        expect(released).toEqual([]);
        ended = 1;
        expect(() => { bring.step(); }).toThrow('the disk is full');
        expect(released).toEqual([false]);
    });
});
