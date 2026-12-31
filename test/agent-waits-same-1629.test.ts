import { describe, expect, it } from 'vitest';
import { AgentWaits, REST_MS, mailPairs, waitsOf, type AgentWaitsPorts, type HelperAt, type Reading, type Wait, type WaitMail } from '../src/core/agent-waits.js';
import type { PlanStepRecord } from '../src/core/identity.js';
import { AgentWaitsAsItWas } from './helpers/agent-waits-as-it-was.js';

/** WHO WAITS, WHO IS TOLD AND WHO IS RESUMED STAYS AS IT WAS (Tynn #1629): the rule that walked every way, and the one that looks once. */
const NOW = Date.parse('2026-12-30T12:00:00Z'), MIN = 60_000;
const LOOKS = 16;

function dice(seed: number): () => number {
    let s = seed;
    return () => { s = (s * 1_103_515_245 + 12_345) % 2_147_483_648; return s / 2_147_483_648; };
}
interface Case { ids: string[]; waiters: string[]; at: Map<string, HelperAt>; waits: (id: string, now: number) => readonly Wait[]; show: string }

const stands = (roll: () => number): HelperAt => { const r = roll(); return r < 0.8 ? 'rests' : (['works', 'asks', 'held', 'failed', 'stopped', 'gone'] as const)[Math.floor(roll() * 6)]!; };
const show = (ids: string[], waiters: string[], at: Map<string, HelperAt>, waits: (id: string) => readonly Wait[]): string =>
    ids.map((id) => `${id}${waiters.includes(id) ? '*' : ''}${at.get(id) === 'rests' ? '' : `(${at.get(id)!})`} -> ${waits(id).map((w) => `${w.on ?? 'outside'}${w.told ? ' told' : ''}${w.read ? '' : ' unread'}${w.onlyWhileItWorks ? ' only' : ''} ${Math.round((NOW - w.since) / MIN)}`).join(', ') || '-'}`).join('; ');

/** From mail, as in Genie, and now and then a plan that names another agent. */
function byMail(seed: number): Case {
    const roll = dice(seed), n = 2 + Math.floor(roll() * 5), ids = Array.from({ length: n }, (_, i) => 'abcdef'[i]!), mail: WaitMail[] = [];
    const some = (): string => ids[Math.floor(roll() * n)]!, many = 1 + Math.floor(roll() * n * 4), first = NOW - many * MIN - 11 * MIN;
    for (let i = 0; i < many; i += 1) {
        const from = some(), to = some();
        if (from === to) continue;
        const sentAt = new Date(first + i * MIN).toISOString();
        mail.push({ id: `m${i}`, from, to, sentAt, readAt: roll() < 0.92 ? sentAt : null, ...(roll() < 0.25 ? { waitTold: true as const } : {}) });
    }
    const steps = new Map<string, PlanStepRecord[]>();
    for (const id of ids) { const agent = some(); if (roll() < 0.2 && agent !== id) steps.set(id, [{ content: 'x', status: 'in_progress', waits: { agent, name: agent, since: new Date(NOW - Math.floor(roll() * 90) * MIN - 7_000).toISOString() } }]); }
    const waiters = ids.filter(() => roll() < 0.75), at = new Map(ids.map((id) => [id, waiters.includes(id) ? 'rests' as const : stands(roll)]));
    const pairs = mailPairs(mail, () => true, NOW), waits = (id: string, now: number): readonly Wait[] => waitsOf(id, pairs, steps.get(id) ?? [], now, (a) => a);
    return { ids, waiters, at, waits, show: show(ids, waiters, at, (id) => waits(id, NOW)) };
}
/** Any waits at all, also such as no mail makes. */
function any(seed: number): Case {
    const roll = dice(seed), n = 2 + Math.floor(roll() * 5), ids = Array.from({ length: n }, (_, i) => 'abcdef'[i]!), full = 0.2 + roll() * 0.6, all = new Map<string, Wait[]>();
    for (const id of ids) {
        const mine: Wait[] = [];
        for (const on of [...ids].sort(() => roll() - 0.5)) if (on !== id && roll() < full) mine.push({ on, what: null, mail: `${id}${on}`, since: NOW - Math.floor(roll() * 600) * 10_000, until: null, read: roll() < 0.93, told: roll() < 0.3, onlyWhileItWorks: roll() < 0.12 });
        if (roll() < 0.05) mine.push({ on: null, what: 'the test run', mail: null, since: NOW, until: NOW + 9 * MIN, read: true, told: false, onlyWhileItWorks: false });
        all.set(id, mine);
    }
    const waiters = ids.filter(() => roll() < 0.7), at = new Map(ids.map((id) => [id, waiters.includes(id) ? 'rests' as const : stands(roll)]));
    return { ids, waiters, at, waits: (id) => all.get(id)!, show: show(ids, waiters, at, (id) => all.get(id)!) };
}

/** Who still works of those that `b` waits for, itself or through others; the one that asks does not count. `null` = nobody. */
function workFrom(b: string, me: string, waits: (id: string) => readonly Wait[], at: ReadonlyMap<string, HelperAt>, now: number): string | null {
    const all = new Set([b]);
    for (const id of all) for (const w of waits(id)) {
        if (w.on === null) { if (w.until !== null && w.until > now) return `${id}, for ${w.what!}`; continue; }
        if (w.onlyWhileItWorks || w.on === me) continue;
        const how = at.get(w.on)!;
        if (how === 'works' || how === 'asks') return w.on;
        if (how === 'rests' && w.read) all.add(w.on);
    }
    return null;
}
/** The rule of Genie, with the second one deciding every case, however small. */
class Second extends AgentWaits { constructor(ports: AgentWaitsPorts) { super({ ...ports, steps: { most: -1, few: -1 } }); } }

/** What each of them hears at each look, nothing else changing. */
function heard(c: Case, Rule: new (ports: AgentWaitsPorts) => { read(id: string): Reading }): string[][] {
    let now = NOW;
    const w = new Rule({ now: () => now, schedule: () => () => undefined, waiters: () => c.waiters, waits: (id) => c.waits(id, now), helper: (id) => c.at.get(id)!, busy: (id) => c.at.get(id) === 'works', name: (id) => id, tell: () => true, markTold: () => undefined, resume: () => undefined });
    const out: string[][] = [];
    for (let i = 0; i < LOOKS; i += 1) {
        out.push(c.waiters.map((id) => { const r = w.read(id); return `${id} ${r.state === 'tell' ? `told ${r.ended.map((e) => `${e.wait.on!} ${e.why}${e.circle ? ` ${e.circle.join('+')}` : ''}`).join(', ')}` : r.state === 'quiet' ? r.words : `none ${r.outside ?? ''}`}`; }));
        now += REST_MS;
    }
    return out;
}
/** The same through the look at everybody: who is told what, who goes on, what each page says. One that is told works from then on, now and then ends its turn, and is not told of the same again. */
class World {
    readonly #c: Case; readonly #roll: () => number; readonly #idle: number;
    readonly at: Map<string, HelperAt>; readonly told = new Set<string>(); readonly log: string[] = [];
    /** How often one was told that another one rests, how often of the same wait again, and those told while that one's work could still be waited for. */
    readonly rests = { told: 0, twice: 0, early: [] as string[] };
    readonly rule: { check(): void; words(id: string): string | null };
    #now = NOW; #out: string[] = [];
    constructor(c: Case, Rule: new (ports: AgentWaitsPorts) => { check(): void; words(id: string): string | null }, seed: number) {
        this.#c = c; this.#roll = dice(seed); this.#idle = seed % 2 === 0 ? 0 : 0.05; this.at = new Map(c.at);
        const at = this.at, out = (line: string): void => { this.#out.push(line); };
        this.rule = new Rule({ now: () => this.#now, schedule: () => () => undefined, waiters: () => c.waiters.filter((id) => at.get(id) === 'rests'), waits: (id) => this.waits(id), helper: (id) => at.get(id)!, busy: (id) => at.get(id) === 'works', name: (id) => id,
            tell: (id, text) => { out(`${id} told ${text}`); at.set(id, 'works'); return true; }, markTold: (id, w) => {
                if (w.on !== null && w.read && at.get(w.on) === 'rests') {
                    this.rests.told += 1;
                    const work = workFrom(w.on, id, (x) => this.waits(x), at, this.#now);
                    if (work !== null) this.rests.early.push(`${id} was told of ${w.on}, and ${work} works`);
                }
                if (this.told.has(this.#key(id, w))) this.rests.twice += 1;
                this.told.add(this.#key(id, w));
            }, resume: (id) => { out(`${id} goes on`); }, log: (line) => { this.log.push(line); } });
    }
    #key(id: string, w: Wait): string { return `${id} ${w.on!} ${w.mail ?? w.since}`; }
    waits(id: string): readonly Wait[] { return this.#c.waits(id, this.#now).map((w) => (w.on !== null && this.told.has(this.#key(id, w)) ? { ...w, told: true } : w)); }
    /** One look: what was said, and what each page says after it. */
    look(): { said: string[]; words: string[] } { this.#out = []; this.rule.check(); return { said: this.#out, words: this.#c.ids.map((id) => this.rule.words(id) ?? '-') }; }
    /** Two minutes, in which some begin and end a turn; `still` = nobody does. */
    pass(still = false): void {
        if (!still) for (const id of this.#c.waiters) if (this.at.get(id) === 'works' ? this.#roll() < 0.6 : this.#roll() < this.#idle) this.at.set(id, this.at.get(id) === 'works' ? 'rests' : 'works');
        this.#now += REST_MS;
    }
    /** `id` and everybody it waits for, itself or through others. */
    tangle(id: string): Set<string> { const all = new Set([id]); for (const x of all) for (const w of this.waits(x)) if (w.on !== null && !w.onlyWhileItWorks) all.add(w.on); return all; }
}
/** Both rules over the same case until they part. `out` = one more was let go; `sooner` = the old rule would have told one of that tangle later on, had nothing changed; `other` = anything else. */
function part(c: Case, seed: number): { how: 'same' | 'out' | 'sooner' | 'other'; look: number; said: boolean; lines: string[] } {
    const was = new World(c, AgentWaitsAsItWas, seed), is = new World(c, AgentWaits, seed);
    let said = false;
    for (let i = 1; i <= 2 * LOOKS; i += 1) {
        const a = was.look(), b = is.look();
        said ||= a.said.length > 0;
        if (JSON.stringify(a) !== JSON.stringify(b)) {
            const more = b.said.slice(a.said.length), id = more[0]?.split(' ')[0] ?? '', at = c.ids.indexOf(id);
            const oneMore = more.length === 1 && JSON.stringify(b.said.slice(0, -1)) === JSON.stringify(a.said) && a.words[at] !== '-' && b.words[at] === '-' && a.words.every((w, k) => k === at || w === b.words[k]);
            if (!oneMore) console.log(`CASE parted, seed ${seed}, look ${i}: ${c.show} | before ${JSON.stringify(a)} | now ${JSON.stringify(b)} | ${JSON.stringify([...is.at])}`);
            if (!oneMore) return { how: 'other', look: i, said, lines: is.log };
            const tangle = was.tangle(id);
            for (let k = 0; k < 8 * c.ids.length; k += 1) { was.pass(true); const later = was.look(); if (later.said.some((x) => tangle.has(x.split(' ')[0]!))) return { how: 'sooner', look: i, said, lines: is.log }; }
            return { how: 'out', look: i, said, lines: is.log };
        }
        was.pass(); is.pass();
    }
    return { how: 'same', look: 0, said, lines: is.log };
}

describe('the answers are those of before, but where nobody was ever told', () => {
    it('one that waits for another only while its turn lasts: looking for a way out does not end that wait', () => {
        // d is not automated. The old rule had not come to its wait for e when e rested; e worked again, and d with it.
        expect(part(byMail(35_212 * 7_919), 35_212).how).not.toBe('other');
    });
    for (const [kind, make] of [['waits from mail', byMail], ['any waits', any]] as const) it(kind, () => {
        const CASES = 40_000, n = { same: 0, out: 0, sooner: 0, other: 0 }, first: Record<'sooner' | 'other', string[]> = { sooner: [], other: [] }, lines: string[] = [], asked: string[] = [];
        let said = 0, circles = 0;
        for (let seed = 1; seed <= CASES; seed += 1) {
            const c = make(seed * 7_919), was = heard(c, AgentWaitsAsItWas), is = heard(c, AgentWaits), p = part(c, seed);
            said += Number(p.said); circles += Number(was.at(-1)!.some((x) => x.includes(' circle '))); lines.push(...p.lines);
            if (JSON.stringify(was) !== JSON.stringify(is)) asked.push(c.show);
            n[p.how] += 1;
            if (p.how === 'sooner' || p.how === 'other') first[p.how].push(`look ${p.look}: ${c.show}`);
        }
        console.log(`SEEN ${kind}: ${CASES} cases: ${n.same} the same, ${n.out} let go where the old rule never told anybody, ${n.sooner} sooner than the old rule, ${n.other} otherwise different; somebody told before that in ${said}, a circle in ${circles}, another rule in ${lines.length}`);
        for (const how of ['sooner', 'other'] as const) for (const line of first[how].sort((x, y) => x.length - y.length).slice(0, 5)) console.log(`CASE ${how}, ${kind}: ${line}`);
        expect([said > CASES / 10, circles > 100, n.out > 100], 'the cases have something to say').toEqual([true, true, true]);
        expect(asked, 'one asked about alone').toEqual([]);
        expect({ sooner: n.sooner, other: n.other }).toEqual({ sooner: 0, other: 0 });
        expect(lines, 'the first rule decided them all').toEqual([]);
    }, 1_500_000);
});

/** The cases above are small, so the first rule decided them all. Here the second one does: it may tell of a wait at another look than the first, but never while there is work that it could still wait for. */
describe('the second rule, on the same small cases: nobody is told while work can still be reached', () => {
    it('CONTROL: that is seen', () => {
        const wait = (on: string): Wait => ({ on, what: null, mail: `m${on}`, since: NOW, until: null, read: true, told: false, onlyWhileItWorks: false }), waits = (id: string): readonly Wait[] => ({ a: [wait('b')], b: [wait('c'), wait('a')], c: [] }[id] ?? []);
        expect(workFrom('b', 'a', waits, new Map([['a', 'rests'], ['b', 'rests'], ['c', 'works']]), NOW)).toBe('c');
        expect(workFrom('b', 'a', waits, new Map([['a', 'works'], ['b', 'rests'], ['c', 'rests']]), NOW)).toBeNull();
    });
    for (const [kind, make] of [['waits from mail', byMail], ['any waits', any]] as const) it(kind, () => {
        const CASES = 40_000, early: string[] = [], firsts: string[] = [];
        let told = 0, twice = 0, other = 0;
        for (let seed = 1; seed <= CASES; seed += 1) {
            const c = make(seed * 7_919);
            // Asked about alone, look after look, nothing else changing.
            let now = NOW;
            const w = new Second({ now: () => now, schedule: () => () => undefined, waiters: () => c.waiters, waits: (id) => c.waits(id, now), helper: (id) => c.at.get(id)!, busy: (id) => c.at.get(id) === 'works', name: (id) => id, tell: () => true, markTold: () => undefined, resume: () => undefined });
            for (let i = 0; i < LOOKS; i += 1) {
                for (const id of c.waiters) {
                    const r = w.read(id);
                    if (r.state === 'tell') for (const e of r.ended) if (e.why === 'rest' || e.why === 'circle') {
                        told += 1;
                        const work = workFrom(e.wait.on!, id, (x) => c.waits(x, now), c.at, now);
                        if (work !== null) early.push(`seed ${seed}, look ${i + 1}: ${id} is told of ${e.wait.on!}, and ${work} works; ${c.show}`);
                    }
                }
                now += REST_MS;
            }
            other += Number(JSON.stringify(heard(c, Second)) !== JSON.stringify(heard(c, AgentWaits)));
            // And all of them, with turns that begin and end.
            const world = new World(c, Second, seed);
            for (let i = 0; i < 2 * LOOKS; i += 1) { world.look(); world.pass(); }
            told += world.rests.told; twice += world.rests.twice;
            for (const line of world.rests.early) early.push(`seed ${seed}: ${line}; ${c.show}`);
            if (world.log.length !== 1 || !world.log[0]!.includes('second rule')) firsts.push(c.show);
        }
        console.log(`SEEN ${kind}, the second rule: ${CASES} cases, told ${told} times that another one rests, ${early.length} of them while it could still wait for work, ${twice} twice; other words than the first rule at some look in ${other} cases`);
        for (const line of early.sort((x, y) => x.length - y.length).slice(0, 5)) console.log(`CASE early, ${kind}: ${line}`);
        expect(told, 'the cases have something to say').toBeGreaterThan(CASES / 10);
        expect(firsts.slice(0, 3), 'the second rule decided them all').toEqual([]);
        expect(early.slice(0, 5)).toEqual([]);
        expect(twice).toBe(0);
    }, 1_500_000);
});
