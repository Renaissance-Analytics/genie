import { mkdtemp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AgentWaits, OUTSIDE_MS, REST_MS, UNREAD_MS, mailPairs, waitsOf, type HelperAt, type WaitMail } from '../src/core/agent-waits.js';
import { agentRecord, mintAgentId, planStepOf, planStepsKept, type AgentId, type AgentRecord, type PlanStepRecord } from '../src/core/identity.js';
import { PlanKeepalive, keepGoingPrompt, type KeepGoingState } from '../src/core/plan-keepalive.js';
import { findAgentFor } from '../src/main/genie-tool-deps.js';
import { helperAt } from '../src/main/host-plan-keepalive.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { attentionTools } from '../src/main/mcp-tools-attention.js';
import { PlanColumnView } from '../src/renderer/components/PlanColumn.js';
import { rmHome } from './helpers/mail.js';

/*
 * AN AGENT THAT WAITS FOR ANOTHER ONE IS LEFT ALONE (Tynn #1377; the owner, 2026-12-27: "Agents that are driving other agents
 * will idle while the other agents finish their work and the plan nudge keeps nudging them too fast").
 */
const MIN = 60_000, HOUR = 60 * MIN, NOW = Date.parse('2026-12-27T12:00:00Z');
const iso = (at: number): string => new Date(at).toISOString();
const OPEN: PlanStepRecord[] = [{ content: 'Merge the work', status: 'in_progress' }];

/** Agents by name, their mail, a clock whose timers ring, and the real keepalive over the real waits. */
function world() {
    let now = NOW, n = 0;
    const timers = new Set<{ at: number; fn: () => void }>();
    const schedule = (ms: number, fn: () => void) => { const t = { at: now + ms, fn }; timers.add(t); return () => { timers.delete(t); }; };
    let mail: WaitMail[] = [];
    const at = new Map<string, HelperAt>(), steps = new Map<string, readonly PlanStepRecord[]>(), automated = new Set<string>(), told: Array<[string, string]> = [], nudged: Array<[string, string]> = [], words: string[] = [];
    const eligible = (id: string) => automated.has(id) && (at.get(id) ?? 'rests') === 'rests';
    const waitsNow = (id: string) => waitsOf(id, mailPairs(mail, () => true, now), steps.get(id) ?? [], now, (x) => x);
    const state = (id: string): KeepGoingState => ({ mode: 'automated', lastTurnEnd: 'replied', plan: { step: 0, of: 1, doing: 'Merge the work' }, promptable: eligible(id), waitingOnPerson: false });
    const waits: AgentWaits = new AgentWaits({
        now: () => now, schedule, waiters: () => [...automated].filter(eligible), waits: waitsNow, helper: (id) => (at.get(id) ?? 'rests'), busy: (id) => at.get(id) === 'works', name: (id) => id,
        tell: (id, text) => { told.push([id, text]); at.set(id, 'works'); keepalive.wrote(id); return true; },
        markTold: (_id, wait) => { mail = mail.map((m) => (m.id === wait.mail ? { ...m, waitTold: true } : m)); },
        resume: (id) => { keepalive.turnEnded(id); }, changed: (id) => { words.push(`${id}: ${waits.words(id) ?? '-'}`); },
    });
    const keepalive: PlanKeepalive = new PlanKeepalive({
        graceMs: 5_000, now: () => now, schedule,
        read: (id) => { const s = state(id), w = waits.read(id); return w.state !== 'none' ? { ...s, waiting: true } : w.outside === null ? s : { ...s, outside: w.outside }; },
        prompt: (id, text) => { nudged.push([id, text]); }, stalled: () => {}, skipped: (id, why) => { if (why === 'waiting') waits.keep(id); },
    });
    const w = {
        /** All mail is taken. */
        takes: () => { mail = mail.map((m) => ({ ...m, readAt: iso(now) })); },
        waits, keepalive, told, nudged, words, waitsNow,
        now: () => now, mail: () => mail,
        auto: (...ids: string[]) => { for (const id of ids) automated.add(id); },
        plan: (id: string, s: readonly PlanStepRecord[]) => { steps.set(id, s); },
        /** Mail that the other one takes at once. */
        send: (from: string, to: string, over: Partial<WaitMail> = {}) => { mail = [...mail, { id: `m${++n}`, from, to, sentAt: iso(now), readAt: iso(now), ...over }]; },
        is: (id: string, how: HelperAt) => { at.set(id, how); waits.check(); },
        /** A turn of it ends: what the host does then. */
        ends: (id: string) => { at.set(id, 'rests'); keepalive.turnEnded(id); waits.check(); },
        pass: (ms: number) => { const to = now + ms; for (;;) { const t = [...timers].filter((x) => x.at <= to).sort((a, b) => a.at - b.at)[0]; if (!t) break; timers.delete(t); now = Math.max(now, t.at); t.fn(); } now = to; },
    };
    w.auto('driver');
    return w;
}

describe('it gave work to an agent that works', () => {
    it('no nudge, however often its turn ends', () => {
        const w = world();
        w.send('driver', 'crank'); w.is('crank', 'works');
        for (let i = 0; i < 6; i++) { w.ends('driver'); w.pass(20 * MIN); }
        expect(w.nudged).toEqual([]);
        expect(w.told).toEqual([]);
        expect(w.waits.words('driver')).toBe('Waiting for crank');
    });
    it('CONTROL: one that waits for nobody is nudged, after the grace', () => {
        const w = world();
        w.ends('driver'); w.pass(5_000);
        expect(w.nudged).toHaveLength(1);
    });
    it('the other one answered: the wait is over, and its plan counts again', () => {
        const w = world();
        w.send('driver', 'crank'); w.is('crank', 'works'); w.ends('driver'); w.pass(MIN);
        w.send('crank', 'driver');
        w.waits.check(); w.pass(5_000);
        expect(w.told).toEqual([]);
        expect(w.nudged).toHaveLength(1);
        expect(w.waits.words('driver')).toBeNull();
    });
    it('the one that reports back does not wait for its driver', () => {
        const w = world();
        w.auto('crank');
        w.send('driver', 'crank'); w.send('crank', 'driver');
        w.ends('crank'); w.pass(5_000);
        expect(w.nudged.map(([id]) => id), 'the driver is at rest: nudged as ever').toEqual(['crank']);
        expect(w.told).toEqual([]);
        expect(w.waitsNow('driver')).toEqual([]);
        w.send('driver', 'crank');
        expect(w.waitsNow('driver').map((x) => x.on), 'the next piece of work in the same exchange').toEqual(['crank']);
        expect(w.waitsNow('crank')).toEqual([]);
    });
    it('the helper opened the exchange and the driver sends work: left alone while the helper is in the turn that mail started, and no longer', () => {
        const w = world();
        w.send('crank', 'driver'); w.send('driver', 'crank', { readAt: null }); w.ends('driver'); w.pass(5_000);
        expect(w.nudged, 'the mail is on its way').toEqual([]);
        w.takes(); w.is('crank', 'works'); w.ends('driver'); w.pass(HOUR);
        expect(w.nudged).toEqual([]);
        expect(w.waits.words('driver')).toBe('Waiting for crank');
        w.is('crank', 'rests'); w.pass(5_000);
        expect(w.nudged, 'that turn is over').toHaveLength(1);
        expect(w.told).toEqual([]);
        w.is('crank', 'works'); w.ends('driver'); w.pass(3 * MIN);
        expect(w.nudged, 'a later turn of it is not the one that mail started').toHaveLength(2);
    });
    it('never do both wait for each other, whoever opened it and whoever wrote last', () => {
        for (const [opener, other] of [['driver', 'crank'], ['crank', 'driver']] as const) {
            const w = world();
            w.auto('crank');
            for (const from of [opener, other, opener, other, other, opener]) {
                const to = from === opener ? other : opener;
                w.send(from, to);
                expect(w.waitsNow(to), `${from} wrote last`).toEqual([]);
                expect(w.waitsNow(from)).toHaveLength(1);
                w.ends('driver'); w.ends('crank');
                expect(['driver', 'crank'].filter((id) => w.waits.words(id) !== null).length).toBeLessThanOrEqual(1);
            }
        }
    });
    it('after half a day of silence, whoever writes next is the one that gives work', () => {
        const w = world();
        w.send('driver', 'crank'); w.pass(13 * HOUR); w.send('crank', 'driver');
        expect(w.waitsNow('crank')).toMatchObject([{ on: 'driver', onlyWhileItWorks: false }]);
    });
    it('mail of more than a day ago, and mail another computer refused, are waited for no more', () => {
        const w = world();
        w.send('driver', 'crank'); w.pass(25 * HOUR);
        w.send('driver', 'ada', { outbound: { state: 'refused' } });
        expect(w.waitsNow('driver')).toEqual([]);
    });
});

describe('it ends without an answer', () => {
    const waiting = () => { const w = world(); w.send('driver', 'crank'); w.is('crank', 'works'); w.ends('driver'); w.pass(MIN); return w; };
    it('at rest for two minutes: told once, with whom, why and what it can do', () => {
        const w = waiting();
        w.is('crank', 'rests'); w.pass(REST_MS - 1);
        expect(w.told).toEqual([]);
        w.pass(1);
        expect(w.told).toEqual([['driver', 'crank has stopped working and has not answered you. You can write to crank, go on alone, or ask the person with ForceTheQuestion.']]);
        w.ends('driver'); w.pass(HOUR);
        expect(w.told).toHaveLength(1);
    });
    it('a turn that ends is not the end of its work: it goes on within the two minutes, several times', () => {
        const w = waiting();
        for (let i = 0; i < 5; i++) { w.is('crank', 'rests'); w.pass(REST_MS - 1_000); w.is('crank', 'works'); w.pass(MIN); }
        expect(w.told).toEqual([]);
        expect(w.nudged).toEqual([]);
    });
    it.each([['failed', 'its last turn failed'], ['held', 'held at its account'], ['signed-out', 'signed out'], ['stopped', 'the person stopped it'], ['gone', 'no longer on this computer'], ['asleep', 'its workspace is asleep']] as const)('%s: told at once', (how, words) => {
        const w = waiting();
        w.is('crank', how);
        expect(w.told).toHaveLength(1);
        expect(w.told[0]![1]).toContain(words);
        expect(w.told[0]![1].includes('write to crank')).toBe(how !== 'gone');
    });
    it.each(['held', 'signed-out', 'gone', 'asleep'] as const)('%s before it took the mail: told at once, not after ten minutes', (how) => {
        const w = world();
        w.send('driver', 'crank', { readAt: null }); w.is('crank', how); w.ends('driver');
        expect(w.told).toHaveLength(1);
        expect(w.told[0]![1]).not.toContain('has not taken your message');
    });
    it('once for each mail: it goes on and rests again, and nothing more is said; meanwhile the wait goes on, and then the plan counts', () => {
        const w = waiting();
        w.is('crank', 'rests'); w.pass(REST_MS);
        w.is('crank', 'works'); w.ends('driver'); w.pass(30 * MIN);
        expect(w.nudged).toEqual([]);
        w.is('crank', 'rests'); w.pass(HOUR);
        expect(w.told).toHaveLength(1);
        expect(w.nudged.length).toBeGreaterThan(0);
        w.send('driver', 'crank'); w.ends('driver'); w.pass(REST_MS);
        expect(w.told, 'a new mail is a new wait').toHaveLength(2);
    });
    it('Genie said already that the other one is paused: not said twice', () => {
        const w = world();
        w.send('driver', 'crank'); w.send('crank', 'driver', { automaticReply: { inReplyTo: w.mail()[0]!.id } });
        w.is('crank', 'held'); w.ends('driver'); w.pass(HOUR);
        expect(w.told).toEqual([]);
    });
    it('mail on its way starts the other one; nobody takes it for ten minutes: said', () => {
        const w = world();
        w.send('driver', 'crank', { readAt: null }); w.ends('driver'); w.pass(UNREAD_MS - 1);
        expect(w.told).toEqual([]);
        w.pass(1);
        expect(w.told[0]![1]).toContain('crank has not taken your message.');
    });
    it('the other one asks the person: quiet, and its page says so', () => {
        const w = waiting();
        w.is('crank', 'asks'); w.pass(HOUR);
        expect([w.told, w.nudged]).toEqual([[], []]);
        expect(w.waits.words('driver')).toBe('Waiting for crank, which waits for you');
    });
    it('of two, one ended: told of that one, and the other is still waited for', () => {
        const w = world();
        w.send('driver', 'crank'); w.send('driver', 'ada'); w.is('crank', 'works'); w.is('ada', 'works'); w.ends('driver');
        expect(w.waits.words('driver')).toBe('Waiting for crank and ada');
        w.is('crank', 'failed');
        expect(w.told).toHaveLength(1);
        w.ends('driver'); w.pass(HOUR);
        expect(w.told).toHaveLength(1);
        expect(w.nudged).toEqual([]);
    });
});

describe('one that waits for one that waits', () => {
    it('is left alone while the last one works, and hears nothing before the one between has heard', () => {
        const w = world();
        w.auto('crank');
        w.send('driver', 'crank'); w.send('crank', 'ada'); w.is('ada', 'works'); w.ends('crank'); w.ends('driver'); w.pass(HOUR);
        expect(w.told).toEqual([]);
        w.is('ada', 'rests'); w.pass(REST_MS);
        expect(w.told.map(([id]) => id)).toEqual(['crank']);
        w.pass(HOUR);
        expect(w.told.map(([id]) => id), 'crank works again').toEqual(['crank']);
    });
    it('the one between is not automated, so nobody tells it: it works all the same while the last one does', () => {
        const w = world();
        w.send('driver', 'crank'); w.send('crank', 'ada'); w.is('ada', 'works'); w.ends('driver'); w.pass(HOUR);
        expect(w.told).toEqual([]);
        expect(w.waits.words('driver')).toBe('Waiting for crank');
        w.is('ada', 'rests'); w.pass(REST_MS);
        expect(w.told).toEqual([['driver', expect.stringContaining('crank has stopped working')]]);
    });
    const says = (agent: string, since: number): PlanStepRecord[] => [{ content: 'Merge the work', status: 'in_progress', waits: { agent, name: agent, since: iso(since) } }];
    it('two for each other: the one that waits longest is woken, once, and it is named', () => {
        const w = world();
        w.auto('crank');
        w.send('driver', 'crank'); w.pass(MIN);
        w.plan('crank', says('driver', w.now()));
        w.ends('crank'); w.ends('driver'); w.pass(10 * MIN);
        expect(w.told).toEqual([['driver', expect.stringContaining('crank and you are waiting for each other.')]]);
    });
    it('three in a circle: the one that waits longest is woken, wherever it stands in the list', () => {
        const w = world();
        w.auto('crank', 'ada');
        w.plan('driver', says('crank', NOW - MIN)); w.plan('crank', says('ada', NOW - 2 * MIN)); w.plan('ada', says('driver', NOW - 3 * MIN));
        w.ends('driver'); w.ends('crank'); w.ends('ada'); w.pass(15 * MIN);
        expect(w.told.map(([id]) => id)).toEqual(['ada']);
    });
    it('three in a circle: one is woken, and the circle is named', () => {
        const w = world();
        w.auto('crank', 'ada');
        w.plan('driver', says('crank', NOW - 3 * MIN)); w.plan('crank', says('ada', NOW - 2 * MIN)); w.plan('ada', says('driver', NOW - MIN));
        w.ends('driver'); w.ends('crank'); w.ends('ada'); w.pass(15 * MIN);
        expect(w.told).toHaveLength(1);
        expect(w.told[0]![0]).toBe('driver');
        expect(w.told[0]![1]).toMatch(/crank, ada and you are waiting for each other/);
    });
});

describe('something Genie cannot see', () => {
    const step = (waits: object): PlanStepRecord[] => planStepsKept([{ content: 'Merge the work', status: 'in_progress', waits: { since: iso(NOW), ...waits } }]);
    it('no nudge until the time it gave; then one that names it', () => {
        const w = world();
        w.plan('driver', step({ what: 'the test run', until: iso(NOW + HOUR) })); w.ends('driver'); w.pass(HOUR - 1);
        expect(w.nudged).toEqual([]);
        w.pass(6_000);
        expect(w.nudged).toHaveLength(1);
        expect(w.nudged[0]![1]).toContain('You have been waiting for the test run.');
    });
    it('no time given: after half an hour, and then every half hour', () => {
        const w = world();
        w.plan('driver', step({ what: 'the review' })); w.ends('driver'); w.pass(OUTSIDE_MS - 1);
        expect(w.nudged).toEqual([]);
        w.pass(6_000); w.ends('driver'); w.pass(29 * MIN);
        expect(w.nudged).toHaveLength(1);
        w.pass(MIN);
        expect(w.nudged).toHaveLength(2);
    });
    it('an agent on another computer: quiet for half an hour, then named', () => {
        const w = world();
        w.send('driver', 'far', { outbound: { state: 'delivered' } }); w.ends('driver');
        expect(w.waits.words('driver')).toBe('Waiting for far');
        w.pass(OUTSIDE_MS + 6_000);
        expect(w.nudged.map(([, text]) => text.includes('waiting for far'))).toEqual([true]);
    });
    it('only the step it is on counts', () => {
        const w = world();
        w.plan('driver', [{ content: 'Now', status: 'in_progress' }, ...step({ what: 'the review' }).map((s) => ({ ...s, status: 'pending' }))]);
        expect(w.waitsNow('driver')).toEqual([]);
    });
});

describe('the nudges slow down', () => {
    function alone() {
        let now = NOW, plan = { step: 0, of: 9, doing: 'a' };
        const at: number[] = [], stalls: number[] = [];
        let timer: { at: number; fn: () => void } | null = null;
        const k = new PlanKeepalive({ graceMs: 5_000, now: () => now, schedule: (ms, fn) => { const t = { at: now + ms, fn }; timer = t; return () => { if (timer === t) timer = null; }; },
            read: () => ({ mode: 'automated', lastTurnEnd: 'replied', plan, promptable: true, waitingOnPerson: false }), prompt: () => { at.push(now - NOW); }, stalled: () => { stalls.push(now - NOW); } });
        const ring = () => { const t = timer; if (!t) return; timer = null; now = t.at; t.fn(); };
        return { k, at, stalls, round: (move = false) => { if (move) plan = { ...plan, step: plan.step + 1 }; k.turnEnded('a'); ring(); }, skip: (ms: number) => { now += ms; } };
    }
    it('nothing moves: at five seconds, two minutes later, ten minutes later, and then it is said that they stop', () => {
        const a = alone();
        for (let i = 0; i < 4; i++) a.round();
        expect(a.at).toEqual([5_000, 5_000 + 2 * MIN, 5_000 + 12 * MIN]);
        expect(a.stalls).toEqual([10_000 + 12 * MIN]);
    });
    it('the plan moves each time: never two within a minute', () => {
        const a = alone();
        for (let i = 0; i < 5; i++) a.round(true);
        expect(a.at.slice(1).map((t, i) => t - a.at[i]!)).toEqual([MIN, MIN, MIN, MIN]);
    });
    it('nor right after a message of the person, or of Genie about something else', () => {
        const a = alone();
        a.round(); a.k.personTurnStarted('a'); a.round();
        expect(a.at).toEqual([5_000, 5_000 + MIN]);
        a.k.wrote('a'); a.k.personTurnStarted('a'); a.round();
        expect(a.at[2]).toBe(5_000 + 2 * MIN);
    });
    it('after a long turn the grace is enough', () => {
        const a = alone();
        a.round(); a.skip(HOUR); a.round(true);
        expect(a.at[1]).toBe(5_000 + HOUR + 5_000);
    });
    it('a turn that ends while one is to come weighs the plan again', () => {
        const a = alone();
        a.round(); a.k.turnEnded('a');
        expect(a.k.pending('a')).toBe(true);
        a.round(true);
        expect(a.at).toEqual([5_000, 5_000 + MIN]);
    });
    it('CONTROL: the words are as before when it waits for nothing', () => {
        expect(keepGoingPrompt({ step: 2, of: 5, doing: 'x' })).toMatch(/^Your plan has 3 of 5 steps left/);
    });
});

describe('how the host sees the other one', () => {
    const at = (over: { live?: object | null; end?: string; inTurn?: boolean; byYou?: boolean; asked?: boolean; toCome?: boolean; known?: 'here' | 'asleep' | 'gone' } = {}) => helperAt({
        host: { probe: () => (over.live === null ? null : { running: true, pendingApproval: null, background: 0, ...over.live }), lastTurnEnd: () => over.end ?? 'replied', promptable: () => 1, stoppedByYou: () => over.byYou ?? false, inTurn: () => over.inTurn ?? false } as never,
        known: () => over.known ?? 'here', asked: () => over.asked ?? false, toCome: () => over.toCome ?? false,
    }, 'a' as AgentId);
    it.each([
        ['works', { inTurn: true }], ['works', { live: { background: 1 } }], ['works', { live: { starting: true } }], ['works', { toCome: true }], ['works', { live: null, toCome: true }],
        ['works', { live: { running: false, account: { restarting: true } } }], ['works', { inTurn: true, end: 'failed' }],
        ['asks', { asked: true }], ['asks', { live: { pendingApproval: {} }, inTurn: true }],
        ['rests', {}], ['rests', { live: null }], ['rests', { end: 'stopped' }],
        ['failed', { end: 'failed' }], ['held', { end: 'held', toCome: true }], ['signed-out', { end: 'signed-out' }], ['stopped', { end: 'stopped', byYou: true }],
        ['gone', { known: 'gone' }], ['asleep', { known: 'asleep' }],
    ] as const)('%s: %o', (how, over) => { expect(at(over)).toBe(how); });
});

describe('the plan tool', () => {
    const me = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'driver' }), crank = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'crank' });
    const shut: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'other', provider: 'claude', name: 'shut' }), accessScope: 'none' };
    let kept: readonly PlanStepRecord[] = [], now = NOW;
    beforeEach(() => { kept = []; now = NOW; });
    const plan = async (steps?: unknown) => {
        const tool = attentionTools({ resolveCaller: () => ({ agentId: me.id, agentName: 'driver', workspaceId: 'ws', workspacePath: '/w' }), openFile: async () => ({ ok: true }), now: () => now, readPlan: () => kept,
            reportPlan: (_id, s) => { kept = s; return true; }, findAgent: findAgentFor({ roster: () => [me, crank, shut], inbox: { hasWritten: () => false } as never }) }).find((t) => t.definition.name === 'plan')!;
        const out = await tool.handler({ terminalId: 't', ...(steps === undefined ? {} : { steps }) } as never, { headers: {} } as never);
        return JSON.parse(out.text) as Record<string, unknown>;
    };
    const one = (waits_for: unknown, status = 'in_progress') => [{ content: 'Merge', status, waits_for }];
    it('takes an agent by its name, keeps when the wait began, and reads it back in the same words', async () => {
        expect(await plan(one({ agent: 'crank' }))).toMatchObject({ ok: true });
        expect(kept).toEqual([{ content: 'Merge', status: 'in_progress', waits: { agent: crank.id, name: 'crank', since: iso(NOW) } }]);
        now += HOUR;
        await plan(one({ agent: 'crank' }));
        expect(kept[0]!.waits!.since).toBe(iso(NOW));
        expect(await plan()).toMatchObject({ steps: [{ content: 'Merge', status: 'in_progress', waits_for: { agent: 'crank' } }] });
    });
    it('takes anything else in words, with a time or a span', async () => {
        await plan(one({ what: 'the test run', until: '30m' }));
        expect(kept[0]!.waits).toEqual({ what: 'the test run', until: iso(NOW + 30 * MIN), since: iso(NOW) });
        await plan(one({ what: 'the test run', until: iso(NOW + 2 * HOUR) }));
        expect(kept[0]!.waits).toEqual({ what: 'the test run', until: iso(NOW + 2 * HOUR), since: iso(NOW) });
    });
    it('a time kept with an agent earlier is dropped: it would do nothing', () => {
        const kept = (waits: object) => planStepOf({ content: 'Merge', status: 'in_progress', waits: { since: iso(NOW), ...waits } })?.waits;
        expect(kept({ agent: crank.id, name: 'crank', until: iso(NOW + HOUR) })).toEqual({ agent: crank.id, name: 'crank', since: iso(NOW) });
        expect(kept({ what: 'the test run', until: iso(NOW + HOUR) }), 'CONTROL').toEqual({ what: 'the test run', until: iso(NOW + HOUR), since: iso(NOW) });
    });
    it('a step that is done waits for nothing', async () => {
        await plan(one({ agent: 'crank' }, 'completed'));
        expect(kept).toEqual([{ content: 'Merge', status: 'completed' }]);
    });
    it.each([[{ agent: 'nobody' }, 'nobody at nobody'], [{ agent: 'shut' }, 'not reachable'], [{ agent: 'driver' }, 'that is you'], [{}, 'needs either'], [{ agent: 'crank', what: 'x' }, 'needs either'], [{ what: 'x', until: 'later' }, 'is not a time'], [{ what: 'x', until: iso(NOW - 1) }, 'over already'],
        [{ agent: 'crank', until: '2h' }, '`until` goes with `what`; for an agent Genie wakes you when it answers or stops']])('refuses %o in words, and keeps nothing', async (waits, words) => {
        expect(JSON.stringify(await plan(one(waits)))).toContain(words);
        expect(kept).toEqual([]);
    });
});

describe('the Active Plan column', () => {
    const steps = (waits?: object) => [{ content: 'Merge the work', status: 'in_progress', current: true, ...(waits ? { waits: { since: iso(NOW), ...waits } } : {}) }];
    const draw = (s: object[], waiting: string | null = null) => renderToStaticMarkup(<PlanColumnView name="driver" plan={{ step: 0, of: 1, doing: 'Merge the work' }} steps={s as never} waiting={waiting} width={260} />);
    it('says what a step waits for, on the step', () => {
        expect(draw(steps({ agent: 'x', name: 'crank' }))).toMatch(/data-plan-step[^]*data-plan-waits="step"[^]*Waiting for crank/);
        expect(draw(steps({ what: 'the test run', until: iso(NOW) }))).toMatch(/Waiting for the test run, until [0-9]/);
    });
    it('says what Genie sees, above the steps; the same thing once', () => {
        expect(draw(steps(), 'Waiting for crank')).toMatch(/data-plan-waits="agent"[^]*Waiting for crank[^]*data-plan-step/);
        expect(draw(steps({ agent: 'x', name: 'crank' }), 'Waiting for crank').split('Waiting for crank')).toHaveLength(2);
        expect(draw(steps({ agent: 'x', name: 'crank' }), 'Waiting for crank, which waits for you')).toContain('which waits for you');
    });
    it('CONTROL: nothing is said when it waits for nothing', () => { expect(draw(steps())).not.toContain('data-plan-waits'); });
});

describe('told is written with the mail', () => {
    let dir = '';
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'waits-')); });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    it('and is still there after a restart', async () => {
        const inbox = await InboxStore.open(dir), a = mintAgentId(), b = mintAgentId();
        const sent = await inbox.send({ from: a, to: b, text: 'please', workspaceRoot: dir });
        await inbox.markWaitTold(sent.id);
        const again = await InboxStore.open(dir);
        expect(waitsOf(a, mailPairs(again.stored, () => true, Date.now()), OPEN, Date.now(), (x) => x)).toMatchObject([{ on: b, mail: sent.id, told: true }]);
    });
});

it('genie-host gives it the mail and shows what it says', () => {
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(host).toMatch(/wireHostPlanKeepalive\(\{ host, registry: hostRegistry, inbox: own\.inbox, waitingChanged: \(id\) => phoneRegistry\.touchAgent\(id\)/);
    expect(host).toMatch(/phoneRegistry\.setWaiting\(\(id\) => planKeepalive\?\.waiting\(id\) \?\? null\)/);
    expect(readFileSync(new URL('../src/renderer/Shell.tsx', import.meta.url), 'utf8')).toMatch(/waiting=\{snapshot\.agents\.find\(/);
});
