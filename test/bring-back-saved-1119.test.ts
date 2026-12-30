import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cutWork, type CutWork } from '../src/core/cut-work.js';
import { mintAgentId, threadKeyFor } from '../src/core/identity.js';
import { hasThreadLog, openAgentThread, openDurableStore, readCutRows, RUN_FIELD, type ThreadStore } from '../src/core/thread-store.js';

/** WHAT RAN IN THE BACKGROUND WHEN GENIE WAS LAST THERE, read from the end of the saved chat (Tynn #1119). */
describe('the saved chat', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1119s-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    const task = (id: string, event: 'started' | 'ended', tool: string | null = null) => ({ kind: 'notice', level: 'debug', message: 'task', task: { event, taskId: id, toolUseId: tool, taskType: 'local_bash', description: `the task ${id}`, ambient: false, status: event === 'ended' ? 'completed' : null, summary: null, outputFile: null, endTime: null } });
    const call = (id: string, command: string) => ({ kind: 'tool', toolCallId: id, name: 'Bash', title: 'Bash', rawInput: { command, run_in_background: true } });
    const note = (open: CutWork | null) => ({ kind: 'notice', level: 'debug', message: 'background work', cutWork: { open } });
    const OPEN: CutWork = { subagents: [{ id: 'a1', description: 'a helper' }], tasks: [], jobs: [] };

    async function saved(...runs: [string, object[]][]) {
        const store = openDurableStore(dir), id = mintAgentId();
        for (const [run, rows] of runs) await openAgentThread(store, id).record(rows.map((r) => ({ ...JSON.parse(JSON.stringify(r)), [RUN_FIELD]: run })));
        const read = async (...skip: string[]) => {
            const got = await readCutRows(store, id, skip);
            return got && { open: got.open, tasks: cutWork(got.rows.map((r) => ({ id: String(r.position), event: r.event, at: r.at })), Date.now()).tasks.map((t) => [t.id, t.command]) };
        };
        return { store, id, read };
    }

    it('only the run before this one, with the command of what had not ended', async () => {
        const { read } = await saved(
            ['older', [call('t0', 'old'), task('b0', 'started', 't0')]],
            ['before', [call('t1', 'npm test'), task('b1', 'started', 't1'), call('t2', 'npm run lint'), task('b2', 'started', 't2'), task('b2', 'ended')]],
            ['this', [task('b9', 'started')]]);
        expect(await read('this')).toEqual({ open: null, tasks: [['b1', 'npm test']] });
    });

    it('it passes over what was kept for the agent between two runs, and over a run that ended before it was read', async () => {
        const kept = [{ kind: 'message', speaker: 'you', peerName: null, text: 'later', pending: { id: 'p1', content: null } }, { kind: 'prompt_delivery', id: 'p1', status: 'undelivered' }];
        const { read } = await saved(['before', [call('t1', 'npm test'), task('b1', 'started', 't1')]], ['a random one', kept], ['cut short', [{ kind: 'notice', level: 'info', message: 'hello' }]], ['another', kept]);
        expect((await read('this', 'cut short'))?.tasks).toEqual([['b1', 'npm test']]);
        expect((await read('this'))?.tasks).toEqual([]);
    });

    it('Genie\'s own note ends the reading, whatever Claude said after it; one that is done with does not count', async () => {
        const first = await saved(['before', [task('b0', 'started'), note(OPEN), task('b1', 'started')]]);
        expect(await first.read('this')).toEqual({ open: OPEN, tasks: [['b1', null]] });
        const back = await saved(['before', [note(OPEN), call('t1', 'npm test'), task('b1', 'started', 't1'), task('b1', 'ended')]]);
        const rows = (await readCutRows(back.store, back.id, ['this']))!.rows;
        expect(rows.some((r) => r.event.kind === 'tool')).toBe(true);
        const done = await saved(['before', [note(OPEN), task('b0', 'started'), note(null), task('b1', 'started')]]);
        expect(await done.read('this')).toEqual({ open: null, tasks: [['b0', null], ['b1', null]] });
    });

    it('only the newest live set is read: it says what runs, the ones before it nothing more', async () => {
        const set = (...ids: string[]) => ({ kind: 'notice', level: 'debug', message: 'tasks', tasks: ids.map((taskId) => ({ taskId, taskType: 'local_bash', description: `the task ${taskId}`, ambient: false })) });
        const { store, id, read } = await saved(['before', [task('b1', 'started'), set('b1'), set('b1', 'b2'), task('b3', 'started'), set('b2')]]);
        expect((await readCutRows(store, id, ['this']))!.rows.filter((r) => r.event.kind === 'notice' && r.event.tasks)).toHaveLength(1);
        expect((await read('this'))?.tasks).toEqual([['b2', null]]);
    });

    it('text that looks like a note is text', async () => {
        const { read } = await saved(['before', [{ kind: 'message', speaker: 'agent', peerName: null, text: JSON.stringify({ cutWork: { open: OPEN }, writtenByRun: 'x' }) }, task('b1', 'started')]]);
        expect(await read('this')).toEqual({ open: null, tasks: [['b1', null]] });
    });

    it('a run of 60,000 rows is read well within its time, and the host goes on meanwhile', { timeout: 120_000 }, async () => {
        const store = openDurableStore(dir), id = mintAgentId();
        await openAgentThread(store, id).record([{ kind: 'message', speaker: 'agent', peerName: null, text: 'before', [RUN_FIELD]: 'older' }]);
        const live = (n: number) => ({ kind: 'notice', level: 'debug', message: 'tasks', tasks: Array.from({ length: 5 }, (_, i) => ({ taskId: `b${n - i}`, taskType: 'local_bash', description: `the task ${n - i}`, ambient: false })) });
        const lines: string[] = [];
        // Every sixth row a command that starts, with the whole live set, as Claude sends it; the rest is the run's own talk, 1 KB a row.
        for (let n = 0; lines.length < 60_000; n += 1) for (const row of [call(`t${n}`, `run ${n}`), live(n), task(`b${n}`, 'started', `t${n}`), task(`b${n - 5}`, 'ended'), ...Array.from({ length: 20 }, () => ({ kind: 'message', speaker: 'agent', peerName: null, text: 'word '.repeat(200) }))]) {
            lines.push(JSON.stringify({ position: lines.length + 2, message: { ...row, [RUN_FIELD]: 'before' }, recorded_at: '2026-12-28T00:00:00.000Z' }));
        }
        await appendFile((store as ThreadStore).logFile(threadKeyFor(id)), `${lines.join('\n')}\n`);
        const mb = Math.round(lines.reduce((n, l) => n + l.length + 1, 0) / 1e6);
        let longest = 0, last = performance.now();
        const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 1);
        const from = performance.now();
        const got = (await readCutRows(store, id, ['this']))!;
        const read = performance.now() - from;
        const running = cutWork(got.rows.map((r) => ({ id: String(r.position), event: r.event, at: r.at })), Date.now()).tasks;
        const took = performance.now() - from;
        await new Promise((r) => { setTimeout(r, 5); });
        clearInterval(beat);
        console.log(`MEASURED ${lines.length} rows, ${mb} MB: read in ${Math.round(read)} ms, with the count ${Math.round(took)} ms, ${got.rows.length} rows kept, the longest the process stood still ${Math.round(longest)} ms`);
        expect(running.length).toBe(5);
        expect(running.every((t) => t.command !== null)).toBe(true);
        // The limit is 30 s (OWED_READ_MS); a second is far from it on any machine that runs this.
        expect(took).toBeLessThan(10_000);
        expect(longest).toBeLessThan(500);
    });

    it('an agent with no chat has nothing to look for', async () => {
        const store = openDurableStore(dir), id = mintAgentId();
        expect(hasThreadLog(store, id)).toBe(false);
        expect(await readCutRows(store, id, [])).toBeNull();
    });

    it('every start that is not a person\'s names itself, so its agents are asked at once', async () => {
        const host = await readFile(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        for (const why of ['cli-update', 'workspace-move', 'boot-restore', 'called-off']) expect(host).toContain(`startAgent(record, phoneCwd(record), { why: '${why}' })`);
    });
});
