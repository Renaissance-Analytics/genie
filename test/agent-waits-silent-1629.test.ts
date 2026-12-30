import { describe, expect, it } from 'vitest';
import { AgentWaits, REST_MS, UNREAD_MS, type HelperAt, type Wait } from '../src/core/agent-waits.js';

/** A TANGLE IN WHICH NOBODY WORKS DOES NOT STAY QUIET FOR GOOD (Tynn #1629): each was quiet because another one would hear first. */
const NOW = Date.parse('2026-12-30T12:00:00Z');
/** Whom each waits for, and since how many seconds. All mail was read, and nobody was told of anything. */
type Who = Record<string, Record<string, number>>;
/** From mail: one way between any two. A ring of four, and one more wait across it. */
const FOUR: Who = { a: { d: 7_599 }, b: { a: 260, d: 137 }, c: { b: 1_850 }, d: { c: 472 } };
/** Two that wait for each other directly, twice: a plan names the other one too. */
const THREE: Who = { a: { b: 486, c: 669 }, b: { a: 4_024 }, c: { a: 4_151 } };

function world(who: Who, how: Record<string, HelperAt> = {}, unread: readonly string[] = []) {
    let now = NOW;
    const at = new Map<string, HelperAt>(Object.keys(who).map((id) => [id, how[id] ?? 'rests'])), told: string[] = [], tells: Array<{ id: string; text: string; look: number }> = [];
    const waits = new Map(Object.entries(who).map(([id, on]) => [id, Object.entries(on).map(([o, s]): Wait => ({ on: o, what: null, mail: `${id}${o}`, since: NOW - s * 1_000, until: null, read: !unread.includes(`${id}${o}`), told: false, onlyWhileItWorks: false }))]));
    let looks = 0;
    const w: AgentWaits = new AgentWaits({
        now: () => now, schedule: () => () => undefined, waiters: () => [...at].filter(([, h]) => h === 'rests').map(([id]) => id), waits: (id) => waits.get(id) ?? [], helper: (id) => at.get(id) ?? 'gone', busy: (id) => at.get(id) === 'works', name: (id) => id,
        tell: (id, text) => { tells.push({ id, text, look: looks }); at.set(id, 'works'); return true; }, markTold: (id, x) => { told.push(x.mail!); waits.set(id, waits.get(id)!.map((y) => (y.mail === x.mail ? { ...y, told: true } : y))); }, resume: () => undefined,
    });
    return { at, told, tells, quiet: () => [...at.keys()].filter((id) => w.words(id) !== null), look: (n = 1) => { for (let i = 0; i < n; i += 1) { looks += 1; w.check(); now += REST_MS; } } };
}

describe('somebody is told when nobody in the tangle works', () => {
    it('four agents, as their mail makes it: a ring and one more wait across it', () => {
        const w = world(FOUR);
        w.look(4);
        expect(w.tells, 'two minutes for each of the four have not passed').toEqual([]);
        w.look();
        expect(w.tells.map((t) => t.id), 'the one that waits longest, and only that one').toEqual(['a']);
        expect(w.tells[0]!.text).toContain('d and you are waiting for each other.');
    });
    it('three agents, two of which wait for the third and it for both', () => {
        const w = world(THREE);
        w.look(4);
        expect(w.tells.map((t) => t.id)).toEqual(['c']);
    });
    it('goes on with the next one when the first ends its turn without an answer; nobody hears of one wait twice', () => {
        const w = world(FOUR);
        for (let i = 0; i < 60; i += 1) { w.look(); for (const id of w.at.keys()) w.at.set(id, 'rests'); }
        expect(w.told.length).toBe(new Set(w.told).size);
        expect(new Set(w.tells.map((t) => t.id)).size).toBeGreaterThan(1);
    });
});

describe('who is left alone', () => {
    it('all of them, while one in the tangle waits for another agent that really works', () => {
        const w = world({ ...FOUR, b: { ...FOUR.b, helper: 300 }, helper: {} }, { helper: 'works' });
        w.look(40);
        expect(w.tells).toEqual([]);
        expect(w.quiet()).toEqual(['a', 'b', 'c', 'd']);
        w.at.set('helper', 'rests'); w.look(20);
        expect(w.tells.length, 'CONTROL: once that one rests, somebody hears').toBeGreaterThan(0);
    });
    it('one outside that waits for a working agent, while the tangle beside it is let go', () => {
        const w = world({ ...FOUR, driver: { helper: 9_000 }, helper: {} }, { helper: 'works' });
        w.look(40);
        expect(w.tells.map((t) => t.id)).toContain('a');
        expect(w.tells.map((t) => t.id)).not.toContain('driver');
        expect(w.quiet()).toContain('driver');
    });
    it.each(['failed', 'stopped', 'rests'] as const)('one whose mail is on its way to an agent that is %s: that mail starts it', (how) => {
        const w = world({ a: { b: 0 }, b: {} }, { b: how }, ['ab']);
        w.look(UNREAD_MS / REST_MS);
        expect(w.tells).toEqual([]);
        expect(w.quiet()).toContain('a');
        w.look();
        expect(w.tells.map((t) => t.id), 'CONTROL: nobody took it for ten minutes').toEqual(['a']);
    });
    it.each(['stopped', 'held', 'asleep', 'signed-out', 'failed', 'asks'] as const)('one that is %s is not woken, though it waits longest', (how) => {
        const w = world(FOUR, { a: how });
        w.look(40);
        expect(w.tells.map((t) => t.id)).not.toContain('a');
    });
});
