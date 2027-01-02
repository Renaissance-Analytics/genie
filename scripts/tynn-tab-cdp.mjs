#!/usr/bin/env node
/**
 * THE TYNN TAB ON TYNN'S DATED API (PM GC-1, Tynn #1099), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tynn-tab-cdp.mjs [out-dir]     (Windows: node scripts/tynn-tab-cdp.mjs [out-dir])
 *
 * It starts the app itself, on a home of its own: a signed-in Tynn pairing (in the throwaway keyring), one workspace whose
 * project.json links it to a Tynn project, and Tynn as a small fake that behaves like Tynn's release/pm-cutover, over real
 * TLS. Nothing reaches the network: the host reaches tynn.ai through HTTPS_PROXY (a local CONNECT proxy that sends tynn.ai
 * to the fake) and trusts the fake's CA through SSL_CERT_FILE (agent-never-minted-cdp.mjs does the same). All names and
 * keys are test words.
 *
 * The fake: any /api/v1 request without `Tynn-Version: 2026-12-31` is answered 426 {code: 'update_genie'}; GET /api/meta
 * answers with no credential; /api/v1/me, the Home (dashboard and details), Releases overview, Issues and the board
 * (board.v1, ?repo=all and /repos/{id}/board) answer 0.15.0 bodies; anything else is 404 (Tynn's every refusal) and named.
 *
 * A. A MATCHING TYNN (meta serves 2026-12-31): every /api/v1 request carried the date (and the fake's 426 is live: the
 *    control); /api/meta was read with no credential; the tab opens on Home with no WIP or VIP in its nav; Home's
 *    Dashboard, Home's Details (the Rules link, no claim settings), Releases, Issues and the Board are photographed.
 *    Issues: its status tabs (no 'converted'), the five triage buttons on an open issue, and a Propose sent through the
 *    triage door that ends on "Became" with the Slice link Tynn answered. Board: the pull board's columns and cards.
 * B. A NEWER TYNN (meta serves only 2027-03-01), the app and its host started again: the tab draws the notice (icon,
 *    "Update Genie to use this Tynn", the reason without a min_genie this Genie already meets, Genie's own update
 *    button), the button shows its step when clicked (photographed both), and the fake saw no project page call after meta.
 *
 * Prints `### tynn-tab <check>=PASS|FAIL  detail`, then `### tynn-tab=PASS|FAIL`. Shots and proof.json in
 * ci-out/tynn-tab/. Capped at 9 min; every exit ends what it started.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32', RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'tynn-tab'));
const PORT = Number(process.env.TYNN_TAB_CDP_PORT ?? 9377);
const WIDTH = 1440;
const HEIGHT = 1100;
/** The owner's Tynn board row (board + Slice panel), chat dock open at its default width (coordinator, GC-2 review). */
const OWNER_BOARD = 1130;
const API_DATE = '2026-12-31';
const NEWER_DATE = '2027-03-01';
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const REPO = 'repo-sample-1';
const WORKSPACE = 'tynn';
const RULES_URL = 'https://tynn.ai/p/sample-project/rules';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox', 'genie:features'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const require = createRequire(import.meta.url);
mkdirSync(OUT, { recursive: true });

const failures = [];
const proof = { checks: [], seen: {}, shots: [] };
const check = (ok, name, detail = '') => {
    const words = typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log(`### tynn-tab ${name}=${ok ? 'PASS' : 'FAIL'}${words ? `  ${words}` : ''}`);
    proof.checks.push({ name, ok: Boolean(ok), detail: words });
    if (!ok) failures.push(name);
    return Boolean(ok);
};

// ── A HOME OF ITS OWN ─────────────────────────────────────────────────────────────────────────────────────────────────
const root = mkdtempSync(join(tmpdir(), 'tynn-tab-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
const workspacePath = join(root, 'sample-project');
for (const d of [runtime, data, workspacePath, join(genieHome, 'credentials')]) mkdirSync(d, { recursive: true });
writeFileSync(join(workspacePath, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WORKSPACE, path: workspacePath }], null, 2));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{ id: `agent_${'c1d2e3f4'.repeat(4)}`, workspaceId: WORKSPACE, provider: 'codex', name: 'builder', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' }], null, 2));
seedWhatsNewSeen(genieHome);
writeFileSync(join(genieHome, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: USER.id, scopes: SCOPES }), { mode: 0o600 });

// ── THE FAKE TYNN (release/pm-cutover) ────────────────────────────────────────────────────────────────────────────────
const days = (n) => Array.from({ length: n }, (_, i) => new Date(Date.now() - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10));
const isoIn = (d) => new Date(Date.now() + d * 86_400_000).toISOString();
const RELEASE_REFS = [
    { id: 'rel-25', number: '2.5.0', title: 'Spring planning', status: 'accepted' },
    { id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active' },
    { id: 'rel-23', number: '2.3.0', title: 'Autumn polish', status: 'released' },
];
const ATTENTION = [
    { id: 's-41', slug: 'csv-export-keeps-every-row', number: '41', title: 'CSV export keeps every row', state: 'awaiting_review', state_label: 'Awaiting review', open_tasks: 0, updated_at: isoIn(-0.2) },
    { id: 's-38', slug: 'sign-in-survives-a-restart', number: '38', title: 'Sign-in survives a restart', state: 'blocked', state_label: 'Blocked', open_tasks: 2, updated_at: isoIn(-1) },
    { id: 's-44', slug: 'dark-mode-for-charts', number: '44', title: 'Dark mode for charts', state: 'awaiting_review', state_label: 'Awaiting review', open_tasks: 1, updated_at: isoIn(-0.5) },
];
function homeBody(section) {
    const d14 = days(14);
    const d30 = days(30);
    const dashboard = {
        range: 30,
        metrics: { velocity: 3, tasks_done: 42, corrections: 2, slices_accepted: 9, agent_contribution: 64, velocity_avg: 1.4, velocity_trend: 'up', velocity_change_percent: 12, slices: 23 },
        taskBreakdown: { done: 42, in_progress: 6, ready: 11, backlog: 9, blocked: 2 },
        sliceStates: { proposed: 3, ready: 4, running: 2, awaiting_review: 2, blocked: 1, accepted: 9, rejected: 1, failed: 0, cancelled: 1 },
        sparkline: [2, 4, 3, 6, 5, 7, 4, 8, 6, 9, 7, 5, 8, 10],
        charts: {
            velocity: { labels: d30, series: [{ label: 'Tasks done', data: d30.map((_, i) => (i * 7) % 5) }] },
            agentActivity: { labels: d30, series: [{ label: 'Agents', data: d30.map((_, i) => (i * 3) % 7) }, { label: 'People', data: d30.map((_, i) => (i * 5) % 3) }] },
        },
        availableReleases: RELEASE_REFS,
        release: {
            id: 'rel-24', number: '2.4.0', title: 'Winter release',
            completed_tasks: 31, total_tasks: 48, completed_slices: 7, total_slices: 12, cycle_time_days: 2.6,
            burndown: { labels: d14, series: [{ label: 'Remaining', data: d14.map((_, i) => 48 - i * 2) }] },
            creep: { at_activation: 40, added_after: 8 },
            window: { starts_at: isoIn(-20), ends_at: isoIn(10) },
            forecast: { tone: 'on_track', label: 'On track', eta_date: isoIn(7).slice(0, 10), target_date: isoIn(10).slice(0, 10), days_delta: 3, remaining_tasks: 17 },
        },
        releaseComparison: [
            { id: 'rel-23', number: '2.3.0', title: 'Autumn polish', status: 'released', tasks_done: 38, tasks_total: 38, slices_accepted: 10, slices_total: 10, scope_added: 4, cycle_time_days: 3.1, starts_at: isoIn(-50), ends_at: isoIn(-21) },
            { id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active', tasks_done: 31, tasks_total: 48, slices_accepted: 7, slices_total: 12, scope_added: 8, cycle_time_days: 2.6, starts_at: isoIn(-20), ends_at: isoIn(10) },
            { id: 'rel-25', number: '2.5.0', title: 'Spring planning', status: 'accepted', tasks_done: 0, tasks_total: 14, slices_accepted: 0, slices_total: 5, scope_added: 0, cycle_time_days: null, starts_at: isoIn(11), ends_at: isoIn(40) },
        ],
        attention: ATTENTION,
        recentActivity: [
            { id: 'a1', actor: 'builder', actor_type: 'agent', action: 'submitted Slice #41 for review', subject_label: 'CSV export keeps every row', when: '2 hours ago' },
            { id: 'a2', actor: 'Test Person', actor_type: 'user', action: 'accepted Slice #39', subject_label: 'Release notes page', when: '5 hours ago' },
            { id: 'a3', actor: 'reviewer', actor_type: 'agent', action: 'recorded a gate run on Slice #44', subject_label: 'Dark mode for charts', when: 'yesterday' },
        ],
    };
    const details = {
        can_edit: true,
        identity: { name: 'Sample Project', slug: 'sample-project', status: 'active', owner_name: 'Sample Team', owner_type: 'team', visibility: 'private', mcp_slug: 'sample-project', mcp_url: 'https://tynn.ai/mcp/tynn' },
        vision: tynn.vision ?? 'A small, dependable app that keeps a team\'s exports and reports honest.',
        ai_guidance: 'Write the failing test first. Keep pull requests to one Slice.',
        knowledge: { technologies: [{ name: 'TypeScript' }, { name: 'PostgreSQL' }], constraints: [{ name: 'No personal data in fixtures' }] },
        repositories: [{ id: REPO, url: 'https://github.com/example/sample-app', short: 'example/sample-app', is_primary: true, default_branch: 'main', rules_url: RULES_URL, can_open_rules: true }],
        members: [{ id: 'm1', name: 'Test Person', initials: 'TP', role: 'owner' }, { id: 'm2', name: 'Second Tester', initials: 'ST', role: 'member' }],
        agents: [{ id: 'g1', name: 'builder', persona_role: 'builder', status: 'active' }, { id: 'g2', name: 'reviewer', persona_role: 'reviewer', status: 'active' }],
        workflow: { versioning_pattern: 'semantic', versioning_patterns: [{ key: 'semantic', label: 'Semantic (1.2.3)' }, { key: 'calendar', label: 'Calendar (2026.12)' }], auto_version_number: true, max_active_releases: 2, feature_locking: false, rules_url: RULES_URL, can_open_rules: true },
        approvals: [],
        related: { releases: { total: 6 }, counts: { slices: 23, slices_accepted: 9, tasks: 68, tasks_done: 42, features: 5, issues: 7 } },
    };
    return { project_id: PROJECT, section, dashboard: section === 'dashboard' ? dashboard : null, details: section === 'details' ? details : null };
}
const RELEASES = {
    releases: [
        { id: 'rel-23', number: '2.3.0', title: 'Autumn polish', description: 'Faster exports and calmer notifications.', released_at: isoIn(-21), pr_id: '128', slice_count: 10, slices_accepted_count: 10,
            top_slices: [{ id: 's-31', slice_number: '31', title: 'Exports stream instead of buffering', state: 'accepted' }, { id: 's-33', slice_number: '33', title: 'Quiet hours for notifications', state: 'accepted' }, { id: 's-35', slice_number: '35', title: 'Settings search', state: 'accepted' }] },
        { id: 'rel-22', number: '2.2.0', title: 'Summer cleanup', description: 'Retired the old importer.', released_at: isoIn(-60), pr_id: '112', slice_count: 6, slices_accepted_count: 5,
            top_slices: [{ id: 's-21', slice_number: '21', title: 'Remove the legacy importer', state: 'accepted' }, { id: 's-24', slice_number: '24', title: 'One date format everywhere', state: 'accepted' }, { id: 's-26', slice_number: '26', title: 'Bulk archive', state: 'cancelled' }] },
    ],
};
const issue = (over) => ({ id: 'i1', issue_number: 31, title: 'Dark mode for the whole app', description: 'The settings page and the charts stay light when the OS is dark.', status: 'open', type: 'enhancement', priority: 'normal', source: 'feedback', context_url: null, from: 'Test Person', release_number: null, feature_ids: [], solutions: [], actions: ['propose', 'spike', 'correction', 'discard', 'resolve'], links: [], slices: [], spike_group: null, github: null, created_at: isoIn(-1), ...over });
const BECAME_SLICE = { kind: 'slice', number: 49, title: 'Dark mode for the whole app', url: 'https://tynn.ai/p/sample-project/slices/49' };
const BECAME = issue({ status: 'proposed', actions: ['propose'], release_number: '2.4.0', links: [BECAME_SLICE], slices: [BECAME_SLICE] });
const ISSUES = {
    project_id: PROJECT, cursor: 'c-1',
    issues: [
        issue({}),
        issue({ id: 'i2', issue_number: 30, title: 'CSV export drops the last row', type: 'fix', priority: 'high', source: 'github', from: null, github: { repo: 'example/sample-app', number: 88, url: 'https://github.com/example/sample-app/issues/88', state: 'open' }, description: 'With more than 1,000 rows the file ends one short.', created_at: isoIn(-2) }),
        issue({ id: 'i3', issue_number: 29, title: 'Docs: the API date header', type: 'docs', description: 'Say which header carries the date.', created_at: isoIn(-3) }),
        issue({ id: 'i4', issue_number: 27, title: 'Themes for charts', status: 'proposed', actions: ['propose'], links: [{ kind: 'slice', number: 44, title: 'Dark mode for charts', url: 'https://tynn.ai/p/sample-project/slices/44' }], slices: [{ kind: 'slice', number: 44, title: 'Dark mode for charts', url: 'https://tynn.ai/p/sample-project/slices/44' }], created_at: isoIn(-6) }),
    ],
    filters: { status: 'open', source: null, q: null },
    statuses: ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved'],
    features: [{ id: 'f1', title: 'Exports' }, { id: 'f2', title: 'Appearance' }],
    triage_releases: [{ id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active' }, { id: 'rel-25', number: '2.5.0', title: 'Spring planning', status: 'accepted' }],
    can_triage: true,
};
/** The queue under a status filter, as Tynn's: a triaged issue leaves Open and shows under Proposed (and All). */
function issuesBody(status) {
    const rows = ISSUES.issues.map((i) => (tynn.triaged && i.id === 'i1' ? BECAME : i));
    const shown = status === 'all' ? rows : rows.filter((i) => i.status === status);
    return { ...ISSUES, issues: shown, filters: { ...ISSUES.filters, status } };
}
const REL = { id: 'rel-24', number: '2.4.0', kind: 'roadmap', colour: '#6366f1' };
const card = (n, title, state, label, over = {}) => ({ id: `s-${n}`, number: n, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, state, state_label: label, kind: 'slice', url: `https://tynn.ai/p/sample-project/slices/${n}`, release: REL, hotfix: false, holder: null, age_hours: 6, attempts: 1, evidence: { pr: null, merged: false, gate: false, review: false }, blocked_reason: null, pr_url: null, accepted_at: null, updated_at: isoIn(-0.3), ...over });
// PM GC-2: Slice #45 walks the pull path for real — run, submit, accept from the evidence panel — so its card sits in the
// column its state names, and GET /slices/s-45 answers what the panel draws (its checklist turns green on submit).
const S45_LABEL = { ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', accepted: 'Accepted' };
const s45Card = () => card(45, 'Keyboard shortcuts sheet', tynn.s45.state, S45_LABEL[tynn.s45.state], tynn.s45.state === 'accepted' ? { accepted_at: isoIn(-0.01), evidence: { pr: '140', merged: true, gate: true, review: true } } : {});
const inColumn = (key) => (tynn.s45.state === key ? [s45Card()] : []);
function s45Body() {
    const s = tynn.s45;
    const open = s.state === 'awaiting_review';
    return {
        schema: 'slice.v1',
        slice: {
            id: 's-45', number: 45, state: s.state, state_label: S45_LABEL[s.state], kind: 'slice', spike_group: null, revision: s.revision,
            merged_commit: s.state === 'accepted' ? 'c0ffee1' : null, merged_at: null, accepted_at: s.state === 'accepted' ? isoIn(-0.01) : null,
            transitions: s.transitions, runs: s.runs, receipts: { handoffs: [], corrections: [], urls: { correction: 'https://tynn.ai/c' } },
            evidence: s.evidence,
            acceptance: {
                open,
                checklist: open ? [{ key: 'tasks', label: 'All tasks done or archived', met: true }, { key: 'gate', label: 'A gate pass at the merged commit', met: true }, { key: 'review', label: 'An independent review', met: true }] : [],
                can_review: open, review_problem: null, urls: { accept: 'https://tynn.ai/a', reject: 'https://tynn.ai/r' },
            },
            source_issue: null, refusal: null, slug: 'keyboard-shortcuts-sheet', title: 'Keyboard shortcuts sheet', description: 'One sheet listing every shortcut, opened with ?.',
            negative_case: null, acceptance_criteria: ['? opens the sheet', 'Every shortcut is listed'], release_id: 'rel-24', order: 1, claimed_by: null,
            tasks: s.tasks, updated_at: isoIn(-0.01),
        },
    };
}
function stepS45(verb, sent) {
    const s = tynn.s45;
    const actor = { type: 'user', id: 'u1', name: 'Test Person' };
    const to = { run: 'running', submit: 'awaiting_review', accept: 'accepted' }[verb];
    const from = { run: 'ready', submit: 'running', accept: 'awaiting_review' }[verb];
    if (to === undefined || s.state !== from) return null;
    s.transitions.push({ id: `tr-${s.transitions.length + 1}`, from, to, verb, actor, via: 'genie', reason: null, at: isoIn(0) });
    if (verb === 'run') s.runs.push({ id: 'run-1', attempt_no: 1, actor, outcome: 'open', started_at: isoIn(0), ended_at: null, pr_url: null, head_commit: null, cost_known: false, cost_usd: null, cost_source: null });
    if (verb === 'submit') {
        s.runs = s.runs.map((r) => ({ ...r, outcome: 'submitted', ended_at: isoIn(0), pr_url: 'https://github.com/example/sample-app/pull/140', head_commit: 'c0ffee1' }));
        s.evidence.push({ id: 'ev-1', kind: 'gate_run', outcome: 'pass', gate_name: 'scripts/ci/gate.sh', commit: 'c0ffee1', url: 'https://ci.example.test/runs/140', note: null, source: 'asserted', actor: { type: 'agent', id: 'g1', name: 'builder' }, at: isoIn(0) });
        s.evidence.push({ id: 'ev-2', kind: 'review', outcome: 'approve', gate_name: null, commit: 'c0ffee1', url: null, note: 'Reads well; every shortcut is there.', source: 'asserted', actor: { type: 'agent', id: 'g2', name: 'reviewer' }, at: isoIn(0) });
    }
    s.state = to;
    s.revision += 1;
    s.sent[verb] = sent;
    return s45Body();
}
// PM GC-2 delete-proposed: #47 is a fresh proposal (Tynn deletes it: 204); #48 was proposed again after a rejection, so it
// has history and Tynn refuses the delete, naming cancel (the 422 the contract's slice.delete declares).
const PROPOSED = [
    { id: 's-47', number: 47, title: 'Import from spreadsheets', transitions: [] },
    { id: 's-48', number: 48, title: 'Per-user time zones', transitions: [{ id: 'tr-48-1', from: 'rejected', to: 'proposed', verb: 'repropose', actor: { type: 'user', id: 'u1', name: 'Test Person' }, via: 'web', reason: 'Scope it to the account page first', at: isoIn(-2) }] },
];
const DELETE_REFUSAL = { refused: true, code: 'has_history', message: 'Slice #48 has history, so it is not deleted: cancel it instead.', rule: { scope: 'workflow', key: 'slice.delete' }, missing: [], fix: { who: 'anyone' } };
function proposedBody(p) {
    return {
        schema: 'slice.v1',
        slice: {
            id: p.id, number: p.number, state: 'proposed', state_label: 'Proposed', kind: 'slice', spike_group: null, revision: 1 + p.transitions.length,
            merged_commit: null, merged_at: null, accepted_at: null, transitions: p.transitions, runs: [], receipts: { handoffs: [], corrections: [], urls: { correction: 'https://tynn.ai/c' } },
            evidence: [], acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: null },
            source_issue: null, refusal: null, slug: p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title: p.title, description: '', negative_case: null,
            acceptance_criteria: [], release_id: 'rel-24', order: p.number, claimed_by: null, tasks: [], updated_at: isoIn(-0.3),
        },
    };
}
const WIP_REFUSAL = { refused: true, code: 'wip_limit', message: 'builder is at its WIP limit (1 of 1).', rule: { scope: 'repo', key: 'wip.limit' }, missing: [], fix: { who: 'maintainer' } };
const RELEASE_LIST = () => ({ ok: true, type: 'release.list', version: '1', meta: { count: tynn.releases.length }, data: tynn.releases });

function boardBody(repositoryId) {
    const col = (key, label, counted, items) => ({ key, label, count: items.length, counted, items });
    return {
        schema: 'board.v1', project_id: PROJECT, repository_id: repositoryId, cursor: 'b-1',
        columns: [
            col('ready', 'Ready', false, [...inColumn('ready'), card(46, 'Empty states for reports', 'ready', 'Ready')]),
            col('running', 'Running', true, [...inColumn('running'), card(42, 'Paginate the activity feed', 'running', 'Running', { holder: { type: 'agent', id: 'g1', name: 'builder' }, age_hours: 20 })]),
            col('awaiting_review', 'Awaiting review', true, [...inColumn('awaiting_review'), card(41, 'CSV export keeps every row', 'awaiting_review', 'Awaiting review', { holder: { type: 'agent', id: 'g1', name: 'builder' }, evidence: { pr: '131', merged: false, gate: true, review: false }, pr_url: 'https://github.com/example/sample-app/pull/131' })]),
            col('blocked', 'Blocked', true, [card(38, 'Sign-in survives a restart', 'blocked', 'Blocked', { blocked_reason: 'Waiting on the keychain decision', attempts: 2 })]),
            col('accepted', 'Accepted', false, [...inColumn('accepted'), card(39, 'Release notes page', 'accepted', 'Accepted', { accepted_at: isoIn(-0.2), evidence: { pr: '127', merged: true, gate: true, review: true } })]),
        ],
        proposed: (() => { const items = PROPOSED.filter((p) => !tynn.deleted.includes(p.id)).map((p) => card(p.number, p.title, 'proposed', 'Proposed')); return { count: items.length, items }; })(),
        claims: { mode: 'optional', policy: 'any', can_assign: true },
        repository: repositoryId === null ? null : { id: repositoryId, name: 'example/sample-app', rules_url: RULES_URL },
        wip: { count: 4, limit: null, per_agent: null, counts: ['running', 'awaiting_review', 'blocked'] },
        // Tynn says whether this person may change the board (Tynn #1816).
        next: null, pull_url: null, can_act: !tynn.onlyReads,
    };
}

/** Tynn #1366: a repository stored with values nothing reads. An edit that does not name them must leave them. */
const OLD_REPOSITORY = { id: 'repo-f1', url: 'https://github.com/example/sample-app', default_branch: 'main', scm_provider: 'gitlab', repo_mode: 'read/write', ci_provider: 'old-ci', ci_config_path: 'ci/old.yml', codeowners_path: 'docs/OLD-OWNERS', kind: 'code', is_product: true, label: 'example/sample-app', github_url: 'https://github.com/example/sample-app', versioning_pattern: 'semantic', versioning_pattern_label: 'Semantic', release_cycle: 'per_release', git_linkage: 'full' };
const featuresBody = () => ({
    project_id: PROJECT,
    features: [{ id: 'f1', title: 'Exports', slug: 'exports', description: 'Every table as a file', docs_url: null, domain_id: null, domain: null, task_count: 8, task_done: 5 }],
    domains: [], models: [], envelope_status: 'none', can_manage: true,
    repositories: [tynn.repository, { ...OLD_REPOSITORY, id: 'repo-f2', url: 'https://github.com/example/timetable-and-berth-planning-service-for-the-whole-coast', label: 'example/timetable-and-berth-planning-service-for-the-whole-coast', github_url: 'https://github.com/example/timetable-and-berth-planning-service-for-the-whole-coast', kind: 'knowledge', scm_provider: 'github', ci_provider: null, ci_config_path: null, codeowners_path: null }],
});
const tynn = {
    mode: 'match', seq: 0, log: [], triaged: false,
    onlyReads: false,
    deleted: [], repository: { ...OLD_REPOSITORY },
    s45: { state: 'ready', revision: 1, transitions: [], runs: [], evidence: [], sent: {}, tasks: [{ id: 't-101', task_number: 101, title: 'List every shortcut', status: 'done', order: 1 }] },
    spike7: { decided: null, sent: null },
    // PM GC-4: the project's rules as Tynn holds them; `staleOnce` makes the first repository save meet a ruleset that
    // moved on (someone else saved revision 5 in between), as a real compare-and-swap would.
    rules: {
        repo: { revision: 4, rules: { 'wip.limit': 3, 'claim.mode': 'optional', 'wip.per_agent': 1 } },
        agent: { revision: 2, rules: { tier: 'bounded', 'permissions.start': 'allow' } },
        overridesRevision: 7,
        overrides: [{ id: 'ov-1', agent_id: 'ag-1', repository_id: 'rp-1', key: 'wip.limit', reason: 'Pairing week', source: 'agent', selected_by: 'Test Person', revoked_at: null, revoked_by: null }],
        proposals: ['rq-1', 'rq-2'],
        staleOnce: true,
        sent: [],
        /** Who can be named to sign a release (Tynn #1820); null = a Tynn that does not say. */
        signers: null,
    },
    /** Null = a Tynn without the door for published releases. */
    published: null,
    releases: [
        { id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active', release_kind: 'roadmap', updated_at: isoIn(-1) },
        { id: 'rel-25', number: '2.5.0', title: 'Spring planning', status: 'accepted', release_kind: 'roadmap', updated_at: isoIn(-1) },
        // PM GC-3: the overview's two released releases (their kind is only here), and three waiting for their go.
        { id: 'rel-23', number: '2.3.0', title: 'Autumn polish', status: 'released', release_kind: 'roadmap', updated_at: isoIn(-21) },
        { id: 'rel-22', number: '2.2.0', title: 'Summer cleanup', status: 'released', release_kind: 'hotfix', updated_at: isoIn(-60) },
        { id: 'rel-26', number: '2.4.1', title: 'Sync fixes', status: 'review', release_kind: 'roadmap', updated_at: isoIn(-0.2) },
        { id: 'rel-27', number: '2.3.1', title: 'Login hotfix', status: 'review', release_kind: 'hotfix', updated_at: isoIn(-0.1) },
        { id: 'rel-28', number: '2.4.2', title: 'No repository yet', status: 'review', release_kind: 'roadmap', updated_at: isoIn(-0.1) },
    ],
};
/** GET /releases/{id}/decision (release_decision.v1): rel-26 unsigned (Tynn's draft), rel-27 signed, rel-28 refused. */
const decisionItem = (kind, n, title, state) => ({ kind, id: `s-${n}`, number: n, title, state });
const SIGN_URL = 'https://tynn.ai/u/sample-owner/sample-project/releases';
const DECISIONS = {
    'rel-26': {
        schema: 'release_decision.v1', sign_url: SIGN_URL, version: { id: 'rel-26', number: '2.4.1', title: 'Sync fixes' }, required: true,
        decision: { required: true, signed: false, valid: false, consumed: false, problem: { code: 'evidence_missing', message: 'Cannot release release 2.4.1: it needs a signed release decision. Sign it on the Releases page.' }, record_id: null, signed_by: null, signed_at: null, in: [], not_in: [], hidden: { in: 0, not_in: 0 }, evidence: [] },
        draft: {
            version: { id: 'rel-26', number: '2.4.1' },
            in: [decisionItem('slice', 51, 'Sync resumes after sleep', 'accepted'), decisionItem('slice', 52, 'Conflict banner names the file', 'accepted')],
            not_in: [decisionItem('slice', 46, 'Offline queue', 'running'), decisionItem('slice', 38, 'Bulk export to CSV', 'ready')],
            evidence: [{ kind: 'gate_run', outcome: 'pass', gate: 'scripts/ci/gate.sh', commit: 'c0ffee1', url: null }],
            release_commit: 'c0ffee1', version_digest: 'sha256:abc', hidden: { in: 0, not_in: 3 },
        },
    },
    'rel-27': {
        schema: 'release_decision.v1', sign_url: SIGN_URL, version: { id: 'rel-27', number: '2.3.1', title: 'Login hotfix' }, required: true,
        decision: {
            required: true, signed: true, valid: true, consumed: false, problem: null, record_id: 'rd-1', signed_by: { id: 'u-2', name: 'Release Signer' }, signed_at: isoIn(-0.05),
            in: [decisionItem('slice', 60, 'Login keeps the session', 'accepted')], not_in: [decisionItem('slice', 61, 'Remember the last workspace', 'ready')], hidden: { in: 0, not_in: 0 },
            evidence: [{ kind: 'gate_run', outcome: 'pass', gate: 'scripts/ci/gate.sh', commit: 'beef123', url: null }],
        },
    },
};
/** rel-26 once the release signer has signed it on tynn.ai: the same release, its decision now the signed one. */
const signedNow = (draft, at) => ({ ...draft, decision: { ...draft.decision, signed: true, valid: true, problem: null, record_id: 'rd-2', signed_by: { id: 'u-2', name: 'Release Signer' }, signed_at: at, in: draft.draft.in, not_in: draft.draft.not_in, hidden: draft.draft.hidden, evidence: draft.draft.evidence } });
/** PM GC-3 Spikes: group 7 can be decided (both Spikes await review); group 5 is held up by a running Spike. */
const SPIKE_SIGN_URL = 'https://tynn.ai/u/sample-owner/sample-project/spikes?group=7';
const spikeRow = (n, title, state, label, results, over = {}) => ({ id: `s-${n}`, number: n, slug: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'), title, state, state_label: label, overdue: false, winner: false, results, ...over });
function spikeGroupBody(number) {
    if (number === 5) {
        return { spike_group: { can_act: !tynn.onlyReads, id: 'g-5', number: 5, question: 'Does the new parser cut memory in half?', success_boundary: 'Peak memory under 200 MB on the big fixture', baseline: 'Today: 410 MB', representative_data: null, timebox_ends_at: isoIn(-1), overdue: true, state: 'open', revision: 2, repository: { id: REPO, name: 'sample-app' }, created_at: isoIn(-9),
            spikes: [spikeRow(63, 'Streaming parser', 'awaiting_review', 'Awaiting review', [{ id: 'e-63', note: 'Peak 180 MB', url: null, at: isoIn(-2) }]), spikeRow(64, 'Arena allocator', 'running', 'Running', [], { overdue: true })],
            hidden_spikes: 0, winner_slice_id: null, follow_on: null, memo: null, memo_history: [], signoff: { rule: 'owner', label: 'the project owner', owner_may_sign: true, url: 'https://tynn.ai/u/sample-owner/sample-project/spikes?group=5' } } };
    }
    const decided = tynn.spike7.decided;
    return { spike_group: { can_act: !tynn.onlyReads, id: 'g-7', number: 7, question: 'Which sync engine keeps up with 10k files?', success_boundary: 'Under 2 s for a full rescan of 10k files', baseline: 'Today: 9 s', representative_data: null, timebox_ends_at: isoIn(4), overdue: false, state: decided ? 'deciding' : 'open', revision: decided ? 5 : 4, repository: { id: REPO, name: 'sample-app' }, created_at: isoIn(-7),
        spikes: [
            spikeRow(61, 'Watcher on inotify', 'awaiting_review', 'Awaiting review', [{ id: 'e-61', note: 'Rescan 1.4 s on 10k files', url: 'https://ci.example.test/runs/61', at: isoIn(-1) }], { winner: Boolean(decided) && decided.winner === '61' }),
            spikeRow(62, 'Polling with a hash cache', 'awaiting_review', 'Awaiting review', [{ id: 'e-62', note: 'Rescan 3.8 s on 10k files', url: null, at: isoIn(-1) }]),
        ],
        hidden_spikes: 0, winner_slice_id: decided ? 's-61' : null, follow_on: null,
        memo: decided ? { id: 'm-1', status: 'draft', digest: 'd-1', author_type: 'user', created_at: isoIn(0), body: { decision: decided.decision, winner_slice_id: 's-61', measured_results: decided.measured_results, follow_on: decided.follow_on ?? null, no_follow_on_reason: null } } : null,
        memo_history: decided ? [{ id: 'm-1', status: 'draft', author_type: 'user', created_at: isoIn(0) }] : [],
        signoff: { rule: 'owner', label: 'the project owner', owner_may_sign: true, url: SPIKE_SIGN_URL } } };
}
const DECISION_REFUSAL = { refused: true, code: 'no_repository', message: 'Release 2.4.2 has no repository, so it has no release decision.', rule: { scope: 'release', key: 'decision.repository' }, missing: ['repository'], fix: { who: 'maintainer' } };
function metaBody() {
    if (tynn.mode === 'newer') return { current: NEWER_DATE, versions: [{ date: NEWER_DATE, sunset: null }], min_genie: '2.0.0-beta.66' };
    return { current: API_DATE, versions: [{ date: API_DATE, sunset: null }], min_genie: '2.0.0-beta.66' };
}
const RULES_CATALOGUE = {
    schema: 'pm-rules/1',
    keys: [
        { key: 'tier', label: 'Autonomy tier', scopes: ['agent'], type: 'enum', values: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'], fallback: 'advisory', overridable: false, enforced: true },
        { key: 'tier.ceiling', label: 'Tier ceiling', scopes: ['repository'], type: 'enum', values: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'], fallback: null, overridable: true, enforced: true, note: 'Unset: no cap.' },
        { key: 'wip.limit', label: 'WIP limit', scopes: ['repository', 'agent'], type: 'limit', fallback: null, overridable: true, enforced: true, note: 'Unset: no limit.' },
        { key: 'wip.per_agent', label: 'WIP per agent', scopes: ['repository'], type: 'limit', fallback: null, overridable: true, enforced: true },
        { key: 'wip.counts', label: 'What counts as work in progress', scopes: ['repository'], type: 'states', values: ['running', 'blocked', 'awaiting_review'], fallback: ['running', 'blocked', 'awaiting_review'], overridable: false, enforced: true },
        { key: 'claim.mode', label: 'Claiming', scopes: ['repository'], type: 'enum', values: ['off', 'optional', 'required'], fallback: 'off', overridable: false, enforced: true },
        { key: 'review.owner_may_self_review', label: 'The owner may review their own work', scopes: ['repository'], type: 'bool', fallback: true, overridable: false, enforced: true },
        { key: 'release.signoff', label: 'Release sign-off', scopes: ['repository'], type: 'signers', values: ['owner'], fallback: 'owner', overridable: false, enforced: true },
    ],
    tiers: ['advisory', 'bounded', 'delegated', 'manager', 'portfolio'],
    wip_states: ['running', 'blocked', 'awaiting_review'],
    permissions: [{ key: 'permissions.start', action: 'start', label: 'Start work' }, { key: 'permissions.finish', action: 'finish', label: 'Finish work' }],
    approval_surfaces: [{ surface: 'work.slice', label: 'Slices' }],
    // Tynn #1400: not every action is asked on every surface; `overridable` names each approval there is.
    approval_actions: ['start', 'finish', 'restart'],
    approval_levels: [{ value: 'none', label: 'No approval' }, { value: 'owner', label: 'The owner approves' }],
    overridable: ['tier.ceiling', 'wip.limit', 'wip.per_agent', 'permissions.start', 'permissions.finish',
        'approvals.default', 'approvals.work.slice.default', 'approvals.work.slice.start', 'approvals.work.slice.finish'],
};
// What each agent asked for; "from" and what widens are computed at every read, against the rules as they are then,
// as tynn's RuleProposalView::present() does (from = the ruleset's stored value; widens = RuleProposals::widening).
const PROPOSAL_ASKS = {
    'rq-1': { reason: 'Two of us pair on review this week', set: { 'wip.per_agent': 2 } },
    'rq-2': { reason: 'Let me claim my own Slices', set: { 'claim.mode': 'off' } },
};
const CLAIM_RANK = { off: 0, optional: 1, required: 2 };
/** tynn's RuleProposals::widening, for the keys these proposals touch: one line per key that widens what agents can do. */
function widening(rules, set) {
    const fallback = (key) => RULES_CATALOGUE.keys.find((k) => k.key === key)?.fallback ?? null;
    const lines = [];
    for (const [key, to] of Object.entries(set)) {
        const from = rules[key] ?? fallback(key);
        const after = to ?? fallback(key);
        const why = key === 'claim.mode' ? ((CLAIM_RANK[after] ?? 2) < (CLAIM_RANK[from] ?? 2) ? 'looser claiming' : null)
            : (key === 'wip.limit' || key === 'wip.per_agent') ? (from !== null && (after === null || Number(after) > Number(from)) ? 'more work in progress' : null)
            : null;
        if (why) lines.push(`${key}: ${from ?? 'none'} → ${to ?? 'unset'} (${why})`);
    }
    return lines.sort();
}
function proposalRow(id, rules) {
    const ask = PROPOSAL_ASKS[id];
    return {
        proposal: id, repo: 'sample-app', agent: 'builder', reason: ask.reason,
        changes: Object.entries(ask.set).map(([key, to]) => ({ key, from: rules[key] ?? null, to })),
        widens: widening(rules, ask.set), expected_revision: tynn.rules.repo.revision, expires_in: '6 days', can_decide: true,
    };
}
function rulesBody() {
    const r = tynn.rules;
    const ev = (key, value, source, scope, revision = null) => ({ key, value, source, scope, revision });
    const override = r.overrides.find((o) => o.key === 'wip.limit' && o.revoked_at === null);
    return {
        schema: 'rules.v1', project_id: PROJECT, can_manage_rules: true, overrides_revision: r.overridesRevision,
        // Tynn #1416: the workspace's rules, and its own repository, which always uses them and takes no edit.
        workspace: { ruleset: { id: 'rs-ws', revision: 2, rules: { 'wip.limit': 9, 'claim.mode': 'optional' }, preset_id: null, updated_at: isoIn(-1), history: [] } },
        repositories: [{ id: 'rp-0', name: 'sample-space.agi', url: 'https://git.example.test/sample-space.agi', kind: 'envelope',
            ruleset: { id: 'rs-0', revision: 2, rules: { 'wip.limit': 9, 'claim.mode': 'optional' }, uses: 'workspace', preset_id: null, updated_at: isoIn(-1), history: [] },
            wip: { count: 0, limit: 9, counts: ['running', 'blocked', 'awaiting_review'] } },
        { id: 'rp-1', name: 'sample-app', url: 'https://git.example.test/sample-app', kind: 'github',
            ruleset: { id: 'rs-1', revision: r.repo.revision, rules: r.repo.rules, uses: 'own', preset_id: 'balanced', updated_at: isoIn(-1), history: [] },
            wip: { count: 2, limit: r.repo.rules['wip.limit'] ?? null, counts: ['running', 'blocked', 'awaiting_review'] } },
        { id: 'rp-2', name: 'sample-site', url: 'https://git.example.test/sample-site', kind: 'code',
            ruleset: { id: 'rs-2', revision: 2, rules: { 'wip.limit': 9, 'claim.mode': 'optional' }, uses: 'workspace', preset_id: null, updated_at: isoIn(-1), history: [] },
            wip: { count: 0, limit: 9, counts: ['running', 'blocked', 'awaiting_review'] } }],
        agents: [{ id: 'ag-1', name: 'builder', status: 'active', ruleset: { id: 'as-1', revision: r.agent.revision, rules: r.agent.rules, preset_id: null, updated_at: isoIn(-2), history: [] } }],
        overrides: r.overrides.map((o) => ({ ...o, created_at: isoIn(-1) })),
        effective: [{ agent_id: 'ag-1', repository_id: 'rp-1', rules: {
            tier: ev('tier', r.agent.rules.tier ?? 'advisory', 'agent', 'agent', r.agent.revision),
            'wip.limit': override ? ev('wip.limit', r.agent.rules['wip.limit'] ?? null, 'override', 'agent', r.agent.revision) : ev('wip.limit', r.repo.rules['wip.limit'] ?? null, 'repository', 'repository', r.repo.revision),
            'wip.per_agent': ev('wip.per_agent', r.repo.rules['wip.per_agent'] ?? null, 'repository', 'repository', r.repo.revision),
            'claim.mode': ev('claim.mode', r.repo.rules['claim.mode'] ?? 'off', 'repository', 'repository', r.repo.revision),
            'permissions.start': ev('permissions.start', r.agent.rules['permissions.start'] ?? 'deny', 'agent', 'agent', r.agent.revision),
        } }],
        catalogue: r.signers ? { ...RULES_CATALOGUE, keys: RULES_CATALOGUE.keys.map((k) => (k.key === 'release.signoff' ? { ...k, agents: true } : k)) } : RULES_CATALOGUE, rules_url: RULES_URL,
        ...(r.signers ? { release_signers: r.signers } : {}),
    };
}
// `proposalsLagOnce`: the one read of the proposals that Tynn answered before the ruleset moved, while the rules read
// beside it (in parallel) already has the move: the client must say what the key is now.
function proposalsBody() {
    const r = tynn.rules;
    const rules = r.proposalsLagOnce ?? r.repo.rules;
    r.proposalsLagOnce = null;
    return { type: 'rule_proposal.pending', proposals: r.proposals.map((id) => ({ ...proposalRow(id, rules), created_at: isoIn(-1), approve: { method: 'POST', path: `/rules/proposals/${id}/approve` }, reject: { method: 'POST', path: `/rules/proposals/${id}/reject` } })) };
}
const staleRefusal = (revision) => ({ refused: true, code: 'stale_revision', message: `The ruleset moved on: it is at revision ${revision}.`, revision, rule: { scope: 'rules', key: 'revision' }, missing: ['expected_revision'], fix: { who: 'anyone' } });

function tynnAnswers(req, res) {
    let sent = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { sent += chunk; });
    req.on('end', () => {
        const url = new URL(req.url ?? '/', 'https://tynn.ai');
        const path = url.pathname;
        const version = req.headers['tynn-version'] ?? null;
        let body = null;
        try { body = sent ? JSON.parse(sent) : null; } catch { body = sent; }
        const entry = { seq: ++tynn.seq, mode: tynn.mode, method: req.method, path, query: url.search, version, auth: Boolean(req.headers.authorization), status: 0, body };
        tynn.log.push(entry);
        const reply = (status, body) => { entry.status = status; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        if (path === '/api/meta' && req.method === 'GET') return reply(200, metaBody());
        if (!path.startsWith('/api/v1/')) return reply(404, { message: 'Not Found' });
        // release/pm-cutover: no date, no answer.
        if (version !== API_DATE) return reply(426, { code: 'update_genie', message: 'This Tynn needs a newer Genie.', min_genie: '2.0.0-beta.66' });
        // TYNN ANSWERS EVERY UNAUTHORIZED REQUEST WITH 404 (the owner, 2026-10-26).
        if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
        if (path === '/api/v1/me') return reply(200, USER);
        const base = `/api/v1/projects/${PROJECT}`;
        if (req.method === 'GET' && path === `${base}/home`) return reply(200, homeBody(url.searchParams.get('section') === 'details' ? 'details' : 'dashboard'));
        if (req.method === 'GET' && path === `${base}/releases/overview`) return reply(200, RELEASES);
        // What GitHub has published that is still unfinished (Tynn #1819): an older Tynn has no such door, and answers 404 like any other.
        if (path === `${base}/releases/published` && tynn.published) {
            const shown = (r) => ({ id: r.id, number: r.number, at: r.at, url: `https://github.com/sample/app/releases/tag/v${r.number}`, numbered_at: r.numbered_at ?? null, number_before: r.number_before ?? null, title: r.title, gone: r.gone === true });
            if (req.method === 'GET') return reply(200, { schema: 'release.published_earlier.v1', can_mark: true, at_once: 25, releases: tynn.published.map(shown) });
            const named = Array.isArray(body?.releases) ? body.releases.map((r) => r.id) : [];
            const done = tynn.published.filter((r) => named.includes(r.id) && !r.gone && !r.moved);
            const not = tynn.published.filter((r) => named.includes(r.id) && r.moved);
            tynn.published = tynn.published.filter((r) => !done.includes(r));
            return reply(200, { schema: 'release.published_marked.v1', marked: done.map(({ id, number }) => ({ id, number })), not_marked: not.map((r) => `Release ${r.number} was not marked: what GitHub says of it is not what was shown here. Look again.`), left: 0 });
        }
        if (req.method === 'GET' && path === `${base}/issues`) return reply(200, issuesBody(url.searchParams.get('status') ?? 'open'));
        // The triage door (workspace-ux 0.15.0): Propose answers the issue as Tynn now has it, with the Slice it became; from
        // then on the queue has it under Proposed, as Tynn's does.
        // A Spike is refused here, so what the form sent and what it keeps can both be read.
        if (req.method === 'POST' && path === `${base}/issues/i1/triage` && body?.action === 'spike') return reply(422, { refused: true, code: 'spike.max_timebox', message: 'The time-box is longer than this project allows.', rule: { scope: 'project', key: 'spike.max_timebox' }, missing: [], fix_by: null });
        if (req.method === 'POST' && path === `${base}/issues/i1/triage`) { tynn.triaged = true; return reply(200, BECAME); }
        if (req.method === 'GET' && path === `${base}/board`) return reply(200, boardBody(url.searchParams.get('repo') === 'all' ? null : null));
        // PM GC-2: the board's writes.
        if (req.method === 'GET' && path === `${base}/slices/s-45`) return reply(200, s45Body());
        const step = req.method === 'POST' ? new RegExp(`^${base}/slices/s-45/(run|submit|accept)$`).exec(path) : null;
        if (step) { const b = stepS45(step[1], body); return b ? reply(200, b) : reply(422, { refused: true, code: 'state', message: `Slice #45 cannot ${step[1]} from ${tynn.s45.state}.`, rule: { scope: 'workflow', key: 'state' }, missing: [], fix: { who: 'anyone' } }); }
        if (req.method === 'POST' && path === `${base}/slices/s-46/run`) return reply(422, WIP_REFUSAL);
        const proposed = PROPOSED.find((p) => path === `${base}/slices/${p.id}` && !tynn.deleted.includes(p.id));
        if (proposed && req.method === 'GET') return reply(200, proposedBody(proposed));
        if (proposed && req.method === 'DELETE') {
            if (proposed.transitions.length > 0) return reply(422, DELETE_REFUSAL);
            tynn.deleted.push(proposed.id);
            entry.status = 204; res.writeHead(204); return res.end();
        }
        if (req.method === 'GET' && path === `${base}/releases`) {
            const kind = url.searchParams.get('kind');
            const list = RELEASE_LIST();
            return reply(200, kind ? { ...list, meta: { count: list.data.filter((r) => r.release_kind === kind).length }, data: list.data.filter((r) => r.release_kind === kind) } : list);
        }
        // Tynn #1366: the Features page, and a repository's edit as Tynn makes it: only what the body names changes.
        if (req.method === 'GET' && path === `${base}/features`) return reply(200, featuresBody());
        if (req.method === 'PATCH' && path === `${base}/repositories/repo-f1`) { tynn.repository = { ...tynn.repository, ...body }; return reply(200, tynn.repository); }
        // PM GC-4: the Rules page's doors.
        if (path.startsWith(`${base}/rules`)) {
            const r = tynn.rules;
            if (req.method !== 'GET') r.sent.push({ method: req.method, path: path.slice(base.length), body, version });
            if (req.method === 'GET' && path === `${base}/rules`) return reply(200, rulesBody());
            if (req.method === 'GET' && path === `${base}/rules/proposals`) return reply(200, proposalsBody());
            if (req.method === 'PUT' && path === `${base}/rules/repos/rp-1`) {
                if (r.staleOnce) { r.staleOnce = false; r.proposalsLagOnce = r.repo.rules; r.repo = { revision: 5, rules: { ...r.repo.rules, 'claim.mode': 'required' } }; return reply(422, staleRefusal(5)); }
                if (body?.expected_revision !== r.repo.revision) return reply(422, staleRefusal(r.repo.revision));
                const next = { ...r.repo.rules };
                for (const [k, v] of Object.entries(body?.rules ?? {})) { if (v === null) delete next[k]; else next[k] = v; }
                r.repo = { revision: r.repo.revision + 1, rules: next };
                return reply(200, { type: 'ruleset', scope: 'repository', id: 'rp-1', ruleset: { id: 'rs-1', revision: r.repo.revision, rules: r.repo.rules, preset_id: 'balanced', updated_at: isoIn(0), history: [] } });
            }
            if (req.method === 'POST' && path === `${base}/rules/overrides`) {
                if (body?.expected_revision !== r.overridesRevision) return reply(422, staleRefusal(r.overridesRevision));
                const made = { id: `ov-${r.overrides.length + 1}`, agent_id: body.agent_id, repository_id: body.repository_id, key: body.key, reason: body.reason, source: 'agent', selected_by: 'Test Person', revoked_at: null, revoked_by: null };
                r.overrides = [made, ...r.overrides]; r.overridesRevision += 1;
                return reply(200, { type: 'rule_override', override: { ...made, created_at: isoIn(0) }, overrides_revision: r.overridesRevision });
            }
            const cleared = req.method === 'DELETE' ? new RegExp(`^${base}/rules/overrides/(ov-\\d+)$`).exec(path) : null;
            if (cleared) {
                if (body?.expected_revision !== r.overridesRevision) return reply(422, staleRefusal(r.overridesRevision));
                r.overrides = r.overrides.map((o) => (o.id === cleared[1] ? { ...o, revoked_at: isoIn(0), revoked_by: 'Test Person' } : o)); r.overridesRevision += 1;
                return reply(200, { type: 'rule_override', override: r.overrides.find((o) => o.id === cleared[1]), overrides_revision: r.overridesRevision });
            }
            const decided = req.method === 'POST' ? new RegExp(`^${base}/rules/proposals/(rq-\\d)/(approve|reject)$`).exec(path) : null;
            if (decided && r.proposals.includes(decided[1])) {
                if (decided[2] === 'reject' && !(typeof body?.reason === 'string' && body.reason.trim())) return reply(422, { refused: true, code: 'state', message: 'A rejection needs a reason.', rule: { scope: 'approvals', key: 'reason' }, missing: ['reason'], fix: { who: 'owner' } });
                r.proposals = r.proposals.filter((id) => id !== decided[1]);
                const ask = PROPOSAL_ASKS[decided[1]];
                if (decided[2] === 'approve') { for (const [key, to] of Object.entries(ask.set)) r.repo.rules = { ...r.repo.rules, [key]: to }; r.repo = { ...r.repo, revision: r.repo.revision + 1 }; }
                return reply(200, { type: 'rule_proposal.decision', proposal: decided[1], status: decided[2] === 'approve' ? 'executed' : 'rejected', repo: 'sample-app', set: {}, unset: [], reason: body?.reason ?? null, expected_revision: null, digest: 'd', expires_at: isoIn(6), decided_by: 'Test Person', rules_url: RULES_URL, invalidated_reason: null, result: [] });
            }
            return reply(404, { message: 'Not Found' });
        }
        // PM GC-3: the Spike page's doors.
        if (req.method === 'GET' && path === `${base}/spike-groups`) {
            return reply(200, { data: [
                { id: 'g-7', number: 7, question: 'Which sync engine keeps up with 10k files?', state: tynn.spike7.decided ? 'deciding' : 'open', timebox_ends_at: isoIn(4), overdue: false, spike_count: 2, hidden_spikes: 0, awaiting_review: 2, updated_at: isoIn(-0.1) },
                { id: 'g-5', number: 5, question: 'Does the new parser cut memory in half?', state: 'open', timebox_ends_at: isoIn(-1), overdue: true, spike_count: 2, hidden_spikes: 0, awaiting_review: 1, updated_at: isoIn(-1) },
            ] });
        }
        const group = req.method === 'GET' ? new RegExp(`^${base}/spike-groups/(7|5)$`).exec(path) : null;
        if (group) return reply(200, spikeGroupBody(Number(group[1])));
        if (req.method === 'POST' && path === `${base}/spike-groups/7/decide`) {
            tynn.spike7.sent = { body, version };
            if (body?.expected_revision !== 4) return reply(422, { refused: true, code: 'stale_revision', message: 'Spike group 7 changed since it was read.', rule: { scope: 'spike', key: 'decide.revision' }, missing: ['the group as it is now'], fix: { who: 'anyone' } });
            tynn.spike7.decided = body;
            return reply(200, { spike_group: { id: 'g-7', number: 7 }, state: 'deciding', revision: 5, timebox_ends_at: isoIn(4), memo: { id: 'm-1', status: 'draft', digest: 'd-1' }, signoff: { status: 'pending', needed: 'the project owner', url: SPIKE_SIGN_URL } });
        }
        const decided = req.method === 'GET' ? new RegExp(`^${base}/releases/([^/]+)/decision$`).exec(path) : null;
        if (decided) {
            if (decided[1] === 'rel-26' && tynn.rel26SignedAt) return reply(200, signedNow(DECISIONS['rel-26'], tynn.rel26SignedAt));
            return DECISIONS[decided[1]] ? reply(200, DECISIONS[decided[1]]) : reply(422, DECISION_REFUSAL);
        }
        if (req.method === 'POST' && path === `${base}/releases`) {
            const made = { id: `rel-${tynn.releases.length + 30}`, number: String(body?.title ?? ''), title: String(body?.title ?? ''), status: 'draft', release_kind: body?.release_kind === 'hotfix' ? 'hotfix' : 'roadmap', updated_at: isoIn(0) };
            tynn.releases.push(made);
            tynn.releaseSent = body;
            return reply(201, { schema: 'release.v1', release: { ...made, why: String(body?.why ?? ''), what: '', how: '', colour: 'teal', repository_id: REPO, order: 3, starts_at: null, ends_at: null }, receipt: { release: { id: made.id, number: made.number }, verb: 'create' } });
        }
        if (req.method === 'POST' && path === `${base}/tasks`) {
            const t = { id: `t-${200 + tynn.s45.tasks.length}`, task_number: 200 + tynn.s45.tasks.length, title: String(body?.title ?? ''), status: 'backlog', order: tynn.s45.tasks.length + 1 };
            if (body?.slice_id === 's-45') tynn.s45.tasks.push(t);
            tynn.taskSent = body;
            return reply(201, { id: t.id, task_number: t.task_number, title: t.title, status: t.status });
        }
        if (req.method === 'GET' && path === `${base}/repos/${REPO}/board`) return reply(200, boardBody(REPO));
        if (req.method === 'GET' && path === `${base}/agents`) return reply(200, { project_id: PROJECT, agents: [] });
        if (req.method === 'GET' && path === '/api/v1/projects') return reply(200, { data: [{ id: PROJECT, name: 'Sample Project', slug: 'sample-project' }] });
        return reply(404, { message: 'Not Found' });
    });
}
const PAGE_CALL = new RegExp(`^/api/v1/projects/${PROJECT}/(home|releases|issues|board|repos|features)`);

// ── CDP ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Cdp {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const cdp = new Cdp();
        cdp.#socket = new WebSocket(url);
        cdp.#socket.addEventListener('message', (event) => {
            const frame = JSON.parse(event.data);
            const done = cdp.#pending.get(frame.id);
            if (typeof done === 'function') { cdp.#pending.delete(frame.id); done(frame); }
        });
        await new Promise((ok, no) => { cdp.#socket.addEventListener('open', ok, { once: true }); cdp.#socket.addEventListener('error', () => no(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}, ms = 15_000) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a function run in the page with its values as CDP arguments (scripts/cdp-call.mjs), never spliced in. */
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function'
            ? await callFunction((method, params) => this.send(method, params, 30_000), expression, args)
            : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30_000);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* gone */ } }
}

let app = null;
let cdp = null;
const servers = [];
const ev = (expression, ...args) => cdp.evaluate(expression, ...args);
async function waitFor(label, expression, ms = 30_000) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        try { const v = Array.isArray(expression) ? await ev(...expression) : await ev(expression); if (v) return v; } catch { /* no document yet */ }
        await sleep(300);
    }
    say(`NOTE timed out waiting for ${label}`);
    return null;
}
/** How strongly the mark at the right end of a date field stands out from the field: the greatest contrast in there. */
async function markSeen(selector) {
    const box = await ev((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.right - 30, y: r.top + 4, width: 26, height: r.height - 8, scale: 1 } : null; }, selector);
    if (!box) return null;
    const { result: { data } } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: box }, 30_000);
    return ev(async (png) => {
        const img = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' }));
        const pen = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d'); pen.drawImage(img, 0, 0);
        const px = pen.getImageData(0, 0, img.width, img.height).data, light = [];
        for (let i = 0; i < px.length; i += 4) light.push([0, 1, 2].map((k) => px[i + k] / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, k) => sum + v * [0.2126, 0.7152, 0.0722][k], 0));
        return Math.round(((Math.max(...light) + 0.05) / (Math.min(...light) + 0.05)) * 10) / 10;
    }, data);
}
async function shot(name) {
    await sleep(900);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    proof.shots.push(`${name}.png`);
    say(`shot ${name}.png`);
}
/**
 * A part as a person meets it: at this width and at 480, light and dark, each photographed. Answers what is not in sight
 * there: cut off at a side, or a button that something lies over. The window is as it was afterwards.
 */
async function partSeen(name, part, buttons = []) {
    const was = await ev(() => ({ width: innerWidth, height: innerHeight, look: document.documentElement.classList.contains('dark') ? 'dark' : 'light' }));
    const size = async (width, height) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(900); };
    const look = (to) => ev((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
    const unseen = [];
    for (const [width, height] of [[was.width, was.height], [480, 900]]) {
        await size(width, height);
        // The open chat lies over the page in a narrow window: shut, as a person does who wants to see the page.
        if (width === 480) { await ev(() => { document.querySelector('[aria-label="Close chat"]')?.click(); return true; }); await sleep(600); }
        for (const to of ['light', 'dark']) {
            await look(to);
            await ev((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center', inline: 'nearest' }); return true; }, part);
            await shot(`${name}-${width === 480 ? '480' : 'wide'}-${to}`);
            unseen.push(...(await ev((sel, pressed) => {
                const at = (q) => { const el = document.querySelector(q); return el ? { el, r: el.getBoundingClientRect() } : null; };
                const across = (a) => a !== null && a.r.width > 0 && a.r.left >= -1 && a.r.right <= innerWidth + 1;
                return [...(across(at(sel)) ? [] : [sel]), ...pressed.filter((q) => {
                    const a = at(q);
                    if (!across(a) || a.r.top < 0 || a.r.bottom > innerHeight) return true;
                    const top = document.elementFromPoint(a.r.left + a.r.width / 2, a.r.top + a.r.height / 2);
                    return !(top && (a.el.contains(top) || top.contains(a.el)));
                })];
            }, part, buttons)).map((q) => `${width} ${to}: ${q}`));
        }
    }
    await look(was.look);
    await size(was.width, was.height);
    return unseen;
}
const pressKey = async (key, windowsVirtualKeyCode, text) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode, ...(text === undefined ? {} : { text }) });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode });
};
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host (detached by design): ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    if (WIN) {
        const ended = app ? await endOwnRun({ app, hostPid, since: RUN_BEGAN, log: say }) : { ok: true };
        app = null;
        return ended.ok;
    }
    const ours = () => processes().filter((p) => p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid).map((p) => p.pid).filter((pid) => pid !== process.pid);
    for (const pid of ours()) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2000);
    for (const pid of ours()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    if (app?.pid) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (hostPid && alive(hostPid)) { try { process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ } }
    await sleep(1000);
    app = null;
    return ours().length === 0 && !(hostPid && alive(hostPid));
}
async function finish() {
    const gone = await endApp();
    if (!gone) check(false, 'z-everything-started-is-ended');
    for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* gone */ } }
    proof.seen.requests = tynn.log;
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    if (failures.length > 0) {
        try {
            const log = readFileSync(join(genieHome, 'logs', 'genie-host.log'), 'utf8').split('\n');
            console.log('--- the end of the host log');
            for (const line of log.filter((l) => /tynn/i.test(l)).slice(-40)) console.log(line.slice(0, 240));
        } catch (error) { console.log(`--- no host log: ${error instanceof Error ? error.message : String(error)}`); }
    }
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    console.log(`### tynn-tab=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-9-min-cap'); void finish(); }, 9 * 60_000).unref();

let proxyPort = 0;
let caFile = '';
async function launch(tag) {
    const env = {
        ...process.env,
        HOME: home, GENIE_HOME: genieHome,
        XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
        GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
        HTTPS_PROXY: `http://127.0.0.1:${proxyPort}`, SSL_CERT_FILE: caFile,
        PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}`,
    };
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy', 'HTTP_PROXY', 'http_proxy']) delete env[name];
    if (WIN) {
        // Genie reads the machine's own roots there: the test's is added to what it reads (as scripts/take-over-tynn-cdp.mjs does).
        const roots = join(root, 'roots.cjs'), appData = join(home, 'AppData', 'Roaming'), localAppData = join(home, 'AppData', 'Local');
        for (const d of [appData, localAppData]) mkdirSync(d, { recursive: true });
        writeFileSync(roots, `const tls = require('node:tls'), real = tls.getCACertificates, own = require('node:fs').readFileSync(${JSON.stringify(caFile)}, 'utf8');
if (typeof real === 'function') { tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), own] : real(kind)); require('node:module').syncBuiltinESMExports(); }
`);
        Object.assign(env, { USERPROFILE: home, APPDATA: appData, LOCALAPPDATA: localAppData, NODE_OPTIONS: `--require "${roots.split(sep).join('/')}"` });
    }
    const logFd = openSync(join(OUT, `electron-${tag}.log`), 'a');
    app = spawn(require('electron'), ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN });
    const page = await (async () => { const end = Date.now() + 90_000; while (Date.now() < end) { try { const p = mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error(`${tag}: the window never appeared on its debugger port`);
    cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await waitForPageProbe(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (await waitFor("the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 5_000)) await closeWhatsNew(ev);
    return await waitFor('the account to be signed in', '(window.genieTest ?? window.genie).features.snapshot().then((d) => d?.integrations?.tynn?.user?.name ?? null)', 60_000);
}
/** The workspace, then its Tynn tab by the tab strip (the hash names it if the strip item is not drawn yet). */
async function openTynnTab() {
    await ev((ws) => { window.location.hash = `#genie://workspace/${ws}`; return true; }, WORKSPACE);
    const strip = await waitFor('the Tynn tab in the strip', `Boolean(document.querySelector('[data-workspace-tab="tynn"]'))`, 45_000);
    if (strip) await ev(`document.querySelector('[data-workspace-tab="tynn"]').click(); true`);
    else await ev((ws) => { window.location.hash = `#genie://workspace/${ws}?view=tynn`; return true; }, WORKSPACE);
    return { strip: Boolean(strip), tab: Boolean(await waitFor('the Tynn tab', `Boolean(document.querySelector('[data-tynn-tab]'))`, 30_000)) };
}
const settled = (what) => waitFor(`${what} to settle`, `(() => { const t = document.querySelector('[data-tynn-tab]'); return Boolean(t) && !t.querySelector('[data-tynn-page-state="loading"]') && (t.innerText ?? '').trim().length > 40; })()`, 30_000);
const tabText = () => ev(`(document.querySelector('[data-tynn-tab]')?.innerText ?? '').replace(/\\s+/g, ' ').trim()`);
const section = async (id) => { await ev((sid) => { const el = [...document.querySelectorAll('[data-tynn-section]')].find((x) => x.getAttribute('data-tynn-section') === sid); if (!el) return false; (el.querySelector('button,a') ?? el).click(); return true; }, id); await sleep(500); };

try {
    // A CA and a leaf for tynn.ai, by Genie's own builder.
    const out = join(root, 'x509.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/main/x509.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
    const { issueCa, issueLeaf } = await import(pathToFileURL(out).href);
    const notBefore = new Date(Date.now() - 86_400_000);
    const notAfter = new Date(Date.now() + 30 * 86_400_000);
    const ca = issueCa({ commonName: 'Tynn Tab Test CA', organization: 'Genie Test', notBefore, notAfter });
    const leaf = issueLeaf(ca, ['tynn.ai'], notBefore, notAfter);
    caFile = join(root, 'ca.crt');
    writeFileSync(caFile, ca.certPem);
    const fake = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, tynnAnswers);
    servers.push(fake);
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const fakePort = fake.address().port;
    const tunnels = [];
    const proxy = createHttpServer();
    servers.push(proxy);
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        tunnels.push(req.url ?? '');
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = netConnect(fakePort, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy());
        client.on('error', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    proxyPort = proxy.address().port;

    // CONTROL: the fake's gate is live. A request with no date is refused 426 update_genie, so a page that drew below was asked with it.
    const probe = (headers) => new Promise((ok) => {
        const r = httpsRequest({ host: '127.0.0.1', port: fakePort, servername: 'tynn.ai', path: `/api/v1/projects/${PROJECT}/home`, method: 'GET', ca: ca.certPem, headers: { Host: 'tynn.ai', Authorization: `Bearer ${PAIRING}`, ...headers } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => ok({ status: res.statusCode, body: t })); });
        r.on('error', (e) => ok({ status: 0, body: String(e) }));
        r.end();
    });
    const bare = await probe({});
    const dated = await probe({ 'Tynn-Version': API_DATE });
    check(bare.status === 426 && JSON.parse(bare.body).code === 'update_genie' && dated.status === 200, '0-CONTROL-the-fake-refuses-an-undated-call-426-and-answers-a-dated-one', `undated ${bare.status} ${bare.body.slice(0, 60)}; dated ${dated.status}`);
    tynn.log.length = 0;

    // The pairing, in the throwaway keyring (dbus-run-session + with-test-keyring.sh), or in the keychain of a throwaway Windows machine.
    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    // ── A. A MATCHING TYNN ──
    say('A: launching against a Tynn that serves 2026-12-31');
    const signedIn = await launch('a');
    check(signedIn === USER.name, 'A1-the-host-signed-in-over-real-tls-through-the-proxy', `${signedIn}; tunnels ${tunnels.length}`);
    const opened = await openTynnTab();
    check(opened.tab, 'A2-the-workspace-has-its-tynn-tab', opened);
    const onHome = await waitFor('the Home page', `Boolean(document.querySelector('[data-tynn-page="home"]') && document.querySelector('[data-home-verdict], [data-home-rate]'))`, 30_000);
    const nav = await ev(`JSON.stringify([...document.querySelectorAll('[data-tynn-section]')].map((el) => ({ id: el.getAttribute('data-tynn-section'), label: el.getAttribute('aria-label') ?? (el.innerText ?? '').trim() })))`).then((s) => JSON.parse(s ?? '[]'));
    check(Boolean(onHome), 'A3-the-tab-opens-on-home', `home drawn=${Boolean(onHome)}; nav ${nav.map((n) => n.id).join(',')}`);
    const wipVip = nav.filter((n) => /wip|vip/i.test(`${n.id} ${n.label}`));
    check(nav.length > 0 && nav.some((n) => n.id === 'home') && wipVip.length === 0, 'A4-the-nav-has-no-WIP-or-VIP', `${nav.map((n) => `${n.id}:${n.label}`).join(' | ')}${wipVip.length ? `; found ${JSON.stringify(wipVip)}` : ''}`);
    await settled('Home');
    const dash = await tabText();
    check(dash.includes('Winter release') && dash.includes('CSV export keeps every row'), 'A5-home-dashboard-draws-the-release-and-the-slices-waiting', dash.slice(0, 200));
    await shot('1-home-dashboard');

    await ev(`(() => { const el = document.querySelector('[data-home-section="details"]'); if (!el) return false; el.click(); return true; })()`);
    const details = await waitFor('Home Details', `Boolean(document.querySelector('[data-home-details]'))`, 30_000);
    const rules = details ? JSON.parse(await ev(`JSON.stringify((() => {
        const box = document.querySelector('[data-home-workflow="rules"]');
        box?.scrollIntoView({ block: 'center' });
        const link = box?.querySelector('a[href]');
        const fields = [...document.querySelectorAll('[data-home-workflow]')].map((el) => el.getAttribute('data-home-workflow'));
        const controls = [...document.querySelectorAll('[data-home-details] input, [data-home-details] select, [data-home-details] button, [data-home-details] [role="switch"], [data-home-details] [role="combobox"]')]
            .map((el) => (el.getAttribute('aria-label') ?? el.getAttribute('name') ?? (el.innerText ?? '')).trim()).filter(Boolean);
        return { href: link?.getAttribute('href') ?? null, linkText: (link?.innerText ?? '').trim(), fields, controls };
    })())`)) : { href: null, fields: [], controls: [] };
    check(rules.href === RULES_URL, 'A6-home-details-links-to-tynns-rules-page', `href=${rules.href} text=${rules.linkText ?? ''}`);
    const claimish = [...rules.fields, ...rules.controls].filter((w) => /claim|approval|review|wip/i.test(w));
    check(rules.fields.length > 0 && claimish.length === 0, 'A7-home-details-has-no-claim-settings', `workflow fields ${rules.fields.join(',')}; controls ${rules.controls.length}${claimish.length ? `; claim-like ${JSON.stringify(claimish)}` : ''}`);
    await shot('2-home-details');

    // WHAT IS TYPED IS KEPT (Tynn #1287): the vision half rewritten, Genie closed, the vision changed in Tynn meanwhile, Genie opened again.
    const VISION = '[data-home-field="vision"]';
    const toDetails = async () => {
        await ev(`(() => { const el = document.querySelector('[data-home-section="details"]'); el?.click(); return Boolean(el); })()`);
        await waitFor('Home Details', `Boolean(document.querySelector('[data-home-details]'))`, 30_000);
        await ev(`document.querySelector('[data-home-edit="vision"]')?.click(); true`);
        return waitFor('the vision to edit', [(sel) => Boolean(document.querySelector(`${sel} textarea`)), VISION], 15_000);
    };
    const visionNow = () => ev((sel) => { const at = document.querySelector(sel); at?.scrollIntoView({ block: 'center' }); return { typed: at?.querySelector('textarea')?.value ?? null, offered: at?.querySelector('[data-form-newer]')?.innerText ?? null }; }, VISION);
    await toDetails();
    await ev((sel) => { const t = document.querySelector(`${sel} textarea`); t.focus(); t.select(); return true; }, VISION);
    await cdp.send('Input.insertText', { text: 'Exports a team can trust, and nobody has to check twice.' });
    await sleep(1_000);
    const typedVision = await visionNow();
    check(typedVision.typed === 'Exports a team can trust, and nobody has to check twice.' && typedVision.offered === null, 'A7b-CONTROL-a-vision-half-rewritten-and-nothing-newer', typedVision);
    await endApp();
    tynn.vision = 'Reports people believe.';
    await launch('a-again');
    await openTynnTab();
    await settled('Home');
    await toDetails();
    const keptVision = await visionNow();
    check(keptVision.typed === typedVision.typed && (keptVision.offered ?? '').includes('Reports people believe.'), 'A7c-after-a-restart-the-words-are-there-and-the-newer-ones-beside-them', keptVision);
    await shot('2b-vision-kept-and-a-newer-one');
    await ev((sel) => { document.querySelector(`${sel} [data-action="take-newer"]`)?.click(); return true; }, VISION);
    await sleep(300);
    const taken = await visionNow();
    check(taken.typed === 'Reports people believe.' && taken.offered === null, 'A7d-use-that-puts-the-newer-one-in', taken);

    await section('releases');
    const rel = await waitFor('Releases', `Boolean(document.querySelector('[data-tynn-page="releases"]'))`, 30_000);
    await settled('Releases');
    const relText = await tabText();
    check(Boolean(rel) && relText.includes('Autumn polish') && relText.includes('Exports stream instead of buffering'), 'A8-releases-draws-the-overview-and-its-top-slices', relText.slice(0, 200));
    await shot('3-releases');

    // ── D. RELEASES AROUND THE RELEASE DECISION (PM GC-3, Tynn #936): each card's kind in release-kind.ts's colours, the
    //    releases waiting for their go with their decision (Tynn's draft, or the signed one), a refused decision on its own
    //    card, and the kind filter asking Tynn with ?kind=. ──
    const releasesSeen = () => ev(`JSON.stringify({
        kinds: Object.fromEntries([...document.querySelectorAll('[data-release]')].map((c) => [c.getAttribute('data-release'), c.querySelector('[data-release-kind]')?.getAttribute('data-release-kind') + '/' + c.querySelector('[data-release-colour]')?.getAttribute('data-release-colour')])),
        waiting: [...document.querySelectorAll('[data-release-waiting]')].map((w) => ({
            id: w.getAttribute('data-release-waiting'),
            decision: w.querySelector('[data-release-decision]')?.getAttribute('data-release-decision') ?? null,
            notIn: [...w.querySelectorAll('[data-decision-not-in]')].map((e) => e.getAttribute('data-decision-not-in')),
            hidden: (w.querySelector('[data-decision-hidden="not_in"]')?.innerText ?? '').trim(),
            evidence: [...w.querySelectorAll('[data-decision-evidence]')].map((e) => (e.innerText ?? '').replace(/\\s+/g, ' ').trim()),
            signer: (w.querySelector('[data-decision-signer]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
            lines: w.querySelectorAll('[data-decision-signer], [data-decision-problem]').length,
            link: w.querySelector('[data-decision-sign-link]') ? { href: w.querySelector('[data-decision-sign-link]').getAttribute('href'), text: (w.querySelector('[data-decision-sign-link]').innerText ?? '').trim(), visible: w.querySelector('[data-decision-sign-link]').getBoundingClientRect().width > 0 } : null,
            refused: (w.querySelector('[data-release-decision-refused]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
            signButton: Boolean(w.querySelector('button[data-decision-sign]')),
        })),
        marks: [...document.querySelectorAll('[data-release-kind]')].map((m) => ({ kind: m.getAttribute('data-release-kind'), role: m.getAttribute('role'), label: m.getAttribute('aria-label'), title: m.getAttribute('title') })),
        filter: Object.fromEntries([...document.querySelectorAll('[data-releases-kind-filter]')].map((b) => [b.getAttribute('data-releases-kind-filter'), b.getAttribute('aria-pressed')])),
    })`).then((t) => JSON.parse(t ?? '{}'));
    await waitFor('the releases waiting for their go', `document.querySelectorAll('[data-release-waiting]').length >= 3`, 30_000);
    const seenAll = await releasesSeen();
    check(seenAll.kinds?.['rel-23'] === 'roadmap/slate' && seenAll.kinds?.['rel-22'] === 'hotfix/red', 'D1-each-release-card-shows-its-kind-in-release-kind-colours', JSON.stringify(seenAll.kinds));
    const w26 = seenAll.waiting?.find((w) => w.id === 'rel-26');
    check(Boolean(w26) && w26.decision === 'draft' && w26.notIn.join(',') === 's-46,s-38' && /3 more/.test(w26.hidden) && w26.evidence.some((e) => e.includes('scripts/ci/gate.sh'))
        && w26.lines === 1 && w26.signer.includes('Sign it on the Releases page') && w26.link?.href === SIGN_URL && w26.link?.text === 'Open in Tynn to sign' && w26.link?.visible === true && !w26.signButton,
        'D2-an-unsigned-release-shows-tynns-draft-one-status-line-and-a-direct-link-to-sign-it', JSON.stringify(w26 ?? null));
    const w27 = seenAll.waiting?.find((w) => w.id === 'rel-27');
    check(Boolean(w27) && w27.decision === 'signed' && w27.signer.includes('Release Signer') && w27.notIn.join(',') === 's-61' && w27.link === null && !w27.signButton, 'D3-a-signed-release-shows-the-signed-decision-and-its-signer-and-no-sign-link', JSON.stringify(w27 ?? null));
    const marks = seenAll.marks ?? [];
    check(marks.length >= 5 && marks.every((m) => m.role === 'img' && m.label === `${m.kind === 'hotfix' ? 'Hotfix' : 'Roadmap'} release` && m.title === m.label), 'D7-every-kind-mark-is-named-for-pointer-and-screen-reader', JSON.stringify(marks));
    const w28 = seenAll.waiting?.find((w) => w.id === 'rel-28');
    check(Boolean(w28) && w28.decision === null && w28.refused.includes('has no repository'), 'D4-a-refused-decision-shows-tynns-reason-on-that-card-only', JSON.stringify(w28 ?? null));
    // From the top, so the page's heading is in the picture (GC-3 review): rel-26 is the first waiting card.
    await ev(`(() => { const p = document.querySelector('[data-tynn-page="releases"]'); if (p) p.scrollTop = 0; })()`); await sleep(300);
    await shot('3b-release-waiting-draft');
    const listAsked = tynn.log.length;
    await ev(`document.querySelector('[data-releases-kind-filter="hotfix"]')?.click()`);
    await waitFor('the hotfix releases', `!document.querySelector('[data-release="rel-23"]') && Boolean(document.querySelector('[data-release="rel-22"]'))`, 30_000);
    await settled('Releases (hotfix)');
    const seenHot = await releasesSeen();
    const askedHot = tynn.log.slice(listAsked).filter((e) => e.path === `/api/v1/projects/${PROJECT}/releases`).map((e) => e.query);
    check(askedHot.join(' ') === '?kind=hotfix&limit=100' && Object.keys(seenHot.kinds ?? {}).join(',') === 'rel-22' && (seenHot.waiting ?? []).map((w) => w.id).join(',') === 'rel-27' && seenHot.filter?.hotfix === 'true' && seenHot.filter?.all === 'false',
        'D5-the-hotfix-filter-asks-tynn-for-hotfixes-and-shows-only-them', JSON.stringify({ askedHot, kinds: seenHot.kinds, waiting: (seenHot.waiting ?? []).map((w) => w.id), filter: seenHot.filter }));
    await ev(`document.querySelector('[data-tynn-page="releases"]')?.scrollIntoView({ block: 'start' })`); await sleep(300);
    await shot('3d-releases-hotfix');
    await ev(`document.querySelector('[data-releases-kind-filter="all"]')?.click()`);
    await waitFor('all releases again', `Boolean(document.querySelector('[data-release="rel-23"]'))`, 30_000);
    // The release signer signs rel-26 on tynn.ai; the page is read again (left and come back) and the SAME card now shows
    // the signed decision: who signed it and today's date, and no link left to sign (GC-3 review: 3c is the state change).
    tynn.rel26SignedAt = new Date().toISOString();
    await section('home'); await settled('Home');
    await section('releases');
    await waitFor('rel-26 signed', `document.querySelector('[data-release-waiting="rel-26"] [data-release-decision]')?.getAttribute('data-release-decision') === 'signed'`, 30_000);
    const w26After = (await releasesSeen()).waiting?.find((w) => w.id === 'rel-26');
    // The day it is for the person who reads it, in this window's own zone, not the day in UTC (Tynn #1640).
    const signedDay = await ev((at) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), tynn.rel26SignedAt);
    check(Boolean(w26After) && w26After.decision === 'signed' && w26After.lines === 1 && w26After.signer.includes('Signed by Release Signer') && w26After.signer.endsWith(` · ${signedDay}`) && w26After.link === null,
        'D6-the-release-just-signed-shows-its-signer-and-date-and-no-sign-link', JSON.stringify(w26After ?? null));
    await ev(`document.querySelector('[data-release-waiting="rel-26"]')?.scrollIntoView({ block: 'start' })`); await sleep(300);
    await shot('3c-release-just-signed');

    // ── P. RELEASES GITHUB HAS PUBLISHED THAT ARE STILL UNFINISHED HERE (Tynn #1819, #1839). Until now this Tynn had no such
    //    door: the page was as ever. Then it has: named above the rest, marked by one press, exactly the ones that were shown. ──
    const publishedAsked = () => tynn.log.filter((e) => e.path.endsWith('/releases/published'));
    check(publishedAsked().length > 0 && publishedAsked().every((e) => e.method === 'GET' && e.status === 404) && await ev(`!document.querySelector('[data-published-earlier], [data-published-said], [data-published-refused]')`),
        'P1-a-tynn-without-the-door-leaves-the-page-as-it-was', publishedAsked().map((e) => `${e.method} ${e.status}`).join(','));
    tynn.published = [
        { id: 'rel-31', number: '2.1.0', title: 'Invoices by e-mail', at: isoIn(-80) },
        { id: 'rel-32', number: '2.1.1', title: 'A longer name for a small fix: totals stay right when a customer changes the currency halfway', at: isoIn(-76) },
        { id: 'rel-33', number: '2.1.2', title: 'Faster search', at: isoIn(-70), numbered_at: isoIn(-3), number_before: '2.9.0' },
        { id: 'rel-34', number: '2.1.3', title: 'Calendar sync', at: isoIn(-66), moved: true },
        { id: 'rel-35', number: '2.0.9', title: 'Old importer', at: isoIn(-90), gone: true },
    ];
    await section('home'); await settled('Home');
    await section('releases');
    await waitFor('the published releases', `document.querySelectorAll('[data-earlier]').length === 5`, 30_000);
    const publishedSeen = () => ev(() => {
        const t = (q) => (document.querySelector(q)?.innerText ?? '').split(String.fromCharCode(10)).join(' ').trim();
        return {
            title: t('[data-published-earlier] h2'), button: t('[data-mark-published]'), rows: [...document.querySelectorAll('[data-earlier]')].map((e) => e.getAttribute('data-earlier')),
            later: t('[data-numbered-later]'), gone: t('[data-tag-gone]'), said: t('[data-published-said]'), refused: t('[data-published-refused]'), link: document.querySelector('[data-earlier="rel-31"] a')?.getAttribute('href') ?? null,
            first: document.querySelector('[data-tynn-page="releases"]')?.querySelector('[data-published-earlier], [data-release-waiting], [data-release]')?.hasAttribute('data-published-earlier') ?? false,
        };
    });
    const five = await publishedSeen();
    check(five.title === 'These 5 releases are already published on GitHub' && five.button === 'Mark 4 as released' && five.first && five.link === 'https://github.com/sample/app/releases/tag/v2.1.0'
        && five.later.startsWith('Its number was changed here from 2.9.0 on ') && five.gone.startsWith('Its tag is not on GitHub any more'), 'P2-the-published-releases-stand-first-each-with-what-is-to-know', JSON.stringify(five));
    const publishedUnseen = await partSeen('3p-published', '[data-published-earlier]', ['[data-mark-published]']);
    check(publishedUnseen.length === 0, 'P3-the-whole-card-and-its-button-are-in-sight-wide-and-at-480', publishedUnseen.join(' | '));
    // GitHub publishes one more before the press: nobody has seen it, so it is not marked.
    tynn.published.push({ id: 'rel-36', number: '2.1.4', title: 'Seen by nobody yet', at: isoIn(-0.01) });
    await ev(`document.querySelector('[data-mark-published]')?.click()`);
    await waitFor('what was marked', `Boolean(document.querySelector('[data-published-said]'))`, 30_000);
    const posted = publishedAsked().filter((e) => e.method === 'POST'), left = await publishedSeen();
    check(posted.length === 1 && posted[0].body.releases.map((r) => r.id).join(',') === 'rel-31,rel-32,rel-33,rel-34' && posted[0].body.releases.every((r) => Object.keys(r).join(',') === 'id,number,at,numbered_at') && posted[0].body.releases[2].numbered_at !== null,
        'P4-one-press-sends-exactly-the-ones-that-were-shown', JSON.stringify(posted.map((e) => e.body)));
    check(left.said === 'Marked as released: 2.1.0, 2.1.1, 2.1.2.' && left.refused.startsWith('Release 2.1.3 was not marked') && left.rows.join(',') === 'rel-34,rel-35,rel-36',
        'P5-it-says-what-it-did-and-why-not-and-they-leave-without-a-reload', JSON.stringify(left));
    const saidUnseen = await partSeen('3q-published-marked', '[data-published-said]');
    check(saidUnseen.length === 0, 'P6-what-it-did-is-in-sight-wide-and-at-480', saidUnseen.join(' | '));
    tynn.published = null;

    // ── E. SPIKES (PM GC-3, Tynn #936): tynn.ai's Spike page in the tab — the groups, a group's Spikes side by side with
    //    their measured results, a group held up by a running Spike, and decide: the body Tynn receives, then the draft memo
    //    waiting for its signer on tynn.ai with a direct link to sign. ──
    const spikePress = (sel) => ev((a0) => { const el = document.querySelector(a0); if (!el || el.disabled) return false; el.click(); return true; }, sel);
    const spikeFill = (sel, value) => ev((a0, a1) => {
        const el = document.querySelector(a0); if (!el) return false;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a1);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
        return true;
    }, sel, value);
    const navSpikes = await ev(`(() => { const el = document.querySelector('[data-tynn-section="spikes"]'); return el ? { at: [...document.querySelectorAll('[data-tynn-section]')].map((x) => x.getAttribute('data-tynn-section')).join(',') } : null; })()`);
    await section('spikes');
    await waitFor('the Spike groups', `Boolean(document.querySelector('[data-spike-group="7"]'))`, 30_000);
    await settled('Spikes');
    const spikesSeen = () => ev(`JSON.stringify({
        rows: [...document.querySelectorAll('[data-spike-group-row]')].map((r) => ({ n: r.getAttribute('data-spike-group-row'), pressed: r.getAttribute('aria-pressed'), overdue: Boolean(r.querySelector('[data-spike-group-overdue]')) })),
        spikes: [...document.querySelectorAll('[data-spike]')].map((s) => ({ n: s.getAttribute('data-spike'), state: s.getAttribute('data-spike-state'), results: [...s.querySelectorAll('[data-spike-result]')].map((r) => (r.innerText ?? '').replace(/\\s+/g, ' ').trim()), winner: Boolean(s.querySelector('[data-spike-winner]')) })),
        boundary: (document.querySelector('[data-spike-boundary]')?.innerText ?? '').trim(),
        blocked: (document.querySelector('[data-spike-decide-blocked]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
        decideOffered: Boolean(document.querySelector('[data-spike-decide-open]')),
        awaiting: (document.querySelector('[data-spike-awaiting-signature]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
        memo: (document.querySelector('[data-spike-memo]')?.innerText ?? '').trim(),
        link: document.querySelector('[data-spike-sign-link]') ? { href: document.querySelector('[data-spike-sign-link]').getAttribute('href'), text: (document.querySelector('[data-spike-sign-link]').innerText ?? '').trim(), visible: document.querySelector('[data-spike-sign-link]').getBoundingClientRect().width > 0 } : null,
        signButton: Boolean(document.querySelector('button[data-spike-sign]')),
    })`).then((t) => JSON.parse(t ?? '{}'));
    const s7 = await spikesSeen();
    check(navSpikes?.at?.includes('board,spikes,releases') && s7.rows.map((r) => r.n).join(',') === '7,5' && s7.rows[0].pressed === 'true' && s7.rows[1].overdue === true
        && s7.spikes.map((x) => `${x.n}:${x.state}`).join(',') === '61:awaiting_review,62:awaiting_review' && s7.spikes[0].results.some((r) => r.includes('Rescan 1.4 s')) && s7.boundary.includes('Under 2 s') && s7.decideOffered,
        'E1-spikes-shows-the-groups-and-a-group-with-its-spikes-side-by-side-and-their-results', JSON.stringify({ nav: navSpikes, ...s7 }));
    await shot('13-spikes');
    // A person who may only read: the same group to read, no Decide (Tynn #1816). CONTROL: E1 saw Decide a moment before.
    const spikesAgain = async () => {
        await spikePress('[data-spike-group-row="5"]');
        await waitFor('group 5', `Boolean(document.querySelector('[data-spike-group="5"]'))`, 30_000);
        await spikePress('[data-spike-group-row="7"]');
        await waitFor('group 7', `Boolean(document.querySelector('[data-spike-group="7"]'))`, 30_000);
    };
    tynn.onlyReads = true;
    await spikesAgain();
    const reads7 = await spikesSeen();
    const saysSo = await ev(`/Read only/.test(document.querySelector('[data-spike-group="7"] [data-spike-read-only]')?.innerText ?? '')`);
    const spikesUnseen = await partSeen('13e-spikes-read-only', '[data-spike-group="7"] [data-spike-read-only]');
    check(!reads7.decideOffered && reads7.spikes.length === 2 && saysSo === true && spikesUnseen.length === 0, 'E1b-a-person-who-may-only-read-gets-the-group-and-no-decide', JSON.stringify({ decideOffered: reads7.decideOffered, spikes: reads7.spikes.length, saysSo, unseen: spikesUnseen }));
    tynn.onlyReads = false;
    await spikePress('[data-spike-group-row="5"]');
    await waitFor('group 5', `Boolean(document.querySelector('[data-spike-group="5"]'))`, 30_000);
    const s5 = await spikesSeen();
    check(s5.blocked.includes('Spike #64 is Running') && !s5.decideOffered, 'E2-a-group-with-a-running-spike-says-which-and-offers-no-decide', JSON.stringify(s5));
    await shot('13b-spikes-blocked');
    await spikePress('[data-spike-group-row="7"]');
    await waitFor('group 7 again', `Boolean(document.querySelector('[data-spike-group="7"] [data-spike-decide-open]'))`, 30_000);
    await spikePress('[data-spike-decide-open]');
    await waitFor('the decide form', `Boolean(document.querySelector('form[data-spike-decide-form]'))`, 10_000);
    await spikeFill('[data-spike-decision]', 'Go with the inotify watcher: it rescans 10k files in 1.4 s.');
    await spikeFill('[data-spike-winner-select]', '61');
    await spikeFill('[data-spike-measured="61"] [data-measured-metric]', 'full rescan');
    await spikeFill('[data-spike-measured="61"] [data-measured-value]', '1.4 s');
    await spikeFill('[data-spike-measured="61"] [data-measured-conditions]', '10k files, warm cache');
    await spikeFill('[data-spike-measured="62"] [data-measured-metric]', 'full rescan');
    await spikeFill('[data-spike-measured="62"] [data-measured-value]', '3.8 s');
    await spikeFill('[data-spike-follow-title]', 'Ship the inotify watcher');
    await sleep(300);
    await ev(`document.querySelector('form[data-spike-decide-form]')?.scrollIntoView({ block: 'center' })`); await sleep(200);
    // The filled form's Decide is ENABLED when photographed (GC-3 review asked: its look is SendButton's own, not disabled).
    const decideButton = await ev(`(() => { const b = document.querySelector('form[data-spike-decide-form] button[type="submit"]'); return b ? { disabled: b.disabled, text: (b.innerText ?? '').trim() } : null; })()`);
    check(decideButton?.disabled === false && decideButton?.text === 'Decide', 'E3a-the-filled-decide-form-is-ready-to-send-when-photographed', JSON.stringify(decideButton));
    // GC-3 review (13c): an enabled Decide LOOKS enabled: fully opaque, painted like the chat's Send (Fancy's violet primary)
    // in the same window, its text the same colour. Background colour is unaffected by the chat Send's own disabled fade.
    const decideLook = await ev(`JSON.stringify((() => { const b = document.querySelector('form[data-spike-decide-form] button[type="submit"]'); const ref = document.querySelector('[data-react-fancy-prompt-input-send]'); const look = (el) => { if (!el) return null; const cs = getComputedStyle(el); return { opacity: cs.opacity, bg: cs.backgroundColor, color: cs.color }; }; return { decide: look(b), chatSend: look(ref) }; })())`);
    const dl = JSON.parse(decideLook ?? 'null');
    check(dl?.decide?.opacity === '1' && dl?.chatSend != null && dl.decide.bg === dl.chatSend.bg && dl.decide.color === dl.chatSend.color && !/rgba\(0, 0, 0, 0\)|transparent/.test(dl.decide.bg),
        'E3b-the-enabled-decide-is-opaque-and-painted-like-the-chat-send', decideLook);
    await shot('13c-spikes-decide-form');
    await spikePress('form[data-spike-decide-form] button[type="submit"]');
    await waitFor('the draft awaiting its signer', `Boolean(document.querySelector('[data-spike-awaiting-signature]'))`, 30_000);
    const sent = tynn.spike7.sent;
    const wantBody = { winner: '61', decision: 'Go with the inotify watcher: it rescans 10k files in 1.4 s.', measured_results: [{ slice: '61', metric: 'full rescan', value: '1.4 s', conditions: '10k files, warm cache' }, { slice: '62', metric: 'full rescan', value: '3.8 s', conditions: null }], follow_on: { title: 'Ship the inotify watcher' }, expected_revision: 4 };
    check(JSON.stringify(sent?.body) === JSON.stringify(wantBody) && sent?.version === API_DATE, 'E3-decide-sends-tynn-exactly-the-contracts-body', `sent ${JSON.stringify(sent ?? null)}`);
    const sd = await spikesSeen();
    check(/awaiting the project owner's signature on tynn\.ai/i.test(sd.awaiting) && sd.link?.href === SPIKE_SIGN_URL && sd.link?.text === 'Open in Tynn to sign' && sd.link?.visible === true && !sd.decideOffered && !sd.signButton
        && sd.memo.includes('Go with the inotify watcher') && sd.spikes.find((x) => x.n === '61')?.winner === true,
        'E4-after-decide-it-awaits-the-signers-signature-on-tynn-with-a-direct-link', JSON.stringify(sd));
    await ev(`document.querySelector('[data-spike-awaiting-signature]')?.scrollIntoView({ block: 'center' })`); await sleep(200);
    await shot('13d-spikes-awaiting-signature');

    // ── F. RULES (PM GC-4, Tynn #935): tynn.ai's Rules page in the tab, the project owner's — the rules list, an edit that
    //    meets a stale revision (said plainly, read again, then saved at the new revision), an override selected and one
    //    cleared, and the agents' pending proposals: one approved, one rejected with a reason. ──
    const rulesSent = () => tynn.rules.sent.map((x) => ({ method: x.method, path: x.path, body: x.body, version: x.version }));
    const rulesSeen = () => ev(`JSON.stringify({
        nav: [...document.querySelectorAll('[data-tynn-section]')].map((x) => x.getAttribute('data-tynn-section')).join(','),
        cards: [...document.querySelectorAll('[data-rules-repo]')].map((el) => el.getAttribute('data-rules-repo')).join(','),
        choices: [...document.querySelectorAll('[data-effective-repo] option')].map((el) => el.value).join(','),
        workspace: (document.querySelector('[data-rules-workspace] [data-rule-value="wip.limit"]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
        workspaceEdit: Boolean(document.querySelector('[data-rules-workspace] [data-rules-edit]')),
        wip: (document.querySelector('[data-rules-repo="rp-1"] [data-rules-progress]')?.innerText ?? '').trim(),
        repoRevision: (document.querySelector('[data-rules-repo="rp-1"] [data-rules-revision]')?.innerText ?? '').trim(),
        repoValues: Object.fromEntries([...document.querySelectorAll('[data-rules-repo="rp-1"] [data-rule-value]')].map((el) => [el.getAttribute('data-rule-value'), (el.innerText ?? '').replace(/\\s+/g, ' ').trim()])),
        formValues: Object.fromEntries([...document.querySelectorAll('[data-rules-form="repository:rp-1"] :is(input, select)')].filter((el) => el.type !== 'checkbox').map((el) => [el.getAttribute('data-rule-input') ?? 'reason', el.value])),
        agentValues: Object.fromEntries([...document.querySelectorAll('[data-rules-agent="ag-1"] [data-rule-value]')].map((el) => [el.getAttribute('data-rule-value'), (el.innerText ?? '').replace(/\\s+/g, ' ').trim()])),
        overrides: [...document.querySelectorAll('[data-rule-override]')].map((el) => el.getAttribute('data-rule-override')),
        revoked: [...document.querySelectorAll('[data-rule-override-revoked]')].map((el) => el.getAttribute('data-rule-override-revoked')),
        effective: Object.fromEntries([...document.querySelectorAll('[data-effective-row]')].map((el) => [el.getAttribute('data-effective-row'), (el.innerText ?? '').replace(/\\s+/g, ' ').trim()])),
        proposals: [...document.querySelectorAll('[data-rule-proposal]')].map((el) => ({ id: el.getAttribute('data-rule-proposal'), changes: [...el.querySelectorAll('[data-proposal-change]')].map((c) => (c.innerText ?? '').replace(/\\s+/g, ' ').trim()), widens: Boolean(el.querySelector('[data-proposal-widens]')), widensLines: [...el.querySelectorAll('[data-proposal-widens-line]')].map((w) => (w.innerText ?? '').trim()), now: [...el.querySelectorAll('[data-proposal-now]')].map((n) => (n.innerText ?? '').trim()) })),
        stale: (document.querySelector('[data-rules-stale]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
        refused: (document.querySelector('[data-rules-refused]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
        openTynn: document.querySelector('[data-rules-open-tynn]') ? { href: document.querySelector('[data-rules-open-tynn]').getAttribute('href'), target: document.querySelector('[data-rules-open-tynn]').getAttribute('target') } : null,
        preset: Boolean(document.querySelector('[data-rules-preset]')),
    })`).then((t) => JSON.parse(t ?? '{}'));
    await section('rules');
    await waitFor('the Rules', `Boolean(document.querySelector('[data-rules-repo="rp-1"]'))`, 30_000);
    await settled('Rules');
    const f1 = await rulesSeen();
    check(f1.nav.endsWith(',rules') && f1.wip === 'WIP 2 / 3' && f1.repoRevision === 'revision 4' && /Claiming\s*optional/.test(f1.repoValues['claim.mode'] ?? '') && /Autonomy tier\s*bounded/.test(f1.agentValues.tier ?? '')
        && f1.overrides.join(',') === 'ov-1' && /WIP limit.*override/.test(f1.effective['wip.limit'] ?? '') && /Claiming.*optional.*repository/.test(f1.effective['claim.mode'] ?? '')
        && f1.proposals.map((p) => p.id).join(',') === 'rq-1,rq-2' && f1.proposals[0].widens && f1.proposals[0].changes[0]?.includes('1 → 2')
        && f1.proposals[1].changes[0] === 'Claiming: optional → off' && f1.proposals[1].now.length === 0 && f1.proposals[1].widens && f1.proposals[1].widensLines.join('|') === 'claim.mode: optional → off (looser claiming)'
        && f1.openTynn?.href === RULES_URL && f1.openTynn?.target === '_blank' && !f1.preset,
        'F1-rules-shows-repositories-agents-overrides-effective-and-pending-proposals-with-open-in-tynn', JSON.stringify(f1));
    check(f1.cards === 'rp-1,rp-2' && f1.choices === 'rp-1,rp-2' && /WIP limit\s*9/.test(f1.workspace) && !f1.workspaceEdit,
        'F1b-the-workspaces-rules-are-shown-and-its-own-repository-has-no-card-and-no-choice', JSON.stringify(f1));
    await ev(`document.querySelector('[data-tynn-page="rules"]')?.scrollTo?.(0, 0)`); await sleep(200);
    await shot('14-rules');
    await ev(`document.querySelector('[data-rules-workspace]')?.scrollIntoView({ block: 'start' })`); await sleep(200);
    const change = await ev(`(() => { const a = document.querySelector('[data-rules-workspace] a[data-rules-workspace-change]'); return a ? { href: a.href, target: a.target, text: a.innerText.trim() } : null; })()`);
    check(change?.href === RULES_URL && change?.target === '_blank' && change?.text === 'Change in Tynn', 'F1d-the-workspaces-rules-have-a-button-to-where-they-are-changed', JSON.stringify(change));
    await shot('14-1416-rules-workspace');
    // A repository that uses the workspace's rules: its form says, before Save, that it gets its own.
    await spikePress('[data-rules-repo="rp-2"] [data-rules-edit]');
    await waitFor('the form of a repository that uses the workspace rules', `Boolean(document.querySelector('[data-rules-form="repository:rp-2"]'))`, 10_000);
    const makesOwn = await ev(`(document.querySelector('[data-rules-form="repository:rp-2"] [data-rules-makes-own]')?.innerText ?? '').trim()`);
    check(/its own rules/.test(makesOwn ?? ''), 'F1c-the-form-says-that-a-save-gives-the-repository-its-own-rules', JSON.stringify(makesOwn));
    await ev(`document.querySelector('[data-rules-form="repository:rp-2"]')?.scrollIntoView({ block: 'center' })`); await sleep(200);
    await shot('14-1416-rules-makes-own');
    await spikePress('[data-rules-form="repository:rp-2"] [data-rules-cancel]');

    await spikePress('[data-rules-repo="rp-1"] [data-rules-edit]');
    await waitFor('the repository form', `Boolean(document.querySelector('[data-rules-form="repository:rp-1"]'))`, 10_000);
    await spikeFill('[data-rules-form="repository:rp-1"] [data-rule-input="wip.limit"]', '6');
    await spikeFill('[data-rules-form="repository:rp-1"] [data-rules-reason]', 'Two more hands');
    await spikePress('[data-rules-form="repository:rp-1"] button[type="submit"]');
    await waitFor('the stale line', `Boolean(document.querySelector('[data-rules-stale]'))`, 30_000);
    await waitFor('the rules read again', `(document.querySelector('[data-rules-repo="rp-1"] [data-rules-revision]')?.innerText ?? '').includes('revision 5')`, 30_000);
    const f2 = await rulesSeen();
    const firstPut = rulesSent().find((x) => x.method === 'PUT');
    check(JSON.stringify(firstPut?.body) === JSON.stringify({ rules: { 'wip.limit': 6 }, expected_revision: 4, reason: 'Two more hands' }) && firstPut?.version === API_DATE
        && /changed since you read it/i.test(f2.stale) && f2.stale.includes('revision 5') && f2.repoRevision === 'revision 5' && f2.refused === ''
        // The form stays open after a no (Tynn #1287): what Tynn has now stands in the fields nobody touched, what was typed stays.
        && f2.formValues['claim.mode'] === 'required' && f2.formValues['wip.limit'] === '6' && f2.formValues.reason === 'Two more hands',
        'F2-a-stale-edit-is-said-plainly-and-the-rules-are-read-again-at-tynns-revision', JSON.stringify({ sent: firstPut ?? null, ...f2 }));
    // The proposals were answered before the ruleset moved (proposalsLagOnce): rq-2 still says optional → off, and the
    // client says what Claiming is now, beside Tynn's own widens line.
    const rq2Stale = f2.proposals.find((p) => p.id === 'rq-2');
    check(rq2Stale?.changes[0] === 'Claiming: optional → off · now required' && rq2Stale?.now.join('|') === 'now required' && rq2Stale?.widens,
        'F2c-a-proposal-whose-from-the-rules-no-longer-hold-says-what-it-is-now', JSON.stringify(rq2Stale ?? null));
    await ev(`document.querySelector('[data-rules-stale]')?.scrollIntoView({ block: 'start' })`); await sleep(200);
    await shot('14b-rules-stale');
    // Sent again as it stands, with nothing typed a second time.
    await spikePress('[data-rules-form="repository:rp-1"] button[type="submit"]');
    await waitFor('revision 6', `(document.querySelector('[data-rules-repo="rp-1"] [data-rules-revision]')?.innerText ?? '').includes('revision 6')`, 30_000);
    const f2b = await rulesSeen();
    const puts = rulesSent().filter((x) => x.method === 'PUT');
    check(puts.length === 2 && JSON.stringify(puts[1].body) === JSON.stringify({ rules: { 'wip.limit': 6 }, expected_revision: 5, reason: 'Two more hands' }) && f2b.wip === 'WIP 2 / 6' && f2b.stale === '' && Object.keys(f2b.formValues).length === 0 && /Claiming\s*required/.test(f2b.repoValues['claim.mode'] ?? ''),
        'F2b-saved-again-at-the-new-revision-it-lands', JSON.stringify({ puts, wip: f2b.wip, stale: f2b.stale, form: f2b.formValues, claim: f2b.repoValues['claim.mode'] }));

    await spikePress('[data-override-new]');
    await waitFor('the override form', `Boolean(document.querySelector('[data-override-form]'))`, 10_000);
    await spikeFill('[data-override-form] [data-override-agent]', 'ag-1');
    await spikeFill('[data-override-form] [data-override-repo]', 'rp-1');
    await spikeFill('[data-override-form] [data-override-key]', 'permissions.start');
    await spikeFill('[data-override-form] [data-override-reason]', 'Lets it start its own Slices here');
    const offered = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('[data-override-form] [data-override-key] option')].map((o) => o.value))`) ?? '[]');
    check(offered.includes('approvals.work.slice.finish') && !offered.includes('approvals.work.slice.restart'),
        'F2d-only-the-names-tynn-lists-are-offered-for-an-override', JSON.stringify(offered));
    await sleep(300);
    await ev(`document.querySelector('[data-override-form]')?.scrollIntoView({ block: 'center' })`); await sleep(200);
    await shot('14c-rules-override-select');
    await spikePress('[data-override-form] button[type="submit"]');
    await waitFor('the new override', `Boolean(document.querySelector('[data-rule-override="ov-2"]'))`, 30_000);
    await spikePress('[data-rule-override="ov-1"] [data-override-clear]');
    await waitFor('the cleared override', `Boolean(document.querySelector('[data-rule-override-revoked="ov-1"]'))`, 30_000);
    const f3 = await rulesSeen();
    const ovSent = rulesSent().filter((x) => x.path.startsWith('/rules/overrides'));
    check(ovSent.length === 2 && JSON.stringify(ovSent[0].body) === JSON.stringify({ agent_id: 'ag-1', repository_id: 'rp-1', key: 'permissions.start', reason: 'Lets it start its own Slices here', expected_revision: 7 })
        && ovSent[1].method === 'DELETE' && ovSent[1].path === '/rules/overrides/ov-1' && JSON.stringify(ovSent[1].body) === JSON.stringify({ expected_revision: 8 })
        && f3.overrides.join(',') === 'ov-2' && f3.revoked.includes('ov-1') && /WIP limit.*repository/.test(f3.effective['wip.limit'] ?? ''),
        'F3-an-override-is-selected-and-one-cleared-each-at-overrides-revision', JSON.stringify({ sent: ovSent, overrides: f3.overrides, revoked: f3.revoked, effective: f3.effective['wip.limit'] }));
    await ev(`document.querySelector('[data-rules-overrides]')?.scrollIntoView({ block: 'start' })`); await sleep(200);
    await shot('14d-rules-override-cleared');

    await ev(`document.querySelector('[data-tynn-page="rules"]')?.scrollTo?.(0, 0)`); await sleep(200);
    // Read again since the move, Tynn's own diff is from now: required → off, and it says why that widens.
    const rq2Now = (await rulesSeen()).proposals.find((p) => p.id === 'rq-2');
    check(rq2Now?.changes[0] === 'Claiming: required → off' && rq2Now?.now.length === 0 && rq2Now?.widensLines.join('|') === 'claim.mode: required → off (looser claiming)',
        'F4a-read-again-the-proposal-diff-is-from-now-with-tynns-widens-line', JSON.stringify(rq2Now ?? null));
    await spikePress('[data-rule-proposal="rq-1"] [data-proposal-approve]');
    await waitFor('rq-1 decided', `!document.querySelector('[data-rule-proposal="rq-1"]')`, 30_000);
    await spikePress('[data-rule-proposal="rq-2"] [data-proposal-reject-open]');
    await waitFor('the reject form', `Boolean(document.querySelector('[data-rule-proposal="rq-2"] form[data-proposal-reject-form]'))`, 10_000);
    await spikeFill('[data-rule-proposal="rq-2"] [data-proposal-reject-reason]', 'Claiming stays optional while two agents share the repo');
    await sleep(300);
    await shot('14e-rules-proposal-reject');
    await spikePress('[data-rule-proposal="rq-2"] form[data-proposal-reject-form] button[type="submit"]');
    await waitFor('rq-2 decided', `!document.querySelector('[data-rule-proposal="rq-2"]')`, 30_000);
    const f4 = await rulesSeen();
    const decidedSent = rulesSent().filter((x) => x.path.startsWith('/rules/proposals'));
    check(decidedSent.length === 2 && decidedSent[0].path === '/rules/proposals/rq-1/approve' && decidedSent[0].body === null
        && decidedSent[1].path === '/rules/proposals/rq-2/reject' && JSON.stringify(decidedSent[1].body) === JSON.stringify({ reason: 'Claiming stays optional while two agents share the repo' })
        && f4.proposals.length === 0 && /WIP per agent\s*2/.test(f4.repoValues['wip.per_agent'] ?? '') && /Claiming\s*required/.test(f4.repoValues['claim.mode'] ?? '')
        && rulesSent().every((x) => x.version === API_DATE),
        'F4-a-proposal-approved-and-one-rejected-with-its-reason-the-approved-change-lands', JSON.stringify({ sent: decidedSent, proposals: f4.proposals, repo: f4.repoValues }));
    await shot('14f-rules-proposals-decided');

    // ── S. WHO SIGNS A RELEASE (Tynn #1820). First a Tynn that does not say who can be named, where somebody named people and an
    //    agent on tynn.ai: said in words, never by id, and not offered. Then one that does: tynn.ai's three choices. ──
    const SIGN = '[data-rules-form="repository:rp-1"]';
    const again = async () => { await section('home'); await settled('Home'); await section('rules'); await waitFor('the rules', `Boolean(document.querySelector('[data-rules-repo="rp-1"] [data-rules-edit]'))`, 30_000); await spikePress('[data-rules-repo="rp-1"] [data-rules-edit]'); await waitFor('the form', `Boolean(document.querySelector('[data-rules-form="repository:rp-1"]'))`, 10_000); };
    const reads = (sel) => ev((q) => (document.querySelector(q)?.innerText ?? '').split(String.fromCharCode(10)).join(' ').trim(), sel);
    tynn.rules.repo.rules['release.signoff'] = ['7', '8', 'agent:ag-1'];
    await again();
    const older = { said: await reads(`${SIGN} [data-rule-signers]`), offered: await ev(`Boolean(document.querySelector('[data-signers-choice]'))`) };
    check(older.said === '2 people and 1 agent named in Tynn. Change it in Tynn.' && !older.offered, 'S1-a-tynn-that-does-not-say-who-can-be-named-has-the-rule-in-words-and-untouched', JSON.stringify(older));
    await shot('14g-rules-signers-older-tynn');
    // Ids as Tynn writes them: letters and digits only.
    tynn.rules.signers = { people: [{ id: '7', name: 'Test Person', you: true }, { id: '8', name: 'Second Person', you: false }],
        agents: [{ id: 'ag-1', name: 'builder', manager: false, active: true, no: false }, { id: 'ag2', name: 'release desk', manager: true, active: true, no: false }, { id: 'ag3', name: 'night shift', manager: false, active: false, no: false }] };
    delete tynn.rules.repo.rules['release.signoff'];
    await again();
    await spikeFill(`${SIGN} [data-signers-choice]`, 'release_manager_agent'); await sleep(300);
    const role = { now: await reads(`${SIGN} [data-signers-managers]`), gives: await reads(`${SIGN} [data-signer-gives]`) };
    check(role.now.startsWith('Now: release desk.') && role.gives.startsWith('What this gives agents with this role'), 'S2-any-release-manager-says-who-that-is-now-and-what-it-gives', JSON.stringify(role));
    await spikeFill(`${SIGN} [data-signers-choice]`, 'named'); await sleep(300);
    await spikeFill(`${SIGN} [data-signer-add]`, 'agent:ag3'); await sleep(300);
    const stuck = { note: await reads(`${SIGN} [data-signer-note]`), stuck: await reads(`${SIGN} [data-signers-stuck]`) };
    check(stuck.note.startsWith('night shift cannot sign now') && stuck.stuck.startsWith('Nobody on this list could sign now'), 'S3-it-warns-before-save-when-nobody-is-left', JSON.stringify(stuck));
    await spikeFill(`${SIGN} [data-signer-add]`, '8'); await sleep(300);
    await spikeFill(`${SIGN} [data-signer-add]`, 'agent:ag2'); await sleep(300);
    const names = await ev(`[...document.querySelectorAll('[data-signer]')].map((el) => el.innerText.trim()).join(',')`);
    const signersUnseen = await partSeen('14h-rules-signers', `${SIGN} [data-rule-input="release.signoff"]`, [`${SIGN} [data-signer="agent"]`, `${SIGN} [data-signer-add]`]);
    check(names === 'night shift,Second Person,release desk' && signersUnseen.length === 0, 'S4-people-and-agents-by-name-in-sight-wide-and-at-480', JSON.stringify({ names, signersUnseen }));
    await spikePress(`${SIGN} button[type="submit"]`);
    await waitFor('the saved signers', `(document.querySelector('[data-rules-repo="rp-1"] [data-rule-value="release.signoff"]')?.innerText ?? '').includes('release desk')`, 30_000);
    const signSent = rulesSent().filter((x) => x.method === 'PUT').at(-1), nowSaid = await reads('[data-rules-repo="rp-1"] [data-rule-value="release.signoff"]');
    check(JSON.stringify(signSent?.body?.rules) === JSON.stringify({ 'release.signoff': ['agent:ag3', '8', 'agent:ag2'] }) && nowSaid.endsWith('night shift, Second Person and release desk'), 'S5-saved-as-named-and-shown-by-name', JSON.stringify({ sent: signSent?.body ?? null, nowSaid }));

    await section('issues');
    await waitFor('the Issues queue', `Boolean(document.querySelector('[data-issue-card="i1"]'))`, 30_000);
    await settled('Issues');
    const tabs = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('[data-issues-status]')].map((el) => ({ id: el.getAttribute('data-issues-status'), label: (el.innerText ?? '').trim() })))`) ?? '[]');
    const wantTabs = ISSUES.statuses;
    const tabIds = tabs.map((t) => t.id);
    check(wantTabs.every((id) => tabIds.includes(id)) && !tabIds.includes('converted'), 'A9-issues-has-the-status-tabs', tabs.map((t) => `${t.id}:${t.label}`).join(' | '));
    await ev(`(() => { const el = document.querySelector('[data-issue-card="i1"]'); el?.click(); return Boolean(el); })()`);
    await waitFor('the open issue\'s triage', `Boolean(document.querySelector('[data-issue-action="propose"]'))`, 15_000);
    const actions = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('[data-issue-action]')].map((el) => ({ id: el.getAttribute('data-issue-action'), label: el.getAttribute('aria-label') ?? '', text: (el.innerText ?? '').trim(), inRow: Boolean(el.closest('[data-issue-triage-row]')), danger: Boolean(el.closest('[data-issue-danger]')), disabled: el.disabled === true })))`) ?? '[]');
    const triage = { propose: 'Slice', spike: 'Spike', correction: 'Correction', discard: 'Discard', resolve: 'Resolve' };
    const del = actions.find((a) => a.id === 'delete');
    check(Object.entries(triage).every(([id, word]) => actions.some((a) => a.id === id && !a.disabled && a.inRow && a.text === word)) && !actions.some((a) => a.id === 'convert' || a.id === 'close') && (!del || (del.danger && !del.inRow)), 'A10-issues-offers-the-five-triage-verbs-each-with-its-word-and-delete-apart', actions.map((a) => `${a.id}:"${a.text}"${a.inRow ? '[row]' : ''}${a.danger ? '[danger]' : ''}${a.disabled ? '(off)' : ''}`).join(' | '));
    // The open issue's form fits the tab (the review of 4-issues.png: it was cut off on the right, Delete out of sight).
    const fit = JSON.parse(await ev(`JSON.stringify((() => {
        const tab = document.querySelector('[data-tynn-tab]')?.getBoundingClientRect();
        const form = document.querySelector('[data-issue-form="i1"]')?.getBoundingClientRect();
        const del = document.querySelector('[data-issue-action="delete"]')?.getBoundingClientRect();
        const r = (b) => (b ? Math.round(b.right) : null);
        return { tab: r(tab), form: r(form), del: r(del), delWidth: del ? Math.round(del.width) : null };
    })())`) ?? '{}');
    check(fit.tab !== null && fit.form !== null && fit.form <= fit.tab + 1 && fit.del !== null && fit.del <= fit.tab + 1 && fit.delWidth > 0, 'A10b-the-open-issue-fits-the-tab-delete-in-sight', JSON.stringify(fit));
    await shot('4-issues');
    // Deleting an issue asks first, in place, and says it is for good; Keep leaves it where it is (Tynn #1816).
    const issueDelete = (sel) => ev((q) => { const el = document.querySelector(q); el?.scrollIntoView({ block: 'center' }); el?.click(); return Boolean(el); }, sel);
    await issueDelete('[data-issue-action="delete"]');
    const issueAsks = await waitFor('the issue delete question', `/for good/i.test(document.querySelector('[data-issue-delete-confirm]')?.innerText ?? '')`, 10_000);
    await ev(`document.querySelector('[data-issue-delete-confirm]')?.scrollIntoView({ block: 'center' })`);
    await shot('4e-issue-delete-asks');
    const sentNone = !tynn.log.some((e) => e.method === 'DELETE' && e.path.includes('/issues/'));
    const asksUnseen = await partSeen('4e-issue-delete-asks', '[data-issue-delete-confirm]', ['[data-issue-delete-yes]', '[data-issue-delete-keep]']);
    check(asksUnseen.length === 0, 'A10h-the-delete-question-is-in-sight-wide-and-narrow', asksUnseen.join('; '));
    await issueDelete('[data-issue-delete-keep]');
    const issueKept = await waitFor('the question closed', `!document.querySelector('[data-issue-delete-confirm]') && Boolean(document.querySelector('[data-issue-form="i1"] [data-issue-action="delete"]'))`, 10_000);
    check(Boolean(issueAsks) && sentNone && Boolean(issueKept), 'A10d-deleting-an-issue-asks-first-and-keep-keeps-it', JSON.stringify({ issueAsks: Boolean(issueAsks), sentNone, issueKept: Boolean(issueKept) }));
    // The same with the keys alone: Enter on Delete asks, the focus is on Keep, Escape keeps and the focus is on Delete again.
    const focusOn = () => ev(() => { const el = document.activeElement; return el?.hasAttribute('data-issue-delete-keep') ? 'keep' : el?.getAttribute('data-issue-action') ?? el?.tagName ?? null; });
    await ev(() => { document.querySelector('[data-issue-action="delete"]')?.focus(); return true; });
    await pressKey('Enter', 13, String.fromCharCode(13));
    await waitFor('the question by key', `Boolean(document.querySelector('[data-issue-delete-confirm]'))`, 10_000);
    const askedOn = await focusOn();
    await pressKey('Escape', 27);
    await waitFor('the question closed by key', `!document.querySelector('[data-issue-delete-confirm]')`, 10_000);
    const byKey = { asked: askedOn, after: await focusOn(), open: await ev(`Boolean(document.querySelector('[data-issue-form="i1"]')) && !document.querySelector('[data-issue-delete-confirm]')`), sent: tynn.log.some((e) => e.method === 'DELETE' && e.path.includes('/issues/')) };
    check(byKey.asked === 'keep' && byKey.after === 'delete' && byKey.open === true && !byKey.sent, 'A10g-the-delete-question-is-answered-with-the-keys-alone', JSON.stringify(byKey));
    // A button that can be pressed and one that cannot are told apart at a glance, in both looks (Tynn #1720): the confirm is
    // pale until its form is filled, and stands beside a Save that cannot be pressed because the title is empty.
    const typeInto = (sel, text) => ev((q, t) => {
        const field = document.querySelector(q);
        if (!field) return null;
        const was = field.value;
        const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, t);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        return was;
    }, sel, text);
    const buttonLooks = () => ev(() => {
        // As it is once every fade is through.
        for (const fade of document.getAnimations()) { try { fade.finish(); } catch { /* one without an end */ } }
        const look = (sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); const word = el.querySelector('span') ?? el;
            return { off: el.disabled === true, opacity: cs.opacity, bg: cs.backgroundColor, color: getComputedStyle(word).color, size: `${Math.round(r.width)}x${Math.round(r.height)}` };
        };
        return { confirm: look('[data-issue-confirm-triage]'), save: look('[data-issue-action="save"]'), plus: look('[data-issues-new]'), chatSend: look('[data-react-fancy-prompt-input-send]') };
    });
    const themeIs = async (to) => { await ev((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to); await sleep(500); };
    const themeWas = await ev(() => (document.documentElement.classList.contains('dark') ? 'dark' : 'light'));
    await ev(() => { document.querySelector('[data-issue-action="discard"]')?.click(); return true; });
    await waitFor('the Discard form', [() => Boolean(document.querySelector('[data-issue-triage-form="issue.discard"] textarea'))], 15_000);
    const titleField = '[data-issue-form="i1"] input[aria-label="Title"]';
    const solid = (b, like) => b !== null && like !== null && !b.off && b.opacity === '1' && b.bg === like.bg && b.color === like.color;
    const pale = (b) => b !== null && b.off && Number(b.opacity) <= 0.5;
    for (const to of ['light', 'dark']) {
        await themeIs(to);
        const empty = await buttonLooks();
        await typeInto('[data-issue-triage-form="issue.discard"] textarea', 'Another issue asks for the same');
        const titleWas = await typeInto(titleField, '');
        await sleep(400);
        const filled = await buttonLooks();
        await ev(() => { document.querySelector('[data-issue-confirm-triage]')?.scrollIntoView({ block: 'center' }); return true; });
        await shot(`4-1720-confirm-can-be-pressed-save-cannot-${to}`);
        await typeInto(titleField, titleWas);
        await typeInto('[data-issue-triage-form="issue.discard"] textarea', '');
        await sleep(300);
        await shot(`4-1720-save-can-be-pressed-confirm-cannot-${to}`);
        check(solid(filled.confirm, filled.chatSend) && solid(empty.save, empty.chatSend) && solid(empty.plus, empty.chatSend), `A10d-a-button-that-can-be-pressed-is-painted-like-the-chat-send-${to}`, JSON.stringify({ confirm: filled.confirm, save: empty.save, plus: empty.plus, chatSend: empty.chatSend }));
        check(pale(empty.confirm) && pale(filled.save), `A10e-a-button-that-cannot-be-pressed-is-pale-${to}`, JSON.stringify({ confirm: empty.confirm, save: filled.save }));
    }
    await themeIs(themeWas);
    await ev(() => { document.querySelector('[data-issue-cancel-triage]')?.click(); return true; });
    // The day picked for a Spike's time-box is sent as the end of that day where the person is, and stays in the form after a no (Tynn #1640).
    await ev(`(() => { document.querySelector('[data-issue-action="spike"]')?.click(); return true; })()`);
    await waitFor('the Spike form', `Boolean(document.querySelector('[aria-label="Time-box ends"]'))`, 15_000);
    const box = JSON.parse(await ev(`(() => {
        const at = new Date(); at.setDate(at.getDate() + 4);
        const day = [at.getFullYear(), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')].join('-');
        const field = document.querySelector('[aria-label="Time-box ends"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, day);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.scrollIntoView({ block: 'center' });
        return JSON.stringify({ day, end: new Date(day + 'T23:59').toISOString() });
    })()`));
    await sleep(300);
    await shot('4a-issues-a-spikes-time-box');
    // The field's calendar can be seen in both looks (Tynn #1720): the mark against its ground, as the screen has them.
    for (const to of ['light', 'dark']) {
        await themeIs(to);
        const seen = await markSeen('[aria-label="Time-box ends"]');
        await shot(`4a-1720-time-box-calendar-${to}`);
        check(seen !== null && seen >= 3, `A10f-the-calendar-of-the-time-box-can-be-seen-${to}`, `contrast ${seen}`);
    }
    await themeIs(themeWas);
    await ev(`(() => { document.querySelector('[data-issue-confirm-triage="issue.spike"]')?.click(); return true; })()`);
    const refusedSpike = await waitFor('why the Spike was refused', `(document.querySelector('[data-issue-form="i1"]')?.innerText ?? '').includes('The time-box is longer than this project allows.')`, 15_000);
    const spikeSent = tynn.log.find((e) => e.method === 'POST' && e.path.endsWith('/issues/i1/triage') && e.body?.action === 'spike')?.body;
    const keptDay = await ev(`document.querySelector('[aria-label="Time-box ends"]')?.value ?? null`);
    check(Boolean(refusedSpike) && spikeSent?.timebox_ends_at === box.end && keptDay === box.day, 'A10c-a-spikes-time-box-is-the-end-of-the-picked-day', `picked ${box.day}, sent ${JSON.stringify(spikeSent ?? null)}, wanted ${box.end}, kept ${keptDay}`);
    await ev(`(() => { document.querySelector('[data-issue-cancel-triage]')?.click(); return true; })()`);
    // A triage, end to end: Propose into the Winter release; Tynn answers what the issue became.
    await ev(`(() => { document.querySelector('[data-issue-action="propose"]')?.click(); return true; })()`);
    await waitFor('the Propose form', `Boolean(document.querySelector('[data-issue-triage-form="issue.propose"] select'))`, 15_000);
    await ev(`(() => {
        const select = document.querySelector('[data-issue-triage-form="issue.propose"] select');
        if (!select) return false;
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        set.call(select, 'rel-24');
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
    })()`);
    await sleep(300);
    await ev(`(() => { const b = document.querySelector('[data-issue-confirm-triage="issue.propose"]'); b?.click(); return Boolean(b) && !b.disabled; })()`);
    const became = await waitFor('"Became" with the Slice link', [(url) => { const f = document.querySelector('[data-issue-form="i1"] [data-issue-links]'); const l = f?.querySelector('[data-issue-link="slice"]'); return Boolean(f && l && (f.innerText ?? '').includes('Became') && l.getAttribute('href') === url); }, BECAME_SLICE.url], 20_000);
    const sentTriage = tynn.log.find((e) => e.method === 'POST' && e.path.endsWith('/issues/i1/triage') && e.body?.action !== 'spike');
    const becameText = await ev(`(document.querySelector('[data-issue-form="i1"] [data-issue-links]')?.innerText ?? '') + ' || ' + (document.querySelector('[data-issue-form="i1"] [data-issue-link="slice"]')?.getAttribute('href') ?? '')`);
    check(Boolean(became) && sentTriage?.body?.action === 'propose' && sentTriage?.body?.release_id === 'rel-24', 'A11-a-triage-shows-what-the-issue-became', `sent ${JSON.stringify(sentTriage?.body ?? null)} (Tynn-Version ${sentTriage?.version ?? 'none'}); shown: ${String(becameText).replace(/\s+/g, ' ').slice(0, 160)}`);
    await ev(`document.querySelector('[data-issue-form="i1"] [data-issue-links]')?.scrollIntoView({ block: 'center' })`);
    // The "Slice proposed" Flash comes and goes (the owner, 2026-11-16); photograph what stays once it has gone.
    await waitFor('the done Flash to go', `!(document.body.innerText ?? '').includes('Slice proposed')`, 8_000);
    await shot('4b-issues-became');

    await section('board');
    await waitFor('the board\'s cards', `(document.querySelector('[data-tynn-tab]')?.innerText ?? '').includes('Paginate the activity feed')`, 30_000);
    await settled('the Board');
    const boardText = await tabText();
    const columns = ['Ready', 'Running', 'Awaiting review', 'Blocked', 'Accepted'];
    const cards = ['Keyboard shortcuts sheet', 'Paginate the activity feed', 'CSV export keeps every row', 'Sign-in survives a restart', 'Release notes page'];
    const lower = boardText.toLowerCase();
    const missing = [...columns, ...cards].filter((w) => !lower.includes(w.toLowerCase()));
    const old = ['Backlog', 'In progress', 'QA', 'Done'].filter((w) => new RegExp(`(^|\\n)${w}(\\n|$)`, 'i').test(boardText));
    check(missing.length === 0 && old.length === 0, 'A12-the-board-draws-the-pull-board', `missing: ${missing.join(', ') || 'none'}; old column words: ${old.join(', ') || 'none'}; ${boardText.replace(/\s+/g, ' ').slice(0, 200)}`);
    await shot('5-board');

    // ── C. THE BOARD WRITES (PM GC-2, Tynn #1064): pull a card → run → submit → accept from the evidence panel; a WIP
    //    refusal shows its rule; a release is made; a task is added. Every step is clicked in the real app. ──
    const press = (sel) => ev((a0) => { const el = document.querySelector(a0); if (!el || el.disabled) return false; el.click(); return true; }, sel);
    // The owner's board: about 1130 px wide, the chat dock open at its default width. The window is widened until the board's
    // row (board + Slice panel) measures that, then measured once more: the shots below are at the width he works at.
    const boardRowWidth = () => ev(`Math.round(document.querySelector('[data-tynn-board="pull"]')?.parentElement?.getBoundingClientRect().width ?? 0)`);
    let windowWidth = WIDTH;
    for (let i = 0; i < 3; i++) {
        const at = await boardRowWidth();
        if (at <= 0 || Math.abs(at - OWNER_BOARD) <= 10) break;
        windowWidth += OWNER_BOARD - at;
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: windowWidth, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
    }
    const boardAt = await boardRowWidth();
    // The chat dock is measured, never assumed (coordinator, GC-2 review): Shell.tsx's always-drawn [data-dock-frame="chat"]
    // at its default width — chat-width.ts draws min(520, window − 560 kept for the view), never under the dock's 380.
    const dockAt = await ev(`Math.round(document.querySelector('[data-dock-frame="chat"]')?.getBoundingClientRect().width ?? -1)`);
    const dockDefault = Math.min(Math.max(380, windowWidth - 560), Math.max(380, 520));
    check(Math.abs(boardAt - OWNER_BOARD) <= 20 && Math.abs(dockAt - dockDefault) <= 2, 'C0-the-board-is-at-the-owners-width-about-1130-beside-the-chat-dock-at-its-default', `board row ${boardAt} px in a ${windowWidth} px window; chat dock measured ${dockAt} px (default drawn ${dockDefault} px)`);
    // An open Slice covers the whole board (Tynn #1828), with nothing of it cut sideways. Without one, every lane is wholly in
    // the lanes' view or wholly out of it, and at least two are in view.
    const wholeLanes = (tag) => ev((a0) => {
        const lanes = document.querySelector('[data-tynn-lanes]');
        const panel = document.querySelector('[data-tynn-detail]');
        if (panel) {
            const p = panel.getBoundingClientRect(), t = document.querySelector('[data-tynn-tab]').getBoundingClientRect(), body = panel.querySelector('[data-tynn-detail-body]');
            return { tag: a0, ok: p.left <= t.left + 1 && p.right >= t.right - 1 && p.bottom >= t.bottom - 1 && body.scrollWidth <= body.clientWidth, page: [Math.round(p.width), Math.round(t.width)], sideways: body.scrollWidth - body.clientWidth };
        }
        if (!lanes) return { tag: a0, ok: false, why: 'no lanes row' };
        const L = lanes.getBoundingClientRect();
        const cols = [...lanes.querySelectorAll(':scope > [data-tynn-column]')].map((c) => {
            const r = c.getBoundingClientRect();
            const seen = Math.min(r.right, L.right) - Math.max(r.left, L.left);
            return { key: c.getAttribute('data-tynn-column'), seen: Math.round(seen), width: Math.round(r.width) };
        });
        const cut = cols.filter((c) => c.seen > 1 && c.seen < c.width - 1);
        const inView = cols.filter((c) => c.seen >= c.width - 1).length;
        return { tag: a0, ok: cut.length === 0 && inView >= 2, lanes: Math.round(L.width), inView, cut };
    }, tag);
    const laneChecks = [];
    const fill = (sel, value) => ev((a0, a1) => {
        const el = document.querySelector(a0); if (!el) return false;
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a1);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
        return true;
    }, sel, value);
    const send = (sel) => ev((a0) => { const f = document.querySelector(a0); if (!f) return false; f.requestSubmit(); return true; }, sel);
    const cardState = (id) => ev((cid) => [...document.querySelectorAll('[data-tynn-card]')].find((c) => c.getAttribute('data-tynn-card') === cid)?.getAttribute('data-tynn-card-state') ?? null, id);
    const runCard = async (id) => {
        if (await press(`[data-tynn-card="${id}"] [data-tynn-verb="slice.run"]`)) return 'verb';
        if (await press(`[data-tynn-card="${id}"] [data-tynn-start-choice]`)) { await sleep(300); return (await press(`[data-tynn-plain-start="${id}"]`)) ? 'menu' : 'no-plain-start'; }
        return 'no-run-control';
    };

    const openSlice = async (id) => { await press(`[data-tynn-open="${id}"]`); return await waitFor(`the Slice ${id}`, [(cid) => document.querySelector('[data-tynn-detail]')?.getAttribute('data-tynn-detail') === cid, id], 15_000); };
    const closeSlice = async () => { await press('[data-tynn-detail-close]'); await waitFor('the board again', `!document.querySelector('[data-tynn-detail]')`, 10_000); };
    /** Who may do what is asked for with Refresh, on the board; then the Slice is opened again. */
    const readAgain = async (id) => { await closeSlice(); await press('[data-tynn-refresh]'); await waitFor('the board read again', [(reads) => Boolean(document.querySelector('[data-tynn-read-only]')) === reads, tynn.onlyReads === true], 15_000); return await openSlice(id); };
    await press('[data-tynn-open="s-45"]');
    const panelOpened = await waitFor('the Slice evidence panel', `Boolean(document.querySelector('[data-tynn-detail="s-45"]'))`, 15_000);
    check(Boolean(panelOpened), 'C1-a-card-opens-its-slice-evidence-panel');
    // The steps of the card are in its Slice too.
    const ran = (await press('[data-tynn-detail="s-45"] [data-tynn-step="run"]')) ? 'step' : (await press('[data-tynn-detail="s-45"] [data-tynn-step="claim-start"]')) ? 'claim' : 'no-run-control';
    const running = await waitFor('#45 running', `document.querySelector('[data-tynn-card="s-45"]')?.getAttribute('data-tynn-card-state') === 'running'`, 15_000);
    check(Boolean(running), 'C2-run-moves-the-card-to-running', `run control: ${ran}; state ${await cardState('s-45')}`);
    await waitFor('Submit', `Boolean(document.querySelector('[data-tynn-detail="s-45"] [data-tynn-step="submit"]:not(:disabled)'))`, 15_000);
    await press('[data-tynn-detail="s-45"] [data-tynn-step="submit"]');
    await waitFor('the submit form', `Boolean(document.querySelector('[data-tynn-step-form="submit"]'))`, 10_000);
    await fill('[data-tynn-step-form="submit"] input', 'https://github.com/example/sample-app/pull/140');
    await send('[data-tynn-step-form="submit"]');
    const waiting = await waitFor('#45 awaiting review', `document.querySelector('[data-tynn-card="s-45"]')?.getAttribute('data-tynn-card-state') === 'awaiting_review' && Boolean(document.querySelector('[data-tynn-detail="s-45"] [data-tynn-review]'))`, 15_000);
    const review = await ev(`(() => {
        const p = document.querySelector('[data-tynn-detail="s-45"]');
        const checks = [...(p?.querySelectorAll('[data-tynn-check]') ?? [])].map((li) => li.getAttribute('data-tynn-check') + '=' + li.getAttribute('data-met'));
        const accept = p?.querySelector('[data-tynn-accept]');
        const cardHasAccept = Boolean(document.querySelector('[data-tynn-card="s-45"] [data-tynn-verb="slice.accept"]'));
        return { checks, acceptEnabled: Boolean(accept) && !accept.disabled, reject: Boolean(p?.querySelector('[data-tynn-reject]')), evidence: p?.querySelectorAll('[data-tynn-evidence]').length ?? 0, cardHasAccept };
    })()`);
    check(Boolean(waiting) && review.acceptEnabled && review.reject && review.evidence === 3 && tynn.s45.sent.submit?.pr_url === 'https://github.com/example/sample-app/pull/140' && review.checks.every((c) => c.endsWith('=true')) && !review.cardHasAccept,
        'C3-awaiting-review-the-panel-shows-the-checklist-evidence-and-accept-reject-the-card-does-not', JSON.stringify(review));
    await ev(`document.querySelector('[data-tynn-detail="s-45"] [data-tynn-review]')?.scrollIntoView({ block: 'start' })`);
    laneChecks.push(await wholeLanes('8-evidence-panel'));
    await shot('8-evidence-panel');
    // A person who may only read, on a Slice that waits for review: all of it to read, no Accept, no Reject, and nothing else
    // that changes something (Tynn #1816). CONTROL: the same Slice had them a moment before.
    const CHANGES = ['verb', 'pull-next', 'new', 'new-release', 'slice-edit', 'slice-move', 'slice-delete', 'accept', 'reject', 'task-new', 'task-edit', 'task-verb', 'assign'].map((k) => `[data-tynn-${k}]`);
    const changers = () => ev((list) => list.filter((q) => document.querySelector(q) !== null), CHANGES);
    const offeredBefore = await changers();
    tynn.onlyReads = true;
    await readAgain('s-45');
    const waitingReads = await waitFor('Read only', `Boolean(document.querySelector('[data-tynn-read-only]')) && Boolean(document.querySelector('[data-tynn-detail="s-45"] [data-tynn-check]'))`, 15_000);
    const offeredAfter = await changers();
    const waitingUnseen = await partSeen('8c-read-only-waiting-slice', '[data-tynn-detail="s-45"] [data-tynn-review]');
    check(Boolean(waitingReads) && ['accept', 'reject', 'assign'].every((k) => offeredBefore.includes(`[data-tynn-${k}]`)) && offeredAfter.length === 0 && waitingUnseen.length === 0,
        'C3b-a-person-who-may-only-read-gets-no-accept-and-no-reject', JSON.stringify({ before: offeredBefore, after: offeredAfter, unseen: waitingUnseen }));
    tynn.onlyReads = false;
    await readAgain('s-45');
    await waitFor('Accept again', `!document.querySelector('[data-tynn-read-only]') && document.querySelector('[data-tynn-detail="s-45"] [data-tynn-accept]')?.disabled === false`, 15_000);
    await press('[data-tynn-detail="s-45"] [data-tynn-accept]');
    const accepted = await waitFor('#45 accepted', `document.querySelector('[data-tynn-card="s-45"]')?.getAttribute('data-tynn-card-state') === 'accepted'`, 15_000);
    const acceptSent = tynn.s45.sent.accept;
    check(Boolean(accepted) && acceptSent?.expected_revision === 3, 'C4-accept-from-the-evidence-panel-at-the-revision-read', `sent ${JSON.stringify(acceptSent ?? null)}; state ${await cardState('s-45')}`);
    await waitFor('the done Flash to go', `!(document.body.innerText ?? '').includes('Slice accepted')`, 8_000);
    await shot('8b-accepted');

    await closeSlice();
    const ranWip = await runCard('s-46');
    // Read where it was pressed: on card #46, Tynn's words and the rule, and VISIBLY so: its text is on screen (in the lanes'
    // view, and the topmost thing at its own middle), not merely in the DOM.
    const wip = await waitFor('the WIP refusal on #46', `Boolean(document.querySelector('[data-tynn-card="s-46"] [data-tynn-card-refused]'))`, 15_000);
    const wipSeen = await ev(`(() => {
        const el = document.querySelector('[data-tynn-card="s-46"] [data-tynn-card-refused]');
        const lanes = document.querySelector('[data-tynn-lanes]');
        if (!el || !lanes) return { text: '', rule: '', visible: false };
        const r = el.getBoundingClientRect(); const L = lanes.getBoundingClientRect();
        const inside = r.width > 0 && r.height > 0 && r.left >= L.left - 1 && r.right <= L.right + 1 && r.top >= 0 && r.bottom <= window.innerHeight;
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { text: el.innerText, rule: el.querySelector('[data-tynn-card-refused-rule]')?.innerText ?? '', visible: inside && Boolean(hit && el.contains(hit)), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    })()`);
    check(Boolean(wip) && wipSeen.visible && /WIP limit \(1 of 1\)/.test(wipSeen.text) && wipSeen.rule.includes('repo · wip.limit'),
        'C5-a-wip-refusal-is-read-on-the-card-pressed-words-and-rule-on-screen', `run control: ${ranWip}; ${JSON.stringify({ ...wipSeen, text: String(wipSeen.text).replace(/\s+/g, ' ') })}`);
    laneChecks.push(await wholeLanes('9-wip-refusal'));
    await shot('9-wip-refusal');

    await press('[data-tynn-new-release]');
    await waitFor('the release form', `Boolean(document.querySelector('[data-tynn-release-form="new"]'))`, 10_000);
    await fill('[data-tynn-release-form="new"] input[aria-label="Title"]', '2.6.0');
    await fill('[data-tynn-release-form="new"] textarea[aria-label="Why"]', 'Keyboard-first: every action has a shortcut.');
    await shot('10-release-form');
    await send('[data-tynn-release-form="new"]');
    const made = await waitFor('the release made', `!document.querySelector('[data-tynn-release-form]')`, 15_000);
    check(Boolean(made) && tynn.releaseSent?.title === '2.6.0' && tynn.releaseSent?.why?.startsWith('Keyboard-first') && tynn.releaseSent?.release_kind === 'roadmap', 'C6-new-release-creates-it', `sent ${JSON.stringify(tynn.releaseSent ?? null)}`);

    await openSlice('s-45');
    await press('[data-tynn-detail="s-45"] [data-tynn-task-new]');
    await waitFor('the task form', `Boolean(document.querySelector('[data-tynn-detail="s-45"] [data-tynn-task-form]'))`, 10_000);
    await fill('[data-tynn-task-form] input[aria-label="Title"]', 'Print the sheet');
    await fill('[data-tynn-task-form] textarea[aria-label="Description"]', 'The sheet prints on one page.');
    await send('[data-tynn-task-form]');
    const added = await waitFor('the new task', `(document.querySelector('[data-tynn-detail="s-45"]')?.innerText ?? '').includes('Print the sheet')`, 15_000);
    check(Boolean(added) && tynn.taskSent?.slice_id === 's-45' && tynn.taskSent?.title === 'Print the sheet', 'C7-add-task-creates-it-on-the-slice', `sent ${JSON.stringify(tynn.taskSent ?? null)}`);
    await ev(`document.querySelector('[data-tynn-detail="s-45"] [data-tynn-task-new]')?.scrollIntoView({ block: 'center' })`);
    await waitFor('the done Flash to go', `!(document.body.innerText ?? '').includes('Task added')`, 8_000);
    await shot('11-task-added');

    // delete-proposed: #48 has history, so Tynn refuses and says to cancel; #47 is fresh and goes.
    const openProposed = async (id) => {
        if (await ev(`Boolean(document.querySelector('[data-tynn-detail]'))`)) await closeSlice();
        if (!(await ev((cid) => [...document.querySelectorAll('[data-tynn-open]')].some((c) => c.getAttribute('data-tynn-open') === cid), id))) await press('[data-tynn-proposed-toggle]');
        await waitFor(`the proposed card ${id}`, [(cid) => [...document.querySelectorAll('[data-tynn-open]')].some((c) => c.getAttribute('data-tynn-open') === cid), id], 10_000);
        await press(`[data-tynn-open="${id}"]`);
        return await waitFor(`the panel of ${id}`, [(cid) => [...document.querySelectorAll('[data-tynn-detail]')].some((d) => d.getAttribute('data-tynn-detail') === cid && Boolean(d.querySelector('[data-tynn-slice-delete]'))), id], 15_000);
    };
    const refusedOpen = await openProposed('s-48');
    await press('[data-tynn-detail="s-48"] [data-tynn-slice-delete]');
    await press('[data-tynn-delete-confirm] [data-tynn-delete-yes]');
    const delRefused = await waitFor('the delete refusal', `Boolean(document.querySelector('[data-tynn-detail="s-48"] [data-tynn-refusal]'))`, 15_000);
    const delRefusal = await ev(`document.querySelector('[data-tynn-detail="s-48"] [data-tynn-refusal]')?.innerText ?? ''`);
    // The coordinator's ruling: the confirm closes on a refusal and Delete is not offered again; Edit and Move stay.
    const afterRefusal = await ev(`(() => { const p = document.querySelector('[data-tynn-detail="s-48"]'); return { confirm: Boolean(p?.querySelector('[data-tynn-delete-confirm]')), del: Boolean(p?.querySelector('[data-tynn-slice-delete]')), edit: Boolean(p?.querySelector('[data-tynn-slice-edit]')), move: Boolean(p?.querySelector('[data-tynn-slice-move]')) }; })()`);
    check(Boolean(refusedOpen) && Boolean(delRefused) && /cancel it instead/.test(delRefusal) && delRefusal.includes('slice.delete') && !tynn.deleted.includes('s-48')
        && !afterRefusal.confirm && !afterRefusal.del && afterRefusal.edit && afterRefusal.move,
        'C8-deleting-a-slice-with-history-is-refused-naming-cancel-the-confirm-closes', `${String(delRefusal).replace(/\s+/g, ' ')} ${JSON.stringify(afterRefusal)}`);
    laneChecks.push(await wholeLanes('12-delete-refused'));
    await shot('12-delete-refused');
    check(laneChecks.length === 3 && laneChecks.every((c) => c.ok), 'C11-the-open-slice-covers-the-board-and-no-lane-is-cut-without-one', JSON.stringify(laneChecks));
    const freshOpen = await openProposed('s-47');
    await press('[data-tynn-detail="s-47"] [data-tynn-slice-delete]');
    const asks = await waitFor('the delete confirm', `/Archive[^]*can be restored[^]*with history can't be deleted; cancel it instead/i.test(document.querySelector('[data-tynn-detail="s-47"] [data-tynn-delete-confirm]')?.innerText ?? '')`, 10_000);
    const confirmUnseen = await partSeen('12b-delete-confirm', '[data-tynn-detail="s-47"] [data-tynn-delete-confirm]', ['[data-tynn-delete-confirm] [data-tynn-delete-yes]', '[data-tynn-delete-confirm] [data-tynn-cancel]']);
    check(confirmUnseen.length === 0, 'C9b-the-delete-question-is-in-sight-wide-and-narrow', confirmUnseen.join('; '));
    await press('[data-tynn-detail="s-47"] [data-tynn-delete-confirm] [data-tynn-delete-yes]');
    const deletedGone = await waitFor('#47 gone', `!document.querySelector('[data-tynn-detail="s-47"]') && !document.querySelector('[data-tynn-open="s-47"]') && !document.querySelector('[data-tynn-detail-refused]')`, 15_000);
    const deletes = tynn.log.filter((e) => e.method === 'DELETE').map((e) => `${e.path.split('/').pop()}=${e.status}`);
    check(Boolean(freshOpen) && Boolean(asks) && Boolean(deletedGone) && tynn.deleted.includes('s-47'), 'C9-a-fresh-proposed-slice-is-deleted-after-one-confirm-and-leaves-the-board', `DELETEs: ${deletes.join(', ')}`);
    // The Proposed lane in view (the board scrolls sideways): #47 is no longer in it, #48 still is.
    if (!(await ev(`Boolean(document.querySelector('[data-tynn-open="s-48"]'))`))) await press('[data-tynn-proposed-toggle]');
    await ev(`document.querySelector('[data-tynn-column="proposed"]')?.scrollIntoView({ block: 'start', inline: 'start' })`);
    const lane = await ev(`[...document.querySelectorAll('[data-tynn-column="proposed"] [data-tynn-open]')].map((e) => e.getAttribute('data-tynn-open')).join(',')`);
    check(lane === 's-48', 'C10-the-proposed-lane-has-48-and-not-47-after-the-delete', `proposed: ${lane}`);
    await shot('12c-deleted');

    // A person who may only read, on the whole project's board: the Slice is there to read, and nothing on the board or in
    // the Slice changes anything (Tynn #1816). CONTROL: a moment before, the same Slice had its buttons.
    await press('[data-tynn-open="s-45"]');
    await waitFor('the Slice to read', `Boolean(document.querySelector('[data-tynn-detail="s-45"]'))`, 15_000);
    const before = (await changers()).length;
    tynn.onlyReads = true;
    await readAgain('s-45');
    const onlyReads = await waitFor('Read only', `Boolean(document.querySelector('[data-tynn-read-only]')) && Boolean(document.querySelector('[data-tynn-detail="s-45"]'))`, 15_000);
    const after = (await changers()).length;
    check(before > 0 && Boolean(onlyReads) && after === 0, 'C12-a-person-who-may-only-read-sees-nothing-that-changes-something', `before ${before}, after ${after}`);
    await shot('12d-read-only-slice');
    tynn.onlyReads = false;
    await closeSlice();
    await press('[data-tynn-refresh]');
    await waitFor('the board to change again', `!document.querySelector('[data-tynn-read-only]')`, 15_000);

    // ── R. A REPOSITORY'S FORM OFFERS ONLY WHAT DOES SOMETHING (Tynn #1366) ──
    const mouse = async (selector) => {
        const at = await waitFor(selector, [(sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            el.scrollIntoView({ block: 'center', inline: 'nearest' });
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector], 15_000);
        if (!at) return false;
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        return true;
    };
    const formSeen = () => ev(() => {
        const form = document.querySelector('[data-features-form="repository"]');
        if (!form) return null;
        const save = form.querySelector('[data-tynn-submit]').getBoundingClientRect();
        return {
            fields: [...new Set([...form.querySelectorAll('[data-features-field]')].map((el) => el.getAttribute('data-features-field')))],
            words: (form.innerText ?? '').replace(/[ \n]+/g, ' '), sideways: form.scrollWidth - form.clientWidth,
            saveInView: save.width > 0 && save.left >= 0 && save.right <= innerWidth && save.top >= 0 && save.bottom <= innerHeight,
        };
    });
    const tableSeen = () => ev(() => {
        const page = document.querySelector('[data-tynn-page="features"]');
        const last = [...document.querySelectorAll('[data-repository] [data-features-edit]')].map((el) => el.getBoundingClientRect());
        return { heads: [...page.querySelectorAll('thead th')].map((el) => el.textContent.trim()).filter(Boolean), rows: page.querySelectorAll('[data-repository]').length, sideways: page.scrollWidth - page.clientWidth, editInView: last.length > 0 && last.every((r) => r.width > 0 && r.left >= page.getBoundingClientRect().left && r.right <= page.getBoundingClientRect().right) };
    });
    const paint = async (to) => { await ev((name) => { document.documentElement.classList.toggle('dark', name === 'dark'); document.documentElement.setAttribute('data-theme', name); return true; }, to); await sleep(300); };
    const OFFERED = 'url,kind,versioning_pattern,default_branch', FOUR = /Provider|CODEOWNERS|CI config|gitlab|old-ci/;
    await section('features');
    check(await mouse('[data-features-tab="repos"]'), 'R0-the-repositories-tab-opens');
    await waitFor('the repositories', `Boolean(document.querySelector('[data-repository="repo-f1"]'))`, 15_000);
    for (const [size, width, height] of [['wide', WIDTH, HEIGHT], ['small', 960, 768]]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(1_200);
        const table = await tableSeen();
        check(table.rows === 2 && table.heads.join(',') === 'Repository,Kind,Branch,Release cycle' && table.sideways <= 0 && table.editInView, `R1-${size}-the-table-has-no-provider-column`, table);
        for (const to of ['light', 'dark']) { await paint(to); await shot(`20-${size}-repositories-${to}`); }
        await mouse('[data-features-edit="repo-f1"]');
        await waitFor('the form', `Boolean(document.querySelector('[data-features-form="repository"]'))`, 10_000);
        await sleep(500);
        const seen = await formSeen();
        check(seen !== null && seen.fields.join(',') === OFFERED && !FOUR.test(seen.words) && seen.sideways <= 0 && seen.saveInView, `R2-${size}-the-form-offers-url-kind-release-cycle-and-branch`, seen);
        for (const to of ['light', 'dark']) { await paint(to); await shot(`21-${size}-form-${to}`); }
        if (size === 'wide') {
            const mark = tynn.seq;
            await mouse('[data-features-form="repository"] input[data-features-field="default_branch"], [data-features-form="repository"] [data-features-field="default_branch"] input');
            await cdp.send('Input.insertText', { text: '-next' });
            await mouse('[data-features-form="repository"] [data-tynn-submit]');
            await waitFor('the form to close', `!document.querySelector('[data-features-form="repository"]')`, 10_000);
            for (let i = 0; i < 40 && !tynn.log.some((e) => e.seq > mark && e.method === 'PATCH'); i++) await sleep(250);
            const saved = tynn.log.find((e) => e.seq > mark && e.method === 'PATCH');
            check(Boolean(saved) && Object.keys(saved.body).sort().join(',') === 'default_branch,kind,url,versioning_pattern', 'R3-saving-sends-only-what-the-form-shows', saved?.body ?? 'nothing was sent');
            const kept = ['scm_provider', 'repo_mode', 'ci_provider', 'ci_config_path', 'codeowners_path'].filter((k) => tynn.repository[k] !== OLD_REPOSITORY[k]);
            check(Boolean(saved) && kept.length === 0 && tynn.repository.default_branch.includes('-next'), 'R4-what-was-stored-stays-and-the-branch-is-saved', { changed: kept, branch: tynn.repository.default_branch });
        } else {
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await sleep(400);
        }
    }
    await mouse('[data-features-add="container"]');
    await sleep(700);
    const container = await formSeen();
    check(container !== null && container.fields.join(',') === 'url,kind,default_branch', 'R5-the-container-form-too', container);
    await shot('22-small-container-form');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });

    const v1 = tynn.log.filter((e) => e.path.startsWith('/api/v1/'));
    const undated = v1.filter((e) => e.version !== API_DATE);
    check(v1.length > 0 && undated.length === 0, 'A13-every-api-v1-request-carried-tynn-version-2026-12-31', `${v1.length} /api/v1 request(s), ${undated.length} without the date${undated.length ? `: ${undated.slice(0, 5).map((e) => `${e.method} ${e.path} (${e.version})`).join('; ')}` : ''}`);
    const metaA = tynn.log.filter((e) => e.path === '/api/meta');
    check(metaA.length > 0 && metaA.every((e) => !e.auth), 'A14-api-meta-was-read-with-no-credential', `${metaA.length} read(s); with a credential: ${metaA.filter((e) => e.auth).length}`);
    const pages = [...new Set(v1.filter((e) => PAGE_CALL.test(e.path)).map((e) => `${e.method} ${e.path}${e.query} -> ${e.status}`))];
    const unknown = [...new Set(v1.filter((e) => e.status === 404).map((e) => `${e.method} ${e.path}`))];
    say(`A: the page calls Tynn answered: ${pages.join(' ; ')}`);
    say(`A: calls the fake does not serve (404): ${unknown.join(' ; ') || 'none'}`);
    proof.seen.A = { pages, unknown, nav, rules };

    // ── B. A NEWER TYNN ──
    say('B: the app and its host end; Tynn now serves only 2027-03-01');
    check(await endApp(), 'B0-the-app-and-its-host-ended');
    tynn.mode = 'newer';
    const mark = tynn.seq;
    const signedInB = await launch('b');
    check(signedInB === USER.name, 'B1-signed-in-again', String(signedInB));
    const openedB = await openTynnTab();
    if (openedB.tab) await section('home');
    const words = await waitFor('"This Genie needs a matching Tynn"', `(document.querySelector('[data-tynn-tab]')?.innerText ?? '').includes('This Genie needs a matching Tynn')`, 45_000);
    const shownB = await tabText();
    check(Boolean(words), 'B2-the-tab-says-this-genie-needs-a-matching-tynn', shownB.slice(0, 220));
    // THE NOTICE (the coordinator's review of 6-mismatch.png): icon, title, the reason without a min_genie this Genie
    // already meets, and Genie's own update button.
    const notice = JSON.parse(await ev(`JSON.stringify((() => {
        const n = document.querySelector('[data-tynn-mismatch]');
        const b = n?.querySelector('button[data-tynn-update]');
        return { kind: n?.getAttribute('data-tynn-mismatch') ?? null, icon: Boolean(n?.querySelector('[data-tynn-mismatch-icon] svg')),
            title: (n?.querySelector('h2')?.innerText ?? '').trim(), reason: (n?.querySelector('[data-tynn-mismatch-reason]')?.innerText ?? '').trim(),
            button: b ? { label: (b.innerText ?? '').trim(), phase: b.getAttribute('data-update-phase'), disabled: b.disabled === true } : null };
    })())`) ?? '{}');
    check(notice.kind === 'update-genie' && notice.icon && notice.title === 'Update Genie to use this Tynn', 'B5-the-mismatch-is-a-notice-with-an-icon-and-a-title', JSON.stringify({ kind: notice.kind, icon: notice.icon, title: notice.title }));
    check(/newer than this Genie/.test(notice.reason ?? '') && !/beta\.66/.test(notice.reason ?? ''), 'B6-the-reason-says-tynn-is-newer-and-does-not-quote-a-min-genie-this-genie-meets', notice.reason);
    check(Boolean(notice.button) && notice.button.disabled === false, 'B7-the-notice-offers-genies-own-update', JSON.stringify(notice.button));
    await shot('6-mismatch');
    if (notice.button && !notice.button.disabled) {
        await ev(`(() => { document.querySelector('[data-tynn-mismatch] button[data-tynn-update]')?.click(); return true; })()`);
        const moved = await waitFor('the update button to show its step', [(phase) => { const b = document.querySelector('[data-tynn-mismatch] button[data-tynn-update]'); return Boolean(b && b.getAttribute('data-update-phase') !== phase) || Boolean(document.querySelector('[data-tynn-update-note]')); }, notice.button.phase], 20_000);
        const after = await ev(`JSON.stringify({ phase: document.querySelector('[data-tynn-update]')?.getAttribute('data-update-phase') ?? null, label: (document.querySelector('[data-tynn-update]')?.innerText ?? '').trim(), note: (document.querySelector('[data-tynn-update-note]')?.innerText ?? '').trim() })`);
        check(Boolean(moved), 'B8-the-update-button-shows-what-it-is-doing', `before ${notice.button.phase}; after ${after}`);
        await shot('7-mismatch-after-update-check');
    }
    const afterB = tynn.log.filter((e) => e.seq > mark);
    const firstMeta = afterB.find((e) => e.path === '/api/meta');
    const pageCallsAfter = firstMeta ? afterB.filter((e) => e.seq > firstMeta.seq && PAGE_CALL.test(e.path)) : [];
    const v1After = firstMeta ? [...new Set(afterB.filter((e) => e.seq > firstMeta.seq && e.path.startsWith('/api/v1/')).map((e) => `${e.method} ${e.path}`))] : [];
    check(Boolean(firstMeta), 'B3-api-meta-was-read', firstMeta ? `meta at request ${firstMeta.seq - mark} of ${afterB.length} since the restart` : 'never read');
    check(Boolean(firstMeta) && pageCallsAfter.length === 0, 'B4-no-project-page-call-after-meta', `page calls after meta: ${pageCallsAfter.length}${pageCallsAfter.length ? ` (${pageCallsAfter.slice(0, 4).map((e) => e.path).join(', ')})` : ''}; any /api/v1 after meta: ${v1After.join(', ') || 'none'}`);
    proof.seen.B = { calls: afterB.map((e) => `${e.seq} ${e.method} ${e.path} ${e.status}`) };
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.message : String(error));
    try { if (cdp) await shot('99-failed'); } catch { /* no window */ }
}
await finish();
