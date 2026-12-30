// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import { addCue, NO_CUES, seeCues, type NewCue, type SoundCue, type SoundCues } from '../src/core/sound-cues.js';
import { Dashboard, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext, type SoundCuesView } from '../src/renderer/sound-cues-context.js';
import { markupRoot } from './helpers/markup-text.js';

/**
 * THE DASHBOARD'S ACTIVITY TAB, DRAWN (Tynn #1134; the owner, 2026-12-18: "why am I still seeing all these notices piling up
 * in the dashboard? I don't need this in the dashboard. Add an Activity tab to the dashboard that shows these with better
 * context and in rows, not a little box at the top of the main dashboard view"). Built to mockup A, the one he picked:
 *
 * - The Dashboard has two tabs, Agents (the table, as it was) and Activity, which says how many are new and how many need
 *   him. The chip strip is GONE from the main view.
 * - Activity is one 32 px row per event: unseen dot, When, Agent, Workspace, What happened, Context, Actions (Open, Clear);
 *   day separators; seen rows dimmed. Filters: kind chips with counts, a workspace filter, Clear all; a footer with totals.
 * - What needs him has a coloured edge, a tint and a badge (amber a question, red an alert or a failed update), and its own
 *   Answer, Review or Retry in the row. Its toast and attention count are not this tab's business: they stay (#1068).
 *
 * The rows are the window's one record of what sounded (SoundCuesContext): no second store. Fixtures name no person.
 */
registerAppIcons();

const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const MIN = 60_000;
const at = (minutesAgo: number) => NOW - minutesAgo * MIN;
const row = (over: Partial<AgentRow>): AgentRow => ({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'orbitapi', fidelity: 'declared', state: 'waiting', duration: '1m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over } as AgentRow);
const ROWS: AgentRow[] = [
    row({}),
    row({ id: 'a2', name: 'orbit', provider: 'codex', workspaceId: 'orbitweb', state: 'working' }),
    row({ id: 'a3', name: 'ledger', workspaceId: 'ledger', state: 'idle' }),
];
const WORKSPACES = [
    { id: 'orbitapi', path: '/w/orbit-api', name: 'orbit-api', color: '#60a5fa' },
    { id: 'orbitweb', path: '/w/orbit-web', name: 'orbit-web', color: '#a78bfa' },
    { id: 'ledger', path: '/w/ledger-core', name: 'ledger-core', color: '#34d399' },
];
const NAMES = { agents: { a1: 'atlas', a2: 'orbit', a3: 'ledger' }, workspaces: { orbitapi: 'orbit-api', orbitweb: 'orbit-web', ledger: 'ledger-core' } };
const SECURITY = { ref: 'acme/ledger#7', title: 'Prototype pollution in deep-merge', repo: 'acme/ledger', severity: 'high', url: 'https://github.com/acme/ledger/security/dependabot/7', deckId: 'genie:security:acme/ledger:dependabot:7' };

const QUESTION: DeckItem = { id: 'q_rounding', source: 'agent-question', agentId: 'a3', agentName: 'ledger', workspaceId: 'ledger', title: "Which rounding should invoices follow: banker's or half-up?", blocking: true, priority: 'normal', at: at(31), answer: { kind: 'inline', options: [{ id: 'bankers', label: "Banker's", tone: 'neutral' }] }, forwardedFrom: null } as DeckItem;
const UPDATE_FAILED: DeckItem = { id: 'genie:cli-update:gemini', source: 'genie', agentId: null, agentName: null, workspaceId: null, title: 'The Gemini CLI update failed: npm exited 1', blocking: false, priority: 'normal', at: at(12), answer: { kind: 'inline', options: [{ id: 'retry', label: 'Retry', tone: 'neutral' }, { id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] }, forwardedFrom: null, notice: 'action' } as DeckItem;
const SECURITY_ITEM: DeckItem = { id: SECURITY.deckId, source: 'genie', agentId: null, agentName: null, workspaceId: null, title: SECURITY.title, blocking: false, priority: 'normal', at: at(9), answer: { kind: 'inline', options: [] }, forwardedFrom: null, notice: 'action' } as DeckItem;

/** Every kind of row the tab draws, mockup A's events in this window's terms. */
const EVENTS: NewCue[] = [
    { id: 'q1', kind: 'question', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Ship the rate-limit change behind a flag, or straight to main?', at: at(1) },
    { id: 'r1', kind: 'replied', workspaceId: 'orbitweb', agentId: 'a2', who: 'orbit', detail: 'Replied', context: 'Done: the settings page now saves on blur. 14 tests added, all green.', at: at(3) },
    { id: 'p1', kind: 'plans', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Plans', step: '3/6', context: 'Add a retry budget to the webhook sender', at: at(4) },
    { id: 'f1', kind: 'flowdone', workspaceId: 'ledger', agentId: null, who: null, detail: 'Ran', what: 'Nightly suite', context: 'Ran', at: at(6) },
    { id: 's1', kind: 'ghsecurity', workspaceId: null, agentId: null, who: null, detail: `Security alert: ${SECURITY.title}`, about: [SECURITY], at: at(9) },
    { id: 'u1', kind: 'genieneeds', workspaceId: null, agentId: null, who: 'Genie', detail: UPDATE_FAILED.title, deckId: UPDATE_FAILED.id, at: at(12) },
    { id: 'q2', kind: 'question', workspaceId: 'ledger', agentId: 'a3', who: 'ledger', detail: QUESTION.title, deckId: QUESTION.id, at: at(31) },
    { id: 'r2', kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', context: 'Rebased on main; two conflicts resolved, tests green.', at: at(17 * 60) },
    { id: 'p2', kind: 'plans', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Plans', step: '2/6', context: 'Map every 429 path in the sender', at: at(40 * 60) },
];
const cuesOf = (list: readonly NewCue[], seen: readonly string[] = ['r2', 'p2']): SoundCues => seeCues([...list].sort((a, b) => a.at - b.at).reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES), seen);
const SIGNALS: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState;
const waitingOf = (over: Partial<DashboardWaiting> = {}): DashboardWaiting => ({ items: [QUESTION, UPDATE_FAILED, SECURITY_ITEM], signals: SIGNALS, answering: null, onAnswer: () => {}, onOpenItem: () => {}, now: NOW, ...over });

const board = (props: Partial<Parameters<typeof Dashboard>[0]> = {}) => <Dashboard rows={ROWS} workspaces={WORKSPACES} onOpenAgent={() => {}} onAddAgent={() => {}} waiting={waitingOf()} activityNow={NOW} {...props} />;
const within = (view: Partial<SoundCuesView>, el: ReactElement) => <SoundCuesContext.Provider value={{ cues: cuesOf(EVENTS), osAgentId: null, names: NAMES, ...view }}>{el}</SoundCuesContext.Provider>;
const html = (view: Partial<SoundCuesView>, el: ReactElement) => renderToStaticMarkup(within(view, el));
const dom = (markup: string) => markupRoot(markup);
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the main Dashboard view: two tabs, and no notice strip', () => {
    it('opens on Agents, its table as it was; the Activity tab says how many are new and how many need him', () => {
        const root = dom(html({}, board()));
        expect(root.querySelector('[data-dashboard-tab="agents"]')?.getAttribute('data-selected')).toBe('true');
        expect(root.querySelector('[data-dashboard-tab="activity"]')?.getAttribute('data-selected')).toBe('false');
        // CONTROL: the table is drawn, its three agents in it.
        expect(root.querySelectorAll('[data-dashboard-list] [role="row"][data-agent]').length).toBe(3);
        // Seven unseen; four need him: two questions, the security alert, the failed update.
        expect(root.querySelector('[data-activity-new]')?.getAttribute('data-activity-new')).toBe('7');
        expect(text(root.querySelector('[data-activity-new]'))).toBe('7 new');
        expect(root.querySelector('[data-activity-needs]')?.getAttribute('data-activity-needs')).toBe('4');
        expect(text(root.querySelector('[data-activity-needs]'))).toBe('4 need you');
    });

    it('a count is its number, up to 99+: its words are its title and a reader\'s, and it has the same place whatever it is, or is not (Tynn #1611)', () => {
        const many = (n: number) => dom(html({ cues: cuesOf(Array.from({ length: n }, (_, i): NewCue => ({ id: `x${i}`, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: at(1000 - i) })), []) }, board({ waiting: waitingOf({ items: [] }) })));
        const places = (root: ParentNode) => [...root.querySelectorAll('[data-dashboard-tab] [data-tab-place]')].map((e) => e.className);
        const none = many(0);
        // Agents, Activity, and Pinned where there is one: a place each, also with nothing in it.
        expect(places(none).length).toBeGreaterThanOrEqual(2);
        expect(none.querySelector('[data-activity-new]')).toBeNull();
        for (const [n, said] of [[9, '9'], [10, '10'], [99, '99'], [100, '99+']] as const) {
            const root = many(n), pill = root.querySelector('[data-activity-new]')!;
            expect([pill.firstChild?.textContent, pill.getAttribute('title'), pill.getAttribute('data-activity-new')]).toEqual([said, `${n} new`, String(n)]);
            expect(pill.querySelector('.sr-only')?.textContent).toBe(' new');
            expect(places(root)).toEqual(places(none));
        }
        // Only how many there are gives way, and by the width of the bar alone.
        const [agents, activity] = places(none);
        expect(agents!.split(' ')).toEqual(expect.arrayContaining(['hidden', '@lg:inline-flex']));
        expect(activity!.split(' ')).not.toContain('hidden');
    });

    it('what needs him is told from what is new without its title and without its colour: it has a hand, what is new has none (Tynn #1611)', () => {
        const root = dom(html({}, board()));
        expect(root.querySelector('[data-activity-needs] svg')).not.toBeNull();
        expect(root.querySelector('[data-activity-new] svg')).toBeNull();
        expect(text(root.querySelector('[data-activity-needs]'))).toBe('4 need you');
        // One ground each: with two, the style sheet's order picked the grey one and it looked like what is new.
        const grounds = (name: string) => root.querySelector(`[data-activity-${name}]`)!.className.split(' ').filter((c) => c.startsWith('bg-'));
        expect(grounds('needs')).toEqual(['bg-[color-mix(in_srgb,var(--warning)_18%,transparent)]']);
        expect(grounds('new')).toEqual(['bg-[var(--bg-2)]']);
    });

    it('THE OWNER\'S ASK: the chip strip is gone from the main view, with seven unseen events in the store', () => {
        const markup = html({}, board());
        expect(markup).not.toContain('data-sound-activity');
        expect(markup).not.toContain('data-cue-group');
        // ...and nothing of Activity's rows is on the Agents tab either.
        expect(markup).not.toContain('data-activity-row');
        // The header keeps its title, the agents' counts and Chat ⌘J.
        const root = dom(markup);
        expect(text(root.querySelector('[data-view-header] h1'))).toBe('Dashboard');
        expect(root.querySelector('[data-view-header] [data-chip]')).not.toBeNull();
        expect(root.querySelector('[data-action="chat-genie"]')).not.toBeNull();
    });

    it('with nothing new and nothing waiting, the tab says no counts', () => {
        const root = dom(html({ cues: seeCues(cuesOf(EVENTS), EVENTS.map((e) => e.id)) }, board({ waiting: waitingOf({ items: [] }) })));
        expect(root.querySelector('[data-dashboard-tab="activity"]')).not.toBeNull();
        expect(root.querySelector('[data-activity-new]')).toBeNull();
        expect(root.querySelector('[data-activity-needs]')).toBeNull();
    });
});

describe('the Activity tab: one row per event, in the Agents table\'s row and grid', () => {
    const tab = (view: Partial<SoundCuesView> = {}, props: Partial<Parameters<typeof Dashboard>[0]> = {}) => dom(html(view, board({ initialTab: 'activity', ...props })));

    it('is the selected tab, and the agents\' table is not drawn under it', () => {
        const root = tab();
        expect(root.querySelector('[data-dashboard-tab="activity"]')?.getAttribute('data-selected')).toBe('true');
        expect(root.querySelector('[data-dashboard-list]')).toBeNull();
        expect(root.querySelector('[data-activity]')).not.toBeNull();
    });

    it('its columns: When, Agent, Workspace, What happened, Context, Actions', () => {
        const root = tab();
        expect([...root.querySelectorAll('[data-activity-columns] [data-activity-col]')].map((c) => text(c))).toEqual(['', 'When', 'Agent', 'Workspace', 'What happened', 'Context', 'Actions']);
    });

    it('each event a 32 px row, newest first, with a day line where the day changes', () => {
        const root = tab();
        const order = [...root.querySelectorAll('[data-activity-row], [data-activity-day]')].map((e) => e.getAttribute('data-activity-row') ?? `day:${text(e)}`);
        expect(order).toEqual(['q1', 'r1', 'p1', 'f1', 's1', 'u1', 'q2', 'day:Yesterday', 'r2', 'day:Thu 17 Dec', 'p2']);
        for (const r of root.querySelectorAll('[data-activity-row]')) expect(r.className).toMatch(/\bh-8\b/);
    });

    it('a row says when, who (status dot, provider logo, name), where, what happened and its context', () => {
        const root = tab();
        const reply = root.querySelector('[data-activity-row="r1"]')!;
        const cell = (name: string) => reply.querySelector(`[data-activity-col="${name}"]`);
        expect(text(cell('when'))).toBe('3m');
        expect(cell('agent')?.querySelector('[data-provider-logo="codex"]')).not.toBeNull();
        expect(cell('agent')?.querySelector('[data-activity-state="working"]')).not.toBeNull();
        expect(text(cell('agent'))).toContain('orbit');
        expect(text(cell('workspace'))).toBe('orbit-web');
        expect(text(cell('what'))).toBe('Replied');
        expect(text(cell('context'))).toBe('Done: the settings page now saves on blur. 14 tests added, all green.');
        // A plan's step, a flow's name and result, a question's text.
        expect(text(root.querySelector('[data-activity-row="p1"] [data-activity-col="context"]'))).toBe('3/6 Add a retry budget to the webhook sender');
        expect(text(root.querySelector('[data-activity-row="f1"] [data-activity-col="what"]'))).toBe('Flow ran · Nightly suite');
        expect(text(root.querySelector('[data-activity-row="f1"] [data-activity-col="context"]'))).toBe('Ran');
        expect(text(root.querySelector('[data-activity-row="q2"] [data-activity-col="context"]'))).toContain("Which rounding should invoices follow: banker's or half-up?");
        // What belongs to no workspace is the workstation's.
        expect(text(root.querySelector('[data-activity-row="s1"] [data-activity-col="workspace"]'))).toBe('This workstation');
        expect(text(root.querySelector('[data-activity-row="s1"] [data-activity-col="agent"]'))).toBe('GitHub');
    });

    it('unseen rows carry the dot; seen ones are dimmed, without it', () => {
        // Clear is drawn where clearing is possible: the window hands its onClear down.
        const root = tab({ onClear: async () => ({ ok: true }) });
        expect(root.querySelector('[data-activity-row="r1"]')?.getAttribute('data-activity-seen')).toBe('false');
        expect(root.querySelector('[data-activity-row="r1"] [data-activity-unseen]')).not.toBeNull();
        const old = root.querySelector('[data-activity-row="r2"]')!;
        expect(old.getAttribute('data-activity-seen')).toBe('true');
        expect(old.querySelector('[data-activity-unseen]')).toBeNull();
        expect(old.className).toMatch(/opacity-55/);
        // A seen row is cleared off the list as well (Tynn #1481).
        expect(old.querySelector('[data-activity-clear]')).not.toBeNull();
        expect(root.querySelector('[data-activity-row="r1"] [data-activity-clear]')).not.toBeNull();
    });

    it('needs-you rows: amber edge, tint and badge for a question with Answer; red for the alert (Review) and the failed update (Retry)', () => {
        const root = tab();
        const needs = (id: string) => root.querySelector(`[data-activity-row="${id}"]`)!;
        expect(needs('q2').getAttribute('data-activity-needs')).toBe('warn');
        expect(needs('q2').className).toMatch(/border-l-\[var\(--warning\)\]/);
        expect(needs('q2').className).toMatch(/var\(--warning\)_8%/);
        expect(text(needs('q2').querySelector('[data-activity-badge]'))).toBe('Needs you');
        expect(text(needs('q2').querySelector('[data-activity-act="answer"]'))).toBe('Answer');
        expect(needs('s1').getAttribute('data-activity-needs')).toBe('bad');
        expect(needs('s1').className).toMatch(/border-l-\[var\(--danger\)\]/);
        expect(text(needs('s1').querySelector('[data-activity-badge]'))).toBe('Needs review');
        expect(text(needs('s1').querySelector('[data-activity-act="review"]'))).toBe('Review');
        expect(needs('u1').getAttribute('data-activity-needs')).toBe('bad');
        expect(text(needs('u1').querySelector('[data-activity-badge]'))).toBe('Needs a fix');
        expect(text(needs('u1').querySelector('[data-activity-act="retry"]'))).toBe('Retry');
        // CONTROL: a reply needs nobody — no edge colour, no badge, no action of its own.
        expect(needs('r1').getAttribute('data-activity-needs')).toBeNull();
        expect(needs('r1').querySelector('[data-activity-badge]')).toBeNull();
        expect(needs('r1').querySelector('[data-activity-act]')).toBeNull();
        expect(needs('r1').querySelector('[data-activity-open]')).not.toBeNull();
    });

    it('a question already answered (no longer waiting) is a plain row', () => {
        const root = tab({}, { waiting: waitingOf({ items: [UPDATE_FAILED, SECURITY_ITEM] }) });
        expect(root.querySelector('[data-activity-row="q2"]')?.getAttribute('data-activity-needs')).toBeNull();
        expect(root.querySelector('[data-activity-row="q2"] [data-activity-act]')).toBeNull();
    });

    it('the filters: kind chips with their counts, the workspace filter, Clear all; and the footer\'s totals', () => {
        const root = tab({ onClear: async () => ({ ok: true }) });
        const chips = [...root.querySelectorAll('[data-activity-kind]')].map((c) => [c.getAttribute('data-activity-kind'), text(c), c.getAttribute('aria-pressed')]);
        expect(chips).toEqual([
            ['all', 'All 9', 'true'], ['replies', 'Replies 2', 'false'], ['plans', 'Plans 2', 'false'], ['flows', 'Flows 1', 'false'],
            ['questions', 'Questions 3', 'false'], ['alerts', 'Alerts 1', 'false'],
        ]);
        expect(root.querySelector('[data-activity-workspace]')).not.toBeNull();
        expect(text(root.querySelector('[data-activity-clear-all]'))).toBe('Clear all 9');
        expect(text(root.querySelector('[data-activity-footer]'))).toBe('9 events, newest first·7 new·4 need you');
    });

    it('a kind or a workspace given: only its rows', () => {
        const questions = tab({}, { initialTab: 'activity', activityFilter: { kind: 'questions' } });
        expect([...questions.querySelectorAll('[data-activity-row]')].map((r) => r.getAttribute('data-activity-row'))).toEqual(['q1', 'u1', 'q2']);
        expect(questions.querySelector('[data-activity-kind="questions"]')?.getAttribute('aria-pressed')).toBe('true');
        const ledger = tab({}, { initialTab: 'activity', activityFilter: { workspace: 'ledger' } });
        expect([...ledger.querySelectorAll('[data-activity-row]')].map((r) => r.getAttribute('data-activity-row'))).toEqual(['f1', 'q2']);
    });

    it('nothing yet: a line that says so, never an empty grid', () => {
        const root = tab({ cues: NO_CUES });
        expect(root.querySelectorAll('[data-activity-row]').length).toBe(0);
        expect(text(root.querySelector('[data-activity-empty]'))).toBe('Nothing has happened yet.');
    });
});

describe('the Activity tab, used', () => {
    const g = globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const click = (el: Element | null) => { expect(el).not.toBeNull(); act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
    function draw(view: Partial<SoundCuesView> = {}, props: Partial<Parameters<typeof Dashboard>[0]> = {}) {
        const calls = { onSee: vi.fn(), onClear: vi.fn(async () => ({ ok: true as const })), onOpen: vi.fn<(cue: SoundCue, ids: readonly string[]) => void>(), onOpenItem: vi.fn(), onAnswer: vi.fn() };
        act(() => root.render(within({ onSee: calls.onSee, onClear: calls.onClear, onOpen: calls.onOpen, ...view }, board({ waiting: waitingOf({ onOpenItem: calls.onOpenItem, onAnswer: calls.onAnswer }), ...props }))));
        return calls;
    }
    const shown = () => [...host.querySelectorAll('[data-activity-row]')].map((r) => r.getAttribute('data-activity-row'));

    it('the Activity tab opens the rows; Agents brings the table back', () => {
        draw();
        expect(host.querySelector('[data-activity]')).toBeNull();
        click(host.querySelector('[data-dashboard-tab="activity"]'));
        expect(shown()).toContain('q1');
        expect(host.querySelector('[data-dashboard-list]')).toBeNull();
        click(host.querySelector('[data-dashboard-tab="agents"]'));
        expect(host.querySelector('[data-dashboard-list]')).not.toBeNull();
        expect(host.querySelector('[data-activity]')).toBeNull();
    });

    it('a kind chip filters, All brings everything back', () => {
        draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-kind="replies"]'));
        expect(shown()).toEqual(['r1', 'r2']);
        click(host.querySelector('[data-activity-kind="all"]'));
        expect(shown()).toHaveLength(9);
    });

    it('Clear asks for that row to be taken off; Clear all for every one shown (Tynn #1481)', async () => {
        const calls = draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-row="r1"] [data-activity-clear]'));
        expect(calls.onClear).toHaveBeenLastCalledWith(['r1']);
        click(host.querySelector('[data-activity-clear-all]'));
        expect(calls.onClear).toHaveBeenLastCalledWith(['q1', 'r1', 'p1', 'f1', 's1', 'u1', 'q2', 'r2', 'p2']);
        expect(calls.onSee).not.toHaveBeenCalled();
        await act(async () => { await Promise.resolve(); });
    });

    it('Open goes to what the row is about, and clears nothing', () => {
        const calls = draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-row="r1"] [data-activity-open]'));
        expect(calls.onOpen).toHaveBeenCalledTimes(1);
        expect(calls.onOpen.mock.calls[0]![0].id).toBe('r1');
        expect(calls.onOpen.mock.calls[0]![1]).toEqual(['r1']);
        expect(calls.onSee).not.toHaveBeenCalled();
        expect(calls.onClear).not.toHaveBeenCalled();
    });

    it('Answer opens the question where it is answered; Retry answers the failed update with its own Retry', () => {
        const calls = draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-row="q2"] [data-activity-act="answer"]'));
        expect(calls.onOpenItem).toHaveBeenCalledWith(QUESTION);
        click(host.querySelector('[data-activity-row="u1"] [data-activity-act="retry"]'));
        expect(calls.onAnswer).toHaveBeenCalledWith(UPDATE_FAILED, 'retry');
    });

    it('Review on a security alert opens what it is about in place, and clears nothing', () => {
        const calls = draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-row="s1"] [data-activity-act="review"]'));
        const detail = document.querySelector('[data-cue-detail="s1"]');
        expect(detail).not.toBeNull();
        expect(detail!.textContent).toContain(SECURITY.title);
        expect(detail!.textContent).toContain('acme/ledger');
        expect(calls.onSee).not.toHaveBeenCalled();
        // Either of the two opens it and closes it, and no button stands around them (Tynn #1285).
        const row = () => host.querySelector('[data-activity-row="s1"] [data-activity-col="actions"]')!;
        expect([...row().querySelectorAll('button')].map((b) => b.getAttribute('data-activity-act') ?? b.getAttribute('data-activity-open') ?? (b.hasAttribute('data-activity-clear') ? 'clear' : null))).toEqual(['review', 's1', 'clear']);
        click(row().querySelector('[data-activity-open]'));
        expect(document.querySelector('[data-cue-detail="s1"]')).toBeNull();
        click(row().querySelector('[data-activity-open]'));
        expect(document.querySelector('[data-cue-detail="s1"]')).not.toBeNull();
        click(row().querySelector('[data-activity-act="review"]'));
        expect(document.querySelector('[data-cue-detail="s1"]')).toBeNull();
    });

    it('the tab stays where he left it when the events change under it', () => {
        draw({}, { initialTab: 'activity' });
        click(host.querySelector('[data-activity-kind="questions"]'));
        act(() => root.render(within({ cues: cuesOf([...EVENTS, { id: 'q3', kind: 'question', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'One more?', at: at(0) }]) }, board({ initialTab: 'activity' }))));
        expect(shown()).toEqual(['q3', 'q1', 'u1', 'q2']);
    });
});

