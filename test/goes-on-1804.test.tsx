import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, describe, expect, it } from 'vitest';
import { WHY_OVER_WORDS } from '../src/core/agent-waits.js';
import { buildCarryOver } from '../src/core/carry-over.js';
import { statePill } from '../src/core/agent-view.js';
import { alertAgents, alertsBetween } from '../src/core/alert-diff.js';
import { toastFor } from '../src/core/alerts.js';
import { chatContext } from '../src/core/chat-view.js';
import { fixRoute, statusOf, targetOf } from '../src/core/dashboard-view.js';
import type { DeckItem } from '../src/core/deck.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { inboxSessionOf, pausedAgentReply } from '../src/core/inbox.js';
import { ReminderBook } from '../src/core/inbox-reminders.js';
import { keepGoingPrompt, skipReason, type KeepGoingState } from '../src/core/plan-keepalive.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { afterStopOf, explainProviderStop, providerStopNote, type ProviderStopRecord } from '../src/core/provider-stops.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { needsYouChipCount, needsYouRows } from '../src/core/waiting.js';
import { inboxNotices } from '../src/main/inbox-notices.js';
import { wireInboxPush, type InboxPushPorts } from '../src/main/inbox-push.js';
import type { InboxMessage } from '../src/main/inbox-store.js';
import { IssueWatchDelivery } from '../src/main/issue-watch-delivery.js';
import { wireIssueWatchPush } from '../src/main/issue-watch-push.js';
import { FailureLine } from '../src/renderer/components/FailureLine.js';

/**
 * AN AGENT WHOSE TURN ITS PROVIDER STOPPED TAKES ITS NEXT MESSAGE AND GOES ON (Tynn #1804). It used to be done for until a person
 * wrote to it. The safeguard stands: what was stopped is not sent again by Genie, in no words, and after the second stop in a row the
 * agent waits for the person.
 */

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };

/** `oneAtATime`: a provider that refuses a second prompt while a turn runs, as Codex does. */
function open(options: { oneAtATime?: boolean; stopsBefore?: ProviderStopRecord; turnsBefore?: number } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'genie2-goes-on-'));
    dirs.push(dir);
    let events: DriverEvents = {};
    let running = false;
    const prompts: string[] = [];
    const told: (ProviderStopRecord | null)[] = [];
    const factory: SessionDriverFactory = (o) => {
        events = o.events;
        return {
            start: () => {},
            prompt: (t: string | readonly { type: string; text?: string }[]) => {
                if (options.oneAtATime && running) throw new Error('a turn is running');
                running = true;
                prompts.push(typeof t === 'string' ? t : t.map((b) => b.text ?? '').join(''));
            },
            kill: () => {}, get running() { return true; }, get cliSessionId() { return null; },
        };
    };
    const store = openDurableStore(dir);
    const id = mintAgentId();
    const session = new AgentSession({
        agentId: id, cwd: dir, store, driverFactory: factory, processTree: noTree, onProviderStop: (s: ProviderStopRecord | null) => { told.push(s); },
        ...(options.stopsBefore ? { stopsBefore: options.stopsBefore } : {}), ...(options.turnsBefore !== undefined ? { turnsBefore: options.turnsBefore } : {}),
    });
    session.start();
    const over = (outcome: object): void => { running = false; events.onTurnEnd?.(outcome as never); };
    return {
        id, session, prompts, told,
        policy: (reason = 'cyberPolicy', more: object = {}) => over({ stopReason: null, isError: true, raw: 'failed', failure: { kind: 'other', reason, ...more } }),
        fail: (kind: string, reason: string) => over({ stopReason: null, isError: true, raw: 'failed', failure: { kind, reason } }),
        end: (stopReason = 'end_turn') => over({ stopReason, isError: false, raw: stopReason }),
        rows: async () => { await session.settled(); return (await openAgentThread(store, id).messages()).map((r) => r.message as { kind: string; status?: string; id?: string }); },
    };
}
const note = (code: string, count = 1): string => providerStopNote(explainProviderStop(code), count);

describe('after the first stop', () => {
    it.each(['cyberPolicy', 'refusal'] as const)('%s: a message from another agent opens a turn that begins with why it was stopped', (code) => {
        const a = open();
        a.session.prompt('first', 'you');
        if (code === 'refusal') a.end('refusal'); else a.policy(code);
        expect(a.session.promptable).toBe(true);
        expect(a.session.deliverable).toBe(true);
        expect(a.session.goesOn).toBe(true);
        expect(a.prompts, 'nothing goes by itself').toEqual(['first']);
        a.session.deliver('mail', 'genie');
        expect(a.prompts).toHaveLength(2);
        expect(a.prompts[1]!.startsWith(note(code))).toBe(true);
        expect(a.prompts[1]!.endsWith('mail')).toBe(true);
        expect(a.prompts[1]).not.toContain('first');
    });

    it('what the person wrote meanwhile goes at once, not kept as a draft; a notice of Genie\'s is left for its sender to tell again', async () => {
        const a = open({ oneAtATime: true });
        a.session.prompt('first', 'you');
        const notice = a.session.deliver('notice', 'genie', null, { retold: true })!;
        const mine = a.session.deliver('second', 'you')!;
        a.policy();
        expect(a.prompts).toHaveLength(2);
        expect(a.prompts[1]!.startsWith(note('cyberPolicy'))).toBe(true);
        expect(a.prompts[1]!.endsWith('second')).toBe(true);
        const fate = (await a.rows()).filter((r) => r.kind === 'prompt_delivery');
        expect(fate.find((r) => r.id === notice)?.status).toBe('discarded');
        expect(fate.find((r) => r.id === mine)?.status).toBe('sent');
    });

    it('the note tells the agent to leave that step out, never to put it another way', () => {
        expect(note('cyberPolicy')).toMatch(/do not repeat or reword/i);
        expect(explainProviderStop('refusal').todo).not.toMatch(/rephrase|reword/i);
    });
});

describe('after two stops in a row', () => {
    const twice = () => { const a = open(); a.session.prompt('first', 'you'); a.policy(); a.session.deliver('mail', 'genie'); a.end('refusal'); return a; };

    it('it waits for the person: no mail, no nudge, and it says so', () => {
        const a = twice();
        expect(a.session.promptable).toBe(false);
        expect(a.session.deliverable).toBe(false);
        expect(a.session.goesOn).toBe(false);
        expect(a.session.turnState).toBe('failed');
        expect(a.session.failure).toBe('refusal');
        expect(a.session.providerStop).toMatchObject({ code: 'refusal', next: 'waits' });
    });

    it('the person writes and it goes on; stopped once more, it waits again', () => {
        const a = twice();
        a.session.prompt('go on with the rest', 'you');
        expect(a.prompts.at(-1)!.endsWith('go on with the rest')).toBe(true);
        expect(a.session.turnState).toBe('working');
        a.policy();
        expect(a.session.deliverable).toBe(false);
        expect(a.session.providerStop).toMatchObject({ next: 'waits' });
    });

    it('a turn that came through in between begins the count again', () => {
        const a = open();
        a.session.prompt('first', 'you');
        a.policy();
        a.session.deliver('mail', 'genie');
        a.end();
        expect(a.session.providerStop).toBeNull();
        const kept = a.told.at(-1)!;
        expect(kept?.inRow).toBe(0);
        a.session.deliver('more mail', 'genie');
        a.policy();
        expect(a.session.goesOn).toBe(true);
        expect(a.session.deliverable).toBe(true);
        // A fresh conversation later is not handed the request of the earlier one either.
        expect([kept.turns, a.told.at(-1)!.turns]).toEqual([[1], [1, 3]]);
    });
});

describe('what keeps its own rule', () => {
    it.each([
        ['its limit', (a: ReturnType<typeof open>) => { a.fail('rate_limit', 'usageLimitExceeded'); }],
        ['signed out', (a: ReturnType<typeof open>) => { a.fail('auth', 'unauthorized'); }],
        ['the person stopped it', (a: ReturnType<typeof open>) => { a.session.cancel('you'); a.end('cancelled'); }],
        ['a provider that is gone', (a: ReturnType<typeof open>) => { a.policy('cyberPolicy', { resumable: false }); }],
        ...['httpConnectionFailed', 'responseStreamDisconnected', 'internalServerError', 'contextWindowExceeded', 'modelNotFound', 'other', 'aCodeNobodyKnows'].map((code) => [`a fault: ${code}`, (a: ReturnType<typeof open>) => { a.policy(code); }] as [string, (a: ReturnType<typeof open>) => void]),
    ])('%s: nothing of this', (_what, how) => {
        const a = open();
        a.session.prompt('first', 'you');
        how(a);
        expect(a.session.goesOn).toBe(false);
        expect(a.session.deliverable && a.session.turnState === 'failed').toBe(false);
        expect(a.told.filter((s) => s !== null && s.inRow > 0)).toEqual([]);
    });

    it('a fault is told to the agent as one, and as what to do; nothing says to leave a step out', () => {
        for (const code of ['httpConnectionFailed', 'responseStreamDisconnected', 'internalServerError', 'server_error']) {
            expect(note(code)).not.toMatch(/repeat or reword|leave that step out/);
            expect(note(code)).toContain(explainProviderStop(code).todo);
        }
    });
});

describe('across a restart of Genie', () => {
    it('one stop: the next turn of the new run begins with why, and only that one', () => {
        const before = open();
        before.session.prompt('first', 'you');
        before.policy('cyberPolicy', { providerMessage: 'flagged' });
        const kept = before.told.at(-1)!;
        expect(kept).toMatchObject({ code: 'cyberPolicy', count: 1, inRow: 1 });
        const after = open({ stopsBefore: JSON.parse(JSON.stringify(kept)) as ProviderStopRecord, turnsBefore: before.session.lastTurn });
        expect(after.prompts).toEqual([]);
        expect(after.session.deliverable).toBe(true);
        after.session.deliver('mail', 'genie');
        expect(after.prompts[0]).toContain('cyberPolicy');
        expect(after.prompts[0]).toContain('flagged');
        after.policy();
        expect(after.session.deliverable, 'the one before the restart counts').toBe(false);
    });

    it('two stops: it still waits for the person, and says why', () => {
        const a = open({ stopsBefore: { code: 'cyberPolicy', count: 2, inRow: 2, at: 1, waits: true, mail: [], turns: [4, 5] }, turnsBefore: 5 });
        expect(a.session.deliverable).toBe(false);
        expect(a.session.turnState).toBe('failed');
        expect(a.session.failure).toBe('cyberPolicy');
        a.session.prompt('go on', 'you');
        expect(a.prompts[0]!.endsWith('go on')).toBe(true);
        expect(a.told.at(-1)?.waits).toBeUndefined();
    });
});

/** The agent's host, as the two pushes of Genie's notices see it. */
const hostOf = (a: ReturnType<typeof open>, onChange: (changed: () => void) => void, ended: () => number): InboxPushPorts['host'] => ({
    subscribe: (l) => { onChange(() => { l(a.id); }); return () => {}; },
    deliverable: () => (a.session.deliverable ? 1 : null), runOf: () => 1, turnsEndedThisRun: ended, inTurn: () => a.session.inTurn,
    hasQueuedPrompt: (_id, q) => a.session.hasQueuedPrompt(q), probe: () => ({ running: true, turnState: a.session.turnState, providerStop: a.session.providerStop }) as unknown as LiveSession,
    lastTurnEnd: () => a.session.lastTurnEnd, stoppedMail: () => a.session.stoppedMail,
    handOff: (_id, text, by, context) => ({ queued: a.session.deliver(text, by ?? null, null, context) }),
});

describe('the AgentInbox', () => {
    const mail = (n: number, text: string): InboxMessage => ({ id: `msg_${n}`, seq: n, from: 'agent_b', to: 'x', text, sentAt: new Date(n * 1000).toISOString(), readAt: null, attachments: [] }) as unknown as InboxMessage;
    function inbox(a: ReturnType<typeof open>) {
        const unread: InboxMessage[] = [];
        let landed: (to: string) => void = () => {};
        let changed: () => void = () => {};
        const book = new ReminderBook();
        let ended = 0;
        const stop = wireInboxPush({
            inbox: { onSend: (l) => { landed = (to) => { l(to); }; return () => {}; } },
            host: hostOf(a, (l) => { changed = l; }, () => ended),
            reminders: ({ run }) => inboxNotices({ agents: new Map([[a.id as string, { name: 'a' }], ['agent_b', { name: 'b' }]]), unread: (id) => (id === a.id ? unread : []), reminders: book, run, stoppedMail: () => a.session.stoppedMail }),
            settled: (id, ok) => { book.settled(id, ok); },
            cumulative: true,
        });
        return { stop, lands: (m: InboxMessage) => { unread.push(m); landed(a.id); }, turnOver: (how: () => void) => { ended += 1; how(); changed(); } };
    }

    it.each([[true, 'cyberPolicy'], [false, 'cyberPolicy'], [true, 'refusal'], [false, 'refusal']] as const)('three messages that came while the stopped turn ran: one turn with all three (a provider that takes one at a time: %s; %s)', (oneAtATime, code) => {
        const a = open({ oneAtATime }), box = inbox(a);
        a.session.prompt('first', 'you');
        box.lands(mail(1, 'one')); box.lands(mail(2, 'two')); box.lands(mail(3, 'three'));
        const before = a.prompts.length;
        box.turnOver(() => { if (code === 'refusal') a.end('refusal'); else a.policy(); });
        expect(a.prompts).toHaveLength(before + 1);
        for (const text of ['one', 'two', 'three']) expect(a.prompts.at(-1)).toContain(`"text": "${text}"`);
        expect(a.prompts.at(-1)!.startsWith(note(code))).toBe(true);
        box.stop();
    });

    it('a fault is no refusal: the message whose turn broke off is given again, whole, once the person brings the agent on', () => {
        const a = open(), box = inbox(a);
        box.lands(mail(1, 'the words that broke off'));
        box.turnOver(() => { a.policy('responseStreamDisconnected'); });
        expect(a.session.stoppedMail).toEqual([]);
        expect(a.prompts, 'nothing goes by itself').toHaveLength(1);
        a.session.prompt('go on', 'you');
        box.turnOver(() => { a.end(); });
        expect(a.prompts.at(-1)).toContain('the words that broke off');
        box.stop();
    });

    it('the message whose turn was stopped is not put to the provider again: the next one goes without its words, and says that it is there', () => {
        const a = open(), box = inbox(a);
        box.lands(mail(1, 'the stopped words'));
        expect(a.prompts).toHaveLength(1);
        box.turnOver(() => { a.policy(); });
        expect(a.prompts, 'nothing goes by itself').toHaveLength(1);
        box.lands(mail(2, 'a new one'));
        expect(a.prompts).toHaveLength(2);
        expect(a.prompts[1]).toContain('a new one');
        expect(a.prompts[1]).not.toContain('the stopped words');
        expect(a.prompts[1]).toMatch(/1 earlier message .*stopped/);
        box.stop();
    });
});

describe('a notice of IssueWatch', () => {
    function watch(a: ReturnType<typeof open>) {
        const queue = new IssueWatchDelivery({
            agents: () => [{ id: a.id, name: 'atlas', workspaceId: 'ws', createdAt: '2027-01-01T00:00:00Z', mode: 'automated' }],
            workspaceFor: () => ({ id: 'ws', name: 'acme' }),
        });
        let changed: () => void = () => {}, ended = 0;
        const stop = wireIssueWatchPush({ delivery: queue, host: hostOf(a, (l) => { changed = l; }, () => ended), wake: () => false });
        return {
            stop, waits: () => queue.waits(a.id),
            lands: (title: string) => { queue.onEvents('proj', [{ kind: 'pr.new', item: { key: title, kind: 'pr', number: 2, repo: 'acme/app', title, url: 'https://github.com/acme/app/pull/2', updatedAt: null, severity: null } }]); },
            turnOver: (how: () => void) => { ended += 1; how(); changed(); },
        };
    }
    const stopBy = (a: ReturnType<typeof open>, code: string) => () => { if (code === 'refusal') a.end('refusal'); else a.policy(code); };
    const both = ['cyberPolicy', 'refusal'] as const;

    it.each(both)('%s: the notice that began the turn is not put to the provider again; the next one goes', (code) => {
        const a = open(), w = watch(a);
        w.lands('the stopped one');
        expect(a.prompts, 'CONTROL: it was told').toHaveLength(1);
        w.turnOver(stopBy(a, code));
        expect([a.prompts.length, w.waits()]).toEqual([1, false]);
        w.lands('a later one');
        expect(a.prompts).toHaveLength(2);
        expect(a.prompts[1]).toContain('a later one');
        expect(a.prompts[1]).not.toContain('the stopped one');
        w.stop();
    });

    it.each(both)('%s: nor one that was held until the turn before it was over', (code) => {
        const a = open({ oneAtATime: true }), w = watch(a);
        a.session.prompt('first', 'you');
        w.lands('the held one');
        expect(a.prompts).toHaveLength(1);
        w.turnOver(() => { a.end(); });
        expect(a.prompts, 'CONTROL: it has its own turn').toHaveLength(2);
        w.turnOver(stopBy(a, code));
        expect([a.prompts.length, w.waits()]).toEqual([2, false]);
        w.stop();
    });

    it.each([[true, 'cyberPolicy'], [false, 'cyberPolicy'], [true, 'refusal'], [false, 'refusal']] as const)('one that came while another turn ran, and that turn was stopped: it is told again (a provider that takes one at a time: %s; %s)', (oneAtATime, code) => {
        const a = open({ oneAtATime }), w = watch(a);
        a.session.prompt('first', 'you');
        w.lands('came meanwhile');
        const before = a.prompts.length;
        w.turnOver(stopBy(a, code));
        expect(a.prompts).toHaveLength(before + 1);
        expect(a.prompts.at(-1)).toContain('came meanwhile');
        w.stop();
    });

    it('a fault refused nothing: the notice is told again once the person brings the agent on', () => {
        const a = open(), w = watch(a);
        w.lands('broke off');
        w.turnOver(stopBy(a, 'responseStreamDisconnected'));
        expect([a.prompts.length, w.waits()]).toEqual([1, true]);
        a.session.prompt('go on', 'you');
        w.turnOver(() => { a.end(); });
        expect(a.prompts.at(-1)).toContain('broke off');
        w.stop();
    });
});

describe('a fresh conversation', () => {
    it('hands over what the agent was doing, without the turns that were stopped, and says so', () => {
        const at = 1;
        const rows = [
            { at, event: { kind: 'turn', n: 1, by: 'you' } }, { at, event: { kind: 'message', speaker: 'you', text: 'build the page' } }, { at, event: { kind: 'message', speaker: 'agent', text: 'half of it is done' } },
            { at, event: { kind: 'turn', n: 2, by: 'you' } }, { at, event: { kind: 'message', speaker: 'you', text: 'the stopped words' } },
        ] as unknown as Parameters<typeof buildCarryOver>[0]['rows'];
        const carried = buildCarryOver({ from: 'Genie\'s record', to: 'codex', agentName: 'a', rows, plan: [{ content: 'the page', status: 'in_progress' }], since: null, stopped: [2] })!;
        expect(carried.text).toContain('half of it is done');
        expect(carried.text).toContain('the page');
        expect(carried.text).not.toContain('the stopped words');
        expect(carried.text).toMatch(/1 turn that your provider stopped is left out/);
        expect(carried.text).not.toMatch(/could not be opened/);
    });
});

describe('what people and agents are told', () => {
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'codex', name: 'a' });
    const live = (next: 'goes-on' | 'waits'): LiveSession => ({
        running: true, turnState: 'failed', startedAt: 1, pendingApproval: null, plan: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null,
        failure: { reason: 'cyberPolicy', fixes: next === 'waits' ? ['Start a fresh conversation'] : [] },
        providerStop: { code: 'cyberPolicy', words: 'What it means.', count: next === 'waits' ? 2 : 1, next },
    }) as unknown as LiveSession;

    it('the Dashboard: stopped once is no fault to act on; stopped twice waits for you, with the one button', () => {
        const once = agentRowFor(record, live('goes-on'), () => 2);
        expect(once.state).not.toBe('broken');
        expect(statusOf(once)).toMatchObject({ word: 'Stopped by its provider', detail: 'goes on with the next message', tone: 'warn' });
        const two = agentRowFor(record, live('waits'), () => 2);
        expect(two.state).toBe('broken');
        expect(statusOf(two)).toMatchObject({ word: 'Waits for you', tone: 'bad' });
        expect(targetOf(two)).toEqual({ kind: 'fixes', fixes: ['Start a fresh conversation'] });
        expect(fixRoute(record.id, 'Start a fresh conversation')).toEqual({ kind: 'fresh', agentId: record.id });
    });

    it('never a provider\'s code, and never Broken: the bar of the chat and of its page say what comes of it', () => {
        const said = (next: 'goes-on' | 'waits') => [chatContext({ agent: { fidelity: 'declared' }, session: live(next), rows: [] } as unknown as Parameters<typeof chatContext>[0]).text, statePill(live(next), () => 2).word];
        expect(said('goes-on')).toEqual(['Stopped by its provider · goes on with the next message', 'Stopped by its provider · goes on with the next message']);
        expect(said('waits')).toEqual(['Waits for you · stopped twice by its provider', 'Waits for you · stopped twice by its provider']);
        // The calm bar has the state alone; the line under it has the whole.
        const few = (next: 'goes-on' | 'waits') => [chatContext({ agent: { fidelity: 'declared' }, session: live(next), rows: [] } as unknown as Parameters<typeof chatContext>[0]).short, statePill(live(next), () => 2).short];
        expect([few('goes-on'), few('waits')]).toEqual([['Stopped by its provider', 'Stopped by its provider'], ['Waits for you', 'Waits for you']]);
    });

    it('one that waits is counted under "Needs you", once, and is shown there; one that goes on is not', () => {
        const once = agentRowFor(record, live('goes-on'), () => 2), two = agentRowFor(record, live('waits'), () => 2);
        expect([needsYouChipCount([], [once]), needsYouChipCount([], [two])]).toEqual([0, 1]);
        expect(needsYouRows([once], [])).toEqual([]);
        expect(needsYouRows([two], []).map((r) => r.id)).toEqual([record.id]);
        const asks: DeckItem = { id: 'q_1', source: 'agent-question', agentId: record.id, agentName: 'atlas', workspaceId: 'w', workspaceName: 'w', title: 'Which one?', blocking: true, priority: 'high', at: 1, answer: { kind: 'form', fields: 1 }, forwardedFrom: null };
        expect([needsYouChipCount([asks], []), needsYouChipCount([asks], [two])], 'its own question is not a second one').toEqual([1, 1]);
    });

    it('the one notice: it needs the person, and why', () => {
        const at = (next: 'goes-on' | 'waits') => ({ deckItems: [], agents: alertAgents([agentRowFor(record, live(next), () => 2)]) });
        const told = alertsBetween(at('goes-on'), at('waits'));
        expect(told).toHaveLength(1);
        expect(toastFor(told[0]!).body).toBe('Needs you: its provider stopped it twice in a row');
        expect(alertsBetween(at('waits'), at('waits'))).toEqual([]);
    });

    it('the chat: what happened, what comes next, and the button only where it waits', () => {
        const detail = (next: 'goes-on' | 'waits') => ({ agent: { fidelity: 'declared' }, session: live(next), rows: [] }) as unknown as Parameters<typeof chatContext>[0];
        const once = chatContext(detail('goes-on'));
        expect(once).toMatchObject({ tone: 'warn', stop: { next: 'goes-on' } });
        const first = renderToStaticMarkup(<FailureLine context={once} onFresh={() => {}} />);
        expect(first).toContain('goes on with the next message');
        expect(first).not.toContain('Start a fresh conversation');
        const second = renderToStaticMarkup(<FailureLine context={chatContext(detail('waits'))} onFresh={() => {}} />);
        expect(second).toContain('waits for you');
        expect(second).toContain('Start a fresh conversation');
        expect(renderToStaticMarkup(<FailureLine context={chatContext(detail('waits'))} />), 'where nobody may press').not.toContain('<button');
    });

    it('after a restart, and not started yet: whoever writes to it is told, and it is counted and shown as one that waits; not one the person stopped', () => {
        const kept = { ...record, providerStop: { code: 'cyberPolicy', count: 2, inRow: 2, at: 1, waits: true as const, mail: [], turns: [1, 2] } };
        expect(pausedAgentReply(inboxSessionOf(kept, null))).toMatch(/stopped by its provider twice in a row, and it waits for the person/);
        expect(pausedAgentReply(inboxSessionOf(record, null)), 'CONTROL').toBeNull();
        expect(pausedAgentReply(inboxSessionOf(kept, { ...live('goes-on') })), 'the run that is up says it itself').toBeNull();
        const row = agentRowFor(kept, null, () => 2);
        expect([row.state, row.afterStop, needsYouChipCount([], [row])]).toEqual(['stopped', 'waits', 1]);
        expect(statusOf(row)).toMatchObject({ word: 'Waits for you', detail: 'stopped twice by its provider' });
        expect([afterStopOf(kept, null, false), afterStopOf(kept, null, true), afterStopOf(record, null, false)]).toEqual(['waits', undefined, undefined]);
        expect(statusOf({ ...row, afterStop: undefined, stoppedByYou: true }).word).toBe('Stopped by you');
    });

    it('how often in all is said as that, beside "twice in a row"', () => {
        const four = { ...live('waits'), providerStop: { code: 'cyberPolicy', words: 'What it means.', count: 4, next: 'waits' } };
        expect(renderToStaticMarkup(<FailureLine context={chatContext({ agent: { fidelity: 'declared' }, session: four, rows: [] } as unknown as Parameters<typeof chatContext>[0])} />)).toContain('4 times this session');
    });

    it('whoever waits for it hears that its turn was stopped and what comes next', () => {
        expect(WHY_OVER_WORDS['provider-stopped']('b')).toMatch(/stopped by its provider.*goes on with the next message/);
        expect(WHY_OVER_WORDS['provider-waits']('b')).toMatch(/stopped by its provider twice.*waits for the person/);
    });

    it('an automated agent with an open plan is nudged after the first stop, without naming the step that may have been it', () => {
        const state = { mode: 'automated', lastTurnEnd: 'failed', plan: { step: 1, of: 3, doing: 'the step' }, promptable: true, waitingOnPerson: false } as KeepGoingState;
        expect(skipReason(state, 'provider-stopped')).toBe('failed');
        expect(skipReason({ ...state, goesOn: true }, 'provider-stopped')).toBeNull();
        const words = keepGoingPrompt(state.plan!, undefined, true);
        expect(words).not.toContain('the step"');
        expect(words).toMatch(/leave out what was stopped/);
    });
});
