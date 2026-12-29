// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { needsYouCount, noticeClass, waitsOnPerson } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { issueWatchSecurityAlerts, parseIssueWatchEntry, type IssueWatchSummary, type IwEvent, type IwItem } from '../src/core/issue-watch.js';
import { issueWatchSoundSignal, readIssueWatchSignal } from '../src/core/issue-watch-signal.js';
import { githubAlertPath, handledLine, readGithubAlertState, SECURITY_DECK_PREFIX, SECURITY_NOBODY_MS, SecurityNoticeBook, securityAlertOf } from '../src/core/security-notices.js';
import { addCue, cueOfAction, NO_CUES, type SoundCue } from '../src/core/sound-cues.js';
import { answerDeck } from '../src/main/deck-answer.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { SoundCuesContext, type SoundCuesView } from '../src/renderer/sound-cues-context.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';
import { rmHome } from './helpers/mail.js';

/**
 * A SECURITY ALERT IS NEVER A CHIP THAT VANISHES (Tynn #1118; the owner, 2026-12-16: clicking the red-shield chip on the
 * Dashboard cleared it and showed nothing — he had no idea what the alert was or how to act). Clicking a chip opens what
 * it is about (title, repo, severity, the link, who handled it if an agent did); only its × clears it. An alert stays
 * until GITHUB says it is closed (fixed or dismissed), read back from GitHub itself: an agent's word closes nothing, and is
 * said beside it: "tynn says: … (still open on GitHub)".
 *
 * WHO IS ASKED changed with Tynn #1195: an alert an agent was handed asks the person nothing
 * (security-alerts-agents-first-1195.test.tsx). Here no agent was handed any, so each asks the person: ACTION NEEDED (Tynn #1068's
 * class: a persistent toast with its own buttons, counted where they look), whatever an agent says of it.
 */
const raw = (n: number, extra: Record<string, unknown> = {}) => ({ kind: 'code-scanning', key: `acme/app:code-scanning:${n}`, number: n, title: `Uncontrolled data used in path expression ${n}`, url: `https://github.com/acme/app/security/code-scanning/${n}`, updatedAt: 't', owner: 'acme', repo: 'app', severity: 'high', ...extra });
const ENTRY = parseIssueWatchEntry({ projectId: 'proj_1', items: [raw(7), raw(8, { severity: 'medium' }), { ...raw(9), kind: 'issue', key: 'acme/app:issue:9' }], feedbackItems: [] })!;
const [SEC7, SEC8, ISSUE9] = ENTRY.items as [IwItem, IwItem, IwItem];
const NOW = 1_800_000_000_000;
/**
 * Alerts as genie-host hears them: added the moment they arrive (`at` is that moment). `later` is that much time passing, by
 * default the minute an agent may take to be handed one (Tynn #1195), then the host's look at what time alone changes.
 */
function heard(...alerts: ReturnType<typeof securityAlertOf>[]) {
    let now = NOW;
    const book = new SecurityNoticeBook({ now: () => now });
    if (alerts.length > 0) book.add(alerts);
    return { book, later: (ms: number = SECURITY_NOBODY_MS) => { now += ms; book.tick(); } };
}
/** ...no agent was handed any, and the minute is over. */
function unhanded(...alerts: ReturnType<typeof securityAlertOf>[]): SecurityNoticeBook {
    const { book, later } = heard(...alerts);
    later();
    return book;
}

describe('the alerts a batch raised', () => {
    it('are the NEW security items only, with what the person needs to act on them', () => {
        const events: IwEvent[] = [{ kind: 'security.new', item: SEC7 }, { kind: 'issue.new', item: ISSUE9 }, { kind: 'security.updated', item: SEC8 }, { kind: 'security.new', item: SEC8 }];
        expect(issueWatchSecurityAlerts(events).map((i) => i.key)).toEqual([SEC7.key, SEC8.key]);
        expect(securityAlertOf(SEC7, NOW)).toEqual({ key: SEC7.key, kind: 'code-scanning', number: 7, ref: 'acme/app#7', title: SEC7.title, repo: 'acme/app', severity: 'high', url: SEC7.url, at: NOW, handled: null, github: null });
    });
});

describe('a security alert no agent was handed is ACTION NEEDED until GitHub says it is closed', () => {
    it('ACTION: a persistent toast of Genie\'s with Open on GitHub and Dismiss, counted in Needs you', () => {
        const { book, later } = heard();
        expect(book.add([securityAlertOf(SEC7, NOW)])).toBe(true);
        // Until the minute is over an agent may still take it (Tynn #1195): listed, and nobody is asked.
        later(SECURITY_NOBODY_MS - 1);
        expect(book.items().map((i) => [noticeClass(i), i.listed])).toEqual([['info', 'quiet']]);
        expect(needsYouCount(book.items())).toBe(0);
        later(1);
        const item = book.items()[0]!;
        expect(item.id).toBe(`${SECURITY_DECK_PREFIX}${SEC7.key}`);
        expect(item.source).toBe('genie');
        expect(noticeClass(item)).toBe('action');
        expect(isNoticeToast(item, new Set())).toBe(true);
        expect(needsYouCount([item])).toBe(1);
        expect(item.title).toMatch(/Security alert/);
        expect(item.title).toContain(SEC7.title);
        expect(item.why).toMatch(/high/i);
        expect(item.why).toContain('acme/app');
        expect(item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : []).toEqual(['Open on GitHub', 'Dismiss']);
    });

    it('one alert is one notice, however often it is heard', () => {
        const book = unhanded(securityAlertOf(SEC7, NOW));
        expect(book.add([securityAlertOf(SEC7, NOW + 1)])).toBe(false);
        expect(book.items()).toHaveLength(1);
    });

    it('AN AGENT\'S WORD IS NOT ENOUGH: open on GitHub + a handled mark still ASKS, and says "tynn says: … (still open on GitHub)"', () => {
        const { book, later } = heard();
        const changed = vi.fn();
        book.onChange(changed);
        book.add([securityAlertOf(SEC7, NOW)]);
        expect(book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW + 5 })).toEqual({ key: SEC7.key });
        expect(book.handled('acme/app#99', { by: 'tynn', verb: 'dismissed', note: 'x', at: NOW })).toBeNull();
        expect(changed).toHaveBeenCalledTimes(2);
        // The minute is over and no agent was handed it: that is told too.
        later();
        expect(changed).toHaveBeenCalledTimes(3);
        // GitHub read it back as OPEN: still ACTION, still counted, the agent's word beside it.
        expect(book.githubSays(`${SECURITY_DECK_PREFIX}${SEC7.key}`, { state: 'open', reason: null })).toBe(true);
        const seven = book.items().find((i) => i.id.endsWith(SEC7.key))!;
        expect(noticeClass(seven)).toBe('action');
        expect(seven.handled).toBe('tynn says: test-only false positive (still open on GitHub)');
        expect(seven.closedOnGitHub).toBeUndefined();
        expect(seven.why).toContain('tynn says: test-only false positive (still open on GitHub)');
        expect(needsYouCount(book.items())).toBe(1);
        // Not read back yet: the same — an agent's mark alone never turns it INFO.
        const fresh = unhanded(securityAlertOf(SEC7, NOW));
        fresh.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        expect(noticeClass(fresh.items()[0]!)).toBe('action');
        expect(needsYouCount(fresh.items())).toBe(1);
        expect(handledLine({ by: 'atlas', verb: 'fixed', note: '' })).toBe('atlas fixed it');
    });

    it('CLOSED ON GITHUB (fixed or dismissed there): INFO, not counted, the agent\'s note beside it', () => {
        const { book, later } = heard(securityAlertOf(SEC7, NOW), securityAlertOf(SEC8, NOW));
        later();
        // CONTROL: open, they ask (one notice for the two, Tynn #1195).
        expect(needsYouCount(book.items())).toBe(1);
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        expect(book.githubSays(`${SECURITY_DECK_PREFIX}${SEC7.key}`, { state: 'closed', reason: 'dismissed' })).toBe(true);
        expect(book.githubSays(`${SECURITY_DECK_PREFIX}${SEC8.key}`, { state: 'closed', reason: 'fixed' })).toBe(true);
        const [seven, eight] = [SEC7, SEC8].map((a) => book.items().find((i) => i.id.endsWith(a.key))!);
        expect(noticeClass(seven!)).toBe('info');
        expect(seven!.closedOnGitHub).toBe(true);
        expect(seven!.handled).toBe('Closed on GitHub (dismissed) · tynn: test-only false positive');
        expect(eight!.handled).toBe('Closed on GitHub (fixed)');
        expect(needsYouCount(book.items())).toBe(0);
        // Reopened on GitHub it is a new alert (Tynn #1195): an agent has its minute again, then the person is asked.
        book.githubSays(`${SECURITY_DECK_PREFIX}${SEC8.key}`, { state: 'open', reason: null });
        later(SECURITY_NOBODY_MS - 1);
        expect(needsYouCount(book.items())).toBe(0);
        later(1);
        expect(needsYouCount(book.items())).toBe(1);
        expect(waitsOnPerson(book.items().find((i) => i.id.endsWith(SEC8.key))!)).toBe(true);
    });

    it('GitHub\'s own alert, re-read: the path per kind, its state read strictly, a failed read changes nothing', async () => {
        const dep = securityAlertOf({ ...SEC7, kind: 'dependabot', key: 'acme/app:dependabot:3', number: 3 }, NOW);
        const sec = securityAlertOf({ ...SEC7, kind: 'secret-scanning', key: 'acme/app:secret-scanning:4', number: 4 }, NOW);
        expect(githubAlertPath(securityAlertOf(SEC7, NOW))).toBe('/repos/acme/app/code-scanning/alerts/7');
        expect(githubAlertPath(dep)).toBe('/repos/acme/app/dependabot/alerts/3');
        expect(githubAlertPath(sec)).toBe('/repos/acme/app/secret-scanning/alerts/4');
        expect(githubAlertPath({ ...dep, repo: 'acme/../x' })).toBeNull();
        expect(githubAlertPath({ ...dep, number: null })).toBeNull();
        expect(readGithubAlertState('code-scanning', { state: 'dismissed', dismissed_reason: 'false positive' })).toEqual({ state: 'closed', reason: 'dismissed: false positive' });
        expect(readGithubAlertState('code-scanning', { state: 'fixed' })).toEqual({ state: 'closed', reason: 'fixed' });
        expect(readGithubAlertState('dependabot', { state: 'auto_dismissed' })).toEqual({ state: 'closed', reason: 'auto-dismissed' });
        expect(readGithubAlertState('secret-scanning', { state: 'resolved', resolution: 'revoked' })).toEqual({ state: 'closed', reason: 'resolved: revoked' });
        expect(readGithubAlertState('dependabot', { state: 'open' })).toEqual({ state: 'open', reason: null });
        expect(readGithubAlertState('dependabot', { nope: 1 })).toBeNull();
        expect(readGithubAlertState('dependabot', null)).toBeNull();

        const book = unhanded(securityAlertOf(SEC7, NOW), dep, sec);
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        const asked: string[] = [];
        const read = async (path: string): Promise<unknown> => {
            asked.push(path);
            if (path.includes('code-scanning')) return { state: 'open' };
            if (path.includes('dependabot')) return { state: 'fixed' };
            throw new Error('403: Resource not accessible by integration');
        };
        await book.recheck(read);
        expect(asked.sort()).toEqual(['/repos/acme/app/code-scanning/alerts/7', '/repos/acme/app/dependabot/alerts/3', '/repos/acme/app/secret-scanning/alerts/4']);
        const byKey = (k: string) => book.items().find((i) => i.id === `${SECURITY_DECK_PREFIX}${k}`)!;
        expect(waitsOnPerson(byKey(SEC7.key))).toBe(true);
        expect(waitsOnPerson(byKey('acme/app:dependabot:3'))).toBe(false);
        expect(byKey('acme/app:dependabot:3').closedOnGitHub).toBe(true);
        // GitHub could not be read (no permission, signed out): it keeps asking — never closed on a guess.
        expect(waitsOnPerson(byKey('acme/app:secret-scanning:4'))).toBe(true);
        // The two still open are one notice (Tynn #1195).
        expect(needsYouCount(book.items())).toBe(1);
        // A closed one is not read again.
        asked.length = 0;
        await book.recheck(read);
        expect(asked).not.toContain('/repos/acme/app/dependabot/alerts/3');
    });

    it('Open on GitHub opens the alert\'s own page; Dismiss puts it away', async () => {
        const book = unhanded(securityAlertOf(SEC7, NOW));
        const item = book.items()[0]!;
        expect(resolveDeckAnswer(item, 'open', '')).toEqual({ kind: 'open-security-alert', id: item.id, url: SEC7.url });
        expect(resolveDeckAnswer(item, 'dismiss', '')).toEqual({ kind: 'dismiss-security-alert', id: item.id });
        const opened: string[] = [];
        const ports = {
            deckItems: () => book.items(),
            attention: { answer: async () => {}, pending: () => [], lists: { done: async () => true } },
            approvals: { resolve: () => true },
            inbox: { unread: () => [], receive: async () => [] },
            openExternal: async (url: string) => { opened.push(url); },
            securityNotices: { dismiss: (id: string) => book.dismiss(id) },
        } as unknown as Parameters<typeof answerDeck>[1];
        await answerDeck({ kind: 'deck.answer', item: { id: item.id, revision: 0 }, optionId: 'open', note: '' } as never, ports);
        expect(opened).toEqual([SEC7.url]);
        expect(book.items()).toHaveLength(1);
        await answerDeck({ kind: 'deck.answer', item: { id: item.id, revision: 0 }, optionId: 'dismiss', note: '' } as never, ports);
        expect(book.items()).toHaveLength(0);
    });
});

describe('kept across a restart (IssueWatch says an alert once)', () => {
    it('an alert not dealt with, a handled mark and a Dismiss survive genie-host restarting', () => {
        let disk: unknown = null;
        const book = new SecurityNoticeBook({ load: () => disk, save: (f) => { disk = JSON.parse(JSON.stringify(f)); } });
        book.add([securityAlertOf(SEC7, NOW), securityAlertOf(SEC8, NOW)]);
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        book.githubSays(`${SECURITY_DECK_PREFIX}${SEC7.key}`, { state: 'closed', reason: 'dismissed' });
        book.dismiss(`${SECURITY_DECK_PREFIX}${SEC8.key}`);
        const again = new SecurityNoticeBook({ load: () => disk, save: () => {} });
        expect(again.items().map((i) => [i.id, i.handled ?? null])).toEqual([[`${SECURITY_DECK_PREFIX}${SEC7.key}`, 'Closed on GitHub (dismissed) · tynn: test-only false positive']]);
        // The dismissed one is not raised again when IssueWatch says it again.
        expect(again.add([securityAlertOf(SEC8, NOW + 9)])).toBe(false);
        // A kept alert whose link is not GitHub's page is dropped, never drawn.
        const tampered = new SecurityNoticeBook({ load: () => ({ alerts: [{ ...securityAlertOf(SEC7, NOW), url: 'file:///etc/passwd' }], dismissed: [] }) });
        expect(tampered.items()).toEqual([]);
    });
});

describe('the notice, as the person sees it: a toast (Tynn #1068)', () => {
    it('ACTION: its toast says Needs you, the alert, its severity and repo, with Open on GitHub and Dismiss', () => {
        const book = unhanded(securityAlertOf(SEC7, NOW));
        const html = drawNoticeToasts(book.items(), NOW);
        const toast = html.slice(html.indexOf(`data-notice-toast="${SECURITY_DECK_PREFIX}${SEC7.key}"`));
        expect(toast).toMatch(/^data-notice-toast="[^"]+" data-notice-class="action"/);
        expect(toast).toContain('data-notice-needs');
        expect(toast).toContain(SEC7.title);
        expect(toast).toMatch(/data-approval-option="open"/);
        expect(toast).toMatch(/data-approval-option="dismiss"/);
    });

    it('OPEN ON GITHUB, an agent says it handled it: the toast STILL asks (Needs you), with the agent\'s word', () => {
        const book = unhanded(securityAlertOf(SEC7, NOW));
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        book.githubSays(`${SECURITY_DECK_PREFIX}${SEC7.key}`, { state: 'open', reason: null });
        const html = drawNoticeToasts(book.items(), NOW);
        expect(html).toMatch(/data-notice-class="action"/);
        expect(html).toContain('data-notice-needs');
        expect(html).toContain('tynn says: test-only false positive (still open on GitHub)');
    });

    it('CLOSED ON GITHUB: no toast (Tynn #1195), and its own item says so with the agent\'s note', () => {
        const book = unhanded(securityAlertOf(SEC7, NOW));
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        book.githubSays(`${SECURITY_DECK_PREFIX}${SEC7.key}`, { state: 'closed', reason: 'dismissed' });
        expect(drawNoticeToasts(book.items(), NOW)).not.toContain('data-notice-toast=');
        expect(book.items().map((i) => i.handled)).toEqual(['Closed on GitHub (dismissed) · tynn: test-only false positive']);
    });
});

describe('the chip carries the alert', () => {
    it('the sound signal names the alerts it is for, and a window reads them back strictly', () => {
        const signal = issueWatchSoundSignal('ghsecurity', [securityAlertOf(SEC7, NOW)]);
        const read = readIssueWatchSignal(JSON.parse(JSON.stringify(signal)));
        expect(read?.sound).toBe('ghsecurity');
        expect(read?.alerts).toEqual([{ ref: 'acme/app#7', title: SEC7.title, repo: 'acme/app', severity: 'high', url: SEC7.url, deckId: `${SECURITY_DECK_PREFIX}${SEC7.key}` }]);
        // A URL that is not GitHub's https page is not carried: the chip's link is never a door to anything else.
        const bad = readIssueWatchSignal({ kind: 'issuewatch', sound: 'ghsecurity', alerts: [{ ref: 'a#1', title: 't', repo: 'a', severity: null, url: 'javascript:alert(1)', deckId: 'x' }] });
        expect(bad?.alerts).toEqual([]);
        expect(readIssueWatchSignal({ kind: 'issuewatch', sound: 'ghpr' })?.alerts).toEqual([]);
    });

    it('the cue keeps them', () => {
        const about = [{ ref: 'acme/app#7', title: SEC7.title, repo: 'acme/app', severity: 'high', url: SEC7.url, deckId: `${SECURITY_DECK_PREFIX}${SEC7.key}` }];
        const cue = cueOfAction({ agentId: null, kind: 'ghsecurity', alerts: about }, [], NOW, 'c1');
        expect(cue?.about).toEqual(about);
    });
});

describe('opening an alert\'s row (the Dashboard\'s Activity, Tynn #1134; was its chip) shows what it is about; only its × clears it (the owner\'s report)', () => {
    const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const ABOUT = { ref: 'acme/app#7', title: SEC7.title, repo: 'acme/app', severity: 'high', url: SEC7.url, deckId: `${SECURITY_DECK_PREFIX}${SEC7.key}` };
    const CUES = addCue(NO_CUES, cueOfAction({ agentId: null, kind: 'ghsecurity', alerts: [ABOUT] }, [], NOW, 'cue-sec')!);
    const click = (el: Element | null) => { expect(el).not.toBeNull(); act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
    function draw(view: Partial<SoundCuesView>) {
        const onSee = vi.fn();
        const onClear = vi.fn(async () => ({ ok: true as const }));
        const onOpen = vi.fn();
        const onOpenLink = vi.fn();
        act(() => {
            root.render(<SoundCuesContext.Provider value={{ cues: CUES, osAgentId: null, onSee, onClear, onOpen, onOpenLink, ...view }}><ActivityTab /></SoundCuesContext.Provider>);
        });
        return { onSee, onClear, onOpen, onOpenLink };
    }

    it('a click on the shield chip shows its title, repo, severity and link, and clears NOTHING', () => {
        const { onSee, onClear, onOpenLink } = draw({});
        click(host.querySelector('[data-cue-open="cue-sec"]'));
        expect(onSee).not.toHaveBeenCalled();
        const detail = document.querySelector('[data-cue-detail="cue-sec"]');
        expect(detail).not.toBeNull();
        // A popover, portaled out of the row: the board's width (it scrolls sideways at 1050) never clips it.
        expect(detail!.closest('[data-activity-row]')).toBeNull();
        // Said once: the event, then each alert under it (not "Security alert — Security alert: …").
        expect(detail!.querySelector('[data-cue-detail-heading]')?.textContent).toBe('Security alert');
        expect(detail!.textContent).toContain(SEC7.title);
        expect(detail!.textContent).toContain('acme/app');
        expect(detail!.textContent).toMatch(/high/i);
        expect(host.querySelector('[data-activity-row]')?.getAttribute('data-cue-seen')).toBe('false');
        click(detail!.querySelector(`[data-cue-link="${SEC7.url}"]`));
        expect(onOpenLink).toHaveBeenCalledWith(SEC7.url);
        expect(onSee).not.toHaveBeenCalled();
        expect(onClear).not.toHaveBeenCalled();
    });

    it('only the × clears it', async () => {
        const { onClear } = draw({});
        click(host.querySelector('[data-activity-clear="cue-sec"]'));
        expect(onClear).toHaveBeenCalledWith(['cue-sec']);
        await act(async () => { await Promise.resolve(); });
    });

    it('handled by an agent: the chip says so, and the detail says who and why', () => {
        // Still open on GitHub: the chip says what the agent said, and that it is still open (marked so, not as done).
        draw({ handledOf: (deckId: string) => (deckId === ABOUT.deckId ? { line: 'tynn says: test-only false positive (still open on GitHub)', closed: false } : null) });
        expect(host.querySelector('[data-cue-handled-chip]')?.textContent).toContain('tynn says: test-only false positive (still open on GitHub)');
        expect(host.querySelector('[data-cue-handled-chip]')?.getAttribute('data-cue-closed')).toBe('false');
        click(host.querySelector('[data-cue-open="cue-sec"]'));
        expect(document.querySelector('[data-cue-detail="cue-sec"] [data-cue-handled]')?.textContent).toContain('(still open on GitHub)');
        // Closed on GitHub: said as closed.
        draw({ handledOf: () => ({ line: 'Closed on GitHub (dismissed) · tynn: test-only false positive', closed: true }) });
        expect(host.querySelector('[data-cue-handled-chip]')?.getAttribute('data-cue-closed')).toBe('true');
    });

    it('a chip with nowhere to go (no agent, no workspace, no alert) opens its detail too, never a silent clear', () => {
        const machine: SoundCue[] = [...addCue(NO_CUES, { id: 'cue-tool', kind: 'ghsecurity', workspaceId: null, agentId: null, who: 'Toolchain', detail: 'Security alert: node is under its security floor', at: NOW })];
        const { onSee, onOpen } = draw({ cues: machine });
        click(host.querySelector('[data-cue-open="cue-tool"]'));
        expect(onSee).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
        expect(document.querySelector('[data-cue-detail="cue-tool"]')?.textContent).toContain('node is under its security floor');
    });

    it('a chip about an agent still goes to it, and the click alone clears nothing (App\'s onOpen sees nothing)', () => {
        const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf8');
        const open = app.slice(app.indexOf('onOpen: (cue: SoundCue'), app.indexOf('onSee: (ids: readonly string[])'));
        expect(open).not.toMatch(/seeCues|seeAgent/);
    });
});

describe('an agent says it handled an alert (checkIssues action: handled)', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie2-sec-1118-')); });
    afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

    it('records who handled which alert, and how; an alert it does not know is said so', async () => {
        const inbox = await InboxStore.open(dir);
        const attention = await AttentionStore.open(dir, inbox);
        const tynn = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'claude', name: 'tynn' });
        const caller: Caller = { agentId: tynn.id, agentName: 'tynn', workspaceId: 'tynn', workspacePath: '/w/tynn' };
        const summary: IssueWatchSummary = { state: 'live', linked: true, entry: ENTRY };
        const marks: unknown[] = [];
        const t = genieTools({
            inbox, attention, roster: () => [tynn], resolveCaller: (id) => (id === 't-tynn' ? caller : null),
            userActive: () => true, glow: () => true, thumbsUp: () => {},
            issueWatch: { forWorkspace: () => summary },
            securityNotices: {
                handled: (workspaceId: string, ref: string, mark: { by: string; verb: string; note: string }) => { marks.push({ workspaceId, ref, ...mark }); return ref === 'acme/app#7'; },
            },
        });
        const call = async (args: JsonObject) => JSON.parse((await t.find((x) => x.definition.name === 'checkIssues')!.handler(args, { server: 'genie', tool: 'checkIssues', headers: {} })).text) as Record<string, unknown>;
        const ok = await call({ terminalId: 't-tynn', action: 'handled', ref: 'acme/app#7', outcome: 'dismissed', note: 'test-only false positive' });
        expect(ok.ok).toBe(true);
        // The agent is told its word does not close it: GitHub does.
        expect(String(ok.said)).toMatch(/still open on GitHub/);
        expect(String(ok.note)).toMatch(/until GitHub says the alert is closed/);
        expect(marks).toEqual([{ workspaceId: 'tynn', ref: 'acme/app#7', by: 'tynn', verb: 'dismissed', note: 'test-only false positive' }]);
        const unknown = await call({ terminalId: 't-tynn', action: 'handled', ref: 'acme/app#99', outcome: 'fixed', note: '' });
        expect(unknown.ok).toBe(false);
        expect(String(unknown.reason)).toMatch(/acme\/app#99/);
        const noRef = await call({ terminalId: 't-tynn', action: 'handled', note: 'x' });
        expect(noRef.ok).toBe(false);
        const schema = t.find((x) => x.definition.name === 'checkIssues')!.definition.inputSchema as { properties: Record<string, unknown> };
        expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(['action', 'ref', 'outcome', 'note']));
    });
});
