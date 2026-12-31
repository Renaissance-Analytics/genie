// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import { DECK_ITEM_GONE, isDeckItemGone } from '../src/core/deck-answer-wire.js';
import { LimitAlertService, LimitNoticeBook, limitNoticeTitle, type LimitAlertSignal, type RateLimitAlert } from '../src/core/limit-alerts.js';
import type { AccountHeadroom } from '../src/core/headroom-board.js';
import type { WindowReading } from '../src/core/headroom.js';
import { rememberGone, withoutGone } from '../src/core/waiting.js';
import { Dashboard, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';

/**
 * WHAT NEEDS THE PERSON IS AT THE TOP, AND WHAT NO LONGER WAITS IS GONE (Tynn issue #770; the owner, 2026-11-29: "WHY ARE
 * THESE STUPID NOTIFICATIONS STILL AT THE BOTTOM OF THE DASHBOARD"). Three defects in one screenshot:
 *  1. the Genie row (items that belong to no agent) sat under every agent, so it was never seen;
 *  2. a rate-limit notice whose window had reset stayed in the window's list (nothing told it to go), and its Dismiss then
 *     answered with "This is no longer waiting here…" in red instead of clearing it;
 *  3. the notice named the account by its email.
 * Names are RFC 2606 fixtures.
 */
const NOW = 1_760_000_000_000;
const HOUR = 3_600_000;
const QUIET: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false };
const noop = () => {};

const row = (over: Partial<AgentRow>): AgentRow => ({
    id: 'x', name: 'x', provider: 'claude', workspaceId: 'ws_atlas', fidelity: 'declared', state: 'working', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const ROWS = [row({ id: 'a_meridian', name: 'meridian' }), row({ id: 'a_ember', name: 'ember' })];
const WORKSPACES = [{ id: 'ws_atlas', path: '/w/atlas.example', name: 'atlas.example' }];
const NOTICE: DeckItem = {
    id: 'genie:limit-alert:al_1:acct:7d:1', source: 'genie', agentId: null, agentName: null, workspaceId: null,
    title: '95% of the weekly window used', blocking: false, priority: 'normal', at: NOW,
    answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] }, forwardedFrom: null,
};
const waiting = (over: Partial<DashboardWaiting> = {}): DashboardWaiting => ({ items: [NOTICE], signals: QUIET, answering: null, onAnswer: noop, onOpenItem: noop, now: NOW, ...over });
const ssr = (w: DashboardWaiting) => renderToStaticMarkup(<Dashboard rows={ROWS} workspaces={WORKSPACES} onOpenAgent={noop} onAddAgent={noop} waiting={w} />);

describe('the notice is not a Dashboard row at all (Tynn #1068 replaced the row at the top)', () => {
    it('neither at the top nor at the bottom: no Genie row, and the notice is not drawn on the board', () => {
        const html = ssr(waiting());
        expect(html).not.toContain('data-waiting-genie');
        expect(html).not.toContain(`data-deck-item="${NOTICE.id}"`);
        // CONTROL: the board itself is drawn, with its agents.
        expect(html).toContain('data-agent="a_meridian"');
    });
});

describe('a notice whose window resets leaves the list at that moment', () => {
    afterEach(() => { vi.useRealTimers(); });
    const signal = (expiresAtMs: number): LimitAlertSignal => ({ kind: 'limit-alert', id: 'genie:limit-alert:al_1:acct:7d:1', at: NOW, expiresAtMs, alertId: 'al_1', sound: 'alert-vega', title: '95% of the weekly window used', body: 'b', provider: 'claude' });

    it('its book says it changed when the window resets, and forgets it on disk', () => {
        vi.useFakeTimers({ now: NOW });
        const disk: { notices: unknown } = { notices: [] };
        const book = new LimitNoticeBook(() => disk.notices, (n) => { disk.notices = JSON.parse(JSON.stringify(n)); });
        book.record(signal(NOW + HOUR));
        let heard = 0;
        book.onChange(() => { heard++; });
        vi.advanceTimersByTime(HOUR - 1);
        // CONTROL: before the reset it is still there and nothing was said.
        expect(heard).toBe(0);
        expect(book.items(Date.now())).toHaveLength(1);
        vi.advanceTimersByTime(2);
        expect(heard).toBe(1);
        expect(book.items(Date.now())).toEqual([]);
        expect(disk.notices).toEqual([]);
    });

    it('a notice loaded from disk that has already expired is forgotten on the next tick, and one still live is timed', () => {
        vi.useFakeTimers({ now: NOW });
        const live = { id: 'genie:limit-alert:live', title: 't', body: 'b', at: NOW, expiresAtMs: NOW + HOUR };
        const dead = { id: 'genie:limit-alert:dead', title: 't', body: 'b', at: NOW - 2 * HOUR, expiresAtMs: NOW - HOUR };
        const disk: { notices: unknown } = { notices: [live, dead] };
        const book = new LimitNoticeBook(() => disk.notices, (n) => { disk.notices = JSON.parse(JSON.stringify(n)); });
        let heard = 0;
        book.onChange(() => { heard++; });
        vi.advanceTimersByTime(0);
        expect(heard).toBe(1);
        expect((disk.notices as { id: string }[]).map((n) => n.id)).toEqual([live.id]);
        vi.advanceTimersByTime(HOUR + 1);
        expect(heard).toBe(2);
        expect(disk.notices).toEqual([]);
    });
});

describe('an item the host says is gone leaves the window’s list', () => {
    it('the host’s gone answers are recognised, and nothing else is', () => {
        expect(isDeckItemGone(DECK_ITEM_GONE)).toBe(true);
        expect(isDeckItemGone(`Error invoking remote method 'features:act': Error: ${DECK_ITEM_GONE}`)).toBe(true);
        expect(isDeckItemGone('This question is no longer waiting: it was answered, dismissed or withdrawn. Nothing was sent.')).toBe(true);
        expect(isDeckItemGone('no rate-limit notice genie:limit-alert:x')).toBe(false);
        expect(isDeckItemGone('your note cannot reach the agent from here')).toBe(false);
    });

    it('a Dismiss refused as gone drops the item; another refusal keeps it, with its words', () => {
        const other: DeckItem = { ...NOTICE, id: 'genie:other' };
        const gone = rememberGone(new Set(), { itemId: NOTICE.id, reason: DECK_ITEM_GONE }, [NOTICE, other]);
        expect(withoutGone([NOTICE, other], gone).map((i) => i.id)).toEqual(['genie:other']);
        const kept = rememberGone(new Set(), { itemId: NOTICE.id, reason: 'the restart was refused' }, [NOTICE, other]);
        expect(withoutGone([NOTICE, other], kept).map((i) => i.id)).toEqual([NOTICE.id, 'genie:other']);
    });

    it('once the host’s own list no longer has it, the window forgets the id too', () => {
        const gone = rememberGone(new Set(), { itemId: NOTICE.id, reason: DECK_ITEM_GONE }, [NOTICE]);
        expect([...rememberGone(gone, null, [])]).toEqual([]);
    });

    it('the Dashboard does not draw an item answered as gone, nor its red line', () => {
        const html = ssr(waiting({ formRefusal: { itemId: NOTICE.id, reason: DECK_ITEM_GONE }, gone: new Set([NOTICE.id]) }));
        expect(html).not.toContain(`data-deck-item="${NOTICE.id}"`);
        expect(html).not.toContain('no longer waiting here');
        expect(html).not.toContain('data-waiting-genie');
    });
});

describe('a rate-limit notice names no account email', () => {
    const alert: RateLimitAlert = { id: 'al_1', thresholdPct: 90, window: 'any', sound: 'alert-vega' };
    const reading: WindowReading = { refreshed: false, window: '7d', leftPct: 5, over: false, resetsAtMs: NOW + HOUR };
    const account: AccountHeadroom = { provider: 'claude', accountId: 'account_a', runId: 'r', windows: [reading], room: { plan: null, window: '7d', leftPct: 5, resetsAtMs: NOW + HOUR, over: false, windows: [] } };

    it('the title is the figure and the window; the provider rides as its logo, never a name or an address', () => {
        const said: LimitAlertSignal[] = [];
        new LimitAlertService({ load: () => ({}), accounts: () => [account], alerts: () => [alert], save: noop, emit: (s) => said.push(s), now: () => NOW }).check();
        expect(said).toHaveLength(1);
        expect(said[0]!.title).toBe('95% of the weekly window used');
        expect(said[0]!.title).not.toContain('@');
        expect(said[0]!.provider).toBe('claude');
        const book = new LimitNoticeBook(() => [], noop);
        book.record(said[0]!);
        expect(book.items(NOW)[0]).toMatchObject({ provider: 'claude', title: '95% of the weekly window used' });
    });

    it('a notice kept before the fix, its title led by an address, is drawn without it', () => {
        const kept = [{ id: 'genie:limit-alert:old', title: 'ops@example.test: 95% of the weekly window used', body: 'b', at: NOW, expiresAtMs: Date.now() + HOUR }];
        const book = new LimitNoticeBook(() => kept, noop);
        expect(book.items(Date.now())[0]!.title).toBe('95% of the weekly window used');
        book.close();
        // CONTROL: a title with no address, and a colon later on, is left as it is.
        expect(limitNoticeTitle('Work account: 95% of the weekly window used')).toBe('Work account: 95% of the weekly window used');
        expect(limitNoticeTitle('95% of the weekly window used')).toBe('95% of the weekly window used');
    });

    it('the notice’s toast draws the provider logo (Tynn #1068: a notice is a toast, not a Dashboard row)', () => {
        const html = drawNoticeToasts([{ ...NOTICE, provider: 'claude' }], NOW);
        const at = html.indexOf(`data-notice-toast="${NOTICE.id}"`);
        expect(at).toBeGreaterThan(-1);
        expect(html.slice(at)).toMatch(/data-deck-provider="claude"/);
        // CONTROL: the same notice without a provider draws no logo, so the match above is the provider's.
        expect(drawNoticeToasts([NOTICE], NOW)).not.toMatch(/data-deck-provider=/);
    });
});

describe('every notice on the Deck reaches the window when it changes', () => {
    it("genie-host touches the estate on each notice source's change, so the Dashboard is pushed the list without it", async () => {
        const { readFileSync } = await import('node:fs');
        const code = readFileSync('src/main/genie-host.ts', 'utf8');
        const list = /notices: \[([^\]]+)\]/.exec(code)?.[1] ?? '';
        const sources = [...list.matchAll(/\.\.\.(\w+)\.items\(/g)].map((m) => m[1]!);
        // CONTROL: the list is read — the ten sources the Deck carries today (what was deployed since Tynn #883, what an update did not start since Tynn #1535, security alerts since Tynn #1118, held compliance files since #511, agents that stay after a switch since #1248).
        expect(sources).toEqual(['attachHost', 'limitNotices', 'playwrightInstaller', 'phpPatchNotices', 'deployWatch', 'notStarted', 'stalledTurns', 'accountStays', 'securityNotices', 'complianceHeld']);
        const pushes = (s: string) => [`${s}.onChange(() => { phoneTouch(); })`, `${s}.onChange(() => phoneRegistry.touch())`].some((wiring) => code.includes(wiring));
        const unpushed = sources.filter((s) => !pushes(s));
        expect(unpushed).toEqual([]);
    });
});
