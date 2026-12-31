import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { judge, NOTHING_SEEN, watchWords, type Look, type ServerState } from '../src/core/server-watch.js';
import { allOnProcessor, listenerOf, watchServer, whoListens, workBehind, type WatchPorts } from '../src/main/server-watch.js';

/* Tynn #1610: while an agent works on a model of the person's own, its server is watched. A busy one is never called dead. */

const S = 1_000;
const all = (looks: Look[]): ServerState[] => { let seen = NOTHING_SEEN; return looks.map((l) => { seen = judge(seen, l); return seen.state; }); };
const last = (looks: Look[]): ServerState => all(looks).at(-1)!;
/** Every 5 seconds, no answer, and so much processor time used by then. */
const quiet = (used: number[], every = 5 * S): Look[] => used.map((usedMs, i) => ({ at: i * every, door: 'silent', work: { at: i * every, usedMs } }));
/** The same after a look at which it answered, its models on the processor alone. */
const onProcessor: Look = { at: -5 * S, door: 'answers', work: null, processorOnly: true };
const silent = (used: number[]): Look[] => [onProcessor, ...quiet(used)];

describe('what the looks say', () => {
    it('it answers: fine, whatever was before', () => {
        expect(last([...silent([0, 0, 0]), { at: 15 * S, door: 'answers', work: null }])).toEqual({ kind: 'fine' });
    });

    it('nobody listens: gone at the third look in a row, not before', () => {
        const no = (at: number): Look => ({ at, door: 'refused', work: null });
        expect(all([no(0), no(5 * S), no(10 * S)]).map((s) => s.kind)).toEqual(['fine', 'fine', 'gone']);
        expect(all([no(0), no(5 * S), { at: 10 * S, door: 'answers', work: null }, no(15 * S), no(20 * S)]).map((s) => s.kind)).not.toContain('gone');
    });

    it('it does not answer but works: busy, for an hour too', () => {
        // The first look of `silent` is one that answers.
        const kinds = all(silent(Array.from({ length: 720 }, (_, i) => i * 2 * S))).map((s) => s.kind);
        expect(kinds[0]).toBe('fine'); expect(new Set(kinds.slice(1))).toEqual(new Set(['busy']));
    });

    it('it does not answer and does no work: hanging after 30 seconds of that, not before', () => {
        expect(all(silent([9, 9, 9, 9, 9, 9, 9, 9])).map((s) => s.kind)).toEqual(['fine', 'busy', 'busy', 'busy', 'busy', 'busy', 'busy', 'hanging', 'hanging']);
        expect(last(silent([9, 9, 9, 9, 9, 9, 9]))).toEqual({ kind: 'hanging', since: 0 });
    });

    it('a little work counts anew, and a part of it that ended is no standstill', () => {
        expect(last(silent([0, 0, 0, 0, 0, 2 * S, 2 * S, 2 * S]))).toEqual({ kind: 'busy' });
        expect(last(silent([90 * S, 90 * S, 90 * S, 90 * S, 90 * S, 5 * S, 5 * S]))).toEqual({ kind: 'busy' });
    });

    it('a next to nothing of work is none: 1 % of one core', () => {
        expect(last(silent([0, 50, 100, 150, 200, 250, 300])).kind).toBe('hanging');
    });

    it('a graphics card may do the work, and no processor time says so: it is said that Genie cannot see it, and no turn ends', () => {
        const still = Array.from({ length: 40 }, () => 9), cards: Look[] = [{ ...onProcessor, processorOnly: false }, { at: -5 * S, door: 'answers', work: null }];
        for (const before of [[], ...cards.map((c) => [c]), [onProcessor, { ...cards[0]!, at: -1 * S }]]) {
            const states = all([...before, ...quiet(still)]);
            expect(states.map((s) => s.kind)).not.toContain('hanging');
            expect(states.at(-1)).toEqual({ kind: 'silent', since: 0 });
        }
        // Once it is seen to work again, it is busy.
        expect(last(quiet([...still, 9 + 5 * S]))).toEqual({ kind: 'busy' });
    });

    it('the computer slept in between: counted anew', () => {
        const two = silent([9, 9]), after = [3_600 * S, 3_605 * S].map((at): Look => ({ at, door: 'silent', work: { at, usedMs: 9 } }));
        expect(last([...two, ...after])).toEqual({ kind: 'busy' });
        const no = (at: number): Look => ({ at, door: 'refused', work: null });
        expect(last([no(0), no(5 * S), no(3_600 * S)])).toEqual({ kind: 'fine' });
    });

    it('its work cannot be seen (another computer): silent since when, never hanging', () => {
        const looks = Array.from({ length: 700 }, (_, i): Look => ({ at: 7 * S + i * 5 * S, door: 'silent', work: null }));
        expect(new Set(all(looks).map((s) => s.kind))).toEqual(new Set(['silent']));
        expect(last(looks)).toEqual({ kind: 'silent', since: 7 * S });
    });
});

describe('in words', () => {
    it.each<[ServerState, string | null, boolean]>([
        [{ kind: 'fine' }, null, false], [{ kind: 'busy' }, null, false],
        [{ kind: 'gone' }, 'Studio machine is not running any more. Start it again, then try again.', true],
        [{ kind: 'hanging', since: 7 }, 'Studio machine does not answer any more and does no work. Start it again, then try again.', true],
        [{ kind: 'silent', since: 7 }, 'Studio machine has not answered since <7 in the window>. Genie cannot see whether it still works. You can wait, or stop.', false],
    ])('%j', (state, words, ends) => { expect(watchWords('Studio machine', state, (at) => `<${String(at)} in the window>`)).toEqual(words === null ? null : { words, ends }); });
});

describe('the watch', () => {
    const run = (doors: (Look['door'] | 'throws')[], here = true, { processorOnly = () => Promise.resolve(true), hears = () => undefined }: { readonly processorOnly?: () => Promise<boolean>; readonly hears?: (s: ServerState) => void } = {}) => {
        const said: ServerState[] = [], asked: string[] = [], log: string[] = [];
        let clock = 0, next: (() => void) | null = null, stop = (): void => { /* below */ };
        const ports: WatchPorts = {
            now: () => clock, processorOnly, door: () => { const d = doors.shift() ?? 'answers'; return d === 'throws' ? Promise.reject(new Error('heron')) : Promise.resolve(d); },
            work: (port) => { asked.push(String(port)); return Promise.resolve({ at: clock, usedMs: 0 }); },
            later: (fn, ms) => { next = () => { clock += ms; fn(); }; return () => { next = null; }; },
        };
        stop = watchServer({ address: here ? 'http://127.0.0.1:11434' : 'http://192.0.2.9:11434', counted: () => null, seen: (s) => { hears(s); said.push(s); }, log: (l) => { log.push(l); } }, ports);
        const step = async (): Promise<boolean> => { await new Promise((r) => { setImmediate(r); }); const go = next as (() => void) | null; next = null; go?.(); return go !== null; };
        return { said, asked, log, step, stop: () => { stop(); } };
    };

    it('says only what is new, and is over when the server is gone', async () => {
        const w = run(['answers', 'answers', 'refused', 'refused', 'refused', 'answers']);
        let steps = 0; while (steps < 20 && await w.step()) steps += 1;
        expect(w.said).toEqual([{ kind: 'fine' }, { kind: 'gone' }]);
        expect(steps).toBe(4);
        expect(w.asked).toEqual([]); // nobody's processes are looked at while the door answers or is shut
    });

    it('hanging on this computer; on another one its processes are not asked for', async () => {
        const here = run(['answers', ...Array.from({ length: 9 }, () => 'silent' as const)]); for (let i = 0; i < 20; i += 1) if (!await here.step()) break;
        expect(here.said.at(-1)).toMatchObject({ kind: 'hanging' }); expect(here.asked[0]).toBe('11434');
        const there = run(Array.from({ length: 9 }, () => 'silent' as const), false); for (let i = 0; i < 10; i += 1) await there.step();
        expect(there.said).toEqual([{ kind: 'silent', since: 0 }, { kind: 'fine' }]); expect(there.asked).toEqual([]);
    });

    it('a look that fails is no look: the watch goes on, says so once in the log, and still tells the end', async () => {
        const w = run(['answers', 'throws', 'refused', 'throws', 'refused', 'throws', 'refused']);
        for (let i = 0; i < 20; i += 1) if (!await w.step()) break;
        expect(w.said).toEqual([{ kind: 'fine' }, { kind: 'gone' }]);
        expect(w.log).toHaveLength(1); expect(w.log[0]).not.toContain('heron');
    });

    it('whoever hears it fails: it is told again at the next look, the end too', async () => {
        let fails = 0;
        const w = run(['answers', ...Array.from({ length: 6 }, () => 'refused' as const)], true, { hears: (s) => { if (s.kind === 'gone' && fails < 2) { fails += 1; throw new Error('not heard'); } } });
        for (let i = 0; i < 20; i += 1) if (!await w.step()) break;
        expect(fails).toBe(2); expect(w.said).toEqual([{ kind: 'fine' }, { kind: 'gone' }]); expect(w.log).toHaveLength(1);
    });

    it('not known where the model runs, also when that question fails: said, and the watch does not end', async () => {
        for (const processorOnly of [() => Promise.resolve(false), () => Promise.reject(new Error('no list'))]) {
            const w = run(['answers', ...Array.from({ length: 12 }, () => 'silent' as const)], true, { processorOnly });
            for (let i = 0; i < 12; i += 1) await w.step();
            expect(w.said.map((s) => s.kind)).toEqual(['fine', 'busy', 'silent']);
        }
    });

    it('stopped by whoever hears it: no further look', async () => {
        const w = run(['answers', 'refused'], true, { hears: () => { w.stop(); } });
        expect(await w.step()).toBe(false);
    });

    it('where a model runs, from the list of Ollama: only a clear "all on the processor" counts', () => {
        const m = (size: unknown, size_vram: unknown) => ({ name: 'm', size, size_vram });
        expect(allOnProcessor({ models: [m(9, 0)] })).toBe(true);
        for (const no of [{ models: [] }, { models: [m(9, 9)] }, { models: [m(9, 4)] }, { models: [m(9, 0), m(9, 9)] }, { models: [m(9, undefined)] }, { models: [m(0, 0)] }, { models: [null] }, { error: 'Unexpected endpoint' }, null, 'x']) expect(allOnProcessor(no)).toBe(false);
    });

    it('stopped: no word any more, also from a look under way', async () => {
        const said: ServerState[] = []; let answer = (_: Look['door']): void => { /* below */ }, looks = 0;
        const stop = watchServer({ address: 'http://127.0.0.1:11434', counted: () => null, seen: (s) => { said.push(s); } }, {
            now: () => 0, processorOnly: () => Promise.resolve(true), door: () => { looks += 1; return new Promise((r) => { answer = r; }); }, work: () => Promise.resolve(null), later: (fn) => { setImmediate(fn); return () => { /* too late */ }; },
        });
        stop(); answer('answers');
        await new Promise((r) => { setTimeout(r, 20); });
        expect(said).toEqual([]); expect(looks).toBe(1);
    });
});

describe('the work behind a port, from what Genie counts anyway', () => {
    const program = (pid: number, parent: number, name: string, cpuMs: number) => ({ pid, parent, name, cpuMs, startedAtMs: 0, memoryBytes: 0 });
    const read = (processes: ReturnType<typeof program>[], atMs = 5_000) => ({ atMs, processes });
    const MANY = [program(10, 1, 'ollama.exe', 100), program(11, 10, 'llama-server.exe', 2_000), program(12, 11, 'conhost.exe', 3), program(20, 1, 'com.docker.backend.exe', 9_000), program(30, 1, 'LM Studio.exe', 50)];
    const at = (pid: number | null, now = 6_000) => ({ listens: () => Promise.resolve(pid), now: () => now });

    it('who listens and all it started, as old as the count is', async () => {
        expect(await workBehind(11434, read(MANY), at(10))).toEqual({ at: 5_000, usedMs: 2_103 });
        expect(await workBehind(1234, read(MANY), at(30))).toEqual({ at: 5_000, usedMs: 50 });
    });

    it.each<[string, Parameters<typeof workBehind>]>([
        ['a container\'s door', [11434, read(MANY), at(20)]], ['nobody that can be told', [11434, read(MANY), at(null)]], ['one that is in no count', [11434, read(MANY), at(99)]],
        ['no count here', [11434, null, at(10)]], ['the counter ended: an old count is no standstill', [11434, read(MANY), at(10, 40_000)]],
    ])('%s: nothing is known', async (_name, args) => { expect(await workBehind(...args)).toBeNull(); });

    it('Windows says who listens, in any language, on either kind of address', () => {
        const said = ['Aktive Verbindungen', '', '  Proto  Lokale Adresse         Remoteadresse          Status           PID',
            '  TCP    127.0.0.1:114340       0.0.0.0:0              ABH\u00d6REN         7', '  TCP    127.0.0.1:11434        127.0.0.1:50122        HERGESTELLT     8',
            '  TCP    [::]:11434             [::]:0                 ABH\u00d6REN         4312', '  UDP    0.0.0.0:11434          *:*                                    9'].join('\r\n');
        expect(listenerOf(said, 11434)).toBe(4312);
        expect(listenerOf(said, 1234)).toBeNull();
    });

    it('who listens is found on this system', async () => {
        const server = createServer(); await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
        expect(await whoListens((server.address() as AddressInfo).port, [])).toBe(process.pid);
        await new Promise((r) => { server.close(r); });
        expect(await whoListens(1, [])).toBeNull();
    }, 30_000);
});
