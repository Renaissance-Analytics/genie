#!/usr/bin/env node
/**
 * THE TYNN TAB ON TYNN'S DATED API (PM GC-1, Tynn #1099), in the real app on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   dbus-run-session -- bash scripts/with-test-keyring.sh node scripts/tynn-tab-cdp.mjs [out-dir]
 *
 * It starts the app itself, on a home of its own: a signed-in Tynn pairing (in the throwaway keyring), one workspace whose
 * project.json links it to a Tynn project, and Tynn as a small fake that behaves like Tynn's release/pm-cutover, over real
 * TLS. Nothing reaches the network: the host reaches tynn.ai through HTTPS_PROXY (a local CONNECT proxy that sends tynn.ai
 * to the fake) and trusts the fake's CA through SSL_CERT_FILE (agent-never-minted-cdp.mjs does the same). All names and
 * keys are test words.
 *
 * The fake: any /api/v1 request without `Tynn-Version: 2026-12-01` is answered 426 {code: 'update_genie'}; GET /api/meta
 * answers with no credential; /api/v1/me, the Home (dashboard and details), Releases overview, Issues and the board
 * (board.v1, ?repo=all and /repos/{id}/board) answer 0.15.0 bodies; anything else is 404 (Tynn's every refusal) and named.
 *
 * A. A MATCHING TYNN (meta serves 2026-12-01): every /api/v1 request carried the date (and the fake's 426 is live: the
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
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { createRequire } from 'node:module';
import { connect as netConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron and writes a keychain entry; it runs only on CI or a test machine'); process.exit(2); }
if (process.platform === 'win32') { console.error('refused: Linux test VMs only (the keychain is a throwaway Secret Service)'); process.exit(2); }

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'tynn-tab'));
const PORT = Number(process.env.TYNN_TAB_CDP_PORT ?? 9377);
const WIDTH = 1440;
const HEIGHT = 1100;
const API_DATE = '2026-12-01';
const NEWER_DATE = '2027-03-01';
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const USER = { id: 'vm-user-1', name: 'Test Person', email: 'person@example.invalid' };
const PROJECT = 'proj-sample-1';
const REPO = 'repo-sample-1';
const WORKSPACE = 'tynn';
const RULES_URL = 'https://tynn.ai/p/sample-project/rules';
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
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
        vision: 'A small, dependable app that keeps a team\'s exports and reports honest.',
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
function boardBody(repositoryId) {
    const col = (key, label, counted, items) => ({ key, label, count: items.length, counted, items });
    return {
        schema: 'board.v1', project_id: PROJECT, repository_id: repositoryId, cursor: 'b-1',
        columns: [
            col('ready', 'Ready', false, [card(45, 'Keyboard shortcuts sheet', 'ready', 'Ready'), card(46, 'Empty states for reports', 'ready', 'Ready')]),
            col('running', 'Running', true, [card(42, 'Paginate the activity feed', 'running', 'Running', { holder: { type: 'agent', id: 'g1', name: 'builder' }, age_hours: 20 })]),
            col('awaiting_review', 'Awaiting review', true, [card(41, 'CSV export keeps every row', 'awaiting_review', 'Awaiting review', { holder: { type: 'agent', id: 'g1', name: 'builder' }, evidence: { pr: '131', merged: false, gate: true, review: false }, pr_url: 'https://github.com/example/sample-app/pull/131' })]),
            col('blocked', 'Blocked', true, [card(38, 'Sign-in survives a restart', 'blocked', 'Blocked', { blocked_reason: 'Waiting on the keychain decision', attempts: 2 })]),
            col('accepted', 'Accepted', false, [card(39, 'Release notes page', 'accepted', 'Accepted', { accepted_at: isoIn(-0.2), evidence: { pr: '127', merged: true, gate: true, review: true } })]),
        ],
        proposed: { count: 2, items: [card(47, 'Import from spreadsheets', 'proposed', 'Proposed'), card(48, 'Per-user time zones', 'proposed', 'Proposed')] },
        claims: { mode: 'optional', policy: 'any', can_assign: true },
        repository: repositoryId === null ? null : { id: repositoryId, name: 'example/sample-app', rules_url: RULES_URL },
        wip: { count: 4, limit: null, per_agent: null, counts: ['running', 'awaiting_review', 'blocked'] },
        next: null, pull_url: null,
    };
}

const tynn = { mode: 'match', seq: 0, log: [], triaged: false };
function metaBody() {
    if (tynn.mode === 'newer') return { current: NEWER_DATE, versions: [{ date: NEWER_DATE, sunset: null }], min_genie: '2.0.0-beta.66' };
    return { current: API_DATE, versions: [{ date: API_DATE, sunset: null }], min_genie: '2.0.0-beta.66' };
}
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
        if (req.method === 'GET' && path === `${base}/issues`) return reply(200, issuesBody(url.searchParams.get('status') ?? 'open'));
        // The triage door (workspace-ux 0.15.0): Propose answers the issue as Tynn now has it, with the Slice it became; from
        // then on the queue has it under Proposed, as Tynn's does.
        if (req.method === 'POST' && path === `${base}/issues/i1/triage`) { tynn.triaged = true; return reply(200, BECAME); }
        if (req.method === 'GET' && path === `${base}/board`) return reply(200, boardBody(url.searchParams.get('repo') === 'all' ? null : null));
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
async function shot(name) {
    await sleep(900);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' }, 30_000);
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    const file = join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(r.result.data, 'base64'));
    proof.shots.push(`${name}.png`);
    say(`shot ${name}.png`);
}
const processes = () => (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** The window, everything under it, and its genie-host (detached by design): ended and checked gone. */
async function endApp() {
    cdp?.close();
    cdp = null;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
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
    const logFd = openSync(join(OUT, `electron-${tag}.log`), 'a');
    app = spawn(require('electron'), ['.', '--no-sandbox', '--password-store=basic', `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: true });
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

    // The pairing, in the throwaway keyring (dbus-run-session + with-test-keyring.sh).
    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);

    // ── A. A MATCHING TYNN ──
    say('A: launching against a Tynn that serves 2026-12-01');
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

    await section('releases');
    const rel = await waitFor('Releases', `Boolean(document.querySelector('[data-tynn-page="releases"]'))`, 30_000);
    await settled('Releases');
    const relText = await tabText();
    check(Boolean(rel) && relText.includes('Autumn polish') && relText.includes('Exports stream instead of buffering'), 'A8-releases-draws-the-overview-and-its-top-slices', relText.slice(0, 200));
    await shot('3-releases');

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
    const sentTriage = tynn.log.find((e) => e.method === 'POST' && e.path.endsWith('/issues/i1/triage'));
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

    const v1 = tynn.log.filter((e) => e.path.startsWith('/api/v1/'));
    const undated = v1.filter((e) => e.version !== API_DATE);
    check(v1.length > 0 && undated.length === 0, 'A13-every-api-v1-request-carried-tynn-version-2026-12-01', `${v1.length} /api/v1 request(s), ${undated.length} without the date${undated.length ? `: ${undated.slice(0, 5).map((e) => `${e.method} ${e.path} (${e.version})`).join('; ')}` : ''}`);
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
