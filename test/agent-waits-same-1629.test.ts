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
function done(c: Case, Rule: new (ports: AgentWaitsPorts) => { check(): void; words(id: string): string | null }, seed: number, log: (line: string) => void): string[] {
    let now = NOW;
    const roll = dice(seed), at = new Map(c.at), told = new Set<string>(), out: string[] = [], key = (id: string, w: Wait): string => `${id} ${w.on!} ${w.mail ?? w.since}`;
    const waits = (id: string): readonly Wait[] => c.waits(id, now).map((w) => (w.on !== null && told.has(key(id, w)) ? { ...w, told: true } : w));
    const w = new Rule({ now: () => now, schedule: () => () => undefined, waiters: () => c.waiters.filter((id) => at.get(id) === 'rests'), waits, helper: (id) => at.get(id)!, busy: (id) => at.get(id) === 'works', name: (id) => id,
        tell: (id, text) => { out.push(`${id} told ${text}`); at.set(id, 'works'); return true; }, markTold: (id, x) => { told.add(key(id, x)); }, resume: (id) => { out.push(`${id} goes on`); }, log });
    for (let i = 0; i < LOOKS; i += 1) {
        w.check();
        out.push(c.ids.map((id) => w.words(id) ?? '-').join(' / '));
        for (const id of c.waiters) if (at.get(id) === 'works' ? roll() < 0.6 : roll() < 0.05) at.set(id, at.get(id) === 'works' ? 'rests' : 'works');
        now += REST_MS;
    }
    return out;
}

describe('the answers are those of before', () => {
    for (const [kind, make] of [['waits from mail', byMail], ['any waits', any]] as const) it(kind, () => {
        const CASES = 40_000, differ: string[] = [], lines: string[] = [];
        let said = 0, circles = 0, n = 0;
        for (let seed = 1; seed <= CASES; seed += 1) {
            const c = make(seed * 7_919), was = heard(c, AgentWaitsAsItWas), is = heard(c, AgentWaits), did = done(c, AgentWaitsAsItWas, seed, () => undefined), does = done(c, AgentWaits, seed, (line) => { lines.push(line); });
            said += Number(did.some((x) => x.includes(' told '))); circles += Number(was.at(-1)!.some((x) => x.includes(' circle ')));
            if (JSON.stringify(was) !== JSON.stringify(is) || JSON.stringify(did) !== JSON.stringify(does)) { n += 1; if (differ.length < 5) differ.push(c.show); }
        }
        console.log(`SEEN ${kind}: ${CASES} cases, ${n} differ, somebody told in ${said}, a circle in ${circles}, another rule in ${lines.length}`);
        expect([said > CASES / 10, circles > 100], 'the cases have something to say').toEqual([true, true]);
        expect(differ).toEqual([]);
        expect(lines, 'the first rule decided them all').toEqual([]);
    }, 1_500_000);
});
