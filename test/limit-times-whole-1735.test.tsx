// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { activityFeed } from '../src/core/activity-feed.js';
import { accountsView } from '../src/core/accounts-view.js';
import { accountSwitchNote } from '../src/core/account-switch.js';
import { activeOutView, asNotice, type ActiveOut } from '../src/core/active-out.js';
import { chatMessages } from '../src/core/chat-view.js';
import { readersDay, shortDateTime, timeOrDate } from '../src/core/clock-words.js';
import { rateLimitNotice, type Headroom } from '../src/core/headroom.js';
import { limitAction, limitAlertWords, limitNoticeDeckItem, LimitNoticeBook, limitToast } from '../src/core/limit-alerts.js';
import { refusedWords } from '../src/core/mcp-wait.js';
import { findRows, ledgerRow, LedgerRowCache, type TimedEvent } from '../src/core/stream-view.js';
import { firstLineOf, readTimed, timedText } from '../src/core/timed-text.js';
import { workspaceDashboard } from '../src/core/workspace-dashboard.js';
import { FlowStore, RUN_LOG_LIMIT } from '../src/main/flow-store.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { FlowRunOverlay } from '../src/renderer/components/FlowEditorWindow.js';
import { Stream } from '../src/renderer/components/Stream.js';
import { drawDeck } from './helpers/deck-on-dashboard.js';
import { here, zoneBack } from './helpers/time-zone.js';

/**
 * A TIME IS THE READER'S, WHOLE AND UNBROKEN (Tynn #1735). The host words a notice in its own zone and may be on another machine; the times
 * in it travel as instants, each with its place in the text, and the window words them. The text alone still reads as the host wrote it.
 */
afterEach(() => { vi.useRealTimers(); zoneBack(); });

const at = (iso: string) => Date.parse(iso);
const NB = '\u00a0';
const nb = (s: string) => s.replace(/ /g, NB);
/** On the wire and on disk it is JSON. */
const sent = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const tokyo = () => here('Asia/Tokyo', 21), losAngeles = () => here('America/Los_Angeles', 4), london = () => here('Europe/London', 12);

describe('a date never breaks inside', () => {
    it('today and on another day; the words for agents keep plain spaces', () => {
        london();
        const now = at('2026-12-31T10:00:00Z');
        expect(timeOrDate(at('2027-01-03T16:02:00Z'), now)).toBe(nb('Sun, Jan 3, 4:02 PM'));
        expect(timeOrDate(at('2026-12-31T16:02:00Z'), now)).toBe(nb('4:02 PM'));
        const room: Headroom = { plan: null, window: '7d', leftPct: 40, resetsAtMs: at('2027-01-03T16:02:00Z'), over: false, windows: [{ window: '7d', usedPct: 60, leftPct: 40, resetsAtMs: at('2027-01-03T16:02:00Z'), over: false }] };
        expect(accountSwitchNote('Lab', room, now)).toContain(', resets Sun, Jan 3, 4:02 PM. ');
        expect(accountSwitchNote('Lab', room, now)).not.toContain(NB);
    });
});

describe('the host words it, the window reads it', () => {
    // 11:30 PM of 31 December in London is the next year in Tokyo and still the afternoon in Los Angeles.
    const MOMENT = at('2026-12-31T23:30:00Z');
    const made = () => { london(); return sent(timedText('Out until ', { at: MOMENT }, '; then ', { at: at('2027-01-01T00:30:00Z') }, '.')); };

    it('the text alone has the full dates of the host', () => {
        expect(made().text).toBe('Out until Thu, Dec 31, 11:30 PM; then Fri, Jan 1, 12:30 AM.');
    });
    it('over midnight and New Year each reader sees their own time, and the day where it is not their today', () => {
        const { text, times } = made(), now = at('2026-12-31T23:00:00Z');
        expect(readTimed(text, times, now), 'the host’s own zone').toBe(`Out until ${nb('11:30 PM')}; then ${nb('Fri, Jan 1, 12:30 AM')}.`);
        tokyo();
        expect(readTimed(text, times, now)).toBe(`Out until ${nb('8:30 AM')}; then ${nb('9:30 AM')}.`);
        expect(readTimed(text, times, at('2026-12-31T14:00:00Z')), 'still 31 December there').toBe(`Out until ${nb('Fri, Jan 1, 8:30 AM')}; then ${nb('Fri, Jan 1, 9:30 AM')}.`);
        losAngeles();
        expect(readTimed(text, times, now)).toBe(`Out until ${nb('3:30 PM')}; then ${nb('4:30 PM')}.`);
        expect(readTimed(text, times, at('2027-01-02T12:00:00Z')), 'read two days later').toBe(`Out until ${nb('Thu, Dec 31, 3:30 PM')}; then ${nb('Thu, Dec 31, 4:30 PM')}.`);
    });
    it('the place decides, never the words: the same date in a name stays', () => {
        london();
        const label = 'Thu, Dec 31, 11:30 PM';
        const t = timedText(`${label} is out until `, { at: MOMENT }, '.');
        tokyo();
        expect(readTimed(t.text, t.times, MOMENT)).toBe(`${label} is out until ${nb('8:30 AM')}.`);
    });
    it('a text inside a text keeps its places', () => {
        london();
        const inner = timedText('back ', { at: MOMENT }), outer = timedText('A: ', inner, '. B: ', inner, '.');
        tokyo();
        expect(readTimed(outer.text, outer.times, MOMENT)).toBe(`A: back ${nb('8:30 AM')}. B: back ${nb('8:30 AM')}.`);
    });
    it('no times, or times that do not fit the text: the text as it is', () => {
        const text = 'Resets 4:00 PM.';
        const bad: unknown[] = [undefined, null, 'x', [], [null], [{ from: 7, to: 99, at: 1 }], [{ from: 7, to: 7, at: 1 }], [{ from: -1, to: 3, at: 1 }], [{ from: 1.5, to: 3, at: 1 }], [{ from: 7, to: 14, at: null }], [{ from: 7, to: 14, at: 9e18 }],
            [{ from: 7, to: 14, at: 1 }, { from: 8, to: 15, at: 1 }]];
        for (const times of bad) expect(readTimed(text, times, MOMENT)).toBe(text);
        london();
        expect(readTimed(text, [{ from: 7, to: 14, at: MOMENT }], MOMENT), 'CONTROL: one that fits').toBe(`Resets ${nb('11:30 PM')}.`);
    });
});

describe('each of the limit’s words', () => {
    const MOMENT = at('2027-01-01T04:10:00Z'), NOW = at('2026-12-31T23:00:00Z');
    const HOST = 'Fri, Jan 1, 4:10 AM', TOKYO = nb('1:10 PM'), LA = nb('8:10 PM');
    const row = (event: object) => ledgerRow({ id: 'n', at: NOW, event: { kind: 'notice', level: 'warning', ...event } } as never);

    it('the active account is out, in its line and as a notice in the stream', () => {
        london();
        const named = { id: 'a', label: 'Harbour' }, out: ActiveOut = { kind: 'no-room', active: named, resetsAtMs: MOMENT, first: { id: 'b', label: 'Lab', resetsAtMs: MOMENT - 60_000 } } as never;
        const view = sent(activeOutView(out)!);
        expect(view.words).toContain(`Harbour is out until ${HOST}. What you send waits and goes then. Lab’s limit resets first, Fri, Jan 1, 4:09 AM.`);
        losAngeles();
        expect(readTimed(view.words, view.times, NOW)).toContain(`Harbour is out until ${LA}. What you send waits and goes then. Lab’s limit resets first, ${nb('8:09 PM')}.`);
        vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const drawn = row({ message: view.words, times: view.times, whole: true });
        expect([drawn.main.includes(`out until ${LA}`), drawn.clamp, drawn.expandable]).toEqual([true, false, false]);
    });
    it('the warning near the limit: the agent and the record get plain words, the stream the reader’s', () => {
        london();
        const low: Headroom = { plan: null, window: '5h', leftPct: 4, resetsAtMs: MOMENT, over: false, windows: [{ window: '5h', usedPct: 96, leftPct: 4, resetsAtMs: MOMENT, over: false }] };
        const warning = sent(rateLimitNotice(low, NOW, { nobody: true, firstResetAtMs: MOMENT })!);
        expect(warning.text).toContain(`the first limit resets ${HOST}. Reduce`);
        tokyo();
        vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        expect(row({ message: warning.text, times: warning.times, whole: true }).main).toContain(`the first limit resets ${TOKYO}. Reduce`);
    });
    it('an alert that fired, kept on disk and drawn as a card', () => {
        london();
        const words = limitAlertWords({ alert: { thresholdPct: 90 }, usedPct: 95, window: '7d', resetsAtMs: MOMENT } as never);
        expect(words.body).toBe(`Passed your 90% alert. Resets ${HOST}.`);
        let disk: unknown = [];
        const signal = { kind: 'limit-alert', id: 'genie:limit-alert:al:acct:7d:1', at: NOW, expiresAtMs: MOMENT, alertId: 'al', sound: 'x', provider: 'claude', ...words } as const;
        const book = new LimitNoticeBook(() => disk, (n) => { disk = sent(n); });
        book.record(signal); book.close();
        const again = new LimitNoticeBook(() => disk, () => {}), [item] = sent(again.items(NOW)); again.close();
        const draw = (i: typeof item) => drawDeck({ items: [i!], signals: { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false }, answering: null, onAnswer: () => {}, onOpenItem: () => {}, now: NOW, initiallyExpanded: [i!.id] });
        tokyo();
        vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        expect(draw(item)).toContain(`Passed your 90% alert. Resets ${TOKYO}.`);
        const { bodyTimes: _none, ...older } = { ...words, id: signal.id, at: NOW, expiresAtMs: MOMENT };
        expect(draw(limitNoticeDeckItem(older)), 'one kept from before, or of an older host').toContain(`Resets ${HOST}.`);
    });
    it('a stored line without its times stays as it is; a long other notice is cut and opens, as before', () => {
        tokyo();
        const old = row({ message: `Held: the Claude login is at its rate limit. Genie resumes this agent at ${HOST} (resumes in 5h 10m); Resume now starts it at once.` });
        expect([old.main.includes(HOST), old.clamp, old.expandable]).toEqual([true, true, true]);
    });
    it('an older window reads the text of a newer host: a text, with the host’s full date', () => {
        london();
        const { text } = timedText('Resets ', { at: MOMENT }, '.');
        expect([typeof text, text]).toEqual(['string', `Resets ${shortDateTime(MOMENT)}.`]);
    });
});

describe('what the window is given, and where it says it', () => {
    const MOMENT = at('2027-01-01T04:10:00Z'), NOW = at('2026-12-31T23:00:00Z');
    const HOST = 'Fri, Jan 1, 4:10 AM', TOKYO = nb('1:10 PM');
    const line = (event: object, id = 'n'): TimedEvent => ({ id, at: NOW, event: { kind: 'notice', level: 'warning', ...event } }) as never;
    const out = { kind: 'no-room', active: { id: 'a', label: 'Harbour' }, resetsAtMs: MOMENT, first: null } as unknown as ActiveOut;
    const readHere = () => { tokyo(); vi.useFakeTimers({ toFake: ['Date'], now: NOW }); };

    describe('a lane on the workspace Dashboard', () => {
        const row = { id: 'a', name: 'atlas', provider: 'claude', workspaceId: 'w', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null } as never;
        const lane = (feed: unknown) => workspaceDashboard({ rows: [row], workspaceId: 'w', deckItems: [], feeds: { a: feed as never }, now: NOW }).lanes[0]!.feed.map((i) => i.text);
        const made = (rows: TimedEvent[]) => { london(); return sent(activityFeed({ agentId: 'a', rows, session: null, now: NOW })); };
        it('the host sends the full date and the instant; the lane says the reader’s', () => {
            const view = sent(activeOutView(out)!), feed = made([line({ message: view.words, ...asNotice(view) })]);
            expect(feed.items[0]!.text, 'an older window reads this').toContain(`Harbour is out until ${HOST}.`);
            expect(lane(feed)[0], 'CONTROL: on the host’s own clock').toContain(`Harbour is out until ${nb('Fri, Jan 1, 4:10 AM')}.`);
            tokyo();
            expect(lane(feed)[0]).toContain(`Harbour is out until ${TOKYO}.`);
        });
        it('a usage line too', () => {
            const feed = made([line({ message: 'raw', headroom: { plan: null, window: '5h', leftPct: 4, resetsAtMs: MOMENT, over: false, windows: [] } })]);
            expect(feed.items[0]!.text).toBe(`4% of 5h window left · resets ${HOST}`);
            tokyo();
            expect(lane(feed)).toEqual([`4% of 5h window left · resets ${TOKYO}`]);
        });
        it('an older host sends no instants: its words', () => {
            const feed = made([line({ message: `Out until ${HOST}.` })]);
            tokyo();
            expect(lane(feed)).toEqual([`Out until ${HOST}.`]);
        });
        it('the first line, cut, keeps its places', () => {
            london();
            const t = timedText('\n  first ', { at: MOMENT }, ` ${'x'.repeat(300)}\nsecond `, { at: MOMENT });
            const first = firstLineOf(t, 200);
            expect([first.text.length, first.times.length, first.text.slice(first.times[0]!.from, first.times[0]!.to)]).toEqual([200, 1, HOST]);
            const late = firstLineOf(timedText('y'.repeat(190), ' ', { at: MOMENT }, ' more'), 200);
            expect(late.text.endsWith(HOST), 'a time at the cut is whole').toBe(true);
            expect(late.times).toHaveLength(1);
        });
    });

    it('the system’s notice of an alert, from the host to the window', () => {
        london();
        const words = limitAlertWords({ alert: { thresholdPct: 90 }, usedPct: 95, window: '7d', resetsAtMs: MOMENT } as never);
        const action = sent(limitAction({ ...words, sound: 'alert-vega' })!);
        expect(action).toMatchObject({ kind: 'limit-alert', sound: 'alert-vega', body: `Passed your 90% alert. Resets ${HOST}.` });
        tokyo();
        expect(limitToast(action, NOW)).toEqual({ title: words.title, body: `Passed your 90% alert. Resets ${TOKYO}.`, osOnly: true });
        expect(limitToast({ title: 't', body: words.body }, NOW).body, 'of an older host').toBe(words.body);
        expect(limitAction({ title: 'x' })).toBeNull();
    });

    it('the line at the Accounts chip, and the line in the chat', () => {
        london();
        const { words, times } = sent(activeOutView(out)!);
        const thread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: null, messages: [], activeOut: { words, times } } as never;
        const a = `account_${'a'.repeat(32)}`, view = { ...accountsView([{ id: a, provider: 'claude', label: 'Harbour', identity: { email: null, plan: null }, configDir: '/g/a', method: 'subscription' as const }], [], { claude: a }, {})[0]!, activeOut: { words, times, switchTo: { id: `account_${'c'.repeat(32)}`, label: 'Account 3' } } } as never;
        readHere();
        const chat = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onSwitchAccount={() => {}} />);
        expect(chat).toContain(`Harbour is out until ${TOKYO}.`);
        expect(chat).not.toContain(HOST);
        const box = document.createElement('div'); document.body.append(box);
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const root = createRoot(box);
        act(() => { root.render(<AccountsChip view={view} offer={null} now={NOW} onSwitch={() => {}} onAccountsAct={async () => ({ ok: true })} />); });
        // A no-break space reads back from a page as its name.
        const drawn = document.body.innerHTML.replaceAll('&nbsp;', String.fromCharCode(160));
        expect(drawn).toContain(`Harbour is out until ${TOKYO}.`);
        expect(drawn).not.toContain(HOST);
        act(() => root.unmount()); box.remove();
    });

    it('tools that are not there yet: the chat and the stream', () => {
        london();
        const words = sent(refusedWords('tynn', MOMENT - 20_000, false));
        expect(words.text).toBe(`The tools of tynn are not there yet: too many requests. Genie connects again at ${HOST}.`);
        const event = line({ message: words.text, times: words.times, whole: true, chat: true, tools: { state: 'missing', names: ['tynn'] } });
        const [message] = chatMessages({ agent: { id: 'a1', name: 'atlas' }, ledger: [event], rows: [event], session: null } as never);
        expect(message).toMatchObject({ who: 'system', text: words.text, times: words.times });
        const thread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: null, messages: [message] } as never;
        readHere();
        expect(renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} />)).toContain(`Genie connects again at ${TOKYO}.`);
        expect(ledgerRow(event).main).toContain(`Genie connects again at ${TOKYO}.`);
    });

    it('a flow’s log: the line has the instant, the window the reader’s time', () => {
        const iso = new Date(MOMENT).toISOString(), said = timedText('paused: atlas is at its provider limit', '; it resumes at ', { at: MOMENT, as: iso });
        expect(said.text).toBe(`paused: atlas is at its provider limit; it resumes at ${iso}`);
        const run = { at: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString(), trigger: 'manual', outcome: 'ran', nodes: {}, log: ['first', said.text], logTimes: [[], said.times] } as never;
        const flow = { id: 'f', name: 'nightly', workspaceId: 'w', document: { version: 1, graph: { nodes: [], edges: [] } }, runs: [run] } as never;
        readHere();
        const html = renderToStaticMarkup(<FlowRunOverlay flow={flow} run={run} Viewer={(() => null) as never} />);
        expect(html).toContain(`first\npaused: atlas is at its provider limit; it resumes at ${TOKYO}`);
        expect(html).not.toContain(iso);
    });

    it('Find finds a time as it is typed', () => {
        london();
        const t = timedText('Harbour is out until ', { at: at('2027-01-08T04:06:00Z') }, '.'), rows = [line({ message: t.text, times: t.times, whole: true }), line({ message: 'Other' }, 'o')];
        for (const typed of ['Jan 8', '4:06 AM', `Jan${NB}8`, 'until fri']) expect(findRows(rows, typed).map((r) => r.id), typed).toEqual(['n']);
        expect(findRows(rows, 'Jan 9')).toEqual([]);
    });

    it('Genie’s own words after it are never folded: who can be signed in to, and what becomes of what was sent', () => {
        london();
        const view = sent(activeOutView({ kind: 'no-room', active: { id: 'a', label: 'Harbour' }, resetsAtMs: MOMENT, signedOut: { id: 'b', label: 'The account of the lab. Second floor' } } as never)!);
        tokyo(); vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const drawn = ledgerRow(line({ message: view.words, ...asNotice(view) }));
        expect([drawn.main, drawn.clamp, drawn.expandable]).toEqual([`No signed-in Claude account has room: Harbour is out until ${TOKYO}. The account of the lab. Second floor has room but is not signed in. What you send waits and goes then.`, false, false]);
    });

    it('a short reason of another program stands with them', () => {
        london();
        const view = sent(activeOutView({ kind: 'failed', active: { id: 'a', label: 'Harbour' }, resetsAtMs: MOMENT, other: { id: 'b', label: 'Lab', leftPct: 40 }, reason: 'it is signed out' } as never)!);
        tokyo(); vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const drawn = ledgerRow(line({ message: view.words, ...asNotice(view) }));
        expect([drawn.main, drawn.expandable]).toEqual([`Harbour is out until ${TOKYO}. Genie could not switch to Lab: it is signed out`, false]);
    });

    it('a flow’s log keeps each time beside its own line, over the cut to its last lines and a restart', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'limit-times-'));
        try {
            const store = await FlowStore.open(dir), flow = await store.create({ workspaceId: 'w', name: 'nightly', document: { version: 1, graph: { nodes: [], edges: [] } } as never, by: { kind: 'user', label: 'you' } as never, armed: false });
            const said = timedText('it resumes at ', { at: MOMENT }), lines = Array.from({ length: RUN_LOG_LIMIT + 3 }, (_, i) => `line ${i}`);
            await store.recordRun(flow.id, { trigger: 'manual', outcome: 'ran', startedAt: NOW, log: [...lines, said.text, 'last'], logTimes: [...lines.map(() => []), said.times, []] });
            const run = (await FlowStore.open(dir)).get(flow.id)!.runs.at(-1)!, n = run.log!.indexOf(said.text);
            expect([run.log!.length, run.logTimes!.length, n]).toEqual([RUN_LOG_LIMIT, RUN_LOG_LIMIT, RUN_LOG_LIMIT - 2]);
            expect(run.logTimes!.map((t) => t.length)).toEqual(run.log!.map((_, i) => (i === n ? 1 : 0)));
            expect(run.logTimes![n]).toEqual(said.times);
        } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
    });

    it('another program’s words after it open on a click, and are found', () => {
        london();
        const view = sent(activeOutView({ kind: 'failed', active: { id: 'a', label: 'Harbour' }, resetsAtMs: MOMENT, other: { id: 'b', label: 'Lab', leftPct: 40 }, reason: `the server said ${'no '.repeat(60)}end` } as never)!);
        const event = line({ message: view.words, ...asNotice(view) });
        tokyo(); vi.useFakeTimers({ toFake: ['Date'], now: NOW });
        const drawn = ledgerRow(event);
        expect([drawn.main, drawn.clamp, drawn.expandable]).toEqual([`Harbour is out until ${TOKYO}. Genie could not switch to Lab: …`, false, true]);
        expect(drawn.full).toContain(`until ${TOKYO}. Genie could not switch to Lab: the server said no`);
        expect(findRows([event], 'could not switch')).toHaveLength(1);
        const foreign = ledgerRow(line({ message: `Queued input was not delivered: ${'x'.repeat(200)}` }));
        expect([foreign.clamp, foreign.expandable]).toEqual([true, true]);
    });

    describe('a window that stays open', () => {
        it('over midnight the day is said from then on; within the day a row stays the same object', () => {
            london();
            const four = at('2026-12-31T16:00:00Z'), t = timedText('Out until ', { at: four }, '.'), event = line({ message: t.text, times: t.times, whole: true }), cache = new LedgerRowCache();
            vi.useFakeTimers({ toFake: ['Date'], now: at('2026-12-31T12:00:00Z') });
            const first = cache.row(event, { day: readersDay() });
            expect(first.main).toBe(`Out until ${nb('4:00 PM')}.`);
            vi.setSystemTime(at('2026-12-31T23:59:00Z'));
            expect(cache.row(event, { day: readersDay() })).toBe(first);
            vi.setSystemTime(at('2027-01-01T00:01:00Z'));
            expect(cache.row(event, { day: readersDay() }).main).toBe(`Out until ${nb('Thu, Dec 31, 4:00 PM')}.`);
        });
        it('the stream does it by itself, and its own times follow the computer’s zone', async () => {
            london();
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            vi.useFakeTimers({ now: at('2026-12-31T23:58:30Z') });
            const four = at('2026-12-31T16:00:00Z'), t = timedText('Out until ', { at: four }, '.');
            const rows = [{ ...line({ message: t.text, times: t.times, whole: true }), at: at('2026-12-31T12:07:08Z') }];
            const box = document.createElement('div'); document.body.append(box);
            const root = createRoot(box), said = () => (box.textContent ?? '').replace(/\u00a0/g, ' ');
            act(() => { root.render(<Stream rows={rows} lanes={null} at={null} selectedId={null} onSelect={() => {}} agentName="atlas" />); });
            await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
            expect(said()).toContain('Out until 4:00 PM.');
            expect(said()).toMatch(/12:07:08/);
            await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
            expect(said()).toContain('Out until Thu, Dec 31, 4:00 PM.');
            tokyo();
            await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
            expect(said()).toContain('Out until 1:00 AM.');
            expect(said()).toMatch(/21:07:08/);
            act(() => root.unmount()); box.remove();
        });
    });
});
