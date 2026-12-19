import { describe, expect, it } from 'vitest';
import {
    ACTIVITY_KINDS, activityContext, activityDay, activityGroupOf, activityNeeds, activityTabCounts, activityView,
    type ActivityEvent, type ActivityKind,
} from '../src/core/activity.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { addCue, CUE_KINDS, cueAgentOf, cueOfAction, cueOfAlert, NO_CUES, seeCues, type CueKind, type NewCue, type SoundCue, type SoundCues } from '../src/core/sound-cues.js';
import { readThingSignal, sayThings, type ThingActionSignal } from '../src/core/thing-sounds.js';
import { alertsBetween } from '../src/core/alert-diff.js';

/**
 * THE DASHBOARD'S ACTIVITY TAB, ITS RULES (Tynn #1134; the owner, 2026-12-18: "why am I still seeing all these notices piling
 * up in the dashboard? I don't need this in the dashboard. Add an Activity tab to the dashboard that shows these with better
 * context and in rows, not a little box at the top of the main dashboard view"). Mockup A, the one he picked.
 *
 * The rows are the window's ONE record of what sounded (core/sound-cues.ts): no second store. What a row says beyond the
 * event — the reply's first line, the plan step, the flow's result, the question text — is captured when the cue is made,
 * from what the window knows at that moment. Fixtures name no person.
 */

/** "Now" is 09:42 local on Sat 19 Dec 2026: every day label below is read against it. */
const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const MIN = 60_000;
const at = (minutesAgo: number) => NOW - minutesAgo * MIN;
let n = 0;
const cue = (kind: CueKind, over: Partial<NewCue> = {}): NewCue => ({ id: `c${(n += 1)}`, kind, workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: kind, at: at(1), ...over });
const cuesOf = (...list: NewCue[]): SoundCues => [...list].sort((a, b) => a.at - b.at).reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES);
const NAMES = { agents: { a1: 'atlas', a2: 'orbit', a3: 'ledger' }, workspaces: { orbitapi: 'orbit-api', orbitweb: 'orbit-web', ledger: 'ledger-core' } };
const events = (view: ReturnType<typeof activityView>): ActivityEvent[] => view.items.filter((i): i is ActivityEvent => i.type === 'event');

const deckItem = (over: Partial<DeckItem>): DeckItem => ({
    id: 'q_1', source: 'agent', agentId: 'a1', agentName: 'atlas', workspaceId: 'orbitapi', title: 'Ship it behind a flag?', blocking: true, priority: 'normal',
    at: at(1), answer: { kind: 'inline', options: [{ id: 'yes', label: 'Yes', tone: 'neutral' }] }, forwardedFrom: null, ...over,
} as DeckItem);

describe('every sound kind has its place in the kind filter: a group, or All only', () => {
    it('the filter chips are All, Replies, Plans, Flows, Questions, Alerts, in that order', () => {
        expect(ACTIVITY_KINDS.map((k) => k.kind)).toEqual(['all', 'replies', 'plans', 'flows', 'questions', 'alerts']);
        expect(ACTIVITY_KINDS.map((k) => k.label)).toEqual(['All', 'Replies', 'Plans', 'Flows', 'Questions', 'Alerts']);
    });

    it('the groups', () => {
        const group = (k: CueKind) => activityGroupOf(k);
        expect(['replied', 'finished', 'thumbsup'].map((k) => group(k as CueKind))).toEqual(['replies', 'replies', 'replies']);
        expect(group('plans')).toBe('plans');
        expect(group('flowdone')).toBe('flows');
        expect(['question', 'approval', 'genieneeds', 'mail'].map((k) => group(k as CueKind))).toEqual(['questions', 'questions', 'questions', 'questions']);
        expect(['ghsecurity', 'ghci', 'broken', 'sitedown', 'exits', 'ratelimit', 'limited'].map((k) => group(k as CueKind))).toEqual(Array(7).fill('alerts'));
        // The busy, quiet ones are in All only: a group of their own would be a chip nobody asked for.
        expect(['started', 'edits', 'runs', 'reads', 'fetches', 'agentmail'].map((k) => group(k as CueKind))).toEqual(Array(6).fill(null));
    });

    it('THE GUARD: every cue kind is decided (a kind added to ALERT_KINDS fails here until it is)', () => {
        for (const kind of CUE_KINDS) expect(activityGroupOf(kind), kind).not.toBeUndefined();
    });
});

describe('day separators: Today, Yesterday, then the weekday and the date', () => {
    it('reads local days against now', () => {
        expect(activityDay(at(1), NOW)).toBe('Today');
        expect(activityDay(new Date(2026, 11, 19, 0, 1).getTime(), NOW)).toBe('Today');
        expect(activityDay(new Date(2026, 11, 18, 23, 59).getTime(), NOW)).toBe('Yesterday');
        expect(activityDay(new Date(2026, 11, 17, 12, 0).getTime(), NOW)).toBe('Thu 17 Dec');
        expect(activityDay(new Date(2026, 0, 2, 12, 0).getTime(), NOW)).toBe('Fri 2 Jan');
    });

    it('a separator wherever the day changes, never one for today at the top; newest first', () => {
        const view = activityView(cuesOf(
            cue('replied', { id: 't1', at: at(3) }),
            cue('plans', { id: 'y1', at: at(17 * 60) }),
            cue('flowdone', { id: 'w1', agentId: null, who: null, at: at(40 * 60) }),
        ), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(view.items.map((i) => (i.type === 'day' ? `day:${i.label}` : i.newest.id))).toEqual(['t1', 'day:Yesterday', 'y1', 'day:Thu 17 Dec', 'w1']);
    });

    it('when the newest is not today, the list opens with its day', () => {
        const view = activityView(cuesOf(cue('plans', { id: 'y1', at: at(17 * 60) })), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(view.items.map((i) => (i.type === 'day' ? `day:${i.label}` : i.newest.id))).toEqual(['day:Yesterday', 'y1']);
    });
});

describe('one row per event; the same event on the same subject back to back is one row with its count', () => {
    it('three replies in a row from one agent are one row of 3; a reply between them from another splits them', () => {
        const run = activityView(cuesOf(
            cue('replied', { id: 'r1', at: at(5) }), cue('replied', { id: 'r2', at: at(4) }), cue('replied', { id: 'r3', at: at(3) }),
            cue('replied', { id: 'o1', agentId: 'a2', who: 'orbit', workspaceId: 'orbitweb', at: at(2) }),
            cue('replied', { id: 'r4', at: at(1) }),
        ), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(events(run).map((e) => [e.newest.id, e.count, e.ids])).toEqual([['r4', 1, ['r4']], ['o1', 1, ['o1']], ['r3', 3, ['r3', 'r2', 'r1']]]);
    });

    it('sixty events of five kinds (the owner\'s #771 row) are not sixty rows', () => {
        const list: NewCue[] = [];
        for (let i = 0; i < 40; i++) list.push(cue('flowdone', { agentId: null, who: null, workspaceId: 'orbitweb', at: at(60 - i) }));
        for (let i = 0; i < 20; i++) list.push(cue('replied', { at: at(20 - i) }));
        const view = activityView(cuesOf(...list), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(events(view).map((e) => [e.kind, e.count])).toEqual([['replied', 20], ['flowdone', 40]]);
        // ...while the totals count EVENTS, as the footer says them.
        expect(view.total).toBe(60);
    });

    it('a row is unseen while any of its events is; seen rows are kept (dimmed by the tab), not dropped', () => {
        const s = cuesOf(cue('replied', { id: 'r1', at: at(2) }), cue('plans', { id: 'p1', at: at(1) }));
        const view = activityView(seeCues(s, ['r1']), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(events(view).map((e) => [e.newest.id, e.unseen])).toEqual([['p1', true], ['r1', false]]);
        expect(view.fresh).toBe(1);
    });

    it('each row names its subject (the agent, else the workspace, else what raised it) and its workspace', () => {
        const view = activityView(cuesOf(
            cue('replied', { id: 'r', at: at(3) }),
            cue('flowdone', { id: 'f', agentId: null, who: null, workspaceId: 'orbitweb', at: at(2) }),
            cue('ghci', { id: 'g', agentId: null, who: null, workspaceId: null, at: at(1) }),
        ), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(events(view).map((e) => [e.subject, e.workspaceId, e.event])).toEqual([['GitHub', null, 'CI failed'], ['orbit-web', 'orbitweb', 'Flow ran'], ['atlas', 'orbitapi', 'Replied']]);
    });
});

describe('filters: a kind, a workspace; counts beside each', () => {
    const MIX = () => cuesOf(
        cue('replied', { id: 'r1', at: at(9) }),
        cue('plans', { id: 'p1', at: at(8) }),
        cue('flowdone', { id: 'f1', agentId: null, who: null, workspaceId: 'ledger', at: at(7) }),
        cue('question', { id: 'q1', agentId: 'a3', who: 'ledger', workspaceId: 'ledger', at: at(6) }),
        cue('ghsecurity', { id: 's1', agentId: null, who: null, workspaceId: null, at: at(5) }),
        cue('edits', { id: 'e1', at: at(4) }),
    );

    it('All counts every event; each chip counts its own', () => {
        const view = activityView(MIX(), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        const counts: Record<ActivityKind, number> = view.counts;
        expect(counts).toEqual({ all: 6, replies: 1, plans: 1, flows: 1, questions: 1, alerts: 1 });
    });

    it('a kind shows only its own', () => {
        expect(events(activityView(MIX(), { kind: 'questions', workspace: 'all' }, { now: NOW, names: NAMES })).map((e) => e.newest.id)).toEqual(['q1']);
        expect(events(activityView(MIX(), { kind: 'alerts', workspace: 'all' }, { now: NOW, names: NAMES })).map((e) => e.newest.id)).toEqual(['s1']);
    });

    it('a workspace shows only its own, and the counts follow it; "This workstation" is what belongs to none', () => {
        const ledger = activityView(MIX(), { kind: 'all', workspace: 'ledger' }, { now: NOW, names: NAMES });
        expect(events(ledger).map((e) => e.newest.id)).toEqual(['q1', 'f1']);
        expect(ledger.counts).toEqual({ all: 2, replies: 0, plans: 0, flows: 1, questions: 1, alerts: 0 });
        const machine = activityView(MIX(), { kind: 'all', workspace: 'machine' }, { now: NOW, names: NAMES });
        expect(events(machine).map((e) => e.newest.id)).toEqual(['s1']);
    });

    it('the workspace filter lists every workspace with events, by name, with its count, and the machine last', () => {
        const view = activityView(MIX(), { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect(view.workspaces).toEqual([{ id: 'orbitapi', name: 'orbit-api', count: 3 }, { id: 'ledger', name: 'ledger-core', count: 2 }, { id: 'machine', name: 'This workstation', count: 1 }]);
    });

    it('a kind and a workspace together', () => {
        expect(events(activityView(MIX(), { kind: 'replies', workspace: 'ledger' }, { now: NOW, names: NAMES }))).toEqual([]);
    });
});

describe('what needs the person: amber for a question, red for an alert or a failed update, with its one action', () => {
    const seenCue = (c: NewCue, seen = false): SoundCue => ({ ...c, seen });

    it('a question or an approval is amber, "Needs you", Answer', () => {
        expect(activityNeeds(seenCue(cue('question')), null)).toEqual({ tone: 'warn', badge: 'Needs you', action: 'answer' });
        expect(activityNeeds(seenCue(cue('approval')), null)).toEqual({ tone: 'warn', badge: 'Needs you', action: 'answer' });
    });

    it('a security alert is red, "Needs review", Review', () => {
        expect(activityNeeds(seenCue(cue('ghsecurity', { agentId: null })), null)).toEqual({ tone: 'bad', badge: 'Needs review', action: 'review' });
    });

    it('Genie needing the person: a failure it offers to retry is red, "Needs a fix", Retry; any other ask is amber, Review', () => {
        const failed = deckItem({ id: 'genie:update', source: 'genie', agentId: null, title: 'The Codex update failed', answer: { kind: 'inline', options: [{ id: 'retry', label: 'Retry', tone: 'neutral' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] } } as Partial<DeckItem>);
        const ask = deckItem({ id: 'genie:hosts', source: 'genie', agentId: null, title: 'Allow Genie to edit the hosts file?' } as Partial<DeckItem>);
        expect(activityNeeds(seenCue(cue('genieneeds', { deckId: 'genie:update' })), new Map([['genie:update', failed]]))).toEqual({ tone: 'bad', badge: 'Needs a fix', action: 'retry' });
        expect(activityNeeds(seenCue(cue('genieneeds', { deckId: 'genie:hosts' })), new Map([['genie:hosts', ask]]))).toEqual({ tone: 'warn', badge: 'Needs you', action: 'review' });
    });

    it('only while it still waits: answered (its item gone from what waits), or cleared (seen), it is a plain row', () => {
        const waiting = new Map([['q_1', deckItem({})]]);
        expect(activityNeeds(seenCue(cue('question', { deckId: 'q_1' })), waiting)).not.toBeNull();
        expect(activityNeeds(seenCue(cue('question', { deckId: 'q_2' })), waiting)).toBeNull();
        expect(activityNeeds(seenCue(cue('question', { deckId: 'q_1' }), true), waiting)).toBeNull();
        // Not known what waits (no Deck in this window): the cue's own word stands.
        expect(activityNeeds(seenCue(cue('question', { deckId: 'q_2' })), null)).not.toBeNull();
    });

    it('a security alert waits while any alert it is about still waits', () => {
        const about = [{ ref: 'acme/web#7', title: 'Path traversal', repo: 'acme/web', severity: 'high', url: 'https://github.com/acme/web/security/code-scanning/7', deckId: 'genie:security:7' }];
        const s = seenCue(cue('ghsecurity', { agentId: null, about }));
        expect(activityNeeds(s, new Map([['genie:security:7', deckItem({ id: 'genie:security:7' })]]))).not.toBeNull();
        expect(activityNeeds(s, new Map())).toBeNull();
    });

    it('the quiet kinds never need anyone', () => {
        for (const k of ['replied', 'plans', 'flowdone', 'edits', 'finished'] as CueKind[]) expect(activityNeeds(seenCue(cue(k)), null), k).toBeNull();
    });

    it('the tab counts what is new and what needs the person', () => {
        const s = cuesOf(cue('question', { id: 'q', at: at(3) }), cue('replied', { id: 'r', at: at(2) }), cue('ghsecurity', { id: 's', agentId: null, at: at(1) }));
        expect(activityTabCounts(s, null)).toEqual({ fresh: 3, needs: 2 });
        expect(activityTabCounts(seeCues(s, ['q']), null)).toEqual({ fresh: 2, needs: 1 });
        const view = activityView(s, { kind: 'all', workspace: 'all' }, { now: NOW, names: NAMES });
        expect([view.fresh, view.needs]).toEqual([3, 2]);
    });
});

describe('the context column: what the event was about, in words', () => {
    it('what the cue captured, else its detail without the verb it repeats', () => {
        expect(activityContext({ ...cue('replied', { context: 'Done: the settings page saves on blur.' }), seen: false })).toEqual({ step: null, text: 'Done: the settings page saves on blur.' });
        expect(activityContext({ ...cue('plans', { context: 'Add a retry budget', step: '3/6' }), seen: false })).toEqual({ step: '3/6', text: 'Add a retry budget' });
        expect(activityContext({ ...cue('question', { detail: 'Which rounding should invoices follow?' }), seen: false })).toEqual({ step: null, text: 'Which rounding should invoices follow?' });
        expect(activityContext({ ...cue('thumbsup', { detail: 'Ready: tests pass' }), seen: false })).toEqual({ step: null, text: 'tests pass' });
        expect(activityContext({ ...cue('replied', { detail: 'Replied' }), seen: false })).toEqual({ step: null, text: '' });
    });
});

describe('the context is captured when the cue is made, from what the window knows then', () => {
    const row = (over: Partial<AgentRow>): AgentRow => ({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'orbitapi', fidelity: 'declared', state: 'working', duration: '1m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over } as AgentRow);

    it('a reply: the first line of the agent\'s answer', () => {
        const agent = cueAgentOf(row({ delivery: { kind: 'answer', main: 'Rebased on main; tests green.\nMore below.', sub: null, plus: null, minus: null, age: 'now' } }));
        const made = cueOfAction({ agentId: 'a1', kind: 'replied' }, [agent], NOW, 'x');
        expect(made?.context).toBe('Rebased on main; tests green.');
    });

    it('a plan update: the step and what it is', () => {
        const agent = cueAgentOf(row({ step: '3/6', target: 'Add a retry budget to the webhook sender' }));
        const made = cueOfAction({ agentId: 'a1', kind: 'plans' }, [agent], NOW, 'x');
        expect([made?.step, made?.context]).toEqual(['3/6', 'Add a retry budget to the webhook sender']);
    });

    it('a reply with nothing delivered yet says nothing it does not know', () => {
        const made = cueOfAction({ agentId: 'a1', kind: 'replied' }, [cueAgentOf(row({}))], NOW, 'x');
        expect(made?.context).toBeUndefined();
    });

    it('a flow: its name beside the event, its result as the context — from the host, through main, to the cue', () => {
        const said: ThingActionSignal[] = [];
        const hook: { run?: (id: string, r: { outcome: 'ran' | 'failed' | 'held' | 'stopped'; reason?: string }) => void } = {};
        sayThings({
            supervisor: { onChange: () => undefined }, sites: null, engines: null,
            flows: { onRun: (l) => { hook.run = l; }, workspaceOf: () => 'ledger', nameOf: (id) => (id === 'f1' ? 'Nightly suite' : null) },
        }, (s) => said.push(s));
        hook.run!('f1', { outcome: 'ran' });
        hook.run!('f1', { outcome: 'failed', reason: 'step "smoke" failed' });
        expect(said).toEqual([
            { agentId: null, kind: 'flowdone', workspaceId: 'ledger', title: 'Nightly suite', context: 'Ran' },
            { agentId: null, kind: 'flowdone', workspaceId: 'ledger', title: 'Nightly suite', context: 'Failed: step "smoke" failed' },
        ]);
        // main reads it strictly, and keeps the two words.
        expect(readThingSignal(said[1])).toEqual(said[1]);
        expect(readThingSignal({ ...said[1], title: 42, context: { no: 1 } })).toEqual({ agentId: null, kind: 'flowdone', workspaceId: 'ledger' });
        const made = cueOfAction(said[1]!, [], NOW, 'x');
        expect([made?.what, made?.context]).toEqual(['Nightly suite', 'Failed: step "smoke" failed']);
    });

    it('a question keeps the Deck item it came from, so the row knows whether it still waits', () => {
        const prev = { deckItems: [], agents: [] };
        const next = { deckItems: [deckItem({ id: 'q_9', title: 'Behind a flag?' })], agents: [] };
        const [alert] = alertsBetween(prev, next);
        expect(alert?.deckId).toBe('q_9');
        expect(cueOfAlert(alert!, NOW, 'x').deckId).toBe('q_9');
        expect(cueOfAlert(alert!, NOW, 'x').detail).toBe('Behind a flag?');
    });
});
