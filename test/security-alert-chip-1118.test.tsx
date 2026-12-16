// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { needsYouCount, noticeClass } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { issueWatchSecurityAlerts, parseIssueWatchEntry, type IssueWatchSummary, type IwEvent } from '../src/core/issue-watch.js';
import { issueWatchSoundSignal, readIssueWatchSignal } from '../src/core/issue-watch-signal.js';
import { SECURITY_DECK_PREFIX, SecurityNoticeBook, securityAlertOf, handledLine } from '../src/core/security-notices.js';
import { addCue, cueOfAction, NO_CUES, type SoundCue } from '../src/core/sound-cues.js';
import { answerDeck } from '../src/main/deck-answer.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { SoundActivity } from '../src/renderer/components/SoundCues.js';
import { SoundCuesContext, type SoundCuesView } from '../src/renderer/sound-cues-context.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';

/**
 * A SECURITY ALERT IS NEVER A CHIP THAT VANISHES (Tynn #1118; the owner, 2026-12-16: clicking the red-shield chip on the
 * Dashboard cleared it and showed nothing — he had no idea what the alert was or how to act). Clicking a chip opens what
 * it is about (title, repo, severity, the link, who handled it if an agent did); only its × clears it. A new security
 * alert is ACTION NEEDED (Tynn #1068's class: a persistent toast with its own buttons, counted where the person looks)
 * unless an agent already handled it, and then it says so: "tynn dismissed: test-only false positive".
 */
const raw = (n: number, extra: Record<string, unknown> = {}) => ({ kind: 'code-scanning', key: `acme/app:code-scanning:${n}`, number: n, title: `Uncontrolled data used in path expression ${n}`, url: `https://github.com/acme/app/security/code-scanning/${n}`, updatedAt: 't', owner: 'acme', repo: 'app', severity: 'high', ...extra });
const ENTRY = parseIssueWatchEntry({ projectId: 'proj_1', items: [raw(7), raw(8, { severity: 'medium' }), { ...raw(9), kind: 'issue', key: 'acme/app:issue:9' }], feedbackItems: [] })!;
const [SEC7, SEC8, ISSUE9] = ENTRY.items;
const NOW = 1_800_000_000_000;

describe('the alerts a batch raised', () => {
    it('are the NEW security items only, with what the person needs to act on them', () => {
        const events: IwEvent[] = [{ kind: 'security.new', item: SEC7 }, { kind: 'issue.new', item: ISSUE9 }, { kind: 'security.updated', item: SEC8 }, { kind: 'security.new', item: SEC8 }];
        expect(issueWatchSecurityAlerts(events).map((i) => i.key)).toEqual([SEC7.key, SEC8.key]);
        expect(securityAlertOf(SEC7, NOW)).toEqual({ key: SEC7.key, ref: 'acme/app#7', title: SEC7.title, repo: 'acme/app', severity: 'high', url: SEC7.url, at: NOW, handled: null });
    });
});

describe('a security alert is ACTION NEEDED until an agent handled it', () => {
    it('ACTION: a persistent toast of Genie\'s with Open on GitHub and Dismiss, counted in Needs you', () => {
        const book = new SecurityNoticeBook();
        expect(book.add([securityAlertOf(SEC7, NOW)])).toBe(true);
        const [item] = book.items();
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
        const book = new SecurityNoticeBook();
        book.add([securityAlertOf(SEC7, NOW)]);
        expect(book.add([securityAlertOf(SEC7, NOW + 1)])).toBe(false);
        expect(book.items()).toHaveLength(1);
    });

    it('HANDLED by an agent: INFO, not counted, and it says who did what — "tynn dismissed: test-only false positive"', () => {
        const book = new SecurityNoticeBook();
        const changed = vi.fn();
        book.onChange(changed);
        book.add([securityAlertOf(SEC7, NOW), securityAlertOf(SEC8, NOW)]);
        expect(book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW + 5 })).toBe(true);
        expect(book.handled('acme/app#99', { by: 'tynn', verb: 'dismissed', note: 'x', at: NOW })).toBe(false);
        expect(changed).toHaveBeenCalledTimes(2);
        const seven = book.items().find((i) => i.id.endsWith(SEC7.key))!;
        expect(noticeClass(seven)).toBe('info');
        expect(seven.handled).toBe('tynn dismissed: test-only false positive');
        expect(seven.why).toContain('tynn dismissed: test-only false positive');
        expect(needsYouCount(book.items())).toBe(1);
        expect(handledLine({ by: 'atlas', verb: 'fixed', note: '' })).toBe('atlas fixed it');
    });

    it('Open on GitHub opens the alert\'s own page; Dismiss puts it away', async () => {
        const book = new SecurityNoticeBook();
        book.add([securityAlertOf(SEC7, NOW)]);
        const [item] = book.items();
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
        book.dismiss(`${SECURITY_DECK_PREFIX}${SEC8.key}`);
        const again = new SecurityNoticeBook({ load: () => disk, save: () => {} });
        expect(again.items().map((i) => [i.id, i.handled ?? null])).toEqual([[`${SECURITY_DECK_PREFIX}${SEC7.key}`, 'tynn dismissed: test-only false positive']]);
        // The dismissed one is not raised again when IssueWatch says it again.
        expect(again.add([securityAlertOf(SEC8, NOW + 9)])).toBe(false);
        // A kept alert whose link is not GitHub's page is dropped, never drawn.
        const tampered = new SecurityNoticeBook({ load: () => ({ alerts: [{ ...securityAlertOf(SEC7, NOW), url: 'file:///etc/passwd' }], dismissed: [] }) });
        expect(tampered.items()).toEqual([]);
    });
});

describe('the notice, as the person sees it: a toast (Tynn #1068)', () => {
    it('ACTION: its toast says Needs you, the alert, its severity and repo, with Open on GitHub and Dismiss', () => {
        const book = new SecurityNoticeBook();
        book.add([securityAlertOf(SEC7, NOW)]);
        const html = drawNoticeToasts(book.items(), NOW);
        const toast = html.slice(html.indexOf(`data-notice-toast="${SECURITY_DECK_PREFIX}${SEC7.key}"`));
        expect(toast).toMatch(/^data-notice-toast="[^"]+" data-notice-class="action"/);
        expect(toast).toContain('data-notice-needs');
        expect(toast).toContain(SEC7.title);
        expect(toast).toMatch(/data-approval-option="open"/);
        expect(toast).toMatch(/data-approval-option="dismiss"/);
    });

    it('HANDLED: its toast is INFO and says who did what', () => {
        const book = new SecurityNoticeBook();
        book.add([securityAlertOf(SEC7, NOW)]);
        book.handled('acme/app#7', { by: 'tynn', verb: 'dismissed', note: 'test-only false positive', at: NOW });
        const html = drawNoticeToasts(book.items(), NOW);
        expect(html).toMatch(/data-notice-class="info"/);
        expect(html).not.toContain('data-notice-needs');
        expect(html).toContain('tynn dismissed: test-only false positive');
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

describe('clicking a chip opens what it is about; only its × clears it (the owner\'s report)', () => {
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
        const onOpen = vi.fn();
        const onOpenLink = vi.fn();
        act(() => {
            root.render(<SoundCuesContext.Provider value={{ cues: CUES, osAgentId: null, onSee, onOpen, onOpenLink, ...view }}><SoundActivity scope="dashboard" /></SoundCuesContext.Provider>);
        });
        return { onSee, onOpen, onOpenLink };
    }

    it('a click on the shield chip shows its title, repo, severity and link, and clears NOTHING', () => {
        const { onSee, onOpenLink } = draw({});
        click(host.querySelector('[data-cue-open="cue-sec"]'));
        expect(onSee).not.toHaveBeenCalled();
        const detail = host.querySelector('[data-cue-detail="cue-sec"]');
        expect(detail).not.toBeNull();
        expect(detail!.textContent).toContain(SEC7.title);
        expect(detail!.textContent).toContain('acme/app');
        expect(detail!.textContent).toMatch(/high/i);
        expect(host.querySelector('[data-cue-group]')?.getAttribute('data-cue-seen')).toBe('false');
        click(detail!.querySelector(`[data-cue-link="${SEC7.url}"]`));
        expect(onOpenLink).toHaveBeenCalledWith(SEC7.url);
        expect(onSee).not.toHaveBeenCalled();
    });

    it('only the × clears it', () => {
        const { onSee } = draw({});
        click(host.querySelector('[data-cue-see="cue-sec"]'));
        expect(onSee).toHaveBeenCalledWith(['cue-sec']);
    });

    it('handled by an agent: the chip says so, and the detail says who and why', () => {
        draw({ handledOf: (deckId: string) => (deckId === ABOUT.deckId ? 'tynn dismissed: test-only false positive' : null) });
        expect(host.querySelector('[data-cue-handled-chip]')?.textContent).toContain('tynn dismissed: test-only false positive');
        click(host.querySelector('[data-cue-open="cue-sec"]'));
        expect(host.querySelector('[data-cue-detail="cue-sec"] [data-cue-handled]')?.textContent).toContain('tynn dismissed: test-only false positive');
    });

    it('a chip with nowhere to go (no agent, no workspace, no alert) opens its detail too, never a silent clear', () => {
        const machine: SoundCue[] = [...addCue(NO_CUES, { id: 'cue-tool', kind: 'ghsecurity', workspaceId: null, agentId: null, who: 'Toolchain', detail: 'Security alert: node is under its security floor', at: NOW })];
        const { onSee, onOpen } = draw({ cues: machine });
        click(host.querySelector('[data-cue-open="cue-tool"]'));
        expect(onSee).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
        expect(host.querySelector('[data-cue-detail="cue-tool"]')?.textContent).toContain('node is under its security floor');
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
    afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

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
            issueWatch: {
                forWorkspace: () => summary,
                handled: (workspaceId: string, ref: string, mark: { by: string; verb: string; note: string }) => { marks.push({ workspaceId, ref, ...mark }); return ref === 'acme/app#7'; },
            },
        });
        const call = async (args: JsonObject) => JSON.parse((await t.find((x) => x.definition.name === 'checkIssues')!.handler(args, { server: 'genie', tool: 'checkIssues', headers: {} })).text) as Record<string, unknown>;
        const ok = await call({ terminalId: 't-tynn', action: 'handled', ref: 'acme/app#7', outcome: 'dismissed', note: 'test-only false positive' });
        expect(ok.ok).toBe(true);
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
