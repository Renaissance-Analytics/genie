/**
 * THE TYNN OF THE LIVED-IN WORKSPACE (Tynn #1665): a stand-in on this machine, over real TLS, that Genie reaches as tynn.ai through a
 * proxy of its own. It knows who is signed in and one project with a release in its middle, issues, a board, a decision that is waited
 * for and what GitHub has open; it keeps the agents Genie tells it of. What it does not know it answers 404. A test machine only: the
 * sign-in goes into this machine's keychain (on Linux the throwaway one of scripts/with-test-keyring.sh). Every name is made up.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROJECT } from './world.mjs';

const require = createRequire(import.meta.url);
const PAIRING = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAV.${'ab'.repeat(32)}`;
const SCOPES = ['genie:discovery', 'genie:projects', 'genie:workstations', 'genie:agents', 'genie:agent-tokens', 'genie:issue-watch', 'genie:issues', 'genie:issue-queue', 'genie:board', 'genie:inbox'];
export const PERSON = { id: 'lived-in-person', name: 'Storefront Lead', email: 'storefront-lead@example.invalid' };
const NAME = 'Riverside Print Works storefront', SLUG = 'riverside-print-works-storefront', REPO = 'repo-storefront', GITHUB = 'riverside-print-works/storefront', WEB = `https://tynn.ai/p/${SLUG}`;
const inDays = (d) => new Date(Date.now() + d * 86_400_000).toISOString(), day = (d) => inDays(d).slice(0, 10), past = (n) => Array.from({ length: n }, (_, i) => day(i + 1 - n));

const NOW = { id: 'rel-24', number: '2026.12', title: 'Returning customers and the spring catalogue', status: 'active' }, NEXT = { id: 'rel-25', number: '2027.1', title: 'Order history on a phone', status: 'accepted' }, BEFORE = { id: 'rel-23', number: '2026.11', title: 'A calmer checkout', status: 'released' };
const slug = (title) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const card = (n, title, state, label, over = {}) => ({
    id: `s-${n}`, number: n, slug: slug(title), title, state, state_label: label, kind: 'slice', url: `${WEB}/slices/${n}`, release: { id: NOW.id, number: NOW.number, kind: 'roadmap', colour: '#6366f1' }, hotfix: false, holder: null,
    age_hours: 6 + n % 40, attempts: 1, evidence: { pr: null, merged: false, gate: false, review: false }, blocked_reason: null, pr_url: null, accepted_at: null, updated_at: inDays(-0.3), ...over,
});
const by = (name) => ({ holder: { type: 'agent', id: `g-${name}`, name } });
const pull = (n, over = {}) => ({ pr_url: `https://github.com/${GITHUB}/pull/${n}`, evidence: { pr: `${n}`, merged: false, gate: false, review: false, ...over } });
const COLUMNS = [
    ['ready', 'Ready', [card(118, 'The basket says when the discount for returning customers begins', 'ready', 'Ready'), card(121, 'Supplier prices are read again when an import was cut off in its middle', 'ready', 'Ready'), card(124, 'A print of the order for the packing table', 'ready', 'Ready')]],
    ['running', 'Running', [card(112, 'The summary stands before the address is asked for', 'running', 'Running', by('storefront-checkout')), card(115, 'Prices of all suppliers come in overnight', 'running', 'Running', by('release-and-migrations'))]],
    ['awaiting_review', 'Awaiting review', [card(109, 'What changes for returning customers, as a page of its own', 'awaiting_review', 'Awaiting review', { ...by('docs-writer'), ...pull(231, { gate: true }) }), card(107, 'One total for the basket, the checkout and the order history', 'awaiting_review', 'Awaiting review', { ...by('api-reviewer'), ...pull(228) })]],
    ['blocked', 'Blocked', [card(101, 'Refunds go back to the card they were paid with', 'blocked', 'Blocked', { ...by('support-triage'), attempts: 2, blocked_reason: 'Waits for the answer of the payment provider about partial refunds of orders older than ninety days' })]],
    ['accepted', 'Accepted', [96, 98, 99, 103].map((n, i) => card(n, ['An order can be written off with a reason', 'The checkout keeps what was typed', 'Mail of an order says when it is ready', 'The catalogue opens on the newest season'][i], 'accepted', 'Accepted', { accepted_at: inDays(-1 - i), evidence: { pr: `${210 + i}`, merged: true, gate: true, review: true } }))],
];
const PROPOSED = [card(126, 'Customers pick up an order at the workshop', 'proposed', 'Proposed'), card(127, 'Paper samples by post', 'proposed', 'Proposed')];
const board = (repository) => ({
    schema: 'board.v1', project_id: PROJECT, repository_id: repository, cursor: 'b-1',
    columns: COLUMNS.map(([key, label, items]) => ({ key, label, count: items.length, counted: ['running', 'awaiting_review', 'blocked'].includes(key), items })), proposed: { count: PROPOSED.length, items: PROPOSED },
    claims: { mode: 'optional', policy: 'any', can_assign: true }, repository: repository === null ? null : { id: repository, name: GITHUB, rules_url: `${WEB}/rules` },
    wip: { count: 5, limit: 6, per_agent: null, counts: ['running', 'awaiting_review', 'blocked'] }, next: null, pull_url: null,
});

const MONTH = past(30), HALF = past(14);
const dashboard = () => ({
    range: 30, metrics: { velocity: 4, tasks_done: 87, corrections: 5, slices_accepted: 14, agent_contribution: 71, velocity_avg: 2.9, velocity_trend: 'up', velocity_change_percent: 18, slices: 41 },
    taskBreakdown: { done: 87, in_progress: 9, ready: 16, backlog: 23, blocked: 3 }, sliceStates: { proposed: 2, ready: 3, running: 2, awaiting_review: 2, blocked: 1, accepted: 14, rejected: 1, failed: 0, cancelled: 2 },
    sparkline: [2, 4, 3, 6, 5, 7, 4, 8, 6, 9, 7, 5, 8, 10],
    charts: { velocity: { labels: MONTH, series: [{ label: 'Tasks done', data: MONTH.map((_, i) => (i * 7) % 9) }] }, agentActivity: { labels: MONTH, series: [{ label: 'Agents', data: MONTH.map((_, i) => (i * 3) % 11) }, { label: 'People', data: MONTH.map((_, i) => (i * 5) % 4) }] } },
    availableReleases: [NEXT, NOW, BEFORE],
    release: {
        id: NOW.id, number: NOW.number, title: NOW.title, completed_tasks: 52, total_tasks: 78, completed_slices: 4, total_slices: 12, cycle_time_days: 2.4,
        burndown: { labels: HALF, series: [{ label: 'Remaining', data: HALF.map((_, i) => 78 - i * 2) }] }, creep: { at_activation: 61, added_after: 17 }, window: { starts_at: inDays(-20), ends_at: inDays(10) },
        forecast: { tone: 'at_risk', label: 'At risk', eta_date: day(14), target_date: day(10), days_delta: -4, remaining_tasks: 26 },
    },
    releaseComparison: [
        { ...BEFORE, tasks_done: 64, tasks_total: 64, slices_accepted: 11, slices_total: 11, scope_added: 6, cycle_time_days: 3.1, starts_at: inDays(-50), ends_at: inDays(-21) },
        { ...NOW, tasks_done: 52, tasks_total: 78, slices_accepted: 4, slices_total: 12, scope_added: 17, cycle_time_days: 2.4, starts_at: inDays(-20), ends_at: inDays(10) },
        { ...NEXT, tasks_done: 0, tasks_total: 22, slices_accepted: 0, slices_total: 5, scope_added: 0, cycle_time_days: null, starts_at: inDays(11), ends_at: inDays(40) },
    ],
    attention: COLUMNS.filter(([key]) => key === 'awaiting_review' || key === 'blocked').flatMap(([, , items]) => items).map((c, i) => ({ id: c.id, slug: c.slug, number: `${c.number}`, title: c.title, state: c.state, state_label: c.state_label, open_tasks: i, updated_at: c.updated_at })),
    recentActivity: [
        { id: 'a1', actor: 'docs-writer', actor_type: 'agent', action: 'submitted Slice #109 for review', subject_label: 'What changes for returning customers, as a page of its own', when: '2 hours ago' },
        { id: 'a2', actor: PERSON.name, actor_type: 'user', action: 'accepted Slice #96', subject_label: 'An order can be written off with a reason', when: '5 hours ago' },
        { id: 'a3', actor: 'support-triage', actor_type: 'agent', action: 'blocked Slice #101', subject_label: 'Refunds go back to the card they were paid with', when: 'yesterday' },
    ],
});
const details = () => ({
    can_edit: true, identity: { name: NAME, slug: SLUG, status: 'active', owner_name: 'Riverside Print Works', owner_type: 'team', visibility: 'private', mcp_slug: SLUG, mcp_url: 'https://tynn.ai/mcp/tynn' },
    vision: 'Somebody orders a print in two minutes and knows when it is ready, and the workshop never prints an order twice.', ai_guidance: 'Write the failing test first. Prices are read in one place only.',
    knowledge: { technologies: [{ name: 'TypeScript' }, { name: 'PostgreSQL' }], constraints: [{ name: 'No personal data in fixtures' }, { name: 'Prices are whole cents' }] },
    repositories: [{ id: REPO, url: `https://github.com/${GITHUB}`, short: GITHUB, is_primary: true, default_branch: 'main', rules_url: `${WEB}/rules`, can_open_rules: true }],
    members: [{ id: 'm1', name: PERSON.name, initials: 'SL', role: 'owner' }, { id: 'm2', name: 'Workshop Lead', initials: 'WL', role: 'member' }],
    agents: ['storefront-checkout', 'release-and-migrations', 'docs-writer', 'reviewer'].map((name) => ({ id: `g-${name}`, name, persona_role: name === 'reviewer' ? 'reviewer' : 'builder', status: 'active' })),
    workflow: { versioning_pattern: 'calendar', versioning_patterns: [{ key: 'semantic', label: 'Semantic (1.2.3)' }, { key: 'calendar', label: 'Calendar (2026.12)' }], auto_version_number: true, max_active_releases: 2, feature_locking: false, rules_url: `${WEB}/rules`, can_open_rules: true },
    approvals: [], related: { releases: { total: 9 }, counts: { slices: 41, slices_accepted: 14, tasks: 138, tasks_done: 87, features: 6, issues: 11 } },
});
const issue = (n, title, type, priority, over = {}) => ({ id: `i-${n}`, issue_number: n, title, description: `${title}. Seen in the shop this week.`, status: 'open', type, priority, source: 'feedback', context_url: null, from: 'Workshop Lead', release_number: null, feature_ids: [], solutions: [], actions: ['propose', 'spike', 'correction', 'discard', 'resolve'], links: [], slices: [], spike_group: null, github: null, created_at: inDays(-n % 9 - 1), ...over });
const ISSUES = [
    issue(88, 'The total in the mail is not the one on the checkout page when a discount applies', 'fix', 'high', { source: 'github', from: null, github: { repo: GITHUB, number: 240, url: `https://github.com/${GITHUB}/issues/240`, state: 'open' } }),
    issue(86, 'Say on the order page when the workshop is closed', 'enhancement', 'normal'), issue(85, 'Search of the catalogue finds nothing with two words', 'fix', 'normal'), issue(81, 'Write down how prices of a new supplier are added', 'docs', 'low'),
];
const issues = (status) => ({ project_id: PROJECT, cursor: 'c-1', issues: ISSUES.filter((i) => status === 'all' || i.status === status), filters: { status, source: null, q: null }, statuses: ['open', 'proposed', 'spiked', 'correction', 'discarded', 'resolved'], features: [{ id: 'f1', title: 'Checkout' }, { id: 'f2', title: 'Catalogue' }], triage_releases: [NOW, NEXT], can_triage: true });
const top = (list) => list.map(([n, title]) => ({ id: `s-${n}`, slice_number: `${n}`, title, state: 'accepted' }));
const RELEASES = { releases: [{ id: BEFORE.id, number: BEFORE.number, title: BEFORE.title, description: 'The checkout keeps what was typed, and asks for less.', released_at: inDays(-21), pr_id: '205', slice_count: 11, slices_accepted_count: 11, top_slices: top([[81, 'The checkout asks for the address once'], [84, 'A basket is kept for a week'], [87, 'Mail of an order in plain words']]) }] };
const FEATURES = { project_id: PROJECT, features: [['f1', 'Checkout', 'From the basket to the paid order', 34, 21], ['f2', 'Catalogue', 'What can be printed, by season', 28, 19], ['f3', 'Suppliers and prices', 'Prices of paper and ink, read every night', 17, 6]].map(([id, title, description, task_count, task_done]) => ({ id, title, slug: slug(title), description, docs_url: null, domain_id: null, domain: null, task_count, task_done })), domains: [], models: [], envelope_status: 'none', can_manage: true, repositories: [{ id: REPO, url: `https://github.com/${GITHUB}`, default_branch: 'main', scm_provider: 'github', repo_mode: 'read/write', ci_provider: null, ci_config_path: null, codeowners_path: null, kind: 'code', is_product: true, label: GITHUB, github_url: `https://github.com/${GITHUB}`, versioning_pattern: 'calendar', versioning_pattern_label: 'Calendar', release_cycle: 'per_release', git_linkage: 'full' }] };
const [owner, repo] = GITHUB.split('/');
const open = (kind, n, title, author, over = {}) => ({ key: `${GITHUB}:${kind}:${n}`, kind, number: n, owner, repo, title, url: `https://github.com/${GITHUB}/${kind === 'pr' ? 'pull' : 'issues'}/${n}`, author, createdAt: inDays(-n % 6 - 0.2), updatedAt: inDays(-0.1), severity: null, ...over });
const WATCH = { workspaces: [{
    projectId: PROJECT, counts: { feedback: ISSUES.length },
    items: [open('issue', 240, 'The total in the mail is not the one on the checkout page when a discount applies', 'workshop-lead'), open('issue', 236, 'Supplier import stops at a price with a comma', 'night-shift-printer'), open('pr', 231, 'What changes for returning customers, as a page of its own', 'docs-writer'), open('pr', 228, 'One total for the basket, the checkout and the order history', 'api-reviewer')],
    feedbackItems: ISSUES.map((i) => ({ key: `feedback:${i.issue_number}`, number: i.issue_number, title: i.title, url: `${WEB}/issues/${i.issue_number}`, updatedAt: i.created_at, createdAt: i.created_at })),
}] };

/** Starts it, signs Genie in to it and gives `home.env` the way there. `asked`: what it did not know. `more(path, query)`: what a check's own pages read, first. */
export async function standInTynn(home, more = () => undefined) {
    const at = join(home.root, 'tynn'), load = async (file, name) => {
        const out = join(at, name);
        require('esbuild').buildSync({ entryPoints: [resolve(file)], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
        return import(pathToFileURL(out).href);
    };
    mkdirSync(at, { recursive: true });
    const { agentTynn } = await load('test/support/agent-tynn-stand-in.ts', 'agents.mjs'), { issueCa, issueLeaf } = await load('src/main/x509.ts', 'x509.mjs'), { TYNN_API_VERSION: date } = await load('src/core/tynn-api-version.ts', 'date.mjs');
    const agents = agentTynn(PROJECT), base = `/api/v1/projects/${PROJECT}`, asked = [];
    let keys = 0;
    const answer = (req, res) => {
        let sent = '';
        req.setEncoding('utf8'); req.on('data', (chunk) => { sent += chunk; });
        req.on('end', () => {
            const url = new URL(req.url ?? '/', 'https://tynn.ai'), path = url.pathname, get = req.method === 'GET';
            let body; try { body = sent ? JSON.parse(sent) : undefined; } catch { body = undefined; }
            const reply = (status, words) => { if (status === 404) asked.push(`${req.method} ${path}`); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(words)); };
            if (path === '/api/meta') return reply(200, { current: date, versions: [{ date, sunset: null }], min_genie: '2.0.0-beta.66' });
            if (req.headers.authorization !== `Bearer ${PAIRING}`) return reply(404, { message: 'Not Found' });
            const own = get ? more(path.startsWith(base) ? path.slice(base.length) : path, url.searchParams) : undefined;
            if (own !== undefined) return reply(200, own);
            const fixed = {
                '/api/v1/me': () => PERSON, '/api/v1/projects': () => ({ data: [{ id: PROJECT, name: NAME, slug: SLUG }] }), '/api/v1/me/approvals': () => ({ approvals: [] }), '/api/v1/user/issue-watch': () => WATCH,
                [`${base}/home`]: () => { const section = url.searchParams.get('section') === 'details' ? 'details' : 'dashboard'; return { project_id: PROJECT, section, dashboard: section === 'dashboard' ? dashboard() : null, details: section === 'details' ? details() : null }; },
                [`${base}/board`]: () => board(null), [`${base}/repos/${REPO}/board`]: () => board(REPO), [`${base}/issues`]: () => issues(url.searchParams.get('status') ?? 'open'), [`${base}/releases/overview`]: () => RELEASES, [`${base}/features`]: () => FEATURES,
                [`${base}/releases`]: () => ({ ok: true, type: 'release.list', version: '1', meta: { count: 3 }, data: [NOW, NEXT, BEFORE].map((r) => ({ ...r, release_kind: 'roadmap', updated_at: inDays(-1) })) }),
            }[path];
            if (get && fixed) return reply(200, fixed());
            if (path === `${base}/agents` && req.method === 'POST') return reply(201, { created: true, agent: agents.add(body.name, body.config, { external_id: body.external_id }) });
            if (path === '/api/v1/projects/agent-token' && req.method === 'POST') {
                const agent = agents.agents.find((a) => a.name === body?.agent_name);
                if (!agent) return reply(404, {});
                keys += 1;
                const mark = keys.toString(16).padStart(2, '0').toUpperCase(), token = `rpk_01ARZ3NDEKTSV4RRFFQ69G5F${mark}.${mark.toLowerCase().repeat(32)}`;
                agent.tokens.push({ id: `key-${keys}`, public_id: token.slice(4, 30), active: true, last_used_at: null });
                return reply(200, { token, agent: { id: agent.id, name: agent.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            if (path.startsWith(`${base}/agents`)) return void agents.tynn.request(path, { method: req.method, body }).then(async (r) => reply(r.status, await r.json()), () => { req.socket.destroy(); });
            return reply(404, { message: 'Not Found' });
        });
    };
    const from = new Date(Date.now() - 86_400_000), to = new Date(Date.now() + 30 * 86_400_000), ca = issueCa({ commonName: 'Lived-in Test CA', organization: 'Genie Test', notBefore: from, notAfter: to }), leaf = issueLeaf(ca, ['tynn.ai'], from, to);
    writeFileSync(join(at, 'ca.crt'), ca.certPem);
    const tynn = createHttpsServer({ key: leaf.keyPem, cert: leaf.certPem }, answer), proxy = createHttpServer();
    await new Promise((r) => tynn.listen(0, '127.0.0.1', r));
    proxy.on('connect', (req, client, head) => {
        client.on('error', () => client.destroy());
        if (!(req.url ?? '').startsWith('tynn.ai:')) { client.end('HTTP/1.1 502 Only Tynn Here\r\n\r\n'); return; }
        const up = connect(tynn.address().port, '127.0.0.1', () => { client.write('HTTP/1.1 200 OK\r\n\r\n'); up.write(head); up.pipe(client); client.pipe(up); });
        up.on('error', () => client.destroy()); client.on('close', () => up.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));

    const { AsyncEntry } = require('@napi-rs/keyring');
    await new AsyncEntry('Genie', 'tynn/pairing', { linux: { store: 'secret-service' } }).setPassword(PAIRING);
    mkdirSync(join(home.genie, 'credentials'), { recursive: true });
    writeFileSync(join(home.genie, 'credentials', 'tynn.json'), JSON.stringify({ version: 1, state: 'signed-in', host: 'https://tynn.ai', userId: PERSON.id, scopes: SCOPES }), { mode: 0o600 });
    Object.assign(home.env, { HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, SSL_CERT_FILE: join(at, 'ca.crt') });
    for (const name of ['https_proxy', 'NO_PROXY', 'no_proxy']) delete home.env[name];
    if (process.platform === 'win32') {
        // Genie reads the machine's own roots there: the stand-in's is added to what it reads.
        const roots = join(at, 'roots.cjs');
        writeFileSync(roots, `const tls = require('node:tls'), real = tls.getCACertificates, own = require('node:fs').readFileSync(${JSON.stringify(join(at, 'ca.crt'))}, 'utf8');
if (typeof real === 'function') { tls.getCACertificates = (kind) => (kind === 'system' ? [...real(kind), own] : real(kind)); require('node:module').syncBuiltinESMExports(); }
`);
        home.env.NODE_OPTIONS = `--require "${roots.split(sep).join('/')}"`;
    }
    return { asked, close: () => { for (const server of [tynn, proxy]) { server.closeAllConnections(); server.close(); } } };
}
