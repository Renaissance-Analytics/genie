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
    readonly at: Map<string, HelperAt>; readonly told = new Set<string>(); readonly log: string[] = []; readonly rule: { check(): void; words(id: string): string | null };
    #now = NOW; #out: string[] = [];
    constructor(c: Case, Rule: new (ports: AgentWaitsPorts) => { check(): void; words(id: string): string | null }, seed: number) {
        this.#c = c; this.#roll = dice(seed); this.#idle = seed % 2 === 0 ? 0 : 0.05; this.at = new Map(c.at);
        const at = this.at, out = (line: string): void => { this.#out.push(line); };
        this.rule = new Rule({ now: () => this.#now, schedule: () => () => undefined, waiters: () => c.waiters.filter((id) => at.get(id) === 'rests'), waits: (id) => this.waits(id), helper: (id) => at.get(id)!, busy: (id) => at.get(id) === 'works', name: (id) => id,
            tell: (id, text) => { out(`${id} told ${text}`); at.set(id, 'works'); return true; }, markTold: (id, w) => { this.told.add(this.#key(id, w)); }, resume: (id) => { out(`${id} goes on`); }, log: (line) => { this.log.push(line); } });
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
