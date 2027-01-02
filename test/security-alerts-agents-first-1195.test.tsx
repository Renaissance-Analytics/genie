// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { activityNeeds, activityTabCounts, activityView } from '../src/core/activity.js';
import { alertsBetween } from '../src/core/alert-diff.js';
import { needsYouCount, noticeClass, type DeckItem } from '../src/core/deck.js';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { SECURITY_FRAMING, type IssueWatchSummary, type IwEvent } from '../src/core/issue-watch.js';
import { NEEDS_PERSON, SECURITY_GROUP_DECK_ID, SECURITY_HAND_WAIT_MS, SECURITY_NOBODY_MS, SECURITY_OVERDUE_MS, SecurityNoticeBook, securityAbout, securityAlertOf, securityDeckId, type HandEvent, type SecurityAlert } from '../src/core/security-notices.js';
import { addCue, cueOfAction, NO_CUES } from '../src/core/sound-cues.js';
import { ActivityLogStore, ActivityRecorder } from '../src/main/activity-log-host.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { answerDeck } from '../src/main/deck-answer.js';
import { InboxStore } from '../src/main/inbox-store.js';
import type { SocketLike } from '../src/main/issue-watch-client.js';
import { IssueWatchDelivery } from '../src/main/issue-watch-delivery.js';
import { IssueWatchService, type HostTynn, type IssueWatchHostEvent } from '../src/main/issue-watch-host.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { SECURITY_RECHECK_MS, SECURITY_TICK_MS, SecurityAlertsHost } from '../src/main/security-alerts-host.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { openedHere } from '../src/renderer/opened-here.js';
import { cueHandledOf, SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';
import { rmHome } from './helpers/mail.js';

/**
 * SECURITY ALERTS GO TO THE AGENTS; THE PERSON IS ASKED ONLY WHEN ONE NEEDS THEM (Tynn #1195). Until now every open alert was
 * a "Needs you" toast until GitHub closed it (Tynn #1118), a stack of them for alerts the agents had already been given.
 *
 * Who has an alert is a fact of IssueWatch's delivery, so it is tested through the delivery and the service, not only on the
 * book that keeps it. Fixture repo and names only.
 */
const T0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const raw = (n: number, kind = 'dependabot', extra: Record<string, unknown> = {}) => ({ kind, key: `acme/app:${kind}:${n}`, number: n, title: `Unsafe parser ${n}`, url: `https://github.com/acme/app/security/${kind}/${n}`, updatedAt: 't', owner: 'acme', repo: 'app', severity: 'high', ...extra });
const alertOf = (n: number, kind = 'dependabot', at = T0): SecurityAlert => securityAlertOf({ ...raw(n, kind), repo: 'acme/app' } as never, at);
const key = (n: number, kind = 'dependabot') => `acme/app:${kind}:${n}`;
const TYNN = { id: 'a1', name: 'atlas' };
const hand = (n: number, stage: HandEvent['stage'], agent = TYNN): HandEvent => ({ keys: [key(n)], agent, stage });

function clocked(at = T0, disk: { file: unknown } = { file: null }) {
    const clock = { now: at };
    const book = new SecurityNoticeBook({ load: () => disk.file, save: (f) => { disk.file = JSON.parse(JSON.stringify(f)); }, now: () => clock.now });
    return { book, clock, disk };
}
const itemOf = (book: SecurityNoticeBook, n: number, kind = 'dependabot'): DeckItem => book.items().find((i) => i.id === securityDeckId({ key: key(n, kind) }))!;
const toasts = (book: SecurityNoticeBook): DeckItem[] => book.items().filter((i) => isNoticeToast(i, new Set()));
/** The first line the person reads under a toast's title: why they are asked. */
const reason = (item: DeckItem | undefined): string | undefined => item?.why?.split('\n')[0];

describe('an alert an agent has asks nothing of the person', () => {
    for (const kind of ['dependabot', 'code-scanning']) {
        it(`${kind}: no toast, not counted, and its row says what it is, who has it and that it is open`, () => {
            const { book } = clocked();
            book.add([alertOf(1, kind)]);
            book.hand({ ...hand(1, 'has'), keys: [key(1, kind)] });
            const item = itemOf(book, 1, kind);
            expect(toasts(book)).toEqual([]);
            expect(needsYouCount(book.items())).toBe(0);
            expect(noticeClass(item)).toBe('info');
            expect(item.title).toContain('Unsafe parser 1');
            expect(item.why).toContain('High severity · acme/app · acme/app#1');
            expect(item.link).toBe(`https://github.com/acme/app/security/${kind}/1`);
            expect(item.handled).toBe('atlas has it (still open on GitHub)');
            // It cannot be put away: it stays until GitHub closes it.
            expect(item.answer.kind === 'inline' ? item.answer.options.map((o) => o.id) : null).toEqual(['open']);
        });
    }

    it('one on its way to an agent asks nothing either, and says so', () => {
        const { book } = clocked();
        book.add([alertOf(1)]);
        book.hand(hand(1, 'queued'));
        expect(itemOf(book, 1).handled).toBe('Waiting for atlas (still open on GitHub)');
        book.hand(hand(1, 'giving'));
        expect(itemOf(book, 1).handled).toBe('Told atlas (still open on GitHub)');
        expect(toasts(book)).toEqual([]);
    });

    it('its Activity row carries its repo, severity and who has it, is not a warning, and does not need the person', () => {
        const { book } = clocked();
        book.add([alertOf(1)]);
        book.hand(hand(1, 'has'));
        const item = itemOf(book, 1);
        const about = { ref: 'acme/app#1', title: 'Unsafe parser 1', repo: 'acme/app', severity: 'high', url: item.link!, deckId: item.id };
        const cue = cueOfAction({ agentId: null, kind: 'ghsecurity', alerts: [about] }, [], T0, 'c1')!;
        expect(cue.context).toBe('acme/app#1 · High severity');
        const cues = addCue(NO_CUES, cue);
        expect(activityNeeds(cues[0]!, new Map([[item.id, item]]))).toBeNull();
        // CONTROL: the same row while the alert does ask.
        expect(activityNeeds(cues[0]!, new Map([[item.id, { ...item, listed: undefined, notice: 'action' as const }]]))).not.toBeNull();
        const html = renderToStaticMarkup(<SoundCuesContext.Provider value={{ cues, osAgentId: null, handledOf: () => cueHandledOf(item) }}><ActivityTab /></SoundCuesContext.Provider>);
        const chip = html.slice(html.indexOf('data-cue-handled-chip'));
        expect(chip).toContain('atlas has it (still open on GitHub)');
        expect(chip.slice(0, 300)).not.toContain('--warning');
    });

    it('a row about several shows the one that needs the person, not the first', () => {
        const alerts = [1, 2].map((n) => ({ ref: `acme/app#${n}`, title: `Unsafe parser ${n}`, repo: 'acme/app', severity: 'high', url: `https://github.com/acme/app/security/dependabot/${n}`, deckId: `genie:security:${key(n)}` }));
        const cues = addCue(NO_CUES, cueOfAction({ agentId: null, kind: 'ghsecurity', alerts }, [], T0, 'c1')!);
        const said = new Map([[alerts[0]!.deckId, { line: 'atlas has it', closed: false, quiet: true }], [alerts[1]!.deckId, { line: 'atlas needs you: a paid plan', closed: false, quiet: false }]]);
        const html = renderToStaticMarkup(<SoundCuesContext.Provider value={{ cues, osAgentId: null, handledOf: (id) => said.get(id) ?? null }}><ActivityTab /></SoundCuesContext.Provider>);
        expect(html).toContain('atlas needs you: a paid plan');
    });
});

describe('it asks the person only for one of four reasons, and says which in one line', () => {
    it('a leaked secret, whoever has it', () => {
        const { book } = clocked();
        book.add([alertOf(3, 'secret-scanning')]);
        book.hand({ ...hand(3, 'has'), keys: [key(3, 'secret-scanning')] });
        expect(needsYouCount(book.items())).toBe(1);
        expect(reason(toasts(book)[0])).toBe('A secret was leaked. Revoke it where it was issued.');
    });

    it('an agent says it needs the person: its reason is what they read', () => {
        const { book } = clocked();
        book.add([alertOf(1)]);
        book.hand(hand(1, 'has'));
        expect(toasts(book)).toEqual([]);
        expect(book.handled('acme/app#1', { by: 'atlas', verb: NEEDS_PERSON, note: 'the fix needs a paid plan' })).toEqual({ key: key(1) });
        expect(reason(toasts(book)[0])).toBe('atlas needs you: the fix needs a paid plan');
        // Said once: the agent's word is the reason, not a second line under it.
        expect(toasts(book)[0]!.why!.match(/paid plan/g)).toHaveLength(1);
        expect(needsYouCount(book.items())).toBe(1);
        // The agent takes it back: the person is asked no more.
        book.handled('acme/app#1', { by: 'atlas', verb: 'fixed', note: 'a free fix exists' });
        expect(toasts(book)).toEqual([]);
    });

    it('no agent could be handed it: after the minute another workspace may need to hear it', () => {
        const { book, clock } = clocked();
        book.add([alertOf(1)]);
        expect(toasts(book)).toEqual([]);
        clock.now = T0 + SECURITY_NOBODY_MS - 1;
        expect(toasts(book)).toEqual([]);
        clock.now = T0 + SECURITY_NOBODY_MS;
        expect(reason(toasts(book)[0])).toBe('No agent here was asked to fix it.');
        // An agent's word on one it was never given does not quiet it.
        book.handled('acme/app#1', { by: 'atlas', verb: 'handled', note: 'looked at it' });
        expect(toasts(book)).toHaveLength(1);
    });

    it('an agent it waits for has not been given it within the hour', () => {
        const { book, clock } = clocked();
        book.add([alertOf(1)]);
        book.hand(hand(1, 'queued'));
        clock.now = T0 + HOUR / 2;
        // Given, refused, queued again: still the one wait.
        book.hand(hand(1, 'giving'));
        book.hand(hand(1, 'queued'));
        clock.now = T0 + SECURITY_HAND_WAIT_MS - 1;
        expect(toasts(book)).toEqual([]);
        clock.now = T0 + SECURITY_HAND_WAIT_MS;
        expect(reason(toasts(book)[0])).toBe('atlas could not be given it yet.');
    });

    it('still open a day after it arrived, whoever has it; the listeners hear it as the day ends', () => {
        const { book, clock } = clocked();
        book.add([alertOf(1)]);
        book.hand(hand(1, 'has'));
        let heard = 0;
        book.onChange(() => { heard += 1; });
        clock.now = T0 + SECURITY_OVERDUE_MS - 1;
        book.tick();
        expect(toasts(book)).toEqual([]);
        expect(heard).toBe(0);
        clock.now = T0 + SECURITY_OVERDUE_MS;
        book.tick();
        expect(heard).toBe(1);
        expect(reason(toasts(book)[0])).toBe('Still open on GitHub.');
        // It has said so in its first line; elsewhere the agent's line still does.
        expect(toasts(book)[0]!.why?.split('\n').at(-1)).toBe('atlas has it');
        expect(toasts(book)[0]!.handled).toBe('atlas has it (still open on GitHub)');
        book.tick();
        expect(heard).toBe(1);
    });

    it('CONTROL: where the first line does not say that it is still open, the last one does', () => {
        const { book } = clocked();
        book.add([{ ...alertOf(1), kind: 'secret-scanning' }]);
        book.hand(hand(1, 'has'));
        expect(reason(toasts(book)[0])).toBe('A secret was leaked. Revoke it where it was issued.');
        expect(toasts(book)[0]!.why?.split('\n').at(-1)).toBe('atlas has it (still open on GitHub)');
    });

    it('closed on GitHub it asks nothing, a secret too; it leaves the list a week after it arrived', () => {
        const { book, clock } = clocked();
        book.add([alertOf(3, 'secret-scanning')]);
        book.githubSays(securityDeckId({ key: key(3, 'secret-scanning') }), { state: 'closed', reason: 'resolved: revoked' });
        expect(toasts(book)).toEqual([]);
        expect(needsYouCount(book.items())).toBe(0);
        expect(book.items()).toHaveLength(1);
        clock.now = T0 + 7 * 24 * HOUR;
        book.tick();
        expect(book.items()).toEqual([]);
    });
});

describe('several asking are one notice with a list', () => {
    const three = () => {
        const made = clocked();
        made.book.add([alertOf(1), alertOf(2), alertOf(3, 'secret-scanning'), alertOf(4)]);
        for (const n of [1, 2, 4]) made.book.hand(hand(n, 'has'));
        made.book.handled('acme/app#1', { by: 'atlas', verb: NEEDS_PERSON, note: 'the fix needs a paid plan' });
        made.book.handled('acme/app#2', { by: 'atlas', verb: NEEDS_PERSON, note: 'only an owner can merge it' });
        return made;
    };

    it('one toast, counted once, each alert in it with its page and why; the one an agent has is not in it', () => {
        const { book } = three();
        const shown = toasts(book);
        expect(shown.map((i) => i.id)).toEqual([SECURITY_GROUP_DECK_ID]);
        expect(needsYouCount(book.items())).toBe(1);
        expect(shown[0]!.title).toBe('3 security alerts need you');
        expect(shown[0]!.lines).toEqual([
            { label: 'Unsafe parser 1', text: 'acme/app#1 · High severity · atlas needs you: the fix needs a paid plan', link: 'https://github.com/acme/app/security/dependabot/1' },
            { label: 'Unsafe parser 2', text: 'acme/app#2 · High severity · atlas needs you: only an owner can merge it', link: 'https://github.com/acme/app/security/dependabot/2' },
            { label: 'Unsafe parser 3', text: 'acme/app#3 · High severity · A secret was leaked. Revoke it where it was issued.', link: 'https://github.com/acme/app/security/secret-scanning/3' },
        ]);
        // Every alert keeps an item of its own, so its Activity row still finds it.
        expect(book.items()).toHaveLength(5);
        const html = drawNoticeToasts(book.items(), T0);
        expect(html.match(/data-notice-toast="/g)).toHaveLength(1);
        expect(html.match(/data-deck-line=/g)).toHaveLength(3);
        expect(html).toContain('href="https://github.com/acme/app/security/secret-scanning/3"');
    });

    it('Dismiss all puts away the list the person read, and is refused when it changed since', async () => {
        const { book } = three();
        const ports = {
            deckItems: () => book.items(),
            attention: { answer: async () => {}, pending: () => [], lists: { done: async () => true } },
            approvals: { resolve: () => true },
            inbox: { unread: () => [], receive: async () => [] },
            securityNotices: { dismiss: (id: string) => book.dismiss(id) },
        } as unknown as Parameters<typeof answerDeck>[1];
        const read = toasts(book)[0]!.revision;
        const dismissAll = (revision: number | undefined) => answerDeck({ kind: 'deck.answer', item: { id: SECURITY_GROUP_DECK_ID, revision }, optionId: 'dismiss', note: '' } as never, ports);
        book.add([alertOf(5, 'secret-scanning')]);
        await expect(dismissAll(read)).rejects.toThrow(/changed since you opened it/);
        expect(toasts(book)[0]!.title).toBe('4 security alerts need you');
        await dismissAll(toasts(book)[0]!.revision);
        expect(toasts(book)).toEqual([]);
        // The one an agent has was not on the list: it is still here.
        expect(book.items().map((i) => i.id)).toEqual([securityDeckId({ key: key(4) })]);
    });

    it('the Needs-you sound comes when an alert starts asking, not when an agent has it nor when the list shrinks to one', () => {
        const { book } = clocked();
        const snap = () => ({ deckItems: book.items(), agents: [] });
        const start = snap();
        book.add([alertOf(1), alertOf(2)]);
        for (const n of [1, 2]) book.hand(hand(n, 'has'));
        const held = snap();
        const said = (a: ReturnType<typeof snap>, b: ReturnType<typeof snap>) => alertsBetween(a, b).filter((x) => x.kind === 'genieneeds').map((x) => x.deckId);
        expect(said(start, held)).toEqual([]);
        book.handled('acme/app#1', { by: 'atlas', verb: NEEDS_PERSON, note: 'x' });
        const one = snap();
        expect(said(held, one)).toEqual([securityDeckId({ key: key(1) })]);
        book.handled('acme/app#2', { by: 'atlas', verb: NEEDS_PERSON, note: 'y' });
        const two = snap();
        expect(said(one, two)).toEqual([securityDeckId({ key: key(2) })]);
        book.handled('acme/app#2', { by: 'atlas', verb: 'fixed', note: 'done' });
        expect(said(two, snap())).toEqual([]);
    });

    it('one that starts asking while the shared notice is up is heard, once and by its own name; a list that only changes is not', () => {
        const { book } = three();
        const snap = () => ({ deckItems: book.items(), agents: [] });
        const next = (change: () => void) => { const was = snap(); change(); return alertsBetween(was, snap()).map((a) => [a.kind, a.deckId, a.detail]); };
        const secret = securityDeckId({ key: key(5, 'secret-scanning') });
        expect(next(() => { book.add([alertOf(5, 'secret-scanning')]); })).toEqual([['genieneeds', secret, 'Security alert: Unsafe parser 5']]);
        expect(next(() => { book.handled('acme/app#4', { by: 'atlas', verb: NEEDS_PERSON, note: 'it needs a new licence' }); })).toEqual([['genieneeds', securityDeckId({ key: key(4) }), 'Security alert: Unsafe parser 4']]);
        expect(toasts(book).map((i) => i.title)).toEqual(['5 security alerts need you']);
        // Another reason, one closed on GitHub, one taken back: the list changed, and nobody new asks.
        expect(next(() => { book.handled('acme/app#1', { by: 'atlas', verb: NEEDS_PERSON, note: 'another plan' }); })).toEqual([]);
        expect(next(() => { book.githubSays(secret, { state: 'closed', reason: 'resolved' }); })).toEqual([]);
        expect(next(() => { book.handled('acme/app#2', { by: 'atlas', verb: 'fixed', note: 'done' }); })).toEqual([]);
        expect(toasts(book).map((i) => i.title)).toEqual(['3 security alerts need you']);
    });

    it('several that start asking at the same moment are one sound, as the notice, whether it was up or not', () => {
        const { book } = clocked();
        const snap = () => ({ deckItems: book.items(), agents: [] });
        const said = (change: () => void) => { const was = snap(); change(); return alertsBetween(was, snap()).map((a) => a.deckId); };
        expect(said(() => { book.add([alertOf(1, 'secret-scanning'), alertOf(2, 'secret-scanning')]); })).toEqual([SECURITY_GROUP_DECK_ID]);
        expect(said(() => { book.add([alertOf(3, 'secret-scanning'), alertOf(4, 'secret-scanning')]); })).toEqual([SECURITY_GROUP_DECK_ID]);
    });

    it('its list breaks a word wider than the card, and scrolls with the card’s other words in the column, above its buttons (Tynn #1435, #1744)', () => {
        const box = new DOMParser().parseFromString(drawNoticeToasts(three().book.items(), T0), 'text/html');
        const list = box.querySelector('[data-deck-lines]')!, words = list.closest('[data-deck-words]')!, card = list.closest('[data-notice-toast]')!;
        expect([...list.classList]).toContain('[overflow-wrap:anywhere]');
        for (const part of [card, words, list]) expect(part.className).not.toMatch(/overflow-(y-)?(auto|scroll)|max-h-/);
        // One place to scroll, and the buttons are not in it.
        expect(words.querySelector('[data-approval-option]')).toBeNull();
        expect(card.querySelector('[data-approval-option]')).not.toBeNull();
    });
});

describe('the notice on the phone', () => {
    const phone = (items: DeckItem[]): Document => new DOMParser().parseFromString(renderToStaticMarkup(<MobileShell host="test" locked={false} refusal={null} items={items} answering={null} onAnswer={() => {}} onDisconnect={() => {}} />), 'text/html');
    const several = (): SecurityNoticeBook => {
        const { book } = clocked();
        book.add([alertOf(1, 'secret-scanning'), alertOf(2, 'secret-scanning')]);
        return book;
    };

    it('each name opens its alert on GitHub, as on the desktop; a line whose address is not GitHub\'s is read and opens nothing', () => {
        const items = several().items();
        const page = phone(items);
        const links = [...page.querySelectorAll(`[data-mobile-item="${SECURITY_GROUP_DECK_ID}"] a`)];
        expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target')])).toEqual([
            ['Unsafe parser 1', 'https://github.com/acme/app/security/secret-scanning/1', '_blank'],
            ['Unsafe parser 2', 'https://github.com/acme/app/security/secret-scanning/2', '_blank'],
        ]);
        // The same pages as the desktop's toast.
        const desktop = new DOMParser().parseFromString(drawNoticeToasts(items, T0), 'text/html');
        expect(links.map((a) => a.getAttribute('href'))).toEqual([...desktop.querySelectorAll('[data-deck-line] a')].map((a) => a.getAttribute('href')));
        const group = items.find((i) => i.id === SECURITY_GROUP_DECK_ID)!;
        for (const link of ['javascript:alert(1)', 'http://github.com/acme/app', 'https://github.com.example.test/acme/app']) {
            const other = phone([{ ...group, lines: [{ label: 'Unsafe parser 1', text: 'why', link }] }]);
            expect(other.querySelector('[data-approval-lines]')?.textContent, link).toContain('Unsafe parser 1');
            expect(other.querySelectorAll('[data-approval-lines] a'), link).toHaveLength(0);
        }
    });

    it('one alert alone: Open on GitHub is a link to its page, tall enough to press, and no button that answers the host', () => {
        const { book } = clocked();
        book.add([alertOf(1, 'secret-scanning')]);
        const items = book.items();
        const page = phone(items);
        const open = [...page.querySelectorAll('[data-approval-option="open"]')];
        expect(open.map((e) => [e.tagName, e.textContent, e.getAttribute('href'), e.getAttribute('target')])).toEqual([['A', 'Open on GitHub', 'https://github.com/acme/app/security/secret-scanning/1', '_blank']]);
        expect(open[0]!.getAttribute('class')?.split(/\s+/)).toContain('min-h-11');
        // CONTROL: Dismiss is the host's to do, so it is a button; and so is Open when its address is not GitHub's.
        expect(page.querySelector('[data-approval-option="dismiss"]')?.tagName).toBe('BUTTON');
        for (const link of ['javascript:alert(1)', 'http://github.com/acme/app', 'https://github.com.example.test/acme/app', undefined]) {
            const other = phone(items.map((i): DeckItem => ({ ...i, answer: { kind: 'inline', options: [{ id: 'open', label: 'Open on GitHub', tone: 'ok', link }] } })));
            expect(other.querySelector('[data-approval-option="open"]')?.tagName, String(link)).toBe('BUTTON');
        }
        // In Genie's own window it stays the button it was: the window's host opens the page.
        const own = new DOMParser().parseFromString(drawNoticeToasts(items, T0), 'text/html');
        expect(own.querySelector('[data-approval-option="open"]')?.tagName).toBe('BUTTON');
    });

    it('a window that reads another machine opens the page itself and answers nothing; Genie\'s own window does as before', () => {
        const { book } = clocked();
        book.add([alertOf(1, 'secret-scanning')]);
        const item = book.items()[0]!;
        const opened: string[] = [];
        const open = (url: string): void => { opened.push(url); };
        expect(openedHere(item, 'open', true, open)).toBe(true);
        expect(opened).toEqual(['https://github.com/acme/app/security/secret-scanning/1']);
        // CONTROLS: its own window, another option, and an address that is not GitHub's go to the host.
        expect(openedHere(item, 'open', false, open)).toBe(false);
        expect(openedHere(item, 'dismiss', true, open)).toBe(false);
        expect(openedHere({ ...item, answer: { kind: 'inline', options: [{ id: 'open', label: 'Open on GitHub', tone: 'ok', link: 'https://github.com.example.test/a' }] } }, 'open', true, open)).toBe(false);
        expect(opened).toHaveLength(1);
        // The window asks it first, before anything goes to the host.
        const app = readFileSync('src/renderer/App.tsx', 'utf8');
        const answer = app.slice(app.indexOf('onAnswerDeckItem={(item, optionId, note): void | Promise<void> => {'), app.indexOf('onCloseChat={'));
        const asks = answer.indexOf("if (openedHere(item, optionId, resolvedBridge !== ownBridge, (url) => { window.open(url, '_blank', 'noopener'); })) return;");
        expect(asks).toBeGreaterThan(-1);
        expect(asks).toBeLessThan(answer.indexOf('deckAnswerRoute('));
    });

    it('offers no note, on the notice of several nor on one alert: nobody would read it', () => {
        const { book } = clocked();
        book.add([alertOf(1, 'secret-scanning')]);
        for (const items of [several().items(), book.items()]) {
            const page = phone(items);
            expect(page.querySelectorAll('[data-approval-option="dismiss"]')).toHaveLength(1);
            expect(page.querySelectorAll('[data-approval-note], [data-approval-note-open]')).toHaveLength(0);
        }
        // CONTROL: an ask whose answer an agent reads still takes one.
        const asked: DeckItem = { ...toasts(book)[0]!, id: 'appr_1', source: 'agent-question', noNote: undefined };
        expect(phone([asked]).querySelectorAll('[data-approval-note-open]')).toHaveLength(1);
    });
});

/** An action notice of Genie's own that is not about an alert. */
const updateFailed = (): DeckItem => { const { book } = clocked(); book.add([alertOf(3, 'secret-scanning')]); return { ...itemOf(book, 3, 'secret-scanning'), id: 'genie:cli-update:codex', title: 'The Codex update failed' }; };

describe('Activity: an alert is one row, and "need you" is how many alerts ask', () => {
    const made: string[] = [];
    afterEach(async () => { for (const d of made.splice(0)) await rmHome(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
    const logFile = async (): Promise<string> => { const dir = await mkdtemp(join(tmpdir(), 'alerts-activity-')); made.push(dir); return join(dir, 'activity-log.json'); };
    const needsPerson = { by: 'atlas', verb: NEEDS_PERSON, note: 'a paid plan' };

    /** The host's own recorder and log over the book: what IssueWatch's sound says as alerts arrive, and the Deck as it changes. */
    async function watching(file: string) {
        const { book, clock } = clocked();
        const store = await ActivityLogStore.open(file, { now: () => clock.now });
        let n = 0;
        const recorder = new ActivityRecorder({ store, settings: () => ({}), agent: () => undefined, now: () => clock.now, id: () => `cue_${(n += 1)}`, later: (run) => run() });
        recorder.deckReadable(() => true);
        const others: DeckItem[] = [];
        const deck = () => { recorder.snapshot({ deckItems: [...others, ...book.items()], agents: [] }); };
        deck();
        const arrive = (...alerts: SecurityAlert[]) => { recorder.action({ agentId: null, kind: 'ghsecurity', alerts: alerts.map(securityAbout) }); book.add(alerts); deck(); };
        const waiting = () => new Map([...others, ...book.items()].map((i) => [i.id, i]));
        const cues = () => store.cuesFor('owner');
        const tab = () => ({ rows: cues().map((c) => c.kind), ...activityTabCounts(cues(), waiting()) });
        const footer = () => { const v = activityView(cues(), { kind: 'all', workspace: 'all' }, { now: clock.now, waiting: waiting() }); return { fresh: v.fresh, needs: v.needs }; };
        return { book, store, others, deck, arrive, tab, footer, cues };
    }

    it('one leaked secret: one row, and it is what needs the person; closed, the row stays and asks nothing', async () => {
        const w = await watching(await logFile());
        w.arrive(alertOf(3, 'secret-scanning'));
        expect(needsYouCount(w.book.items())).toBe(1);
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 1, needs: 1 });
        expect(w.footer()).toEqual({ fresh: 1, needs: 1 });
        w.book.githubSays(securityDeckId({ key: key(3, 'secret-scanning') }), { state: 'closed', reason: 'resolved' });
        w.deck();
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 1, needs: 0 });
        await w.store.flushed();
    });

    it('one an agent has: its one row, and nothing needs the person', async () => {
        const w = await watching(await logFile());
        w.arrive(alertOf(1));
        w.book.hand(hand(1, 'has'));
        w.deck();
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 1, needs: 0 });
        await w.store.flushed();
    });

    it('three that ask, each in its row: three, as the notice says; the notice, raised again, makes no row', async () => {
        const w = await watching(await logFile());
        for (const n of [1, 2, 3, 4]) { w.arrive(alertOf(n)); w.book.hand(hand(n, 'has')); w.deck(); }
        for (const n of [1, 2, 3]) { w.book.handled(`acme/app#${n}`, needsPerson); w.deck(); }
        expect(toasts(w.book)[0]!.title).toBe('3 security alerts need you');
        const four = { rows: ['ghsecurity', 'ghsecurity', 'ghsecurity', 'ghsecurity'], fresh: 4, needs: 3 };
        expect(w.tab()).toEqual(four);
        expect(w.footer()).toEqual({ fresh: 4, needs: 3 });
        // Down to one, and a group again.
        for (const n of [2, 3]) w.book.handled(`acme/app#${n}`, { by: 'atlas', verb: 'fixed', note: 'done' });
        w.deck();
        expect(w.tab()).toEqual({ ...four, needs: 1 });
        w.book.handled('acme/app#2', needsPerson);
        w.deck();
        expect(w.tab()).toEqual({ ...four, needs: 2 });
        await w.store.flushed();
    });

    it('three that came at once are one row, counted as the three they are; an alert two rows name is counted once', async () => {
        const w = await watching(await logFile());
        w.arrive(alertOf(1, 'secret-scanning'), alertOf(2, 'secret-scanning'), alertOf(3, 'secret-scanning'));
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 1, needs: 3 });
        expect(w.footer()).toEqual({ fresh: 1, needs: 3 });
        // The same alert, heard for a second project.
        w.arrive(alertOf(3, 'secret-scanning'));
        expect(w.tab()).toMatchObject({ needs: 3 });
        await w.store.flushed();
    });

    it('a row cleared while an agent had the alert says so when it asks later', async () => {
        const w = await watching(await logFile());
        w.arrive(alertOf(1));
        w.book.hand(hand(1, 'has'));
        w.deck();
        w.store.see('owner', { all: true });
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 0, needs: 0 });
        w.book.handled('acme/app#1', needsPerson);
        w.deck();
        expect(w.tab()).toEqual({ rows: ['ghsecurity'], fresh: 0, needs: 1 });
        await w.store.flushed();
    });

    it("cleared while it asks, an alert's row still needs the person until the alert is put away; any other ask's row, cleared, does not", async () => {
        const w = await watching(await logFile());
        w.arrive(alertOf(3, 'secret-scanning'));
        w.others.push(updateFailed());
        w.deck();
        expect(w.tab()).toMatchObject({ fresh: 2, needs: 2 });
        w.store.see('owner', { all: true });
        const needs = () => Object.fromEntries(w.cues().map((c) => [c.kind, activityNeeds(c, new Map([...w.others, ...w.book.items()].map((i) => [i.id, i])))]));
        expect(needs()).toEqual({ ghsecurity: { tone: 'bad', badge: 'Needs review', action: 'review' }, genieneeds: null });
        expect(w.tab()).toMatchObject({ fresh: 0, needs: 1 });
        for (const kind of ['question', 'approval'] as const) {
            const cue = { id: kind, kind, workspaceId: null, agentId: 'a1', who: 'atlas', detail: 'x', at: T0, deckId: 'q_1' };
            const asks = new Map([['q_1', { ...updateFailed(), id: 'q_1' }]]);
            expect(activityNeeds({ ...cue, seen: false }, asks), kind).not.toBeNull();
            expect(activityNeeds({ ...cue, seen: true }, asks), kind).toBeNull();
        }
        w.book.dismiss(securityDeckId({ key: key(3, 'secret-scanning') }));
        w.deck();
        expect(needs()).toEqual({ ghsecurity: null, genieneeds: null });
        expect(w.tab()).toMatchObject({ fresh: 0, needs: 0 });
        await w.store.flushed();
    });

    it('CONTROL: another notice of Genie that needs the person still has its own row', async () => {
        const w = await watching(await logFile());
        w.others.push(updateFailed());
        w.deck();
        expect(w.tab()).toEqual({ rows: ['genieneeds'], fresh: 1, needs: 1 });
        await w.store.flushed();
    });

    it('the rows these notices left before an update are not read back', async () => {
        const file = await logFile();
        const old = (deckId: string) => ({ id: `deck:${deckId}`, kind: 'genieneeds', workspaceId: '__genie__', agentId: null, who: 'Genie', detail: 'x', at: T0, deckId });
        await writeFile(file, JSON.stringify({ version: 1, rows: [old(securityDeckId({ key: key(3, 'secret-scanning') })), old(SECURITY_GROUP_DECK_ID), old('genie:hosts')], seen: {}, left: [] }));
        const w = await watching(file);
        expect(w.cues().map((c) => c.deckId)).toEqual(['genie:hosts']);
        await w.store.flushed();
    });
});

describe('who was handed an alert is what the delivery did', () => {
    const PROJECT = 'proj_1';
    const agent = (over: Record<string, unknown> = {}) => ({ id: 'a1', name: 'atlas', workspaceId: 'ws', createdAt: '2026-10-01T00:00:00Z', mode: 'automated', issueWatch: { delivery: 'push', kinds: ['security.new'] }, ...over });
    const event = (n = 1): IwEvent => ({ kind: 'security.new', item: { ...raw(n), repo: 'acme/app' } as never });
    const watched = (agents: Record<string, unknown>[]) => {
        const d = new IssueWatchDelivery({ agents: () => agents as never, workspaceFor: (p) => (p === PROJECT ? { id: 'ws', name: 'Acme' } : null) });
        const said: string[] = [];
        d.onHand((e) => said.push(`${e.agent.name} ${e.stage} ${e.keys.join(',')}`));
        return { d, said };
    };
    const always = { run: () => 1 };

    it('queued, given, and has it only when its turn ended well; refused, it waits again', () => {
        const { d, said } = watched([agent()]);
        d.onEvents(PROJECT, [event()]);
        expect(said).toEqual([`atlas queued ${key(1)}`]);
        expect(d.due(always as never)[0]!.text).toContain(SECURITY_FRAMING);
        d.settled('a1', false);
        d.due(always as never);
        d.settled('a1', true);
        expect(said.slice(1)).toEqual([`atlas giving ${key(1)}`, `atlas queued ${key(1)}`, `atlas giving ${key(1)}`, `atlas has ${key(1)}`]);
    });

    it('nobody was handed it: the kind left out, delivery off, another workspace, or an agent told not to act', () => {
        for (const over of [{ issueWatch: { delivery: 'push', kinds: ['pr.new'] } }, { issueWatch: { delivery: 'off', kinds: ['security.new'] } }, { issueWatch: { delivery: 'count', kinds: ['security.new'] } }, { workspaceId: 'other' }, { mode: 'manual' }]) {
            const { d, said } = watched([agent(over)]);
            d.onEvents(PROJECT, [event()]);
            for (const due of d.due(always as never)) d.settled(due.agentId, true);
            expect(said, JSON.stringify(over)).toEqual(expect.not.arrayContaining([expect.stringMatching(/queued|giving|has/)]));
        }
    });

    it('one switched to manual, or gone, before it was given does not have it', () => {
        const list = [agent()];
        const { d, said } = watched(list);
        d.onEvents(PROJECT, [event()]);
        list[0] = agent({ mode: 'manual' });
        d.due(always as never);
        d.settled('a1', true);
        expect(said).toEqual([`atlas queued ${key(1)}`, `atlas dropped ${key(1)}`]);
        list[0] = agent();
        d.onEvents(PROJECT, [event(2)]);
        list.length = 0;
        d.due(always as never);
        expect(said.at(-1)).toBe(`a1 dropped ${key(2)}`);
    });

    it('an alert offered again goes to an automated agent once, never twice in one notice', () => {
        const { d, said } = watched([agent(), agent({ id: 'a2', name: 'wren', mode: 'manual' })]);
        const item = event().item!;
        d.offer(PROJECT, [item]);
        d.offer(PROJECT, [item]);
        d.onEvents(PROJECT, [event()]);
        expect(said.filter((s) => s.startsWith('atlas'))).toEqual([`atlas queued ${key(1)}`]);
        const text = d.due(always as never).find((x) => x.agentId === 'a1')!.text;
        expect(text.match(/Unsafe parser 1/g)).toHaveLength(1);
    });
});

/** genie-host's IssueWatch on a fake Tynn, with its delivery, the alerts and a GitHub that answers what the test says. */
async function rig(agents: Record<string, unknown>[], opts: { file?: unknown; first?: unknown[] } = {}) {
    const PROJECT = 'proj_1';
    const CHANNEL = 'private-App.Models.User.42';
    const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)); };
    const entry = (items: unknown[]) => ({ workspaceId: PROJECT, projectId: PROJECT, counts: {}, items, feedbackItems: [], tracking: {} });
    const tynn: HostTynn = {
        userId: () => '42',
        request: async (path) => ({ ok: true, status: 200, json: async () => (path === '/api/v1/broadcasting-config' ? { key: 'k', cluster: 'us2' } : path.endsWith('/broadcasting-auth') ? { auth: 'k:s' } : path.endsWith('/repositories') ? { entitled: true, repositories: [] } : { workspaces: [entry(opts.first ?? [])] }) }),
    };
    const listeners: Record<string, ((e: { data?: unknown }) => void)[]> = {};
    const socket: SocketLike = { send: () => {}, close: () => {}, addEventListener: (type, l) => { (listeners[type] ??= []).push(l as never); } };
    const emit = async (frame: unknown) => { for (const l of listeners.message ?? []) l({ data: JSON.stringify(frame) }); await settle(); };
    const clock = { now: T0 };
    const github: Record<string, unknown> = {};
    const reads: string[] = [];
    const timers: { run: () => void; ms: number }[] = [];
    const book = new SecurityNoticeBook({ load: () => opts.file ?? null, now: () => clock.now });
    const alerts = new SecurityAlertsHost({ book, projectOf: () => PROJECT, read: async (path) => { reads.push(path); if (!(path in github)) throw new Error('not read'); return github[path]; }, every: (run, ms) => { timers.push({ run, ms }); return () => {}; } });
    const service = new IssueWatchService({
        tynn: () => tynn, socket: () => socket, schedule: () => () => {}, projectFor: () => PROJECT, security: alerts, now: () => clock.now,
        delivery: { agents: () => agents as never, workspaceFor: (p) => (p === PROJECT ? { id: 'ws', name: 'Acme' } : null) },
    });
    service.start();
    await settle();
    await emit({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: '1.2' }) });
    await emit({ event: 'pusher_internal:subscription_succeeded', channel: CHANNEL, data: '{}' });
    const push = (items: unknown[]) => emit({ event: 'issuewatch.delta', channel: CHANNEL, data: JSON.stringify(entry(items)) });
    return { book, alerts, service, push, clock, github, reads, timers, settle };
}
const ATLAS = { id: 'a1', name: 'atlas', workspaceId: 'ws', createdAt: '2026-10-01T00:00:00Z', mode: 'automated', issueWatch: { delivery: 'push', kinds: ['security.new'] } };
const PATH1 = '/repos/acme/app/dependabot/alerts/1';

describe('from GitHub\'s push to the notice, as genie-host joins them', () => {
    it('a new alert reaches the agent and not the person; with no agent for it, the person', async () => {
        const r = await rig([ATLAS]);
        await r.push([raw(1)]);
        expect(itemOf(r.book, 1).handled).toBe('Waiting for atlas (still open on GitHub)');
        expect(r.service.delivery.due({ run: () => 1 } as never)).toHaveLength(1);
        r.service.delivery.settled('a1', true);
        expect(itemOf(r.book, 1).handled).toBe('atlas has it (still open on GitHub)');
        r.clock.now = T0 + 2 * HOUR;
        expect(toasts(r.book)).toEqual([]);
        r.service.stop();

        const none = await rig([{ ...ATLAS, issueWatch: { delivery: 'push', kinds: ['pr.new'] } }]);
        await none.push([raw(1)]);
        none.clock.now = T0 + SECURITY_NOBODY_MS;
        expect(reason(toasts(none.book)[0])).toBe('No agent here was asked to fix it.');
        none.service.stop();
    });

    it('an alert that left the list is re-read at once: its notice stops without the ten-minute pass', async () => {
        const r = await rig([]);
        await r.push([raw(1), raw(2)]);
        r.clock.now = T0 + SECURITY_NOBODY_MS;
        expect(toasts(r.book)[0]!.title).toBe('2 security alerts need you');
        r.reads.length = 0;
        r.github[PATH1] = { state: 'fixed' };
        await r.push([raw(2)]);
        expect(r.reads).toEqual([PATH1]);
        expect(itemOf(r.book, 1).closedOnGitHub).toBe(true);
        expect(toasts(r.book).map((i) => i.id)).toEqual([securityDeckId({ key: key(2) })]);
        r.service.stop();
    });

    it('gone from the list but still open on GitHub, or not readable: it stays', async () => {
        const r = await rig([]);
        await r.push([raw(1), raw(2)]);
        r.clock.now = T0 + SECURITY_NOBODY_MS;
        r.github[PATH1] = { state: 'open' };
        await r.push([]);
        expect(toasts(r.book)[0]!.title).toBe('2 security alerts need you');
        r.service.stop();
    });

    it('one kept from the old rule goes to an agent after the update; kept with its day, an old one asks', async () => {
        const old = (n: number, at: number) => ({ ...alertOf(n, 'dependabot', at), handled: null });
        const r = await rig([ATLAS], { first: [raw(1), raw(2)], file: { alerts: [old(1, T0 - HOUR), old(2, T0 - 25 * HOUR)], dismissed: [] } });
        expect(r.service.delivery.due({ run: () => 1 } as never)[0]!.text).toContain('Unsafe parser 1');
        r.service.delivery.settled('a1', true);
        expect(itemOf(r.book, 1).handled).toBe('atlas has it (still open on GitHub)');
        expect(toasts(r.book).map((i) => i.id)).toEqual([securityDeckId({ key: key(2) })]);
        expect(reason(toasts(r.book)[0])).toBe('Still open on GitHub.');
        r.service.stop();
    });

    it('time alone is looked at: the clock is one of the host\'s passes', async () => {
        const r = await rig([]);
        r.alerts.start();
        await r.push([raw(1)]);
        let heard = 0;
        r.book.onChange(() => { heard += 1; });
        r.clock.now = T0 + SECURITY_NOBODY_MS;
        r.timers.find((t) => t.ms === SECURITY_TICK_MS)!.run();
        expect(heard).toBe(1);
        r.service.stop();
    });
});

describe('an alert opened again on GitHub is a new one', () => {
    const DAY = 24 * HOUR;
    const SECRET_PATH = '/repos/acme/app/secret-scanning/alerts/3';
    const sounds = (r: Awaited<ReturnType<typeof rig>>) => {
        const heard: string[][] = [];
        r.service.onEvent((e: IssueWatchHostEvent) => { if (e.kind === 'sound' && e.sound === 'ghsecurity') heard.push((e.alerts ?? []).map((a) => a.key)); });
        return heard;
    };

    it('within the week its closed record is kept: read at once, given to an agent, its sound said, its day begun again', async () => {
        const r = await rig([ATLAS]);
        await r.push([raw(1)]);
        r.service.delivery.due({ run: () => 1 } as never);
        r.service.delivery.settled('a1', true);
        r.book.handled('acme/app#1', { by: 'atlas', verb: 'fixed', note: 'bumped it' });
        r.github[PATH1] = { state: 'fixed' };
        await r.push([]);
        expect(itemOf(r.book, 1).closedOnGitHub).toBe(true);

        r.clock.now = T0 + 2 * DAY;
        r.github[PATH1] = { state: 'open' };
        const heard = sounds(r);
        await r.push([raw(1)]);
        expect(itemOf(r.book, 1).closedOnGitHub).toBeUndefined();
        // What was said of it before is not said of it now: it waits for an agent as a new one does.
        expect(itemOf(r.book, 1).handled).toBe('Waiting for atlas (still open on GitHub)');
        expect(heard).toEqual([[key(1)]]);
        expect(r.service.delivery.due({ run: () => 1 } as never)[0]!.text).toContain('Unsafe parser 1');
        r.service.delivery.settled('a1', true);
        r.clock.now = T0 + 3 * DAY - 1;
        expect(toasts(r.book)).toEqual([]);
        r.clock.now = T0 + 3 * DAY;
        expect(reason(toasts(r.book)[0])).toBe('Still open on GitHub.');
        r.service.stop();
    });

    it('a leaked secret opened again asks at once, and is heard', async () => {
        const r = await rig([ATLAS]);
        await r.push([raw(3, 'secret-scanning')]);
        r.github[SECRET_PATH] = { state: 'resolved' };
        await r.push([]);
        expect(toasts(r.book)).toEqual([]);
        const was = { deckItems: r.book.items(), agents: [] };
        r.github[SECRET_PATH] = { state: 'open' };
        await r.push([raw(3, 'secret-scanning')]);
        expect(reason(toasts(r.book)[0])).toBe('A secret was leaked. Revoke it where it was issued.');
        expect(alertsBetween(was, { deckItems: r.book.items(), agents: [] }).map((a) => a.kind)).toEqual(['genieneeds']);
        r.service.stop();
    });

    it('listed while GitHub still says it is closed, it stays closed; the pass asks again, and hears it is open', async () => {
        const r = await rig([ATLAS]);
        r.alerts.start();
        await r.push([raw(1)]);
        r.github[PATH1] = { state: 'fixed' };
        await r.push([]);
        const heard = sounds(r);
        r.reads.length = 0;
        await r.push([raw(1)]);
        await r.push([raw(1)]);
        // Read once for being listed again, not once for every list.
        expect(r.reads).toEqual([PATH1]);
        expect(itemOf(r.book, 1).closedOnGitHub).toBe(true);
        expect(heard).toEqual([]);
        r.github[PATH1] = { state: 'open' };
        r.timers.find((t) => t.ms === SECURITY_RECHECK_MS)!.run();
        await r.settle();
        expect(itemOf(r.book, 1).closedOnGitHub).toBeUndefined();
        expect(heard).toEqual([[key(1)]]);
        r.service.stop();
    });

    it('opened again while Genie was off: heard after the start, though its first list is no news', async () => {
        const file = { alerts: [{ ...alertOf(1), github: { state: 'closed', reason: 'fixed' } }], dismissed: [] };
        const r = await rig([ATLAS], { first: [raw(1)], file });
        expect(itemOf(r.book, 1).closedOnGitHub).toBe(true);
        r.github[PATH1] = { state: 'open' };
        r.alerts.start();
        await r.settle();
        expect(itemOf(r.book, 1).handled).toBe('Waiting for atlas (still open on GitHub)');
        r.service.stop();
    });

    it('listed, gone and listed again, it is read each time it comes back', async () => {
        const r = await rig([ATLAS]);
        await r.push([raw(1)]);
        r.github[PATH1] = { state: 'fixed' };
        await r.push([]);
        await r.push([raw(1)]);
        await r.push([]);
        r.reads.length = 0;
        r.github[PATH1] = { state: 'open' };
        await r.push([raw(1)]);
        expect(r.reads).toEqual([PATH1]);
        expect(itemOf(r.book, 1).closedOnGitHub).toBeUndefined();
        r.service.stop();
    });

    it('an agent that had it before does not have it now: with nobody here to take it, the person is asked after the minute', async () => {
        const file = { alerts: [{ ...alertOf(1), github: { state: 'closed', reason: 'fixed' }, hands: [{ ...TYNN, stage: 'has', at: T0 }] }], dismissed: [] };
        const r = await rig([], { first: [raw(1)], file });
        r.github[PATH1] = { state: 'open' };
        r.alerts.start();
        await r.settle();
        expect(itemOf(r.book, 1).handled).toBeUndefined();
        expect(toasts(r.book)).toEqual([]);
        r.clock.now = T0 + SECURITY_NOBODY_MS;
        expect(reason(toasts(r.book)[0])).toBe('No agent here was asked to fix it.');
        r.service.stop();
    });
});

describe('GitHub is asked about the alert at hand at once, and about every one in turn', () => {
    it('an agent\'s word re-reads just that alert, though a pass is under way, and never closes it', async () => {
        const { book } = clocked();
        const reads: string[] = [];
        const by = { workspaceId: 'ws', agentId: 'agent-atlas' };
        const host = new SecurityAlertsHost({ book, projectOf: () => 'acme', read: (path) => { reads.push(path); return path.endsWith('/1') ? Promise.resolve({ state: 'open' }) : new Promise(() => {}); }, every: () => () => {} });
        book.add([alertOf(2), alertOf(1)].map((a) => ({ ...a, projects: ['acme'] })));
        book.hand(hand(1, 'has'));
        host.start();
        expect(reads).toEqual(['/repos/acme/app/dependabot/alerts/2']);
        expect(host.handled('acme/app#1', { by: 'atlas', verb: 'fixed', note: 'bumped it' }, by)).toBe(true);
        await new Promise((r) => setTimeout(r, 0));
        expect(reads).toEqual(['/repos/acme/app/dependabot/alerts/2', PATH1]);
        expect(itemOf(book, 1).handled).toBe('atlas says: bumped it (still open on GitHub)');
        expect(host.handled('acme/app#99', { by: 'atlas', verb: 'fixed', note: '' }, by)).toBe(false);
    });

    it('with more alerts than one pass reads, the next pass begins with those not read yet', async () => {
        const { book } = clocked();
        book.add(Array.from({ length: 25 }, (_, i) => alertOf(i + 1)));
        const reads: string[] = [];
        const read = async (path: string) => { reads.push(path); return { state: 'open' }; };
        await book.recheck(read);
        await book.recheck(read);
        expect(new Set(reads).size).toBe(25);
    });

    it('a number two open alerts share is not guessed; the page names one', () => {
        const { book } = clocked();
        book.add([alertOf(1), alertOf(1, 'code-scanning')]);
        expect(book.handled('acme/app#1', { by: 'atlas', verb: 'fixed', note: '' })).toBe('ambiguous');
        expect(book.handled('https://github.com/acme/app/security/code-scanning/1', { by: 'atlas', verb: 'fixed', note: '' })).toEqual({ key: key(1, 'code-scanning') });
    });
});

describe('a restart', () => {
    it('keeps the day an alert has, who has it and an agent\'s reason; an agent it only waited for is forgotten', () => {
        const first = clocked();
        first.book.add([alertOf(1), alertOf(2)]);
        first.book.hand(hand(1, 'has'));
        first.book.hand(hand(2, 'queued'));
        const again = clocked(T0 + 23 * HOUR, first.disk);
        expect(itemOf(again.book, 1).handled).toBe('atlas has it (still open on GitHub)');
        expect([...again.book.unheld()]).toEqual([key(2)]);
        // The minute an alert may take to reach an agent is counted from the start.
        expect(toasts(again.book)).toEqual([]);
        again.clock.now = T0 + SECURITY_OVERDUE_MS;
        expect(toasts(again.book)[0]!.title).toBe('2 security alerts need you');
    });
});

describe('kept from before a start, with Tynn not heard from yet', () => {
    const kept = (alert: SecurityAlert) => ({ ...alert, github: { state: 'open', reason: null } });

    it('nobody is asked about one no agent has: Genie cannot know yet. A leaked secret asks at once, and the day runs on', () => {
        const again = clocked(T0 + HOUR, { file: { alerts: [kept(alertOf(1)), kept(alertOf(3, 'secret-scanning'))], dismissed: [] } });
        const secret = [securityDeckId({ key: key(3, 'secret-scanning') })];
        expect(toasts(again.book).map((i) => i.id)).toEqual(secret);
        again.clock.now = T0 + 20 * HOUR;
        expect(toasts(again.book).map((i) => i.id)).toEqual(secret);
        again.clock.now = T0 + SECURITY_OVERDUE_MS;
        expect(toasts(again.book)[0]!.title).toBe('2 security alerts need you');
    });

    it('offered and taken by nobody, it asks a minute after that; one Tynn has not listed still asks nobody', async () => {
        const file = { alerts: [kept(alertOf(1)), kept(alertOf(2))], dismissed: [] };
        const r = await rig([], { first: [raw(1)], file });
        r.clock.now = T0 + SECURITY_NOBODY_MS - 1;
        expect(toasts(r.book)).toEqual([]);
        r.clock.now = T0 + SECURITY_NOBODY_MS;
        expect(toasts(r.book).map((i) => i.id)).toEqual([securityDeckId({ key: key(1) })]);
        expect(reason(toasts(r.book)[0])).toBe('No agent here was asked to fix it.');
        r.clock.now = T0 + 5 * HOUR;
        await r.push([raw(1), raw(2)]);
        expect(toasts(r.book).map((i) => i.id)).toEqual([securityDeckId({ key: key(1) })]);
        r.clock.now += SECURITY_NOBODY_MS;
        expect(toasts(r.book)[0]!.title).toBe('2 security alerts need you');
        r.service.stop();
    });
});

describe('an agent says an alert needs the person (checkIssues handled, outcome: needs-person)', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie2-sec-1195-')); });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

    it('with why it asks the person; without why it is refused; the tool says when they are asked', async () => {
        const inbox = await InboxStore.open(dir);
        const attention = await AttentionStore.open(dir, inbox);
        const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' });
        const caller: Caller = { agentId: atlas.id, agentName: 'atlas', workspaceId: 'ws', workspacePath: '/w/acme' };
        const { book } = clocked();
        book.add([alertOf(1), alertOf(2), alertOf(2, 'code-scanning')].map((a) => ({ ...a, projects: ['acme'] })));
        book.hand(hand(1, 'has'));
        const host = new SecurityAlertsHost({ book, projectOf: () => 'acme', read: () => Promise.reject(new Error('no')), every: () => () => {} });
        const tools = genieTools({
            inbox, attention, roster: () => [atlas], resolveCaller: (id) => (id === 't' ? caller : null), userActive: () => true, glow: () => true, thumbsUp: () => {},
            issueWatch: { forWorkspace: (): IssueWatchSummary => ({ state: 'live', linked: true, entry: null } as unknown as IssueWatchSummary) },
            securityNotices: { handled: (workspaceId, ref, mark, agentId) => host.handled(ref, mark, { workspaceId, agentId }) },
        });
        const tool = tools.find((t) => t.definition.name === 'checkIssues')!;
        const call = async (args: JsonObject) => JSON.parse((await tool.handler({ terminalId: 't', action: 'handled', ...args }, { server: 'genie', tool: 'checkIssues', headers: {} })).text) as Record<string, unknown>;
        const bare = await call({ ref: 'acme/app#1', outcome: 'needs-person', note: ' ' });
        expect(bare.ok).toBe(false);
        expect(String(bare.reason)).toMatch(/why/);
        expect(toasts(book)).toEqual([]);
        const asked = await call({ ref: 'acme/app#1', outcome: 'needs-person', note: 'the fix needs a paid plan' });
        expect(asked.ok).toBe(true);
        expect(String(asked.note)).toMatch(/The person is asked now[\s\S]*until GitHub says the alert is closed/);
        expect(reason(toasts(book)[0])).toBe('atlas needs you: the fix needs a paid plan');
        expect(String((await call({ ref: 'acme/app#2', outcome: 'fixed' })).reason)).toMatch(/more than one open alert/);
        const schema = tool.definition.inputSchema as { properties: { outcome: { enum: string[] } } };
        expect(schema.properties.outcome.enum).toContain('needs-person');
        expect(tool.definition.description).toMatch(/the person is not asked about one an agent was given, unless it is a leaked secret or still open a day later/);
    });
});
