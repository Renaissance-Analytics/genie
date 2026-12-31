import { describe, expect, it } from 'vitest';
import { AgentWaits, FEW_STEPS, MOST_STEPS, REST_MS, mailPairs, waitsOf, type HelperAt, type Wait, type WaitMail } from '../src/core/agent-waits.js';

/**
 * ONE LOOK AT WHO WAITS FOR WHOM READS EACH AGENT ONCE (Tynn #1629), however many of them wrote to each other. The mail is made up; which
 * pairs wait comes from it by the same way as in Genie.
 */
const NOW = Date.parse('2026-12-30T12:00:00Z');
const MINUTE = 60_000;
/** Ends a look that would go on for hours; what it had read by then is the count. */
const ENOUGH = 3_000_000;

/** Small and always the same: which of two wrote last. */
function dice(seed: number): () => number {
    let s = seed;
    return () => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return s / 2_147_483_648; };
}

/** Everybody wrote to everybody, in the last hours, and has not heard back from about half of them. All of it was read. */
function crowd(n: number, seed: number, told: boolean): { ids: string[]; mail: WaitMail[] } {
    const roll = dice(seed), ids = Array.from({ length: n }, (_, i) => `agent-${String(i).padStart(2, '0')}`), mail: WaitMail[] = [];
    for (let i = 0; i < n; i += 1) for (let j = i + 1; j < n; j += 1) {
        const [from, to] = roll() < 0.5 ? [ids[i]!, ids[j]!] : [ids[j]!, ids[i]!], at = new Date(NOW - 6 * 60 * MINUTE + mail.length * 1_000).toISOString();
        mail.push({ id: `m${mail.length}`, from, to, sentAt: at, readAt: at, ...(told ? { waitTold: true as const } : {}) });
    }
    return { ids, mail };
}

/** Four looks, each after the others have rested long enough, nobody at work; the costliest counts. One that is told is read once more. `automated`: how many of them could be told; the others are in manual mode or have no plan. */
function look(n: number, seed: number, o: { told: boolean; automated: number }): { reads: number; ms: number; whole: boolean } {
    const { ids, mail } = crowd(n, seed, o.told), pairs = mailPairs(mail, () => true, NOW);
    let now = NOW, reads = 0, told = 0, most = 0, ms = 0, whole = true;
    const count = (): void => { reads += 1; if (reads > ENOUGH) throw new Error('enough'); };
    const waits = new AgentWaits({
        now: () => now, schedule: () => () => undefined, waiters: () => ids.slice(0, o.automated),
        waits: (id) => { count(); return waitsOf(id, pairs, [], NOW, (a) => a); },
        helper: () => 'rests', busy: () => false, name: (id) => id, tell: () => { told += 1; return true; }, markTold: () => undefined, resume: () => undefined,
    });
    for (let i = 0; i < 4 && whole; i += 1) {
        reads = 0; told = 0;
        const from = performance.now();
        try { waits.check(); } catch (error) { if ((error as Error).message !== 'enough') throw error; whole = false; }
        ms = Math.max(ms, Math.round(performance.now() - from)); most = Math.max(most, reads - told); now += REST_MS;
    }
    return { reads: most, ms, whole };
}

const KINDS = [
    ['one automated agent among others that are not', { told: false, automated: 1 }],
    ['all automated, each told before that nobody answers', { told: true, automated: Infinity }],
    ['all automated, none told', { told: false, automated: Infinity }],
] as const;

describe('one look at who waits for whom', () => {
    for (const [kind, how] of KINDS) for (const n of [6, 8, 10, 12, 14, 40]) {
        it(`${kind}: ${n} agents that all wrote to each other are each read once`, () => {
            const o = { told: how.told, automated: Math.min(n, how.automated) }, seen = [1, 2, 3].map((seed) => look(n, seed, o));
            console.log(`MEASURED ${n} agents, ${kind}: ${seen.map((s) => `${s.reads} reads in ${s.ms} ms${s.whole ? '' : ', not to the end'}`).join('; ')}`);
            expect(Math.max(...seen.map((s) => s.reads))).toBeLessThanOrEqual(n);
            expect(Math.min(...seen.map((s) => s.ms)), 'a look is soon over').toBeLessThan(200);
        });
    }
});

const A = (i: number): string => `agent-${String(i).padStart(2, '0')}`;
const wait = (on: string, since: number, told = false): Wait => ({ on, what: null, mail: `${on} ${since}`, since, until: null, read: true, told, onlyWhileItWorks: false });
/** Each waits for each. */
const all = (n: number, told = false): Map<string, Wait[]> => new Map(Array.from({ length: n }, (_, i) => [A(i), Array.from({ length: n }, (_, j) => j).filter((j) => j !== i).map((j) => wait(A(j), NOW - (i * n + j) * 1_000, told))]));
/** How many waits the first rule can come to judge, counted here for itself, and no further than it takes to know that they are too many. */
function ways(graph: ReadonlyMap<string, readonly Wait[]>): number {
    const ids = [...graph.keys()], on = ids.map((id) => graph.get(id)!.map((w) => ids.indexOf(w.on!))), path = ids.map(() => false);
    let n = 0;
    const go = (at: number): void => { path[at] = true; for (const next of on[at]!) if (n <= MOST_STEPS && !path[next]) { n += 1; go(next); } path[at] = false; };
    for (const at of ids.keys()) go(at);
    return n;
}
/** A host of its own: who was told is working until it ends its turn. */
function world(graph: Map<string, Wait[]>) {
    let now = NOW;
    const at = new Map<string, HelperAt>([...graph.keys()].map((id) => [id, 'rests'])), told: string[] = [], tells: string[] = [], resumed: string[] = [], log: string[] = [];
    const waits: AgentWaits = new AgentWaits({
        now: () => now, schedule: () => () => undefined, waiters: () => [...graph.keys()].filter((id) => at.get(id) === 'rests'), waits: (id) => graph.get(id)!, helper: (id) => at.get(id)!, busy: (id) => at.get(id) === 'works', name: (id) => id,
        tell: (id) => { tells.push(id); at.set(id, 'works'); return true; }, markTold: (id, w) => { told.push(`${id} ${w.mail!}`); graph.set(id, graph.get(id)!.map((x) => (x.mail === w.mail ? { ...x, told: true } : x))); },
        resume: (id) => { resumed.push(id); }, log: (line) => { log.push(line); },
    });
    return { graph, at, told, tells, resumed, log, waits, look: (ms = REST_MS) => { waits.check(); now += ms; }, quiet: () => [...graph.keys()].filter((id) => waits.words(id) !== null) };
}

describe('the border between the two rules', () => {
    it('lies above all that six agents can need: each waits for each', () => {
        expect(ways(all(6))).toBe(1_950);
        expect(FEW_STEPS).toBeGreaterThan(2 * 1_950);
        expect(MOST_STEPS).toBeGreaterThan(10 * 1_950);
        const six = world(all(6)); six.look();
        expect(six.log).toEqual([]);
        const many = world(all(8)); many.look();
        expect(many.log).toEqual([`waits decided by the second rule: agents=8 waits=56 steps>${MOST_STEPS}`]);
    });
    it('is crossed back only well below it: between the two numbers the rule that decides goes on', () => {
        const w = world(all(8, true)), leave = (id: string): void => { w.graph.delete(id); for (const [a, waits] of w.graph) w.graph.set(a, waits.filter((x) => x.on !== id)); };
        w.look();
        expect(w.log).toEqual([expect.stringMatching(/by the second rule/)]);
        leave(A(7));
        expect(ways(w.graph)).toBe(13_692);
        for (let i = 0; i < 3; i += 1) w.look();
        expect(w.log, 'still the second one').toHaveLength(1);
        leave(A(6));
        w.look();
        expect(w.log.slice(1)).toEqual([expect.stringMatching(/by the first rule/)]);
        // CONTROL: one that comes to the same graph from below is decided by the first rule all along.
        const seven = world(all(7, true));
        seven.look();
        expect(seven.log).toEqual([]);
    });
    it('the longest a look below it takes', () => {
        const roll = dice(5), found: Array<{ steps: number; ms: number }> = [];
        for (let i = 0; i < 4_000 && found.length < 40; i += 1) {
            const n = 7 + Math.floor(roll() * 8), full = 0.15 + roll() * 0.85, told = roll() < 0.7, graph = new Map([...all(n, told)].map(([id, w]) => [id, w.filter(() => roll() < full)]));
            const steps = ways(graph);
            if (steps < 8_000 || steps > MOST_STEPS) continue;
            const w = world(graph), took: number[] = [];
            for (let k = 0; k < 4; k += 1) { const from = performance.now(); w.look(); took.push(performance.now() - from); }
            expect(w.log).toEqual([]);
            found.push({ steps, ms: Math.max(...took) });
        }
        const ms = found.map((f) => f.ms).sort((x, y) => x - y);
        console.log(`MEASURED ${found.length} graphs of 8,000 to ${MOST_STEPS} steps under the first rule: the longest look ${ms.at(-1)!.toFixed(1)} ms, the middle one ${ms[Math.floor(ms.length / 2)]!.toFixed(1)} ms, most steps ${Math.max(...found.map((f) => f.steps))}`);
        expect(found.length).toBeGreaterThan(20);
    });
    it('forty that all wait for each other, looked at every second and asked about one by one: what a second costs', () => {
        const w = world(all(40, true)), looks: number[] = [], asks: number[] = [];
        for (let i = 0; i < 30; i += 1) {
            let from = performance.now(); w.look(1_000); looks.push(performance.now() - from);
            from = performance.now(); for (const id of w.graph.keys()) w.waits.read(id); asks.push(performance.now() - from);
        }
        const later = looks.slice(1).sort((x, y) => x - y);
        console.log(`MEASURED 40 agents, each waits for each: the first look ${looks[0]!.toFixed(1)} ms, later ones ${later[14]!.toFixed(1)} ms (at most ${later.at(-1)!.toFixed(1)}), forty questions ${asks.sort((x, y) => x - y)[15]!.toFixed(1)} ms`);
        expect(w.log, 'the rule does not change to and fro').toHaveLength(1);
        expect(later[14]!, 'the middle one').toBeLessThan(100);
    });
    it('goes to and fro over it: nobody is told of one wait twice, and who has nothing to do with it hears nothing', () => {
        const graph = all(9); graph.set('driver', [wait('crank', NOW - 5_000)]); graph.set('crank', []);
        const w = world(graph);
        for (let i = 0; i < 40; i += 1) {
            // Four of the nine work, then rest again: over the number and back.
            for (let k = 0; k < 9; k += 1) w.at.set(A(k), k < 4 && i % 2 === 1 ? 'works' : 'rests');
            w.at.set('driver', 'rests');
            w.look();
        }
        expect(w.log.length, 'the rule changed again and again').toBeGreaterThan(10);
        expect(w.told.length).toBe(new Set(w.told).size);
        expect(w.tells.filter((id) => id === 'driver')).toHaveLength(1);
        expect(w.resumed.filter((id) => id === 'driver')).toEqual([]);
    });
});

describe('a tangle does not end with everybody quiet', () => {
    it('goes on until everybody was told or is free, each of one wait once', () => {
        const w = world(all(14)), heardOf = new Set<string>();
        for (let i = 0; i < 14 * 16; i += 1) {
            w.look();
            for (const id of w.graph.keys()) { if (w.waits.words(id) === null) heardOf.add(id); w.at.set(id, 'rests'); }
        }
        expect(heardOf.size).toBe(14);
        expect(w.told.length).toBe(new Set(w.told).size);
    });
    it('CONTROL: one of them works, so nobody is told, however long it takes', () => {
        const w = world(all(14)); w.at.set(A(3), 'works');
        for (let i = 0; i < 40; i += 1) w.look();
        expect(w.tells).toEqual([]);
        expect(w.log).toHaveLength(1);
    });
    /** After how many looks, two minutes apart, one is told or free. In a circle the rest of each begins after that of the next one, so it takes as many as there are agents ({@link LOOKS}), and one more in which the first rest begins. */
    const LOOKS = 14 + 1;
    const heard = (w: ReturnType<typeof world>): number => { for (let i = 1; i <= 3 * LOOKS; i += 1) { w.look(); if (w.tells.length > 0 || w.quiet().length < w.graph.size) return i; } return Infinity; };
    it('a ring of fourteen, each waiting for the next', () => {
        const w = world(new Map(Array.from({ length: 14 }, (_, i) => [A(i), [wait(A((i + 1) % 14), NOW - i * 1_000)]])));
        const after = heard(w);
        console.log(`MEASURED a ring of fourteen: one hears after ${after} looks`);
        expect(after).toBeLessThanOrEqual(LOOKS);
    });
    it('fourteen that all wait for each other', () => { const w = world(all(14)); expect(heard(w)).toBeLessThanOrEqual(LOOKS); expect(w.log).toHaveLength(1); });
    it('any tangle of fourteen on a ring, some waits told before', () => {
        const roll = dice(11), after: Array<{ looks: number; rule: 'first' | 'second'; show: string }> = [];
        let second = 0;
        for (let i = 0; i < 120; i += 1) {
            const full = 0.1 + roll() * 0.8, told = roll() * 0.6;
            const w = world(new Map([...all(14)].map(([id, waits], me) => [id, waits.filter((x) => x.on === A((me + 1) % 14) || roll() < full).map((x) => ({ ...x, since: NOW - Math.floor(roll() * 9_000) * 1_000, told: roll() < told })).sort(() => roll() - 0.5)])));
            const show = [...w.graph].map(([id, waits]) => `${id} -> ${waits.map((x) => `${x.on!}${x.told ? ' told' : ''}`).join(', ')}`).join('; '), looks = heard(w);
            after.push({ looks, rule: w.log.length > 0 ? 'second' : 'first', show });
            second += Number(w.log.length > 0);
        }
        console.log(`MEASURED tangles of fourteen: ${second} of ${after.length} by the second rule, one hears after ${Math.max(...after.map((a) => a.looks))} looks at most`);
        expect(second).toBeGreaterThan(60);
        expect(after.length - second, 'the first rule decided some').toBeGreaterThan(0);
        expect(after.filter((a) => a.looks > LOOKS).map((a) => `${a.rule} rule, ${a.looks} looks: ${a.show}`)).toEqual([]);
    });
});
