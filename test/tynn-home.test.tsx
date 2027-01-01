import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { releaseChoices } from '../src/core/release-picker.js';
import { detailsBody, homeActionRequest, parseHome, parseTynnPage, tynnPagePath, TYNN_FIRST_SECTION, TYNN_PAGES, TYNN_SECTIONS } from '../src/core/tynn-pages.js';
import { TynnHomePanel } from '../src/renderer/components/TynnHomePanel.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';

/**
 * THE TYNN TAB'S HOME (genie#1295 row H1, workspace-ux 0.9.0 surface `home`): tynn.ai's project Home, natively. The tab
 * opens on it, as tynn.ai's project does. Dashboard: the range and release pickers, the verdict (will the release land?)
 * with its burndown, the rate of work, the releases side by side, throughput, what is waiting (by Slice state) and the
 * latest activity (workspace-ux 0.15.0).
 * Details: identity, vision and AI guidance (edited in place), knowledge, repositories, members, agents, the workflow
 * settings (edited in place), pending approvals and related counts. Every save says running, then done, or Tynn's reason
 * with Retry. Read through the host's page door (genie-host `engine.tynnPage`), like WIP and Releases.
 *
 * The answers below follow tynn.ai's ProjectHome builder (app/Services/Workspace/ProjectHome.php on release/pm-cutover at a1c56e31): the JSON
 * door answers recentActivity as a bare list, the web page wraps it in `data`.
 */
const DASHBOARD = {
    project_id: 'p1', section: 'dashboard', details: null,
    dashboard: {
        range: 30,
        metrics: { velocity: 1.5, tasks_done: 45, corrections: 2, slices_accepted: 6, agent_contribution: 60, velocity_avg: 1.4, velocity_trend: 'up', velocity_change_percent: 12.3 },
        taskBreakdown: { done: 10, doing: 2 },
        sliceStates: { proposed: 0, ready: 1, running: 1, awaiting_review: 0, blocked: 1, accepted: 3, rejected: 0, failed: 0, cancelled: 0 },
        sparkline: [0, 1, 2],
        charts: { velocity: { labels: ['2026-11-01', '2026-11-02'], series: [{ label: 'Daily', data: [1, 2] }, { label: '7-day avg', data: [1, 1.5] }] }, agentActivity: { labels: ['2026-11-01'], series: [{ label: 'Agent created', data: [0] }, { label: 'Corrections', data: [0] }] } },
        availableReleases: [{ id: 'v1', number: '0.4.0', title: 'Line', status: 'active' }, { id: 'v0', number: '0.3.0', title: 'Old', status: 'released' }],
        release: {
            id: 'v1', number: '0.4.0', title: 'Line', status: 'active', is_activated: true, completion_percent: 50, completed_tasks: 5, total_tasks: 10, completed_slices: 1, total_slices: 3, cycle_time_days: 2.5,
            burndown: { labels: ['2026-11-01'], series: [{ label: 'Remaining', data: [5] }, { label: 'Ideal', data: [4] }, { label: 'Total scope', data: [10] }, { label: 'Delivered', data: [5] }] },
            creep: { at_activation: 8, added_after: 2, percent: 25, status: 'warning' },
            eta: null, window: { starts_at: '2026-10-01', ends_at: '2026-11-15' },
            forecast: { tone: 'on_track', label: 'On track', eta_date: '2026-11-10', target_date: '2026-11-15', days_delta: 5, remaining_tasks: 5, velocity: 1.4 },
        },
        releaseComparison: [{ id: 'v1', number: '0.4.0', title: 'Line', status: 'active', slices_total: 3, slices_accepted: 1, tasks_total: 10, tasks_done: 5, scope_added: 2, cycle_time_days: 2.5, starts_at: null, ends_at: null }],
        attention: [{ id: 's1', slug: 'stuck', number: 1201, title: 'Stuck <thing>', state: 'blocked', state_label: 'Blocked', open_tasks: 2, updated_at: null }],
        recentActivity: [{ id: 'a1', actor: 'Wish', actor_type: 'user', initials: 'W', action: 'created slice', subject_label: 'Ship it', when: '2 minutes ago' }],
    },
};
const DETAILS = {
    project_id: 'p1', section: 'details', dashboard: null,
    details: {
        can_edit: true,
        identity: { name: 'Tynn', slug: 'tynn', status: 'active', owner_name: 'Wish Born', owner_type: 'User', visibility: 'private', mcp_slug: 'tynn', mcp_url: 'https://tynn.ai/mcp/tynn', created_at: 'Jan 1, 2026', updated_at: '1 day ago', ops: null },
        vision: 'Ship <the> board',
        ai_guidance: 'Be kind',
        knowledge: { personas: [{ name: 'Genie user', role: 'dev' }], strategic_themes: [], constraints: ['No bandaids'], risk_register: [], technologies: [{ name: 'Laravel' }], scripts: [], integration_catalog: [], servers: [], design_tokens: [] },
        repositories: [{ id: 'r1', url: 'https://github.com/x/y', short: 'x/y', is_primary: true, default_branch: 'main' }],
        members: [{ id: 'u1', name: 'Wish Born', email: 'w@x', initials: 'WB', role: 'owner' }],
        agents: [{ id: 'g1', name: 'builder-agent', status: 'active', persona_role: 'builder', active_token_count: 1, rules_url: 'https://tynn.example/u/a/p/rules?agent=g1', can_manage_rules: true }],
        workflow: { versioning_pattern: 'semantic', versioning_patterns: [{ key: 'semantic', label: 'Semantic' }, { key: 'calendar', label: 'Calendar' }], auto_version_number: true, max_active_releases: 1, feature_locking: false, rules_url: 'https://tynn.example/u/a/p/rules', can_open_rules: true },
        approvals: [{ id: 'q1', action: 'release', surface: 'release', subject_label: '0.4.0', agent_id: 'g1', created_at: '1 hour ago' }],
        related: { releases: { total: 4, counts: { active: 1 } }, counts: { slices: 9, slices_accepted: 3, tasks: 20, tasks_done: 10, features: 2, issues: 5 }, activity: [] },
    },
};
const noop = () => {};
const selectedTab = (html: string, attr: string, value: string) =>
    new RegExp(`${attr}="${value}"[^>]*aria-selected="true"|aria-selected="true"[^>]*${attr}="${value}"`).test(html);

describe('reading the Home', () => {
    it('reads the dashboard: range, releases, verdict, rate of work, Slice states, comparison, attention, activity', () => {
        const home = parseHome(DASHBOARD)!;
        expect(home.section).toBe('dashboard');
        expect(home.details).toBeNull();
        const d = home.dashboard!;
        expect(d.range).toBe(30);
        // #848, #1815: the page keeps them all; the picker offers the released v0 only when asked to.
        expect(d.releases.map((v) => v.id)).toEqual(['v1', 'v0']);
        expect([false, true].map((shipped) => releaseChoices(d.releases, shipped).map((v) => v.value))).toEqual([['v1'], ['v1', 'v0']]);
        expect(d.sliceStates).toMatchObject({ ready: 1, running: 1, blocked: 1, accepted: 3 });
        expect(d.release).toMatchObject({ id: 'v1', completedTasks: 5, totalTasks: 10, completedSlices: 1, totalSlices: 3, cycleTimeDays: 2.5, creep: { atActivation: 8, addedAfter: 2 }, window: { endsAt: '2026-11-15' } });
        expect(d.release!.forecast).toEqual({ tone: 'on_track', label: 'On track', etaDate: '2026-11-10', targetDate: '2026-11-15', daysDelta: 5, remaining: 5 });
        expect(d.attention[0]).toEqual({ id: 's1', slug: 'stuck', number: '1201', title: 'Stuck <thing>', state: 'blocked', stateLabel: 'Blocked', openTasks: 2 });
        expect(d.activity[0]).toMatchObject({ actor: 'Wish', agent: false, action: 'created slice', subject: 'Ship it', when: '2 minutes ago' });
        // The web page's own shape for the activity list (wrapped in `data`) reads the same.
        expect(parseHome({ ...DASHBOARD, dashboard: { ...DASHBOARD.dashboard, recentActivity: { data: DASHBOARD.dashboard.recentActivity } } })!.dashboard!.activity).toEqual(d.activity);
    });

    it('reads the details, and anything that is not the Home as nothing', () => {
        const home = parseHome(DETAILS)!;
        expect(home.section).toBe('details');
        expect(home.dashboard).toBeNull();
        expect(home.details).toMatchObject({ canEdit: true, vision: 'Ship <the> board', aiGuidance: 'Be kind', related: { releases: 4, counts: { issues: 5 } } });
        expect(home.details!.workflow).toMatchObject({ versioningPattern: 'semantic', maxActiveReleases: 1, autoVersionNumber: true, featureLocking: false, rulesUrl: 'https://tynn.example/u/a/p/rules', canOpenRules: true });
        expect(home.details!.workflow).not.toHaveProperty('claimTasks');
        expect(parseHome({ releases: [] })).toBeNull();
        expect(parseHome({ ...DETAILS, details: null })).toBeNull();
        expect(parseTynnPage('home', DASHBOARD)).toMatchObject({ page: 'home', view: { section: 'dashboard' } });
    });

    it('is read at the Home door with only the section, range and release the contract allows', () => {
        expect(TYNN_PAGES).toContain('home');
        expect(tynnPagePath('p1', 'home', {})).toBe('/api/v1/projects/p1/home');
        expect(tynnPagePath('p1', 'home', { section: 'details' })).toBe('/api/v1/projects/p1/home?section=details');
        expect(tynnPagePath('p1', 'home', { section: 'dashboard', range: '7', release: 'v0' })).toBe('/api/v1/projects/p1/home?section=dashboard&range=7&release=v0');
        // The old `version` key is not the contract's any more: it is not passed on.
        expect(tynnPagePath('p1', 'home', { section: 'dashboard', version: 'v0' })).toBe('/api/v1/projects/p1/home?section=dashboard');
        expect(tynnPagePath('p1', 'home', { section: 'admin', range: '13', release: '', project_id: 'other' })).toBe('/api/v1/projects/p1/home');
    });

    it('saves the Details at its own door, sending only the fields the web form takes', () => {
        expect(homeActionRequest('p1', 'details.update')).toEqual({ method: 'PATCH', path: '/api/v1/projects/p1/details' });
        expect(homeActionRequest('p1', 'details.delete')).toBeNull();
        // Claim settings are rules now (Tynn's Rules page): the Details door does not take them, and Genie never sends them.
        expect(detailsBody({ vision: 'v', claim_tasks: 'off', hitl_policy: 'x', max_active_releases: 2, name: 'x', owner_id: 'someone', status: 'archived' })).toEqual({ vision: 'v', max_active_releases: 2, name: 'x' });
        expect(detailsBody({ owner_id: 'someone' })).toBeNull();
        expect(detailsBody(null)).toBeNull();
    });

    it('is the tab\'s first page, with tynn.ai\'s house', () => {
        expect(TYNN_SECTIONS[0]).toMatchObject({ id: 'home', icon: 'home', label: 'Home' });
        expect(TYNN_FIRST_SECTION).toBe('home');
    });
});

describe('the Home page', () => {
    const render = (over: Partial<Parameters<typeof TynnHomePanel>[0]> = {}) =>
        renderToStaticMarkup(<TynnHomePanel state={{ state: 'ready', view: parseHome(DASHBOARD)! }} onQuery={noop} onSave={noop} {...over} />);

    it('dashboard: the section and range are tabs (never buttons), the verdict and the rate of work', () => {
        const html = render();
        expect(selectedTab(html, 'data-home-section', 'dashboard')).toBe(true);
        expect(selectedTab(html, 'data-home-range', '30')).toBe(true);
        expect(selectedTab(html, 'data-home-range', '7')).toBe(false);
        expect(html).not.toMatch(/aria-pressed/);
        expect(html).toContain('Will v0.4.0 land?');
        expect(html).toContain('On track');
        expect(html).toContain('5 tasks left');
        expect(html).toMatch(/data-home-rate/);
        expect(html).toMatch(/data-home-release/);
    });

    it('dashboard: what is waiting (as text), the comparison and the latest activity', () => {
        const html = render();
        expect(html).toContain('Stuck &lt;thing&gt;');
        expect(html).not.toContain('<thing>');
        expect(html).toContain('2 open tasks');
        expect(html).toMatch(/data-home-comparison/);
        expect(html).toContain('created slice');
        expect(html).toMatch(/data-slice-state="blocked"[^>]*>Blocked/);
        expect(html).toContain('#1201');
    });

    it('details: identity, vision as text, knowledge, repositories, members, agents, workflow, approvals and counts', () => {
        const html = render({ state: { state: 'ready', view: parseHome(DETAILS)! } });
        expect(selectedTab(html, 'data-home-section', 'details')).toBe(true);
        expect(html).toContain('Ship &lt;the&gt; board');
        expect(html).toContain('Be kind');
        expect(html).toContain('No bandaids');
        expect(html).toContain('Laravel');
        expect(html).toContain('x/y');
        expect(html).toContain('builder-agent');
        expect(html).toContain('0.4.0');
        expect(html).toMatch(/data-home-edit="vision"/);
        expect(html).toMatch(/data-home-edit="ai_guidance"/);
        expect(html).toMatch(/data-home-workflow="max_active_releases"/);
        expect(html).not.toMatch(/data-home-workflow="claim_tasks"/);
        expect(html).toMatch(/data-home-workflow="rules"[\s\S]*href="https:\/\/tynn\.example\/u\/a\/p\/rules"/);
    });

    it('details: nothing is editable for someone who may not manage the project (control: a manager above)', () => {
        const view = parseHome({ ...DETAILS, details: { ...DETAILS.details, can_edit: false } })!;
        const html = render({ state: { state: 'ready', view } });
        expect(html).not.toMatch(/data-home-edit=/);
        expect(html).toContain('Ship &lt;the&gt; board');
    });

    it('a save says running, then Tynn\'s reason with Retry', () => {
        const view = parseHome(DETAILS)!;
        expect(render({ state: { state: 'ready', view, op: { action: 'details.update', phase: 'running' } } })).toMatch(/data-tynn-op="running"[\s\S]*Saving/);
        expect(render({ state: { state: 'ready', view, op: { action: 'details.update', phase: 'done' } } })).not.toMatch(/data-tynn-op="done"/);
        const failed = render({ state: { state: 'ready', view, op: { action: 'details.update', phase: 'failed', reason: 'The slug format is invalid.' } }, onRetry: noop });
        expect(failed).toContain('The slug format is invalid.');
        expect(failed).toMatch(/data-tynn-retry/);
    });

    it('nothing to show says why, and live shows as an icon', () => {
        expect(render({ state: { state: 'loading' } })).toMatch(/data-tynn-page-state="loading"/);
        expect(render({ state: { state: 'not-linked' } })).toContain('This workspace has no Tynn project.');
        expect(render({ state: { state: 'signed-out', reason: 'Sign in to Tynn again.' } })).toContain('Sign in to Tynn again.');
        expect(render({ live: 'live' })).toMatch(/data-tynn-live="live"/);
        expect(render({ live: 'reconnecting' })).toMatch(/data-tynn-live="reconnecting"/);
    });
});

describe('the tab opens on Home where the window can read pages', () => {
    const refused = async () => ({ ok: false as const, state: 'error' as const, reason: 'x' });
    it('opens on Home with a page door; without one it opens on the board, and Home is not offered', () => {
        const withPages = { read: refused, act: async () => ({ ok: true as const }), page: refused, pageAct: refused };
        const html = renderToStaticMarkup(<TynnTab workspaceId="w1" host={withPages as never} />);
        expect(html).toMatch(/data-tynn-section="home"/);
        expect(html).toMatch(/data-tynn-page-state="loading"/);
        const boardOnly = { read: refused, act: async () => ({ ok: true as const }) };
        const board = renderToStaticMarkup(<TynnTab workspaceId="w1" host={boardOnly as never} />);
        expect(board).not.toMatch(/data-tynn-section="home"/);
        expect(board).not.toMatch(/data-tynn-page-state/);
    });
});
