#!/usr/bin/env node
/**
 * THE TYNN TAB OF ONE OF YOUR COMPUTERS, IN A WINDOW ON ANOTHER (Tynn #1832), in real Genies over the relay, on a TEST MACHINE,
 * never a desktop:
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/tynn-elsewhere-cdp.mjs <out-dir>
 *
 * The host's workspace is linked to a Tynn project; the stand-in Tynn answers the host alone, signed in as its owner.
 * 1. The host's own window has the tab (the control).
 * 2. Its owner, from another computer of theirs: the tab is in the strip, its pages are read, a Slice is run from there, and it
 *    is the host that asks Tynn.
 * 3. Set to View at the host: the same pages to read, nothing to press, and the reason; then Control again.
 * 4. Somebody else who was let in: no tab, and the address of the tab says why, with a way back that works; nothing of Tynn
 *    was asked for them; "Add a workspace" has no way in from Tynn. Its GitHub page has what GitHub has, without the feedback
 *    left in Tynn and without Refresh; Settings says that the computer is signed in to Tynn, not as whom.
 * Pictures at 1440 and 480. Prints a PASS/FAIL line per check, then `### tynn-elsewhere=PASS|FAIL`; exits non-zero on FAIL.
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { WORKSPACE, twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/tynn-elsewhere');
const PROJECT = 'proj-sample-1';
const BASE = `/api/v1/projects/${PROJECT}`;
const failures = [];
const say = (words) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${words}`);
const check = (ok, name, detail = '') => { console.log(`### tynn-elsewhere ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 600)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ago = (d) => new Date(Date.now() - d * 86_400_000).toISOString();

// ── THE PROJECT, AS TYNN ANSWERS IT ──
const REL = { id: 'rel-24', number: '2.4.0', kind: 'roadmap', colour: '#6366f1' };
const LABEL = { proposed: 'Proposed', ready: 'Ready', running: 'Running', awaiting_review: 'Awaiting review', blocked: 'Blocked', accepted: 'Accepted' };
const BUILDER = { type: 'agent', id: 'g1', name: 'builder' };
const slices = [
    [46, 'Empty states for reports', 'ready'], [47, 'Invoices can be sent again', 'ready'], [48, 'Search finds an order by its phone number', 'ready'],
    [42, 'Paginate the activity feed', 'running', { holder: BUILDER, age_hours: 20 }], [43, 'Stock is counted once a night', 'running', { holder: { type: 'agent', id: 'g3', name: 'night-shift' }, age_hours: 3 }],
    [41, 'CSV export keeps every row', 'awaiting_review', { holder: BUILDER, evidence: { pr: '131', merged: false, gate: true, review: false }, pr_url: 'https://github.com/example/sample-app/pull/131' }],
    [38, 'Sign-in survives a restart', 'blocked', { blocked_reason: 'Waiting on the keychain decision', attempts: 2 }],
    [39, 'Release notes page', 'accepted', { accepted_at: ago(0.2), evidence: { pr: '127', merged: true, gate: true, review: true } }],
    [52, 'Delivery times on the order page', 'proposed'], [53, 'A receipt by e-mail', 'proposed'],
].map(([number, title, state, over = {}]) => ({
    id: `s-${number}`, number, slug: `slice-${number}`, title, state, state_label: LABEL[state], kind: 'slice', url: `https://tynn.ai/p/sample-project/slices/${number}`, release: REL, hotfix: false, holder: null,
    age_hours: 6, attempts: 1, evidence: { pr: null, merged: false, gate: false, review: false }, blocked_reason: null, pr_url: null, accepted_at: null, updated_at: ago(0.3), ...over,
}));
const board = () => {
    const of = (key) => slices.filter((s) => s.state === key);
    return {
        schema: 'board.v1', project_id: PROJECT, repository_id: null, cursor: 'b-1',
        columns: ['ready', 'running', 'awaiting_review', 'blocked', 'accepted'].map((key) => ({ key, label: LABEL[key], count: of(key).length, counted: !['ready', 'accepted'].includes(key), items: of(key) })),
        proposed: { count: of('proposed').length, items: of('proposed') }, claims: { mode: 'off', policy: 'any', can_assign: true }, repository: null,
        wip: { count: 4, limit: null, per_agent: null, counts: ['running', 'awaiting_review', 'blocked'] }, next: null, pull_url: null, can_act: true,
    };
};
const slice = (s) => ({
    schema: 'slice.v1',
    slice: {
        id: s.id, number: s.number, state: s.state, state_label: s.state_label, kind: 'slice', spike_group: null, revision: 3, merged_commit: null, merged_at: null, accepted_at: null,
        transitions: [{ id: 'tr-1', from: 'proposed', to: 'ready', verb: 'ready', actor: { type: 'user', id: 'u1', name: 'Studio Person' }, via: 'web', reason: null, at: ago(2) }],
        runs: [], receipts: { handoffs: [], corrections: [], urls: { correction: 'https://tynn.ai/c' } }, evidence: [],
        acceptance: { open: false, checklist: [], can_review: false, review_problem: null, urls: { accept: 'https://tynn.ai/a', reject: 'https://tynn.ai/r' } },
        source_issue: null, refusal: null, slug: s.slug, title: s.title, description: 'A report with no rows says so, and offers the filter that emptied it.', negative_case: null,
        acceptance_criteria: ['A report with no rows says which filter emptied it', 'The button clears that filter'], release_id: 'rel-24', order: 1, claimed_by: null, can_act: true,
        tasks: [{ id: 't-1', task_number: 101, title: 'Words for each report', status: 'done', order: 1 }, { id: 't-2', task_number: 102, title: 'The button that clears the filter', status: 'ready', order: 2 }],
        updated_at: ago(0.1),
    },
});
const issue = (n, title, type, over = {}) => ({
    id: `i${n}`, issue_number: n, title, description: 'Seen on the order page since the last release.', status: 'open', type, priority: 'normal', source: 'issue', context_url: null, from: 'Ada', release_number: null,
    feature_ids: [], solutions: [], actions: ['propose', 'spike', 'correction', 'discard', 'resolve'], links: [], slices: [], spike_group: null, github: null, created_at: ago(1), ...over,
});
const ISSUES = {
    project_id: PROJECT, cursor: 'c-1', filters: { status: 'open', source: null, q: null }, statuses: ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved'],
    issues: [issue(31, 'Dark mode for the whole app', 'enhancement', { source: 'feedback' }), issue(30, 'CSV export drops the last row', 'fix', { priority: 'high' }), issue(29, 'Say which header carries the date', 'docs')],
    features: [{ id: 'f1', title: 'Exports' }], triage_releases: [{ id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active' }], can_triage: true,
};
const DAYS = Array.from({ length: 30 }, (_, i) => ago(29 - i).slice(0, 10));
const HOME = {
    project_id: PROJECT, section: 'dashboard', details: null,
    dashboard: {
        range: 30, metrics: { velocity: 3, tasks_done: 42, corrections: 2, slices_accepted: 9, agent_contribution: 64, velocity_avg: 1.4, velocity_trend: 'up', velocity_change_percent: 12, slices: 10 },
        taskBreakdown: { done: 42, in_progress: 6, ready: 11, backlog: 9, blocked: 2 }, sliceStates: { proposed: 2, ready: 3, running: 2, awaiting_review: 1, blocked: 1, accepted: 1, rejected: 0, failed: 0, cancelled: 0 },
        sparkline: [2, 4, 3, 6, 5, 7, 4, 8, 6, 9, 7, 5, 8, 10],
        charts: { velocity: { labels: DAYS, series: [{ label: 'Tasks done', data: DAYS.map((_, i) => (i * 7) % 5) }] }, agentActivity: { labels: DAYS, series: [{ label: 'Agents', data: DAYS.map((_, i) => (i * 3) % 7) }] } },
        availableReleases: [{ id: 'rel-24', number: '2.4.0', title: 'Winter release', status: 'active' }], release: null, releaseComparison: [],
        recentActivity: [{ id: 'a1', actor: 'builder', actor_type: 'agent', action: 'submitted Slice #41 for review', subject_label: 'CSV export keeps every row', when: '2 hours ago' }],
        attention: [{ id: 's-41', slug: 'slice-41', number: '41', title: 'CSV export keeps every row', state: 'awaiting_review', state_label: 'Awaiting review', open_tasks: 0, updated_at: ago(0.2) }],
    },
};
/** What Tynn watches of GitHub for the project, with one piece of feedback that was left in Tynn itself. */
const WATCHED = {
    workspaceId: PROJECT, projectId: PROJECT, counts: { feedback: 1 }, tracking: {},
    items: [{ key: 'issue:12', kind: 'issue', number: 12, owner: 'example', repo: 'sample-app', title: 'The export loses a row', url: 'https://github.com/example/sample-app/issues/12', updatedAt: ago(1), createdAt: ago(2), author: 'ada', severity: null }],
    feedbackItems: [{ key: 'feedback:31', number: 31, title: 'Dark mode for the whole app', url: 'https://tynn.ai/p/sample-project/issues/31', updatedAt: ago(1), createdAt: ago(1), author: null, severity: null }],
};
const REPOS = { entitled: true, repositories: [{ slug: 'example/sample-app', owner: 'example', repo: 'sample-app', enabled: true, include_upstream: false, is_fork: false, upstream_slug: null }] };
let refreshed = 0;
const asked = [];
const ONE = new RegExp(`^${BASE}/slices/(s-[0-9]+)(/run)?$`);
function tynn(method, path, _body, side) {
    if (side === 'host' && method === 'GET' && path === '/api/v1/user/issue-watch') return [200, { workspaces: [WATCHED] }];
    if (side === 'host' && method === 'GET' && path === `/api/v1/user/issue-watch/${PROJECT}/repositories`) return [200, REPOS];
    if (method === 'POST' && path === '/api/v1/user/issue-watch/refresh') { refreshed += 1; return side === 'host' ? [200, { refreshed: true, reason: 'ok', workspace: WATCHED }] : null; }
    if (!path.startsWith(BASE)) return null;
    asked.push({ method, path: path.slice(BASE.length), side });
    if (side !== 'host') return null;
    if (method === 'GET' && path === `${BASE}/home`) return [200, HOME];
    if (method === 'GET' && path === `${BASE}/issues`) return [200, ISSUES];
    if (method === 'GET' && path === `${BASE}/board`) return [200, board()];
    const at = ONE.exec(path), one = at ? slices.find((s) => s.id === at[1]) : null;
    if (one && method === 'GET' && !at[2]) return [200, slice(one)];
    if (one && method === 'POST' && at[2] && one.state === 'ready') { Object.assign(one, { state: 'running', state_label: LABEL.running }); return [200, slice(one)]; }
    return null;
}
/** What the tab asked of the project since then; the host asks for other things of it by itself. */
const since = (n) => asked.slice(n).filter((a) => /^[/](home|issues|board|slices|features|rules|spike-groups|releases)(?:[/]|$)/.test(a.path)).map((a) => `${a.side} ${a.method} ${a.path}`);

const g = await twoGenies({
    out: OUT, say, tynn, grant: { cap: 'control', scope: ['host:all'] },
    // The owner, from another computer of theirs: Tynn says so of the account that is signed in on the host.
    second: { grant: { cap: 'control', scope: ['host:all'], src: 'owner', sub: 'user-host', name: 'Studio Person', src_ws: 'ws_sample_second' } },
    host: {
        agents: ['atlas', 'juno', 'wren'].map((name, n) => ({ id: `agent_${String(n + 1).repeat(32)}`, name })),
        seed: ({ workspace }) => writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'sample-project', repos: [{ name: 'sample-project', slug: 'host', path: '.' }], tynn: { projectId: PROJECT } }, null, 2)}\n`),
    },
});
let ended = false, remote = null;
async function over() {
    if (ended) return;
    ended = true;
    if (failures.length > 0) { console.log('--- the end of the host log'); for (const line of g.host.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    check(await g.end().catch((e) => { console.log(e.message); return false; }), 'z-everything-started-is-ended');
    console.log(`### tynn-elsewhere=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-14-min-cap'); void over(); }, 14 * 60_000).unref();

const TAB = '[data-workspace-tab="tynn"]', BODY = '[data-workspace-body="tynn"]', MISSING = '[data-view-missing="tynn"]';
const PLACE = `genie://workspace/${WORKSPACE}`;
/** Everything in the tab that changes something in Tynn, or opens a form that does. */
const CHANGES = ['verb', 'pull-next', 'new', 'new-release', 'release-edit', 'slice-edit', 'slice-move', 'slice-delete', 'accept', 'reject', 'task-new', 'task-edit', 'task-verb', 'assign'].map((n) => `[data-tynn-${n}]`)
    .concat('[data-issues-new]', '[data-issue-triage-row]', '[data-issue-action]', '[data-home-edit]', '[data-spike-decide-open]');
const offered = (page) => page.evaluate((list) => list.filter((s) => [...document.querySelectorAll(s)].some((e) => e.getClientRects().length > 0)), CHANGES);
const go = async (page, route) => { await page.evaluate((r) => { window.location.hash = r; return true; }, route); await sleep(1_500); await closeWhatsNew((e) => page.evaluate(e), { log: say }); };
const section = async (page, id, drawn) => await click(page, `[data-tynn-section="${id}"]`) && await has(page, drawn, 30_000) === true;
/** At both widths. Answers how far the page sticks out of the window at 480. */
async function pictures(page, name) {
    await page.shot(join(OUT, `${name}-1440.png`));
    await page.size(480, 900);
    await page.shot(join(OUT, `${name}-480.png`));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.size(1440, 900);
    await sleep(500);
    return wide;
}
async function windowOf(side, isAsked) {
    const page = await g.dial(side);
    if (isAsked) {
        await uncover(g.host);
        await closeWhatsNew((e) => g.host.page.evaluate(e), { log: say });
        if (!(await g.allow())) throw new Error(`${side.name}: the host was never asked to let them in`);
    }
    await uncover(side, page);
    await closeWhatsNew((e) => page.evaluate(e), { log: say });
    const link = await until(() => page.evaluate(() => { const at = window.genieTestRemote?.state(); return at?.connected ? { isOwner: at.isOwner, workspaceId: at.workspaceId } : null; }), 60_000);
    return { page, link };
}
/** Chosen at the host, for the one window that is connected. */
async function setTo(page, mode) {
    await uncover(g.host);
    await g.host.page.evaluate((words) => { for (const r of document.querySelectorAll('[data-connected-mode] [role="radio"]')) r.toggleAttribute('data-row-press', r.textContent.trim() === words); return true; }, mode);
    const pressed = await click(g.host.page, '[data-row-press]');
    const took = await until(() => page.evaluate((view) => (window.genieTestRemote.state()?.viewOnly === true) === view, mode === 'View'), 20_000) === true;
    await uncover(g.second, page);
    return pressed && took;
}
const GITHUB = '[data-workspace-body="github"]', OWNERS = 'Only the owner of this computer can change this.';
/** The workspace's GitHub page with its repositories opened, and its words. */
async function github(page) {
    await go(page, `${PLACE}?view=github`);
    await has(page, `${GITHUB} [data-issue-watch-repo="example/sample-app"]`, 60_000);
    if (!(await page.evaluate((s) => document.querySelector(s)?.open === true, `${GITHUB} [data-issue-watch-watched]`))) await click(page, `${GITHUB} [data-issue-watch-watched] summary`);
    await has(page, `${GITHUB} [data-watched-repo="example/sample-app"]`, 20_000);
    return await text(page, GITHUB) ?? '';
}
const PAGES = [['home', '[data-tynn-page="home"]'], ['issues', '[data-tynn-issues]'], ['board', '[data-tynn-board]']];

try {
    const own = await g.host.start();
    await go(own, `${PLACE}?view=tynn`);
    check(await has(own, `${BODY} [data-tynn-tab]`, 60_000) && await section(own, 'board', '[data-tynn-card="s-46"]') && (await offered(own)).length > 0, '1-CONTROL-the-computers-own-window-has-the-tab', JSON.stringify(since(0).slice(0, 6)));

    const ownGithub = await github(own);
    check(ownGithub.includes('The export loses a row') && ownGithub.includes('Tynn feedback') && ownGithub.includes('Dark mode for the whole app') && !ownGithub.includes(OWNERS), '1-CONTROL-its-GitHub-page-has-the-feedback-too', ownGithub);
    check(await click(own, `${GITHUB} [data-issue-watch-refresh]`) && await until(() => refreshed === 1 || null, 20_000) === true, '1-CONTROL-and-Refresh-asks-Tynn', String(refreshed));
    await go(own, 'genie://settings/tynn');
    const ownSignIn = await has(own, '[data-tynn-sign-in]', 30_000) ? await text(own, '[data-tynn-sign-in]') ?? '' : '';
    check(ownSignIn.includes('Studio Person') && ownSignIn.includes('studio@example.invalid'), '1-CONTROL-its-Settings-say-who-is-signed-in', ownSignIn);

    // 2. The owner, from another computer of theirs.
    await g.second.start();
    let link;
    ({ page: remote, link } = await windowOf(g.second, false));
    check(link?.isOwner === true, '2-CONTROL-it-is-the-owner', JSON.stringify(link));
    await go(remote, PLACE);
    check(await has(remote, TAB, 60_000) && await click(remote, TAB) && await has(remote, `${BODY} [data-tynn-tab]`, 30_000), '2-the-tab-is-in-the-strip-and-opens');
    let wide = 0;
    for (const [id, drawn] of PAGES) {
        const at = asked.length;
        // Another page first, so this one is read again whichever was open.
        await section(remote, id === 'home' ? 'issues' : 'home', id === 'home' ? '[data-tynn-issues]' : '[data-tynn-page="home"]');
        check(await section(remote, id, drawn) && await until(() => since(at).some((a) => a === `host GET /${id}`) || null, 20_000) === true, `2-${id}-is-read-through-the-host`, JSON.stringify(since(at)));
        await sleep(1_000);
        wide = Math.max(wide, await pictures(remote, `owner-${id}`));
    }
    check(await click(remote, '[data-tynn-open="s-46"]') && await has(remote, '[data-tynn-detail="s-46"]', 20_000) && /The button that clears the filter/.test(await text(remote, '[data-tynn-detail="s-46"]') ?? ''), '2-a-Slice-opens', await text(remote, '[data-tynn-detail="s-46"]'));
    wide = Math.max(wide, await pictures(remote, 'owner-slice'));
    check(wide <= 0, '2-nothing-sticks-out-at-480', `${wide}px`);
    // A Slice has a page of its own, over the board: its Back button leads to the cards.
    check(await click(remote, '[data-tynn-detail-close]') && await gone(remote, '[data-tynn-detail]'), '2-Back-leads-to-the-board');
    const before = asked.length;
    check(await click(remote, '[data-tynn-card="s-47"] [data-tynn-verb]') && await has(remote, '[data-tynn-card="s-47"][data-tynn-card-state="running"]', 30_000), '2-a-Slice-is-run-from-there', JSON.stringify(since(before)));
    check(since(before).includes('host POST /slices/s-47/run'), '2-and-it-is-the-host-that-asks-Tynn', JSON.stringify(since(before)));
    check((await offered(remote)).includes('[data-tynn-verb]'), '2-CONTROL-there-is-something-to-press');

    // 3. To look only.
    check(await setTo(remote, 'View'), '3-set-to-View-at-the-host');
    for (const [id, drawn] of PAGES) {
        const read = await section(remote, id, drawn);
        await sleep(1_500);
        const left = await offered(remote);
        check(read && left.length === 0, `3-${id}-is-read-and-has-nothing-to-press`, left.join(', '));
        await pictures(remote, `look-${id}`);
    }
    await click(remote, '[data-tynn-open="s-46"]');
    check(await has(remote, '[data-tynn-detail="s-46"]', 20_000) && (await offered(remote)).length === 0, '3-the-Slice-is-read-too', (await offered(remote)).join(', '));
    await pictures(remote, 'look-slice');
    await section(remote, 'issues', '[data-tynn-issues]');
    const openIssue = await click(remote, '[data-issue-card="i30"]', 10_000) && await has(remote, '[data-issue-form="i30"]', 10_000);
    check(openIssue === true && (await offered(remote)).length === 0, '3-an-issue-is-read-too', (await offered(remote)).join(', '));
    await pictures(remote, 'look-issue');
    check(/you can look, not change anything/.test(await text(remote, `${BODY} [data-only-look]`) ?? ''), '3-and-it-says-why', await text(remote, `${BODY} [data-only-look]`));
    const sneaked = asked.length;
    const no = await remote.evaluate((ws) => window.genieTestRemote.bridge.workspaces.tynnBoardAction(ws, { action: 'slice.run', ids: { slice: 's-48' } }), WORKSPACE);
    check(no?.ok === false && !since(sneaked).some((a) => a.includes('POST')), '3-the-host-refuses-it-as-well', JSON.stringify(no));
    check(await setTo(remote, 'Control') && await section(remote, 'board', '[data-tynn-board]') && await has(remote, '[data-tynn-card="s-48"] [data-tynn-verb]', 20_000), '3-back-to-Control-and-it-can-be-pressed-again');
    remote.close();
    remote = null;

    // 4. Somebody else, let in to the whole computer.
    await g.viewer.start();
    ({ page: remote, link } = await windowOf(g.viewer, true));
    check(link?.isOwner === false && link.workspaceId === null, '4-CONTROL-it-is-somebody-else', JSON.stringify(link));
    await go(remote, PLACE);
    check(await has(remote, '[data-workspace-tab="github"]', 60_000) && await gone(remote, TAB, 2_000), '4-the-strip-has-no-Tynn-tab');
    const quiet = asked.length;
    await go(remote, `${PLACE}?view=tynn`);
    const why = await has(remote, MISSING, 20_000) ? await text(remote, MISSING) : null;
    // The name that computer gives itself, which the window says everywhere.
    const itsName = await remote.evaluate(() => window.genieTestRemote.state()?.host ?? null);
    check(Boolean(itsName) && why?.includes(`Tynn on ${itsName} is signed in as its owner, so only its owner can use it.`) === true, '4-its-address-says-why', why);
    await pictures(remote, 'guest-address');
    const answer = await remote.evaluate((ws) => window.genieTestRemote.bridge.workspaces.tynnBoard(ws, {}), WORKSPACE);
    check(answer?.ok === false && /only its owner/.test(answer.reason ?? ''), '4-the-host-says-the-same', JSON.stringify(answer));
    check(await click(remote, `${MISSING} button`) && await has(remote, '[data-workspace-body="home"]', 20_000), '4-the-button-leads-back-to-the-workspace');
    await remote.evaluate(() => { window.genieTestRemote.clearRefusal?.(); return true; });
    await go(remote, 'genie://dashboard');
    check(await click(remote, '[data-rail-tool="add-workspace"]') && await has(remote, '[data-add-source="git"]', 20_000) && await gone(remote, '[data-add-source="tynn"]', 1_000), '4-a-workspace-is-not-added-from-Tynn');
    await pictures(remote, 'guest-add');
    for (const type of ['keyDown', 'keyUp']) await remote.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check(await gone(remote, '[data-add-source="git"]', 10_000), '4-and-that-window-is-closed-again');
    const theirGithub = await github(remote);
    check(theirGithub.includes('The export loses a row') && !theirGithub.includes('Tynn feedback') && !theirGithub.includes('Dark mode for the whole app'), '4-its-GitHub-page-has-what-GitHub-has', theirGithub);
    check(await gone(remote, `${GITHUB} [data-issue-watch-refresh]`, 2_000) && theirGithub.includes(OWNERS), '4-without-Refresh-and-it-says-whose-the-repositories-are', theirGithub);
    check(await pictures(remote, 'guest-github') <= 0, '4-the-GitHub-page-does-not-stick-out-at-480');
    const pressed = await remote.evaluate((ws) => window.genieTestRemote.bridge.features.act({ kind: 'issueWatch.refresh', workspaceId: ws }).then((r) => JSON.stringify(r ?? null), (e) => `threw: ${e?.message ?? e}`), WORKSPACE);
    await sleep(2_000);
    check(refreshed === 1 && /only its owner/.test(pressed), '4-and-the-host-refuses-a-Refresh-itself', `${refreshed} ${pressed.slice(0, 300)}`);
    await remote.evaluate(() => { window.genieTestRemote.clearRefusal?.(); return true; });
    await go(remote, 'genie://settings/tynn');
    const signIn = await has(remote, '[data-tynn-sign-in]', 30_000) ? await text(remote, '[data-tynn-sign-in]') ?? '' : '';
    const sent = await remote.evaluate(() => window.genieTestRemote.bridge.features.snapshot().then((f) => JSON.stringify(f.integrations?.tynn ?? null)));
    check(signIn.includes('This computer is signed in to Tynn.') && !/Studio Person|studio@/.test(signIn + sent), '4-Settings-say-that-it-is-signed-in-and-not-as-whom', `${signIn} ${sent}`);
    check(await pictures(remote, 'guest-settings') <= 0, '4-Settings-do-not-stick-out-at-480');
    // The owner's other window follows the tab all along, and is not what is counted here: its page may be read again.
    const theirs = since(quiet).filter((a) => a.startsWith('host ') && !/GET [/]board|GET [/]slices/.test(a));
    check(theirs.length === 0, '4-and-nothing-was-asked-of-Tynn', JSON.stringify(since(quiet)));
} catch (error) {
    for (const [page, name] of [[g.host.page, 'host'], [remote, 'window-of-the-host']]) { try { await page?.shot(join(OUT, `99-failed-${name}.png`)); } catch { /* no window */ } }
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
