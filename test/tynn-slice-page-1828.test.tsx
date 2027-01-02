// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBoard, parseDetail, type BoardActionInput, type BoardCard, type BoardDetail, type BoardOp } from '../src/core/tynn-board.js';
import { parseIssueQueue } from '../src/core/tynn-issues.js';
import { parseHome, type TynnTabHost } from '../src/core/tynn-pages.js';
import { evidenceRows, inWords, issueIdOf, moveSaid, runCost, sliceIdOf, slicePageUrl, SLICE_PAGE_GAPS, stateInWords, stepsInOrder } from '../src/core/tynn-slice.js';
import { parseSpikeGroup } from '../src/core/tynn-spikes.js';
import { TynnSlicePanel, type TynnSlicePanelProps } from '../src/renderer/components/TynnSlicePanel.js';
import { TynnSliceTab } from '../src/renderer/components/TynnSliceTab.js';
import { whenDeleted } from '../src/renderer/kept-forms.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';
import { ADA, boardJson, BOT, card, sliceJson } from './tynn-board-fixture.js';

/**
 * A SLICE'S PAGE IN THE TYNN TAB (Tynn #1828), in the order and the words of tynn.ai's: what it is, what it came from, its
 * review, steps, history, run attempts, evidence, handoffs and corrections. It opens from every page that names a Slice, and
 * Back leads to where the person was. What Tynn's API cannot do yet is a named gap, and a link where it matters.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    // A form one test left open is kept for its Slice, and would take the focus in the next one.
    for (const workspace of ['', 'w1']) whenDeleted({ workspace })();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector(sel) as T;
const $$ = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
const draw = async (ui: React.ReactNode) => { act(() => root.render(ui)); await settle(); };
const press = async (el: HTMLElement | null) => { act(() => { el!.focus(); el!.click(); }); await settle(); };
const type = (el: HTMLElement | null, value: string) => act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
});
const submit = (el: HTMLElement) => act(() => { (el as HTMLFormElement).requestSubmit(); });

const SITE = 'https://tynn.test';
const REVIEW = {
    open: true, can_review: true, review_problem: null, urls: { accept: `${SITE}/slices/s1/accept`, reject: `${SITE}/slices/s1/reject` },
    checklist: [{ key: 'tasks', label: 'All tasks done or archived', met: true }, { key: 'review', label: 'An independent review', met: false }],
};
const FULL = {
    state: 'awaiting_review', state_label: 'Awaiting review', merged_commit: 'abcdef1234567890', claimed_by: BOT,
    description: 'The **board**, pulled.\n\n- one\n- two', acceptance_criteria: ['It pulls', 'It counts'],
    source_issue: { number: 31, title: 'The board is late', url: `${SITE}/p/x/issues?issue=i31` },
    spike_group: { number: 7, question: 'Which one keeps up?', overdue: true, url: `${SITE}/p/x/spikes?group=7` },
    acceptance: REVIEW,
    tasks: [{ id: 't1', task_number: 1, title: 'Columns', status: 'done', order: 1 }, { id: 't2', task_number: 2, title: 'Counts', status: 'backlog', order: 2 }, { id: 't3', task_number: 3, title: 'Look', status: 'qa', order: 3 }],
    transitions: [
        { id: 'tr1', from: 'ready', to: 'running', verb: 'run', actor: BOT, via: 'mcp', reason: null, at: '2026-12-01T09:00:00+00:00' },
        { id: 'tr2', from: 'awaiting_review', to: 'running', verb: 'reject', actor: ADA, via: 'web', reason: 'The gate is red.', at: '2026-12-01T12:00:00+00:00' },
    ],
    runs: [
        { id: 'run2', attempt_no: 2, actor: BOT, outcome: 'submitted', started_at: '2026-12-02T09:00:00+00:00', ended_at: '2026-12-02T10:00:00+00:00', pr_url: 'https://github.test/x/y/pull/12', head_commit: 'fedcba9876543210', cost_known: true, cost_usd: 1.5, cost_source: 'attested' },
        { id: 'run1', attempt_no: 1, actor: BOT, outcome: 'changes_requested', started_at: '2026-12-01T09:00:00+00:00', ended_at: '2026-12-01T10:00:00+00:00', pr_url: 'https://github.test/x/y/pull/12', head_commit: 'aaaa', cost_known: false, cost_usd: null, cost_source: null },
    ],
    evidence: [{ id: 'e1', kind: 'gate_run', outcome: 'pass', gate_name: 'q.sh gate', commit: 'abcdef1234', url: 'https://ci.test/1', note: 'All green', source: 'asserted', actor: BOT, at: '2026-12-01T11:00:00+00:00' }],
    receipts: {
        urls: { correction: `${SITE}/slices/s1/corrections` },
        handoffs: [{ id: 'h1', status: 'pending', from: BOT, to: ADA, at: '2026-12-02T10:00:00+00:00', authorized_next_action: 'Review it', verified_facts: ['The gate passed'], open_questions: ['Is 480 wide enough?'], deadline: null, remaining_budget: null, acknowledgement: null, can_acknowledge: true }],
        corrections: [{ id: 'c1', status: 'candidate', claim: 'The count is off by one', reporter: ADA, at: '2026-12-03T10:00:00+00:00', adjudicator: null, adjudicated_at: null, note: null, can_adjudicate: true }],
    },
};
const detailOf = (over: Record<string, unknown> = {}, id = 's1') => parseDetail(sliceJson(id, { ...FULL, ...over }))!;
const noop = () => undefined;
const panel = (over: Record<string, unknown> = {}, props: Partial<TynnSlicePanelProps> = {}) => draw(<TynnSlicePanel detail={detailOf(over)} op={null} releases={[{ id: 'r1', number: '0.4.0', title: 'Board', status: 'active', kind: 'roadmap' }]} onAction={noop} onClose={noop} {...props} />);
/** A state or an outcome as Tynn stores it. */
const RAW = /awaiting_review|changes_requested|gate_run|pull_request|adjudicated|\bbacklog\b|\bqa\b|\bcandidate\b/;
/** What changes something in Tynn, or opens a form that does. */
const CHANGES = '[data-tynn-step],[data-tynn-accept],[data-tynn-reject],[data-tynn-request-changes],[data-tynn-slice-edit],[data-tynn-slice-move],[data-tynn-slice-delete],[data-tynn-assign],[data-tynn-task-new],[data-tynn-task-edit],[data-tynn-task-verb],form,textarea,input,select';

describe('the words of tynn.ai’s Slice page', () => {
    it('no state as Tynn stores it, one a newer Tynn added included', () => {
        expect([stateInWords('awaiting_review'), stateInWords('on_hold'), stateInWords('constructor'), inWords('gate_run')]).toEqual(['Awaiting review', 'On hold', 'Constructor', 'Gate run']);
    });
    it('a move says what it did, not its verb', () => {
        expect([moveSaid('run', 'running'), moveSaid('reject', 'running'), moveSaid('submit', 'awaiting_review')]).toEqual(['Started', 'Sent back', 'Sent for review']);
    });
    it('the steps in tynn.ai’s order, the one that goes forward standing out', () => {
        expect(stepsInOrder(['cancel', 'block', 'submit']).map((s) => [s.label, s.primary])).toEqual([['Submit', true], ['Block', false], ['Cancel', false]]);
    });
    it('an attempt nobody metered costs an unknown amount, never nothing', () => {
        expect([runCost({ cost_known: true, cost_usd: 1.5, cost_source: 'attested' }), runCost({ cost_known: true, cost_usd: 2, cost_source: 'reported' }), runCost({ cost_known: false, cost_usd: null }), runCost({})]).toEqual(['$1.50', '$2.00 reported', 'cost unknown', 'cost unknown']);
    });
    it('a pull request sent twice is one piece of evidence, before what was recorded', () => {
        const d = detailOf();
        expect(evidenceRows(d.runs, d.evidence).map((e) => e.id)).toEqual(['pr-run2', 'e1']);
    });
    it('what a link of Tynn’s is about; only an https page is led to', () => {
        expect([sliceIdOf(`${SITE}/slice/01S`), sliceIdOf(`${SITE}/p/x/issues`), sliceIdOf('no link'), issueIdOf(`${SITE}/p/x/issues?issue=i9`), issueIdOf(`${SITE}/p/x/issues`)]).toEqual(['01S', null, null, 'i9', null]);
        expect([slicePageUrl('s1', [null, `${SITE}/slices/s1/accept`]), slicePageUrl('s1', ['javascript:alert(1)', 'http://tynn.test/a'])]).toEqual([`${SITE}/slice/s1`, null]);
    });
    it('what tynn.ai’s page has and this one does not yet is named, with the Slice that brings it', () => {
        expect(Object.keys(SLICE_PAGE_GAPS)).toEqual(expect.arrayContaining(['repository', 'why-a-step-rests', 'approve', 'acknowledge-a-handoff', 'decide-a-correction', 'moves-between-releases']));
        for (const [what, why] of Object.entries(SLICE_PAGE_GAPS)) expect(why, what).toMatch(/#\d{4}/);
    });
});

describe('the page', () => {
    it('has every part, in tynn.ai’s order', async () => {
        await panel();
        expect($$('h3').map((h) => h.textContent!.trim())).toEqual([
            'The journey', 'Acceptance (2)', 'Tasks (3)', 'Accept / Reject', 'History (2)', 'Run attempts (2)', 'Evidence (2)', 'Handoffs (1)', 'Corrections (1)',
        ]);
        const steps = $('[data-tynn-steps]'), review = $('[data-tynn-review]'), history = $('[data-tynn-history]');
        expect(review.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(steps.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    it('shows no value as Tynn stores it, in words, names or titles', async () => {
        await panel({}, { op: { action: 'slice.accept', phase: 'failed', reason: 'Not yet.', refusal: { code: 'x', rule: { scope: 'repo', key: 'accept.gate' }, missing: ['gate_run', 'An independent review'], fix: { who: 'maintainer' } } } });
        const said = [host.textContent!, ...$$('[title],[aria-label]').flatMap((el) => [el.getAttribute('title') ?? '', el.getAttribute('aria-label') ?? ''])];
        expect(said.filter((s) => RAW.test(s))).toEqual([]);
        expect($$('[data-tynn-refusal-missing] li').map((li) => li.textContent)).toEqual(['Gate run', 'An independent review']);
        expect($$('[data-tynn-task]').map((t) => t.textContent)).toEqual([expect.stringContaining('Done'), expect.stringContaining('Backlog'), expect.stringContaining('QA')]);
    });
    it('Back, the state and the release are at its head, outside what scrolls', async () => {
        const onClose = vi.fn();
        await panel({}, { backTo: 'Releases', onClose });
        for (const sel of ['[data-tynn-detail-close]', '[data-tynn-detail-state]', '[data-tynn-detail-release]']) { expect($(sel), sel).not.toBeNull(); expect($(sel).closest('[data-tynn-detail-body]'), sel).toBeNull(); }
        expect($('[data-tynn-detail-close]').textContent).toContain('Releases');
        expect($('[data-tynn-detail-release]').textContent).toContain('0.4.0 · Board');
        await press($('[data-tynn-detail-close]'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });
    it('the description is formatted', async () => {
        await panel();
        expect($('[data-tynn-journey] strong')?.textContent).toBe('board');
        expect($$('[data-tynn-journey] li').map((li) => li.textContent?.trim())).toEqual(['one', 'two']);
    });
    it('what it came from, the merged commit, who holds it, and how many tasks are done', async () => {
        await panel();
        expect($('[data-tynn-source-issue]').textContent).toBe('Issue #31: The board is late');
        expect($('[data-tynn-spike-group]').textContent).toBe('Which one keeps up?');
        expect($('[data-tynn-merged]').textContent).toContain('abcdef1234');
        expect($('[data-tynn-holder]').textContent).toContain('Builder Bot');
        expect($('[data-tynn-tasks-done]').getAttribute('data-tynn-tasks-done')).toBe('1/3');
    });
    it('a run attempt has its times, cost, commit and pull request; a move its words and its reason', async () => {
        await panel();
        expect($('[data-tynn-run="run2"] [data-tynn-run-cost]').textContent).toBe('$1.50');
        expect($('[data-tynn-run="run1"] [data-tynn-run-cost]').textContent).toBe('cost unknown');
        expect($$('[data-tynn-run="run2"] [title="Started"], [data-tynn-run="run2"] [title="Ended"]')).toHaveLength(2);
        expect($('[data-tynn-run="run2"] a[href="https://github.test/x/y/pull/12"]')).not.toBeNull();
        expect($('[data-tynn-history="tr2"]').textContent).toMatch(/Awaiting review.*Running.*Sent back.*The gate is red\./);
    });
    it('a handoff and a correction are there to read, and lead to tynn.ai for what only it can do', async () => {
        await panel();
        expect($('[data-tynn-handoff="h1"]').textContent).toMatch(/Builder Bot.*Ada Lovelace.*Review it.*The gate passed.*Is 480 wide enough\?/);
        expect($('[data-tynn-correction="c1"]').textContent).toMatch(/Candidate.*The count is off by one/);
        for (const what of ['approve', 'acknowledge', 'decide', 'correction', 'slice']) expect($(`a[data-tynn-on-web="${what}"]`)?.getAttribute('href'), what).toBe(`${SITE}/slice/s1`);
    });
    it('a host from before this page sends less, and the page is still whole', async () => {
        const { spike: _a, spikeGroup: _b, sourceIssue: _c, mergedCommit: _d, holder: _e, url: _f, handoffs: _g, corrections: _h, ...old } = detailOf() as BoardDetail;
        await draw(<TynnSlicePanel detail={old} op={null} releases={null} onAction={noop} onClose={noop} />);
        expect($('[data-tynn-journey]')).not.toBeNull();
        expect($('[data-tynn-handoffs]')).toBeNull();
        expect($('[data-tynn-corrections]')).toBeNull();
        expect($('[data-tynn-on-web]')).toBeNull();
    });
});

describe('what can be done there', () => {
    it('Accept says what it waits for and stays closed; Request changes and Reject each ask why', async () => {
        const onAction = vi.fn<(i: BoardActionInput) => void>();
        await panel({}, { onAction });
        expect($<HTMLButtonElement>('[data-tynn-accept]').disabled).toBe(true);
        expect($('[data-tynn-missing]').textContent).toBe('Accept waits for: an independent review.');
        for (const [open, changes] of [['[data-tynn-request-changes]', true], ['[data-tynn-reject]', false]] as const) {
            onAction.mockClear();
            await press($(open));
            type($('[data-tynn-reject-form] textarea'), 'The gate is red.');
            submit($('[data-tynn-reject-form]'));
            expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'slice.reject', ids: { sliceId: 's1' }, body: { reason: 'The gate is red.', changes_requested: changes, expected_revision: 3 } }));
        }
        await press($('[data-tynn-reject-form] [data-tynn-cancel]'));
        expect($('[data-tynn-reject-form]')).toBeNull();
    });
    it('a running Slice is submitted with its pull request, and is blocked only with a reason', async () => {
        const onAction = vi.fn<(i: BoardActionInput) => void>();
        const running = { state: 'running', state_label: 'Running', acceptance: { ...REVIEW, open: false } };
        await panel(running, { onAction });
        await press($('[data-tynn-step="submit"]'));
        type($('[data-tynn-step-form] input'), 'https://github.test/x/y/pull/13');
        submit($('[data-tynn-step-form]'));
        expect(onAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'slice.submit', ids: { sliceId: 's1' }, body: { pr_url: 'https://github.test/x/y/pull/13', expected_revision: 3 } }));
        onAction.mockClear();
        await press($('[data-tynn-step="block"]'));
        submit($('[data-tynn-step-form]'));
        expect(onAction).not.toHaveBeenCalled();
    });
    it('a refusal stands where it was pressed: a step’s under the steps, a task’s in its row', async () => {
        const running = { state: 'running', state_label: 'Running', acceptance: { ...REVIEW, open: false } };
        const failed = (action: string): BoardOp => ({ action, phase: 'failed', reason: 'At its limit.', refusal: { code: 'x', rule: null, missing: [], fix: null } as never });
        await panel(running, { op: failed('slice.abandon') });
        expect($$('[data-tynn-refusal]').map((r) => r.closest('[data-tynn-steps]') !== null)).toEqual([true]);
        await panel(running);
        await press($('[data-tynn-task="t2"] [data-tynn-task-verb="start"]'));
        await panel(running, { op: failed('task.start') });
        expect($$('[data-tynn-refusal]').map((r) => r.closest('[data-tynn-task]')?.getAttribute('data-tynn-task'))).toEqual(['t2']);
    });
    it('the card’s own steps are here too: a claim is given back from it', async () => {
        const onAction = vi.fn<(i: BoardActionInput) => void>();
        const view = parseBoard(boardJson([card('s1', 'ready')]))!;
        const mine: BoardCard = { ...view.columns.flatMap((c) => c.cards)[0]!, holder: { type: 'user', id: 'u1', name: 'Ada Lovelace', initials: 'AL', mine: true } };
        await panel({ state: 'ready', state_label: 'Ready', acceptance: { ...REVIEW, open: false } }, { onAction, card: mine });
        await press($('[data-tynn-step="unclaim"]'));
        expect(onAction).toHaveBeenLastCalledWith({ action: 'slice.unclaim', ids: { sliceId: 's1' } });
    });
    it('who may only read has all of it to read, who holds it too, and nothing that changes something', async () => {
        await panel({}, { readOnly: true });
        expect($$(CHANGES).map((el) => el.outerHTML.slice(0, 80))).toEqual([]);
        expect($('[data-tynn-slice-read-only]')).not.toBeNull();
        expect($('[data-tynn-holder]').textContent).toContain('Builder Bot');
        expect($$('[data-tynn-check]')).toHaveLength(2);
        expect($$('[data-tynn-on-web]').map((a) => a.getAttribute('data-tynn-on-web'))).not.toContain('approve');
    });
});

// ─── Opened from a page ──────────────────────────────────────────────────────────────────────────────────────────────────
const HOME = parseHome({ project_id: 'p1', section: 'dashboard', details: null, dashboard: {
    range: 30, metrics: {}, taskBreakdown: {}, sliceStates: {}, sparkline: [], charts: {}, releaseComparison: [], recentActivity: [], availableReleases: [],
    attention: [{ id: 's1', slug: 'stuck', number: 12, title: 'Pull the board', state: 'awaiting_review', state_label: 'Awaiting review', open_tasks: 2, updated_at: null }, { id: 's2', slug: 'b', number: 13, title: 'Another', state: 'blocked', state_label: 'Blocked', open_tasks: 0, updated_at: null }],
    release: { id: 'r1', number: '0.4.0', title: 'Board', status: 'active', completed_tasks: 1, total_tasks: 2, completed_slices: 0, total_slices: 1, burndown: {}, window: {}, forecast: { tone: 'on_track', label: 'On track', remaining_tasks: 1 } },
} })!;
const issue = (over: Record<string, unknown> = {}) => ({
    id: 'i31', issue_number: 31, title: 'The board is late', description: 'It **lags**', status: 'proposed', type: 'fix', priority: 'normal', source: 'issue', context_url: null, from: 'Ada',
    release_number: null, feature_ids: [], solutions: [], actions: [], links: [{ kind: 'slice', number: 12, title: 'Pull the board', url: `${SITE}/slice/s1` }], slices: [], spike_group: null, github: null, created_at: '2026-10-31T10:00:00+00:00', ...over,
});
const queue = (rows: unknown[], filters: object) => parseIssueQueue({ project_id: 'p1', cursor: 'c1', issues: rows, filters: { status: 'open', source: null, q: '', ...filters }, statuses: ['open', 'proposed'], features: [], triage_releases: [], can_triage: false })!;
const GROUP = parseSpikeGroup({ spike_group: { id: 'g7', number: 7, question: 'Which one keeps up?', state: 'open', revision: 4, hidden_spikes: 0, memo: null, signoff: { label: 'the project owner', url: null }, spikes: [{ id: 's61', number: 61, title: 'Watcher', state: 'awaiting_review', state_label: 'Awaiting review', results: [] }] } })!;

interface World { reads: string[]; acts: BoardActionInput[]; over: Record<string, unknown>; refuse: string | null; gate: Promise<void> | null; rows: unknown[]; asked: object[]; groups: unknown[] }
const world = (): World => ({ reads: [], acts: [], over: {}, refuse: null, gate: null, rows: [issue()], asked: [], groups: [] });
const hostOf = (w: World): TynnTabHost => ({
    read: async (_ws, scope) => {
        const id = scope.focus?.slice('slice:'.length), over = w.over, refuse = w.refuse;
        w.reads.push(scope.focus ?? '');
        if (w.gate) await w.gate;
        const view = parseBoard(boardJson([card('s1', 'awaiting_review'), card('s2', 'blocked')]))!;
        return id === undefined ? { ok: true, view } : refuse !== null ? { ok: true, view, detail: null, detailRefused: refuse } : { ok: true, view, detail: detailOf({ title: `Slice of ${id}`, ...over }, id) };
    },
    act: async (_ws, input) => { w.acts.push(input); return { ok: true, releases: [], claimants: [] }; },
    page: async (_ws, page, query) => {
        if (page === 'home') return { ok: true, page, view: HOME };
        if (page === 'spikes') { w.groups.push((query as { group?: unknown }).group ?? null); return { ok: true, page, view: { groups: [{ id: 'g7', number: 7, question: 'Which one keeps up?', state: 'open', timeboxEndsAt: null, overdue: false, spikeCount: 1, hiddenSpikes: 0, awaitingReview: 1 }], chosen: 7, group: GROUP, groupRefused: null } }; }
        return { ok: false, state: 'error', reason: 'not here' };
    },
} as TynnTabHost);
const issuesOf = (w: World) => ({
    read: async (_ws: string, f: { q?: string }) => { w.asked.push(f); return { ok: true as const, view: queue(w.rows.filter((r) => !f.q || (r as { title: string }).title.includes(f.q)), f) }; },
    act: async () => ({ ok: true as const, issue: null }),
});
const tab = async (w: World, section: 'home' | 'issues' | 'spikes' | 'board') => { const h = hostOf(w), i = issuesOf(w); await draw(<TynnTab workspaceId="w1" host={h} issues={i} initialSection={section} />); };
const places = () => $$('[data-tynn-place]').map((p) => [p.getAttribute('data-tynn-place')!.split(' ')[0], p.hasAttribute('inert')]);
const top = () => $$('[data-tynn-place]').at(-1)!;
const back = () => press(top().querySelector<HTMLElement>('[data-tynn-detail-close]'));

describe('opened from a page, and back again', () => {
    it('Home opens a Slice; Back leads to the same Home, not drawn anew, with the focus on what was pressed', async () => {
        await tab(world(), 'home');
        const link = $('[data-slice-open="s1"]'), home = $('[data-tynn-place="page"]');
        home.scrollTop = 120;
        await press(link);
        expect(places()).toEqual([['page', true], ['slice', false]]);
        expect($('[data-tynn-detail="s1"]').textContent).toContain('Slice of s1');
        expect(top().contains(document.activeElement)).toBe(true);
        expect(top().querySelector('[data-tynn-detail-close]')!.textContent).toContain('Home');
        await back();
        expect(places()).toEqual([['page', false]]);
        expect($('[data-tynn-place="page"]')).toBe(home);
        expect(home.scrollTop).toBe(120);
        expect(document.activeElement).toBe(link);
    });
    it('Issues keeps its search while the Slice an issue became is read', async () => {
        await tab(world(), 'issues');
        const search = () => $<HTMLInputElement>('[data-tynn-place="page"] input[aria-label="Search issues"]');
        type(search(), 'board');
        await settle();
        await press($('[data-issue-card="i31"]'));
        await press($('[data-issue-link="slice"]'));
        expect($('[data-tynn-detail="s1"]')).not.toBeNull();
        await back();
        expect(search().value).toBe('board');
        expect($('[data-issue-link="slice"]')).not.toBeNull();
    });
    it('a Spike opens as its Slice, and its group from there; each Back leads one step', async () => {
        const w = world();
        await tab(w, 'spikes');
        await press($('[data-slice-open="s61"]'));
        await press($('[data-tynn-detail="s61"] [data-tynn-spike-group]'));
        expect(places().map((p) => p[0])).toEqual(['page', 'slice', 'spikes']);
        expect(top().querySelector('[data-tynn-detail-close]')!.textContent).toContain('Slice #12');
        expect(w.groups.at(-1)).toBe('7');
        await back();
        expect($('[data-tynn-detail="s61"]').closest('[inert]')).toBeNull();
        await back();
        expect(places()).toEqual([['page', false]]);
    });
    it('a Slice opens the issue it came from; one too old for the list is asked for by its title', async () => {
        const w = world();
        w.rows = [issue({ id: 'i90', title: 'Newer' })];
        await tab(w, 'home');
        await press($('[data-slice-open="s1"]'));
        w.rows = [issue({ id: 'i90', title: 'Newer' })];
        const wanted = issue();
        const push = w.asked.push.bind(w.asked);
        w.asked.push = (f) => { if ((f as { q?: string }).q) w.rows = [wanted]; return push(f); };
        await press($('[data-tynn-source-issue]'));
        expect(w.asked.map((f) => (f as { q?: string }).q ?? '')).toEqual(['', 'The board is late']);
        expect(top().querySelector('[data-issue-form="missing"]')).toBeNull();
        expect(top().textContent).toContain('lags');
    });
    it('the board’s own open Slice leads back to the Slice, by its name', async () => {
        await tab(world(), 'board');
        await press($('[data-tynn-open="s1"]'));
        await press($('[data-tynn-source-issue]'));
        expect(top().querySelector('[data-tynn-detail-close]')!.textContent).toContain('Slice #12');
    });
    it('text typed and not sent is there again after Back and opening it once more', async () => {
        await tab(world(), 'home');
        await press($('[data-slice-open="s1"]'));
        await press($('[data-tynn-reject]'));
        type($('[data-tynn-reject-form] textarea'), 'Half a thought');
        await back();
        await press($('[data-slice-open="s2"]'));
        expect($('[data-tynn-reject-form]')).toBeNull();
        await back();
        await press($('[data-slice-open="s1"]'));
        expect($<HTMLTextAreaElement>('[data-tynn-reject-form] textarea').value).toBe('Half a thought');
        await press($('[data-tynn-reject-form] [data-tynn-cancel]'));
    });
    it('the page’s own button in the nav leads to the page; the page is not read anew', async () => {
        await tab(world(), 'home');
        const home = $('[data-tynn-place="page"]');
        await press($('[data-slice-open="s1"]'));
        await press($('[data-tynn-section="home"]'));
        expect(places()).toEqual([['page', false]]);
        expect($('[data-tynn-place="page"]')).toBe(home);
    });
});

describe('a Slice opened by its id', () => {
    const open = async (w: World, onBack: () => void = noop) => draw(<TynnSliceTab workspaceId="w1" host={STABLE.get(w) ?? (STABLE.set(w, hostOf(w)), STABLE.get(w)!)} id="s1" name="Slice #12" backTo="Home" onBack={onBack} />);
    const STABLE = new Map<World, TynnTabHost>();
    it('one Tynn does not show says so, with Back and Try again, which reads it', async () => {
        const w = world(), onBack = vi.fn();
        w.refuse = 'Tynn did not show this Slice.';
        await open(w, onBack);
        expect($('[data-tynn-detail-refused]').textContent).toBe('Tynn did not show this Slice.');
        await press($('[data-tynn-detail-close]'));
        expect(onBack).toHaveBeenCalledTimes(1);
        w.refuse = null;
        await press($('[data-tynn-slice-again]'));
        expect($('[data-tynn-detail="s1"]')).not.toBeNull();
        // What was pressed is gone: the page itself has the focus, not the window's body.
        expect(document.activeElement).toBe($('[data-tynn-slice-page]'));
    });
    it('refused again, Try again has the focus again: it rests while Tynn is read, and a browser takes the focus from what rests', async () => {
        const w = world();
        w.refuse = 'Tynn did not show this Slice.';
        await open(w);
        let go: () => void = noop;
        w.gate = new Promise((r) => { go = r; });
        await press($('[data-tynn-slice-again]'));
        expect($<HTMLButtonElement>('[data-tynn-slice-again]').disabled).toBe(true);
        // This DOM leaves the focus on it; Chromium does not (scripts/tynn-slice-page-cdp.mjs, L13).
        const other = document.body.appendChild(document.createElement('button'));
        other.focus(); other.remove();
        expect(document.activeElement).toBe(document.body);
        go(); await settle();
        expect(document.activeElement).toBe($('[data-tynn-slice-again]'));
        expect($<HTMLButtonElement>('[data-tynn-slice-again]').disabled).toBe(false);
    });
    it('an older answer never replaces a newer one', async () => {
        const w = world();
        let go: () => void = noop;
        w.gate = new Promise((r) => { go = r; }); w.over = { title: 'Old' };
        await open(w);
        w.gate = null; w.over = { title: 'New' };
        // An action of another window rang: the same page reads again while the first answer is still on its way.
        const h = STABLE.get(w)!;
        await draw(<TynnSliceTab workspaceId="w1" host={{ ...h }} id="s1" name="Slice #12" backTo="Home" onBack={noop} />);
        expect($('[data-tynn-detail] h2').textContent).toContain('New');
        go(); await settle();
        expect($('[data-tynn-detail] h2').textContent).toContain('New');
    });
    it('an action goes to Tynn and the Slice is read again; deleted, it leads back', async () => {
        const w = world(), onBack = vi.fn();
        w.over = { state: 'proposed', state_label: 'Proposed', acceptance: { ...REVIEW, open: false } };
        await open(w, onBack);
        const reads = w.reads.length;
        await press($('[data-tynn-step="ready"]'));
        expect(w.acts.map((a) => a.action)).toContain('slice.ready');
        expect(w.reads.length).toBe(reads + 1);
        await press($('[data-tynn-slice-delete]'));
        await press($('[data-tynn-delete-yes]'));
        expect(w.acts.at(-1)?.action).toBe('slice.delete');
        expect(onBack).toHaveBeenCalledTimes(1);
    });
});

describe('an opened issue, for who may not change it', () => {
    it('its fields are text to read, not fields to type in', async () => {
        await tab({ ...world(), rows: [issue()] }, 'issues');
        await press($('[data-issue-card="i31"]'));
        expect($('[data-issue-read]')).not.toBeNull();
        expect($$('[data-issue-form] input, [data-issue-form] textarea, [data-issue-form] select')).toEqual([]);
        expect($('[data-issue-read]').textContent).toContain('The board is late');
    });
});
