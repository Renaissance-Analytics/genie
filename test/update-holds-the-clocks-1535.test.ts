import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { createFlowRunner } from '../src/main/flow-runner.js';
import { FlowScheduler } from '../src/main/flow-scheduler.js';
import { FlowStore, type Actor } from '../src/main/flow-store.js';
import { ProcessBook } from '../src/main/process-book.js';
import { ProcessScheduler } from '../src/main/process-scheduler.js';
import { savesSettled } from '../src/main/store.js';
import { UpdateHold } from '../src/main/update-hold.js';

/**
 * NO FLOW AND NO SCHEDULE STARTS WORK DURING AN UPDATE (Tynn #1535), and what came due meanwhile, in the wait or while no host ran,
 * runs once after it. The two hosts here share only the folder, as the old and the new one do.
 */
const user: Actor = { kind: 'user' };
const utc = (h: number, m: number, s = 0) => Date.UTC(2026, 9, 11, h, m, s);
const graph = (...nodes: { id: string; kind: string; config: unknown }[]) => ({ $schema: FLOW_SCHEMA_URL, version: 1, graph: {
    nodes: nodes.map((n, i) => ({ ...n, position: { x: i * 200, y: 0 } })),
    edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
} });
let dir: string, clock: number;
const now = () => clock;
let timers: { at: number; fn: () => void; off: boolean }[];
const schedule = (fn: () => void, ms: number) => { const t = { at: clock + ms, fn, off: false }; timers.push(t); return () => { t.off = true; }; };
const until = (ms: number) => { clock = ms; for (;;) { const t = timers.filter((x) => !x.off && x.at <= clock).sort((a, b) => a.at - b.at)[0]; if (!t) return; t.off = true; t.fn(); } };
beforeEach(async () => { clock = utc(5, 3, 30); timers = []; dir = await mkdtemp(join(tmpdir(), 'genie-1535-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** One host's flows: what ran, by the trigger's kind. */
async function flows(hold: UpdateHold) {
    const store = await FlowStore.open(dir, now);
    const ran: string[] = [];
    const scheduler = new FlowScheduler({ store, now, schedule, run: async (flow, trigger) => { ran.push(`${flow.name}:${trigger !== null && 'file' in trigger ? trigger.file.relPath : 'due'}`); } });
    scheduler.plan();
    hold.join(scheduler);
    return { store, scheduler, ran };
}
const hold = () => new UpdateHold({ file: join(dir, 'update-hold.json'), now });
const landed = { workspaceId: 'example', path: resolve('in/a.csv'), relPath: 'in/a.csv', name: 'a.csv', extension: 'csv', sizeBytes: 12 } as never;

describe('flows during an update', () => {
    it('a schedule that comes due three times starts nothing, and runs once in the new host; so does a file that landed', async () => {
        const h = hold(), old = await flows(h);
        await old.store.create({ workspaceId: 'example', name: 'minutely', document: graph({ id: 't', kind: 'schedule_trigger', config: { cron: '* * * * *', timezone: 'UTC' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true });
        await old.store.create({ workspaceId: 'example', name: 'inbox', document: graph({ id: 't', kind: 'genie/file_added', config: { workspace: 'example', folder: 'in' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true });
        await old.store.create({ workspaceId: 'example', name: 'nightly', document: graph({ id: 't', kind: 'schedule_trigger', config: { cron: '0 23 * * *', timezone: 'UTC' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true });
        h.begin('upgrade');
        until(utc(5, 5, 10));
        expect(old.scheduler.fileAdded(landed)).toBe(true);
        await old.scheduler.settled();
        expect(old.ran).toEqual([]);
        old.scheduler.stop();
        clock = utc(5, 6, 20);
        timers = [];

        const h2 = hold(), next = await flows(h2);
        expect(next.ran).toEqual([]);
        h2.back();
        await next.scheduler.settled();
        expect(next.ran.sort()).toEqual(['inbox:in/a.csv', 'minutely:due']);
        until(utc(5, 7, 1));
        await next.scheduler.settled();
        expect(next.ran.filter((r) => r === 'minutely:due')).toHaveLength(2);
        expect(existsSync(join(dir, 'update-hold.json'))).toBe(false);
        h2.back();
        await next.scheduler.settled();
        expect(next.ran).toHaveLength(3);
    });

    const minutely = { workspaceId: 'example', name: 'minutely', document: graph({ id: 't', kind: 'schedule_trigger', config: { cron: '* * * * *', timezone: 'UTC' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true };
    for (const how of ['is ended before its agents are back', 'is updated again before that'] as const) it(`a slot the new host ran is not run again by the one after it, when the new host ${how}`, async () => {
        const h = hold(), old = await flows(h);
        await old.store.create(minutely as never);
        h.begin('upgrade');
        until(utc(5, 6, 10));
        old.scheduler.stop();
        timers = [];
        const h2 = hold(), second = await flows(h2);
        until(utc(5, 7, 10));
        await second.scheduler.settled();
        expect(second.ran, 'CONTROL: the new host plans at once, before its agents are back').toEqual(['minutely:due']);
        if (how === 'is updated again before that') h2.begin('upgrade');
        second.scheduler.stop();
        timers = [];
        clock = utc(5, 7, 40);
        const h3 = hold(), third = await flows(h3);
        h3.back();
        await third.scheduler.settled();
        expect([...second.ran, ...third.ran]).toEqual(['minutely:due']);
        // What comes due after that is due as ever.
        until(utc(5, 8, 1));
        await third.scheduler.settled();
        expect(third.ran).toEqual(['minutely:due']);
    });

    it('the update called off: what came due runs once, here', async () => {
        const h = hold(), f = await flows(h);
        await f.store.create({ workspaceId: 'example', name: 'minutely', document: graph({ id: 't', kind: 'schedule_trigger', config: { cron: '* * * * *', timezone: 'UTC' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true });
        h.begin('upgrade');
        until(utc(5, 5, 10));
        h.over();
        await f.scheduler.settled();
        expect(f.ran).toEqual(['minutely:due']);
        expect(f.scheduler.nextDue()?.at).toBe(utc(5, 6));
    });

    it('a quit holds too, but nothing is made up for when Genie is opened days later', async () => {
        const h = hold(), old = await flows(h);
        await old.store.create({ workspaceId: 'example', name: 'minutely', document: graph({ id: 't', kind: 'schedule_trigger', config: { cron: '* * * * *', timezone: 'UTC' } }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user, armed: true });
        h.begin('quit');
        until(utc(5, 5, 10));
        expect(old.ran).toEqual([]);
        old.scheduler.stop();
        const h2 = hold(), next = await flows(h2);
        h2.back();
        await next.scheduler.settled();
        expect(next.ran).toEqual([]);
    });

    it('Run now says why it does not run', async () => {
        const h = hold(), f = await flows(h);
        const flow = await f.store.create({ workspaceId: 'example', name: 'manual', document: graph({ id: 't', kind: 'manual_trigger', config: {} }, { id: 'l', kind: 'log', config: { message: 'x' } }), by: user });
        h.begin('upgrade');
        await expect(f.scheduler.runNow(flow.id)).rejects.toThrow(/updating/i);
        expect(f.ran).toEqual([]);
    });

    it('a run that is going begins no further step, and the new host goes on with that step, once', async () => {
        const doc = graph({ id: 't', kind: 'manual_trigger', config: {} }, { id: 'a', kind: 'genie/terminal_run', config: { workspace: 'example', command: 'first' } }, { id: 'b', kind: 'genie/terminal_run', config: { workspace: 'example', command: 'second' } });
        const commands: string[] = [];
        let finishFirst!: () => void;
        const engine = async (h: UpdateHold) => {
            const store = await FlowStore.open(dir, now);
            const scheduler: FlowScheduler = new FlowScheduler({ store, now, schedule, run: createFlowRunner({ now, asleep: () => false, mayStep: () => scheduler.mayStep(), ports: () => ({
                promptAgent: async () => 'x', addKnowledge: async () => ({ id: 'k' }),
                runCommand: async (_ws: string, command: string) => { commands.push(command); if (command === 'first') await new Promise<void>((r) => { finishFirst = r; }); return { exitCode: 0, output: 'ok' }; },
            }) as never }) });
            h.join(scheduler);
            return { store, scheduler };
        };
        const h = hold(), old = await engine(h);
        const flow = await old.store.create({ workspaceId: 'example', name: 'two steps', document: doc, by: user });
        void old.scheduler.runNow(flow.id);
        await expect.poll(() => commands).toEqual(['first']);
        h.begin('upgrade');
        finishFirst();
        await expect.poll(() => old.store.get(flow.id)!.inFlight?.outputs).toHaveProperty('a');
        await expect.poll(() => old.store.get(flow.id)!.inFlight?.notBegun).toEqual(['b']);
        expect(commands).toEqual(['first']);
        old.scheduler.stop();
        // The new host reads what is on the disk, and the old one ends once its saves are there (genie-host, `savesSettled`).
        expect(await savesSettled(30_000)).toBe(0);

        const h2 = hold(), next = await engine(h2);
        await next.scheduler.resumeInterrupted();
        h2.back();
        await next.scheduler.settled();
        expect(commands).toEqual(['first', 'second']);
        expect(next.store.get(flow.id)!.runs.at(-1)).toMatchObject({ outcome: 'ran', resumed: true });
    });
});

describe('scheduled commands and nudges during an update', () => {
    /** What started commands report as they end; and what is kept of a task's last run, as the next host reads it from the disk. */
    let ends: ((s: object) => void)[];
    beforeEach(() => { ends = []; });
    const kept = async (id: string) => (await ProcessBook.open(dir, { supervisor: { list: () => [], status: () => null, onChange: () => () => {} } as never, envFor: () => ({}), asleep: () => false })).list('ws').find((p) => p.id === id)!.schedule;

    it('one that comes due starts nothing and is not recorded as failed; the new host runs it once', async () => {
        const started: string[] = [], nudged: string[] = [];
        const sup = { start: (s: { id: string }) => { started.push(s.id); return { ...s, state: 'running' }; }, stop: () => true, forget: () => true, list: () => [], status: () => null, onChange: (tell: (s: object) => void) => { ends.push(tell); return () => {}; } } as never;
        const open = async (h: UpdateHold) => {
            const book = await ProcessBook.open(dir, { supervisor: sup, envFor: () => ({}), asleep: () => false });
            const s = new ProcessScheduler({ book, supervisor: sup, envFor: () => ({}), asleep: () => false, nudge: (_a, text) => { nudged.push(text); return true; }, now, schedule });
            s.plan(); h.join(s);
            return { book, s };
        };
        const h = hold(), old = await open(h);
        const common = { workspaceId: 'ws', workspacePath: dir, folder: '', restart: 'never' as const };
        const report = await old.book.create({ ...common, name: 'report', command: 'npm run report', schedule: { cron: '* * * * *', kind: 'command' } } as never);
        await old.book.create({ ...common, name: 'look', command: '', schedule: { cron: '* * * * *', kind: 'agent-nudge', agent: 'atlas', prompt: 'look at the build' } } as never);
        h.begin('upgrade');
        until(clock + 150_000);
        await old.s.settled();
        expect([started, nudged]).toEqual([[], []]);
        expect(await old.s.runNow(report.id)).toBe('held');
        expect(old.book.list('ws').find((p) => p.id === report.id)!.schedule?.lastRunStatus ?? null).toBeNull();
        old.s.stop();
        timers = [];
        const h2 = hold(), next = await open(h2);
        expect([started, nudged]).toEqual([[], []]);
        h2.back();
        await expect.poll(() => nudged).toEqual(['look at the build']);
        expect(started).toEqual([report.id]);
        // Its end is reported: the run is over once its result is kept.
        for (const tell of ends) tell({ id: report.id, state: 'exited', exitCode: 0 });
        await next.s.settled();
        next.s.stop();
        expect(await kept(report.id)).toMatchObject({ lastRunStatus: 'ok', runs: [{ status: 'ok' }] });
    });

    it('the host ends while a scheduled command runs: that it was stopped is kept, for the host waits for what is still being saved', async () => {
        const sup = { start: (s: object) => ({ ...s, state: 'running' }), stop: () => true, forget: () => true, list: () => [], status: () => null, onChange: (tell: (s: object) => void) => { ends.push(tell); return () => {}; } } as never;
        const book = await ProcessBook.open(dir, { supervisor: sup, envFor: () => ({}), asleep: () => false });
        const s = new ProcessScheduler({ book, supervisor: sup, envFor: () => ({}), asleep: () => false, nudge: () => true, now, schedule });
        const report = await book.create({ workspaceId: 'ws', workspacePath: dir, folder: '', restart: 'never', name: 'report', command: 'npm run report', schedule: { cron: '* * * * *', kind: 'command' } } as never);
        expect(await s.runNow(report.id)).toBe('started');
        // As genie-host ends: its clocks, what they started, and then the saves (host-shutdown.ts, `savesSettled`).
        s.stop();
        for (const tell of ends) tell({ id: report.id, state: 'stopped' });
        expect(await savesSettled(30_000)).toBe(0);
        expect(await kept(report.id)).toMatchObject({ lastRunStatus: 'failed', runs: [{ status: 'failed', reason: 'it was stopped before it finished' }] });
    });

    it('one the new host ran is not run again by the host after it', async () => {
        const nudged: string[] = [];
        const sup = { start: (x: object) => ({ ...x, state: 'running' }), stop: () => true, forget: () => true, list: () => [], status: () => null, onChange: () => () => {} } as never;
        const open = async (h: UpdateHold) => {
            const book = await ProcessBook.open(dir, { supervisor: sup, envFor: () => ({}), asleep: () => false });
            const s = new ProcessScheduler({ book, supervisor: sup, envFor: () => ({}), asleep: () => false, nudge: (_a, text) => { nudged.push(text); return true; }, now, schedule });
            s.plan(); h.join(s);
            return { book, s };
        };
        const h = hold(), old = await open(h);
        await old.book.create({ workspaceId: 'ws', workspacePath: dir, folder: '', restart: 'never', name: 'look', command: '', schedule: { cron: '* * * * *', kind: 'agent-nudge', agent: 'atlas', prompt: 'look at the build' } } as never);
        h.begin('upgrade');
        until(utc(5, 6, 10));
        old.s.stop(); timers = [];
        const second = await open(hold());
        until(utc(5, 7, 10));
        await second.s.settled();
        expect(nudged, 'CONTROL: the new host plans at once').toEqual(['look at the build']);
        second.s.stop(); timers = [];
        clock = utc(5, 7, 40);
        const h3 = hold(), third = await open(h3);
        h3.back();
        await third.s.settled();
        expect(nudged).toEqual(['look at the build']);
        third.s.stop();
    });
});
