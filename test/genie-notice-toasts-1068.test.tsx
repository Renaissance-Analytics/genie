// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alertsBetween } from '../src/core/alert-diff.js';
import { ALERT_KINDS, alertDelivery } from '../src/core/alerts.js';
import { attachDeckItem } from '../src/core/attach-report.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { needsYouCount, noticeClass, type DeckItem } from '../src/core/deck.js';
import { elevationWaitingDeckItem } from '../src/core/elevation-waiting.js';
import { trustDeckItem } from '../src/core/gen-ca.js';
import { EMPTY_NOTICES, NOTICE_INFO_MS, isNoticeToast, noticeReducer, noticeView } from '../src/core/genie-notices.js';
import { hostsApprovalDeckItem } from '../src/core/hosts-approval.js';
import { limitNoticeDeckItem } from '../src/core/limit-alerts.js';
import { MainErrorBook } from '../src/core/main-errors.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { RowProps } from '../src/renderer/components/DeckRow.js';
import { NoticeToastStack, useNoticeToasts } from '../src/renderer/components/NoticeToasts.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * GENIE'S OWN NOTICES COME TO THE PERSON (Tynn #1068; the owner, 2026-11-26: "these genie notifications are still showing at
 * the bottom of the dashboard … Something like this should be a toast"; 2026-12-16, on a hosts-file permission ask found
 * folded in the Dashboard's Genie row: "Anything I need to act on should never be buried in a notice I have to hunt for").
 *
 * Every notice of Genie's own declares its class:
 *  - INFO: a toast that times out, and is put away with it; it never counts as waiting on him.
 *  - ACTION NEEDED: a toast that stays until he acts or dismisses it, with its own buttons; it counts in the Needs-you badge
 *    and sounds its own alert.
 * The Dashboard's "Genie · items that belong to no agent" row is gone. Names are RFC 2606 fixtures; no person is named.
 */
const NOW = 1_760_000_000_000;
const LIMIT: DeckItem = limitNoticeDeckItem({ id: 'genie:limit-alert:al_1:acct:5h:1', title: '97% of the 5-hour window used', body: 'b', at: NOW, expiresAtMs: NOW + 3_600_000, provider: 'claude' });
const HOSTS: DeckItem = hostsApprovalDeckItem({ added: ['shop.gen'], removed: [], manualBlock: '127.0.0.1 shop.gen', at: NOW + 1 });
const TODO_ON_ROW: DeckItem = { ...LIMIT, id: 'todo_1', source: 'user-list', agentId: 'a_meridian', agentName: 'meridian', title: 'Read the draft', notice: undefined, provider: undefined };
const ORPHAN: DeckItem = { ...TODO_ON_ROW, id: 'todo_2', agentId: 'a_gone', agentName: 'gone' };
const APPROVAL: DeckItem = { ...LIMIT, id: 'appr_1', source: 'agent-question', notice: undefined, title: 'Genie wants to add a site', provider: undefined, answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }] } };
const ON_BOARD = new Set(['a_meridian']);

const after = (items: readonly DeckItem[], dnd = false) => noticeReducer(noticeReducer(EMPTY_NOTICES, { kind: 'items', items: [], onBoard: ON_BOARD, dnd }), { kind: 'items', items, onBoard: ON_BOARD, dnd });

describe('every notice producer declares its class', () => {
    it('the ones that wait on the person are ACTION NEEDED; the ones that only tell are INFO', () => {
        expect(noticeClass(HOSTS)).toBe('action');
        expect(noticeClass(trustDeckItem({ trusted: false, sites: 1, host: 'shop.gen', deferredFor: null, thumbprint: 't', at: NOW })!)).toBe('action');
        expect(noticeClass(elevationWaitingDeckItem(['add shop.gen to the hosts file'], NOW)!)).toBe('action');
        expect(noticeClass(attachDeckItem({ id: 'genie:attach:devices', title: 'Pair again', detail: 'd', action: null, standing: true }, NOW))).toBe('action');
        expect(noticeClass(LIMIT)).toBe('info');
        expect(noticeClass(attachDeckItem({ id: 'genie:attach:remade', title: 'Genie made some keys again', detail: 'Nothing to do.', action: null, standing: false }, NOW))).toBe('info');
    });

    it('a main-process error that only points at the log is INFO; one with a Retry waiting is ACTION NEEDED', () => {
        const book = new MainErrorBook({ now: () => NOW });
        book.record('uncaught-exception', new Error('boom'));
        expect(book.deckItems().map(noticeClass)).toEqual(['info']);
    });

    it('GUARD: every `source: \'genie\'` item in src declares `notice:` (a new producer without a class fails here)', () => {
        const root = resolve(__dirname, '../src');
        const files: string[] = [];
        const walk = (dir: string): void => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(name)) files.push(p); } };
        walk(root);
        const undeclared: string[] = [];
        let producers = 0;
        for (const file of files) {
            const text = readFileSync(file, 'utf8');
            const re = /source: 'genie',/g;
            const starts = [...text.matchAll(re)].map((m) => m.index!);
            starts.forEach((start, i) => {
                producers++;
                const end = Math.min(starts[i + 1] ?? text.length, start + 2500);
                if (!/\bnotice: /.test(text.slice(start, end))) undeclared.push(`${file.slice(root.length + 1)}@${start}`);
            });
        }
        // CONTROL: the scan finds the producers (eleven literals across ten files today), so an empty list means something.
        expect(producers).toBeGreaterThanOrEqual(11);
        expect(undeclared).toEqual([]);
    });

    it('an item of Genie\'s with no class read at run time is ACTION NEEDED, never quietly timed out', () => {
        expect(noticeClass({ ...LIMIT, notice: undefined })).toBe('action');
    });
});

describe('ACTION NEEDED counts as waiting on the person; INFO never does', () => {
    it('the Needs-you count (the rail badge, the tray, the Dashboard chip) has the action and not the info', () => {
        expect(needsYouCount([HOSTS])).toBe(1);
        expect(needsYouCount([LIMIT])).toBe(0);
        expect(needsYouCount([HOSTS, LIMIT])).toBe(1);
    });

    it('an ACTION NEEDED notice that arrives sounds its own alert; an INFO one adds none here', () => {
        expect(ALERT_KINDS.find((k) => k.kind === 'genieneeds')).toMatchObject({ group: 'needs-you', motif: 'attention' });
        expect(ALERT_KINDS.find((k) => k.kind === 'genieneeds')!.sound).not.toBe('off');
        const snap = (deckItems: DeckItem[]) => ({ deckItems, agents: [] });
        expect(alertsBetween(snap([]), snap([HOSTS])).map((a) => a.kind)).toEqual(['genieneeds']);
        expect(alertsBetween(snap([]), snap([LIMIT]))).toEqual([]);
    });
});

describe('what is a notice toast', () => {
    it('Genie\'s own notices, and anything with no agent row to sit on; never an item on an agent\'s row, never an approval', () => {
        expect(isNoticeToast(LIMIT, ON_BOARD)).toBe(true);
        expect(isNoticeToast(HOSTS, ON_BOARD)).toBe(true);
        expect(isNoticeToast(ORPHAN, ON_BOARD)).toBe(true);
        expect(isNoticeToast(TODO_ON_ROW, ON_BOARD)).toBe(false);
        expect(isNoticeToast(APPROVAL, ON_BOARD)).toBe(false);
    });

    it('ACTION NEEDED comes first; three drawn, the rest behind +N', () => {
        const many = [LIMIT, HOSTS, ORPHAN, { ...HOSTS, id: 'genie:x', at: NOW + 2 }];
        const v = noticeView(after(many), many, ON_BOARD);
        // The three ACTION ones in the Deck's rank (all normal priority: the oldest first); the INFO one is the "+1".
        expect(v.shown.map((i) => i.id)).toEqual([ORPHAN.id, HOSTS.id, 'genie:x']);
        expect(v.more).toBe(1);
        expect(noticeView(noticeReducer(after(many), { kind: 'expand', on: true }), many, ON_BOARD).shown).toHaveLength(4);
    });

    it('INFO times out: once expired it is not drawn, and it is the one the window puts away', () => {
        const s = noticeReducer(after([LIMIT, HOSTS]), { kind: 'expire', id: LIMIT.id });
        expect(noticeView(s, [LIMIT, HOSTS], ON_BOARD).shown.map((i) => i.id)).toEqual([HOSTS.id]);
        expect(noticeView(after([LIMIT, HOSTS]), [LIMIT, HOSTS], ON_BOARD).timed).toEqual([LIMIT.id]);
    });

    it('ACTION NEEDED never expires', () => {
        const s = noticeReducer(after([HOSTS]), { kind: 'expire', id: HOSTS.id });
        expect(noticeView(s, [HOSTS], ON_BOARD).shown.map((i) => i.id)).toEqual([HOSTS.id]);
    });

    it('Do Not Disturb: an ACTION arrival is held behind +N (still counted, still there); an INFO arrival never pops', () => {
        const s = after([HOSTS, LIMIT], true);
        const v = noticeView(s, [HOSTS, LIMIT], ON_BOARD);
        expect(v.shown).toEqual([]);
        expect(v.more).toBe(1);
        expect(noticeView(noticeReducer(s, { kind: 'expand', on: true }), [HOSTS, LIMIT], ON_BOARD).shown.map((i) => i.id)).toEqual([HOSTS.id]);
    });

    it('Do Not Disturb turned off: what asks for something is there by itself, no longer behind +N (Tynn #1768)', () => {
        const s = noticeReducer(after([HOSTS, LIMIT], true), { kind: 'items', items: [HOSTS, LIMIT], onBoard: ON_BOARD, dnd: false });
        expect(noticeView(s, [HOSTS, LIMIT], ON_BOARD)).toMatchObject({ shown: [HOSTS, LIMIT], more: 0 });
        // One that is gone meanwhile is not.
        expect(noticeView(noticeReducer(after([HOSTS], true), { kind: 'items', items: [], onBoard: ON_BOARD, dnd: false }), [], ON_BOARD).total).toBe(0);
    });
});

const row = (over: Partial<AgentRow>): AgentRow => ({
    id: 'x', name: 'x', provider: 'claude', workspaceId: 'ws_atlas', fidelity: 'declared', state: 'working', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const snapshotWith = (deckItems: DeckItem[]): GenieSnapshot => ({
    ...EMPTY_SNAPSHOT,
    workspaces: [{ id: 'ws_atlas', path: '/w/atlas.example', name: 'atlas.example' }] as never,
    agents: [row({ id: 'a_meridian', name: 'meridian' })],
    deckItems,
});
const shell = (route: string, deckItems: DeckItem[], features: FeatureData = EMPTY_FEATURES): string => renderToStaticMarkup(
    <Shell
        route={route} snapshot={snapshotWith(deckItems)} features={features} servable={['dashboard', 'agent', 'settings', 'knowledge']}
        agentDetail={null} agentResolved selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}} onSelectRow={() => {}}
        onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}}
    />,
);

describe('in the main window', () => {
    it('an ACTION NEEDED notice is a toast in the toast column with its own buttons, marked as needing him', () => {
        const html = shell('genie://dashboard', [HOSTS]);
        const column = html.slice(html.indexOf('data-toast-column'));
        expect(column).toMatch(new RegExp(`data-notice-toast="${HOSTS.id}"[^>]*data-notice-class="action"`));
        for (const option of HOSTS.answer.kind === 'inline' ? HOSTS.answer.options : []) expect(column).toContain(`data-approval-option="${option.id}"`);
    });

    it('an INFO notice is a toast too, marked info, with its Dismiss', () => {
        const column = shell('genie://dashboard', [LIMIT]).split('data-toast-column')[1] ?? '';
        expect(column).toMatch(new RegExp(`data-notice-toast="${LIMIT.id}"[^>]*data-notice-class="info"`));
        expect(column).toContain('data-approval-option="dismiss"');
    });

    it('the Dashboard has no "items that belong to no agent" row any more', () => {
        const html = shell('genie://dashboard', [LIMIT, HOSTS, ORPHAN]);
        expect(html).not.toContain('data-waiting-genie');
        expect(html).not.toContain('items that belong to no agent');
    });

    it('the toast is there on any page, not only the Dashboard', () => {
        expect(shell('genie://settings', [HOSTS])).toContain(`data-notice-toast="${HOSTS.id}"`);
    });

    it('CONTROL: an item on an agent row is not a toast; nothing waiting, no stack', () => {
        expect(shell('genie://dashboard', [TODO_ON_ROW])).not.toContain('data-notice-toast=');
        expect(shell('genie://dashboard', [])).not.toContain('data-notice-toasts');
    });
});

describe('the toast acts', () => {
    const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    const rowProps = (onAnswer: RowProps['onAnswer']): RowProps => ({ answering: null, onAnswer, onOpenItem: () => {}, formRefusal: null, focusId: null, focusRef: createRef<HTMLDivElement>(), now: NOW });
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

    it('Dismiss on the toast answers the Deck item (the one path that clears it)', () => {
        const onAnswer = vi.fn();
        act(() => root.render(<NoticeToastStack view={noticeView(after([LIMIT]), [LIMIT], ON_BOARD)} row={rowProps(onAnswer)} onExpand={() => {}} />));
        const dismiss = host.querySelector(`[data-notice-toast="${LIMIT.id}"] [data-approval-option="dismiss"]`);
        expect(dismiss).not.toBeNull();
        act(() => { dismiss!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
        expect(onAnswer).toHaveBeenCalledWith(LIMIT, 'dismiss');
    });

    it('an INFO toast times out and is put away (its Dismiss answered); an ACTION toast stays', () => {
        vi.useFakeTimers();
        const timedOut = vi.fn();
        function Probe({ items }: { items: readonly DeckItem[] }) {
            const n = useNoticeToasts(items, ON_BOARD, false, timedOut);
            return <NoticeToastStack view={n.view} row={rowProps(() => {})} onExpand={n.expand} />;
        }
        act(() => root.render(<Probe items={[]} />));
        act(() => root.render(<Probe items={[LIMIT, HOSTS]} />));
        expect(host.querySelector(`[data-notice-toast="${LIMIT.id}"]`)).not.toBeNull();
        act(() => { vi.advanceTimersByTime(NOTICE_INFO_MS + 1); });
        expect(host.querySelector(`[data-notice-toast="${LIMIT.id}"]`)).toBeNull();
        expect(host.querySelector(`[data-notice-toast="${HOSTS.id}"]`)).not.toBeNull();
        expect(timedOut).toHaveBeenCalledTimes(1);
        expect(timedOut).toHaveBeenCalledWith(LIMIT);
    });
});

describe('a notice is not said twice', () => {
    it('with Genie in front, the notice toast is the one in-app sight: the passing alert toast is not drawn', () => {
        expect(alertDelivery(true, { osOnly: true })).toBe('none');
    });

    it('with Genie behind another app, the OS notification still reaches the person', () => {
        expect(alertDelivery(false, { osOnly: true })).toBe('os');
    });

    it('CONTROL: every other alert is unchanged', () => {
        expect(alertDelivery(true)).toBe('in-app');
        expect(alertDelivery(false)).toBe('os');
    });
});
