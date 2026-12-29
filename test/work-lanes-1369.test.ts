import { AsyncLocalStorage } from 'node:async_hooks';
import { describe, expect, it } from 'vitest';
import { LAST_LANE, TakenBack, WorkLanes, type LaneSays, type LaneWork } from '../src/main/work-lanes.js';

/** THE LANES (Tynn #1369): what waits for what, who joins whom, what is said to whoever waits, and that nothing waits for itself. */
const held = <T = void>() => { let let_go!: (value: T) => void, fail!: (error: Error) => void; const wait = new Promise<T>((yes, no) => { let_go = yes; fail = no; }); return { wait, let_go, fail }; };
const steps = async () => { for (let i = 0; i < 20; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };
const work = <T>(lanes: readonly string[], run: LaneWork<T>['run'], more: Partial<LaneWork<T>> = {}): LaneWork<T> => ({ lanes, says: `the work on ${lanes.join(' and ')}`, run, ...more });

describe('who waits', () => {
    it('what shares a lane waits, in the order it was asked; what shares none does not', async () => {
        const lanes = new WorkLanes(), done: string[] = [], first = held();
        const all = [
            lanes.run(work(['a'], async () => { done.push('a1 begins'); await first.wait; done.push('a1 ends'); })),
            lanes.run(work(['a', 'b'], async () => { done.push('ab'); })),
            lanes.run(work(['b'], async () => { done.push('b'); })),
            lanes.run(work(['c'], async () => { done.push('c'); })),
            lanes.run(work([], async () => { done.push('none'); })),
        ];
        await steps();
        // `b` was asked after `ab`, which holds its place in both of its lanes.
        expect(done).toEqual(['a1 begins', 'c', 'none']);
        first.let_go(); await Promise.all(all);
        expect(done.slice(3)).toEqual(['a1 ends', 'ab', 'b']);
    });
    it('one that fails holds nothing', async () => {
        const lanes = new WorkLanes(), first = lanes.run(work(['a'], async () => { throw new Error('it broke'); })), second = lanes.run(work(['a'], () => 'done'));
        await expect(first).rejects.toThrow('it broke');
        expect(await second).toBe('done');
    });
    it('a stop waits for nothing, and what has not started waits for it, whenever it was asked', async () => {
        const lanes = new WorkLanes(), done: string[] = [], running = held(), stop = held();
        const start = lanes.run(work(['a'], async () => { done.push('start'); await running.wait; }));
        const queued = lanes.run(work(['a'], () => { done.push('queued'); }));
        const stopping = lanes.run(work(['a'], async () => { done.push('stop'); await stop.wait; }, { first: true }));
        await steps(); expect(done).toEqual(['start', 'stop']);
        running.let_go(); await start; await steps(); expect(done).toEqual(['start', 'stop']);
        stop.let_go(); await Promise.all([stopping, queued]); expect(done).toEqual(['start', 'stop', 'queued']);
    });
});

describe('the same work asked twice', () => {
    it('is done once, and both get its answer', async () => {
        const lanes = new WorkLanes(), one = held<string>(); let runs = 0;
        const ask = () => lanes.run(work(['php'], () => { runs += 1; return one.wait; }, { same: 'install php 8.4' }));
        const both = [ask(), ask()]; await steps(); one.let_go('installed');
        expect([await Promise.all(both), runs]).toEqual([['installed', 'installed'], 1]);
        // Over: asked again it is a new one.
        await ask(); expect(runs).toBe(2);
    });
    it('fails for both', async () => {
        const lanes = new WorkLanes(), one = held();
        const ask = () => lanes.run(work(['php'], () => one.wait, { same: 'x' })).then(() => 'done', (error: Error) => error.message);
        const both = [ask(), ask()]; one.fail(new Error('no network'));
        expect(await Promise.all(both)).toEqual(['no network', 'no network']);
    });
    it('taken back by one while it waits, it is still done for the other; by both, it is not done', async () => {
        for (const [who, runs] of [[1, 1], [2, 0]] as const) {
            const says = new Map<string, LaneSays>(), asker = new AsyncLocalStorage<string>();
            const lanes = new WorkLanes((said) => { says.set(asker.getStore()!, said); }), before = held(); let ran = 0;
            const holder = asker.run('holder', () => lanes.run(work(['php'], () => before.wait)));
            const ask = (name: string) => asker.run(name, () => lanes.run(work(['php'], () => { ran += 1; return 'done'; }, { same: 'x' })).then((v) => v, (error: Error) => error.name));
            const both = [ask('one'), ask('two')]; await steps();
            for (const name of ['one', 'two'].slice(0, who)) { const said = says.get(name)!; if (!('waits' in said!)) throw new Error('it does not wait'); said.waits.takeBack!(); }
            before.let_go(); await holder;
            expect([await Promise.all(both), ran]).toEqual([who === 1 ? ['TakenBack', 'done'] : ['TakenBack', 'TakenBack'], runs]);
        }
    });
});

describe('what is said', () => {
    it('a wait names what it waits for, then that it runs, then that it is over', async () => {
        const asker = new AsyncLocalStorage<string>(), heard: string[] = [];
        const lanes = new WorkLanes((says) => { heard.push(`${asker.getStore()}: ${says === null ? 'over' : 'waits' in says ? `waits for ${says.waits.for}` : 'runs'}`); });
        const one = held(), first = asker.run('A', () => lanes.run(work(['php'], () => one.wait, { says: 'the PHP install' })));
        const second = asker.run('B', () => lanes.run(work(['php'], () => {}, { says: (lane) => `the change to ${lane}` })));
        const third = asker.run('C', () => lanes.run(work(['php'], () => {})));
        await steps(); one.let_go(); await Promise.all([first, second, third]);
        expect(heard.filter((h) => h.startsWith('B'))).toEqual(['B: waits for the PHP install', 'B: runs', 'B: over']);
        // First for the one that runs, then for the one before it.
        expect(heard.filter((h) => h.startsWith('C'))).toEqual(['C: waits for the PHP install', 'C: waits for the change to php', 'C: runs', 'C: over']);
    });
    it('taken back it never runs, and what came after it goes on', async () => {
        const says: LaneSays[] = [], lanes = new WorkLanes((said) => { says.push(said); }), one = held(); let ran = false;
        const first = lanes.run(work(['php'], () => one.wait)), second = lanes.run(work(['php'], () => { ran = true; })).catch((error: Error) => error), third = lanes.run(work(['php'], () => 'third'));
        await steps(); const wait = says.find((s) => s !== null && 'waits' in s) as { waits: { takeBack: () => void } };
        wait.waits.takeBack(); wait.waits.takeBack();
        expect(await second).toBeInstanceOf(TakenBack);
        one.let_go(); await first; expect([await third, ran]).toEqual(['third', false]);
    });
    it('once it runs it cannot be taken back', async () => {
        const says: LaneSays[] = [], lanes = new WorkLanes((said) => { says.push(said); }), one = held(), two = held<string>();
        const first = lanes.run(work(['php'], () => one.wait)), second = lanes.run(work(['php'], () => two.wait)); await steps();
        const wait = says.find((s) => s !== null && 'waits' in s) as { waits: { takeBack: () => void } };
        one.let_go(); await first; await steps(); wait.waits.takeBack(); two.let_go('done');
        expect(await second).toBe('done');
    });
    it('only what can be ended offers it, and the lane is free when it has ended, not before', async () => {
        const says: LaneSays[] = [], lanes = new WorkLanes((said) => { says.push(said); }), slow = held(); const done: string[] = [];
        const first = lanes.run(work(['php'], async (signal) => { await new Promise<void>((end) => { signal.addEventListener('abort', () => { end(); }); }); done.push('told to end'); await slow.wait; done.push('ended'); }, { endable: true }));
        const second = lanes.run(work(['php'], () => { done.push('second'); })); await steps();
        const runs = says.find((s) => s !== null && 'runs' in s) as { runs: { end?: () => void } };
        runs.runs.end!(); await steps(); expect(done).toEqual(['told to end']);
        slow.let_go(); await Promise.all([first, second]); expect(done).toEqual(['told to end', 'ended', 'second']);
        says.length = 0; await lanes.run(work(['go'], () => {}));
        expect(says[0]).toEqual({ runs: {} });
    });
    it('a listener that fails does not fail the work', async () => {
        expect(await new WorkLanes(() => { throw new Error('no window'); }).run(work(['a'], () => 'done'))).toBe('done');
    });
});

describe('work inside work', () => {
    it('that asks for a lane its own work holds goes on at once: it ends', async () => {
        const lanes = new WorkLanes();
        const end = await Promise.race([lanes.run(work(['php'], async () => lanes.run(work(['php'], async () => lanes.run(work(['php'], () => 'ended')))))), steps().then(() => 'still waiting')]);
        expect(end).toBe('ended');
    });
    it('and the same work inside itself does not join itself', async () => {
        const lanes = new WorkLanes(), same = { same: 'install php' };
        expect(await Promise.race([lanes.run(work(['php'], () => lanes.run(work(['php'], () => 'ended', same)), same)), steps().then(() => 'still waiting')])).toBe('ended');
    });
    it('may wait for the packages, the last lane; anything else inside a lane is refused, never waited for', async () => {
        const log: string[] = [], lanes = new WorkLanes(() => {}, (line) => { log.push(line); });
        expect(await lanes.run(work(['php'], () => lanes.run(work([LAST_LANE], () => 'installed'))))).toBe('installed');
        await expect(lanes.run(work(['php'], () => lanes.run(work(['node'], () => {}))))).rejects.toThrow(/^Genie could not do this now$/);
        await expect(lanes.run(work([LAST_LANE], () => lanes.run(work(['php'], () => {}))))).rejects.toThrow(/^Genie could not do this now$/);
        // Our own words for it are the log's.
        expect(log).toEqual(['node was asked for by work that holds php: refused', `php was asked for by work that holds ${LAST_LANE}: refused`]);
    });
    it('what it left running after it was over takes its place like any other', async () => {
        const lanes = new WorkLanes(), later = held(); const done: string[] = []; let left!: Promise<void>;
        await lanes.run(work(['php'], () => { left = later.wait.then(() => lanes.run(work(['php'], () => { done.push('left over'); }))); }));
        const next = held(), other = lanes.run(work(['php'], async () => { await next.wait; done.push('other'); }));
        later.let_go(); await steps(); expect(done).toEqual([]);
        next.let_go(); await Promise.all([other, left]); expect(done).toEqual(['other', 'left over']);
    });
});
