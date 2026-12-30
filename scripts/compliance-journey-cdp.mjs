#!/usr/bin/env node
/**
 * THE COMPLIANCE JOURNEY, WHOLE (Tynn #521), in the real app on a TEST MACHINE, never a desktop. Linux and Windows.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   node scripts/compliance-journey-cdp.mjs [out-dir]        (Linux: in dbus-run-session, under scripts/with-test-keyring.sh)
 *
 * The app, its genie-host, its MCP server and git are real, on a home of their own. THE PROVIDER IS A STAND-IN
 * whose answers are written here: what a real model would find in a repo is not shown by this. It is a Codex on Linux
 * (scripts/stub-codex.mjs) and a Claude Code on Windows (scripts/stub-claude-review.mjs): Codex gets a
 * review on Linux only.
 *
 *   0  on Linux, first with a Codex too old for a review: the page says why it did not start and which agent can, and Retry runs it
 *      once Codex is new enough (Tynn #1461). On Windows, in a repo whose default agent is a Codex: the page says once who does the
 *      reviews instead, and that one does it at a click on Run; in a repo with a Codex alone it says once that nobody can (Tynn #1551).
 *   1  a person runs all four Flows from the page, in a repo that leaves the files out of git, and opens each result.
 *      After each one every file of the repo is compared: only its report, or the answers, may have changed.
 *   2  an agent starts the gap review with the `compliance` tool, over MCP with the key Genie gave it, and hears by mail.
 *   3  in a repo on GitHub with nothing ignored, the warning holds the report: nothing is on disk until the person answers.
 *      "Don't save" leaves nothing, and "Add to .gitignore" saves it.
 *
 * On Linux a fake GitHub says that the repo is public (scripts/fake-github.mjs). On Windows nobody is signed in to GitHub, so
 * Genie cannot tell, which holds the same way and says so.
 *
 * COMPLIANCE_JOURNEY_PHONE=1 with CHROMIUM, TAILNET_IP and FAKE_TAILSCALE also takes the warning on a phone; no row sets it.
 *
 * Prints a PASS/FAIL line per check, then `### compliance-journey=PASS|FAIL`; exits non-zero on FAIL.
 */
import { createHash, X509Certificate } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { callFunction } from './cdp-call.mjs';
import { isGeniePage } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, Cdp, gone, hostPid, killHard, launch, makeHome, sleep, until, WIN } from './crash-cdp-lib.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { signInToGithub, startFakeGithub } from './fake-github.mjs';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const BEGAN = Date.now();
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'compliance-journey'));
const PORT = Number(process.env.COMPLIANCE_JOURNEY_CDP_PORT ?? 9523);
const INSPECT = Number(process.env.COMPLIANCE_JOURNEY_CDP_INSPECT ?? 9499);
const PHONE = process.env.COMPLIANCE_JOURNEY_PHONE === '1';
const PHONE_NAME = 'omarchy-test.tailnet-proof.ts.net';
const require = createRequire(import.meta.url);
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### compliance-journey ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).split('\n').join(' ').slice(0, 700)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
const say = (text) => console.log(`[${((Date.now() - BEGAN) / 1000).toFixed(1)}s] ${text}`);

const APPLY = 'builtin:which-obligations-apply', GAP = 'builtin:repo-gap-review', PLAN = 'builtin:evidence-plan', ASKED = 'builtin:customer-questionnaire';

// ── TWO REPOS, an agent each: one leaves the files out of git, the other is on GitHub and leaves nothing out ──
const h = makeHome('compliance-journey');
const folders = { shop: join(h.root, 'shop'), storefront: join(h.root, 'storefront'), ...(WIN ? { kiosk: join(h.root, 'kiosk'), depot: join(h.root, 'depot') } : {}) };
const AGENTS = { shop: { id: `agent_${'c1d2e3f4'.repeat(4)}`, name: 'atlas' }, storefront: { id: `agent_${'d1e2f3a4'.repeat(4)}`, name: 'meridian' } };
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
const FILES = {
    'README.md': '# Shop\nAll data is encrypted at rest.\n',
    'docs/roadmap.md': 'Single sign-on comes in spring.\n',
    'src/login.ts': 'export const signIn = { secondFactor: true };\n',
    'src/orders.ts': "export const orderById = (id) => db.query('select * from orders where id = $1', [id]);\n",
    'src/pay.ts': "import Stripe from 'stripe';\nexport const pay = (s) => s.checkout.sessions.create({ mode: 'payment' });\n",
    'src/schema.ts': 'export interface Customer { id: string; email: string }\n',
};
for (const [name, at] of Object.entries(folders)) {
    for (const [file, text] of Object.entries({ ...FILES, 'project.json': `${JSON.stringify({ name }, null, 2)}\n` })) { mkdirSync(dirname(join(at, file)), { recursive: true }); writeFileSync(join(at, file), text); }
    git(at, 'init', '-q');
}
for (const name of ['shop', ...(WIN ? ['kiosk'] : [])]) writeFileSync(join(folders[name], '.gitignore'), '.ai/compliance/\n');
git(folders.storefront, 'remote', 'add', 'origin', 'https://github.com/example/storefront.git');
writeFileSync(join(h.genie, 'runtime', 'workspaces.json'), JSON.stringify(Object.entries(folders).map(([id, path]) => ({ id, path })), null, 2));
/** The one that gets a review everywhere, beside the Codex that is asked. */
const CAN = { id: `agent_${'e1f2a3b4'.repeat(4)}`, name: 'juniper', provider: 'claude' };
writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify([...Object.entries(AGENTS), ...(WIN ? [['kiosk', { id: `agent_${'f1a2b3c4'.repeat(4)}`, name: 'cedar', provider: 'codex' }], ['kiosk', CAN], ['depot', { id: `agent_${'a1b2c3d4'.repeat(4)}`, name: 'alder', provider: 'codex' }]] : [['shop', CAN]])].map(([workspaceId, a]) => ({ provider: WIN ? 'claude' : 'codex', ...a, workspaceId, instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none' })), null, 2));

/** Every file of a repo by what is in it, git's own aside. */
const filesOf = (workspace) => {
    const found = new Map(), at = folders[workspace];
    const walk = (sub) => {
        for (const e of readdirSync(join(at, sub), { withFileTypes: true })) {
            const name = sub === '' ? e.name : `${sub}/${e.name}`;
            if (name === '.git') continue;
            if (e.isDirectory()) walk(name);
            else if (e.isFile()) found.set(name, createHash('sha256').update(readFileSync(join(at, name))).digest('hex'));
        }
    };
    walk('');
    return found;
};
/** What is new (+), changed (~) or gone (-). */
const changed = (before, after) => [
    ...[...after].flatMap(([name, sum]) => (!before.has(name) ? [`+${name}`] : before.get(name) !== sum ? [`~${name}`] : [])),
    ...[...before.keys()].filter((name) => !after.has(name)).map((name) => `-${name}`),
].sort();
const reports = (workspace) => { try { return readdirSync(join(folders[workspace], '.ai', 'compliance', 'reports')).sort(); } catch { return []; } };
const onlyReport = (review, was) => was.length === 1 && new RegExp(`^[+][.]ai/compliance/reports/[0-9]{4}-[0-9]{2}-[0-9]{2}-${review}([.][0-9]+)?[.]md$`).test(was[0]);
const answersOf = (workspace) => { try { return JSON.parse(readFileSync(join(folders[workspace], '.ai', 'compliance', 'profile.json'), 'utf8')).answers; } catch { return {}; } };

// ── THE STAND-IN PROVIDER: what its next turn answers, and the servers a started agent was given ──
chmodSync(join(ROOT, 'scripts', 'stub-codex.mjs'), 0o755);
h.env = { ...h.env, GENIE2_CLAUDE_BINARY: join(ROOT, 'scripts', 'stub-claude-review.mjs') };
const mark = (name) => join(tmpdir(), `genie-stub-codex-${name}`);
const REPLY = mark('reply'), RECORD = mark('record-servers'), REVIEW = mark('review');
const clearMarks = () => { for (const name of ['reply', 'review', 'record-servers', 'ticker', 'measure', 'plan', 'ask', 'ask.asked', 'ask.result']) rmSync(mark(name), { force: true }); };
clearMarks();
const theAgentAnswers = (value) => writeFileSync(REPLY, JSON.stringify({ owner: process.pid, text: typeof value === 'string' ? value : JSON.stringify(value) }));
const CODE = { text: 'The sign-in asks for a second factor', where: 'src/login.ts:1', line: 'secondFactor: true' };
const FOUND = { found: [
    { question: 'Q-CARD-DATA', shows: 'yes', seen: [{ text: 'The app sends people to a Stripe payment page', where: 'src/pay.ts:2' }] },
    { question: 'Q-HEALTH-PHI', shows: 'no', seen: [{ text: 'Of a customer, only an id and an email address are kept', where: 'src/schema.ts:1' }] },
] };
const GAPS = { controls: [
    { id: 'CTRL-TENANT-01', gaps: [{ text: 'This query reads an order by its id, without the tenant', where: 'src/orders.ts:1', line: 'where id = $1' }], not_found: [4] },
    { id: 'CTRL-APP-02', not_found: [1, 2, 3] },
] };
/** A made-up key in what a review found: a report is checked for keys before it is saved (Tynn #514). */
const MADE_UP = ['AK', 'IA', 'ABCDEFGHIJKLMNOP'].join('');
const WITH_A_KEY = { id: 'CTRL-APP-01', gaps: [{ text: `The key ${MADE_UP} stands in this file`, where: 'src/pay.ts:1', line: "import Stripe from 'stripe'" }, { text: 'This payment is started without a limit', where: 'src/pay.ts:2', line: 'checkout.sessions.create' }] };
const QUESTIONS = ['1. Do you ask for a second factor at sign-in?', '2. Is our data encrypted at rest?', '3. Do you offer single sign-on?'];
const DRAFT = { answers: [
    { question: 1, implemented: [CODE] },
    { question: 2, implemented: [{ text: 'The README says that all data is encrypted', where: 'README.md:2', line: 'encrypted at rest' }] },
    { question: 3, planned: [{ text: 'The roadmap names single sign-on', where: 'docs/roadmap.md:1', line: 'comes in spring' }] },
] };

let app = null, phone = null, github = null, finishing = false;
async function finish() {
    if (finishing) return;
    finishing = true;
    clearMarks();
    try { await phone?.close(); } catch { /* gone */ }
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [h.lifecycle, 'lifecycle.log'], [join(h.root, 'electron-journey.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    const host = hostPid(h);
    if (WIN) {
        const ended = await endOwnRun({ app: app?.child ?? null, hostPid: host, since: BEGAN });
        check(ended.ok, 'z-everything-started-is-ended', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
    } else {
        for (const pid of [app?.child?.pid, host].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    }
    github?.close();
    if (failures.length > 0) {
        try { for (const line of readFileSync(join(OUT, 'genie-host.log'), 'utf8').split('\n').slice(-60)) console.log(line.slice(0, 240)); } catch { console.log('--- no host log'); }
    }
    try { rmSync(h.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* the VM is deleted anyway */ }
    console.log(`### compliance-journey=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-7-min-cap'); void finish(); }, 7 * 60_000).unref();

/** Three controls, one below the other, whose titles take two lines beside a name. */
const WRAPPING = ['CTRL-GOV-02', 'CTRL-GOV-03', 'CTRL-IAM-01'];
/** In the window: how the rows of controls stand, each with all it shows. `tight` is every pair with no room between them. */
const roomBetweenRows = (wrapping) => {
    const rows = [...document.querySelectorAll('[data-form-control]')].map((row) => {
        const boxes = [row, ...row.querySelectorAll('label, label *, [data-form-owner]')].filter((e) => !e.matches('input[type="checkbox"]')).map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
        const id = row.getAttribute('data-form-control'), words = document.createRange(), text = document.createTreeWalker(row.querySelector('label'), NodeFilter.SHOW_TEXT), lines = new Set();
        while (text.nextNode()) { words.selectNodeContents(text.currentNode); for (const r of words.getClientRects()) if (r.width > 1) lines.add(Math.round(r.top)); }
        return { id, top: Math.min(...boxes.map((r) => r.top)), bottom: Math.max(...boxes.map((r) => r.bottom)), lines: lines.size };
    });
    return {
        rows: rows.length,
        tall: rows.filter((r) => wrapping.includes(r.id) && r.bottom - r.top > 34).length,
        wrapped: rows.filter((r) => wrapping.includes(r.id) && r.lines > 1).length,
        tight: rows.slice(1).flatMap((r, i) => (r.top - rows[i].bottom < 3.5 ? [`${rows[i].id} and ${r.id}: ${(r.top - rows[i].bottom).toFixed(1)}`] : [])),
    };
};

/** One window, driven as a person would. */
const drive = (c) => {
    const page = async (fn, ...args) => {
        const f = await callFunction((method, params) => c.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    const text = (sel) => page((s) => document.querySelector(s)?.textContent ?? null, sel);
    return {
        page, text,
        has: (sel) => page((s) => document.querySelector(s) !== null, sel),
        async shot(name) {
            await sleep(700);
            const r = await c.send('Page.captureScreenshot', { format: 'png' });
            if (!r.result?.data) { check(false, `shot-${name}`); return; }
            writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
            say(`shot ${name}.png`);
        },
        /** A real click, where the thing is once it stands still: a covered or missing button is found here, not by a person. */
        async press(sel) {
            let was = '';
            const at = await until(async () => { const now = await page((s) => {
                const e = document.querySelector(s);
                if (!e || e.disabled) return null;
                e.scrollIntoView({ block: 'center' });
                const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
                return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
            }, sel), same = now !== null && JSON.stringify(now) === was; was = JSON.stringify(now); return same ? now : null; }, 20_000, 120);
            if (!at) throw new Error(`${sel} cannot be clicked. The window says: ${(await text('body'))?.slice(0, 400)}`);
            for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
        },
    };
};

try {
    // Genie's own rule for the words it never claims with, read from the source it was built from.
    const built = join(h.root, 'claims.mjs');
    require('esbuild').buildSync({ entryPoints: [join(ROOT, 'src/core/compliance/claims.ts')], bundle: true, platform: 'node', format: 'esm', outfile: built, logLevel: 'silent' });
    const { claimsIn } = await import(pathToFileURL(built).href);

    if (!WIN) {
        const token = 'ghu_testtoken00000000000000000000000000';
        github = await startFakeGithub({ dir: h.root, token, publicRepos: ['example/storefront'] });
        await signInToGithub(h.genie, token);
        h.env = github.environment(h.env);
    }
    if (PHONE) h.env = { ...h.env, PATH: [process.env.FAKE_TAILSCALE, h.env.PATH ?? ''].join(delimiter) };

    app = launch(h, { port: PORT, inspect: INSPECT, label: 'journey' });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'journey' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const main = drive(cdp);
    const { page, text, has, press, shot } = main;
    for (const [id, path] of Object.entries(folders)) await page((ws, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: ws, workspacePath: at }).then(() => true), id, path);
    if (!WIN) check((await until(() => page(() => window.genieTest.features.snapshot().then((d) => JSON.stringify(d?.integrations?.github ?? null).includes('signed-in'))), 60_000)) === true, '0a-the-host-is-signed-in-to-github');

    /** Genie writes its agents' files into a repo as it opens it: once nothing moves, what moves later is a run's. */
    let last = '';
    const still = await until(() => { const now = JSON.stringify(Object.keys(folders).map((w) => [...filesOf(w)])); const same = now === last; last = now; return same; }, 60_000, 3_000);
    check(still === true, '0b-the-repos-are-still-before-anything-runs');

    const card = (id) => `[data-review="${id}"]`;
    const waitFor = (sel, ms = 20_000) => until(() => has(sel), ms, 200);
    const tab = async (id) => { await press(`[data-compliance-tab="${id}"]`); if (!(await waitFor(`[data-compliance-panel="${id}"]`))) throw new Error(`the tab ${id} did not open: ${await text('main')}`); };
    /** The runs, read: until then the tab is there with nothing in it. */
    const runsTab = async () => { await tab('runs'); if (!(await waitFor(card(GAP)))) throw new Error(`the runs were not read: ${await text('main')}`); };
    const runsNow = () => page(() => [...document.querySelectorAll('[data-run]')].map((e) => ({ key: e.getAttribute('data-run'), end: e.getAttribute('data-run-end'), text: e.textContent })));
    /** Waits for the next run in the history, and gives it. */
    const nextRun = async (known) => until(async () => { const now = await runsNow(); return now.length > known && !(await has('[data-review-running]')) ? now[0] : null; }, 90_000, 200);
    const typeInto = async (sel, words) => {
        await press(sel);
        if (!(await page((s) => document.activeElement === document.querySelector(s), sel))) throw new Error(`${sel} does not take the typing`);
        await cdp.send('Input.insertText', { text: words });
    };
    const rows = () => page(() => [...document.querySelectorAll('[data-table-row]')].map((r) => Object.fromEntries([['key', r.getAttribute('data-table-row')], ...[...r.querySelectorAll('[data-table-cell]')].map((c) => [c.getAttribute('data-table-cell'), c.textContent])])));
    /** No report claims, and the same reading of the same text finds a claim that is put into it. */
    const claimsNothing = (name, workspace, file) => {
        const said = readFileSync(join(folders[workspace], '.ai', 'compliance', 'reports', file), 'utf8');
        check(said.length > 200 && claimsIn(said).length === 0 && claimsIn(`${said}\n\nThis shop is compliant.\n`).length === 1, name, JSON.stringify(claimsIn(said)));
    };
    /** A person runs one from the page, `fill` first where it needs something. What of the repo changed, and its row in the history. */
    async function personRuns(workspace, flow, answer, fill = null) {
        await runsTab();
        theAgentAnswers(answer);
        const known = (await runsNow()).length;
        if (fill !== null) { await press(`${card(flow)} [data-action="fill-review"]`); await fill(); }
        // After the form: what somebody types is no file.
        const before = filesOf(workspace);
        await press(`${card(flow)} [data-action="run-review"]`);
        const run = await nextRun(known);
        if (run === null) throw new Error(`${flow} did not end: ${await text(card(flow))}`);
        return { run, was: changed(before, filesOf(workspace)) };
    }
    const openReport = async (flow) => { await press(`${card(flow)} [data-action="open-report"]`); return waitFor('[data-report]'); };

    // ── 1. A PERSON RUNS ALL FOUR ──
    say('1 a person runs all four');
    /** A workspace's Compliance tab (Tynn #1290), as a person gets there. */
    const openTab = async (workspace) => {
        await press(`[data-nav="genie://workspace/${workspace}"]`);
        await press(`[data-surface="workspace"][data-workspace="${workspace}"] [data-workspace-tab="compliance"]`);
        if (!(await waitFor(`[data-compliance-ready="${workspace}"]`))) throw new Error(`the Compliance tab of ${workspace} did not open: ${await text('body')}`);
    };
    await openTab('shop');
    check(await waitFor('[data-compliance-panel="workspace"]'), '1-the-tab-opens-on-what-applies', await text('main'));

    if (WIN) {
        /** What the page says above the reviews, how often, and the buttons of each. */
        const reviewsNow = () => page(() => ({ by: document.querySelector('[data-reviews-by]')?.textContent ?? null, cannot: document.querySelector('[data-reviews-cannot]')?.textContent ?? null, codex: (document.querySelector('[data-compliance-panel="runs"]')?.textContent ?? '').split('Codex').length - 1,
            cards: [...document.querySelectorAll('[data-review]')].map((c) => [...c.querySelectorAll('[data-action="run-review"], [data-action="fill-review"]')].map((b) => b.getAttribute('data-action')).join()) }));
        const pictures = async (name, words) => {
            for (const width of [1440, 480]) for (const look of ['light', 'dark']) {
                await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
                await page((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); }, look);
                await sleep(500);
                await page((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), words);
                const fits = await page((s) => { const p = document.querySelector(s); return p !== null && p.scrollWidth <= p.clientWidth + 1 && p.getBoundingClientRect().right <= innerWidth; }, words);
                check(fits, `0g-the-words-fit-${name}-${width}-${look}`);
                await shot(`00-${name}-${width}-${look}`);
            }
            await page(() => { document.documentElement.classList.remove('dark'); document.documentElement.setAttribute('data-theme', 'light'); });
            await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        };
        const BUTTONS = ['run-review', 'run-review', 'fill-review', 'fill-review'].join();
        await openTab('kiosk');
        await runsTab();
        const another = await reviewsNow();
        check(another.by === 'juniper does the reviews here: Codex cannot on Windows.' && another.cannot === null && another.codex === 1 && [...another.cards].sort((a, b) => b.localeCompare(a)).join() === BUTTONS, '0e-the-default-agent-cannot-so-another-does-it-said-once-and-every-review-has-its-button', JSON.stringify(another));
        await pictures('another-does-it', '[data-reviews-by]');
        const does = await personRuns('kiosk', GAP, GAPS);
        const kept = JSON.stringify(JSON.parse(readFileSync(join(h.genie, 'runtime', 'compliance-runs.json'), 'utf8')));
        check(does.run.end === 'report' && onlyReport('repo-gap-review', does.was) && kept.includes('"agent":"juniper"') && !kept.includes('"agent":"cedar"'), '0f-a-click-on-run-there-and-that-agent-does-it', `${JSON.stringify(does)} ${kept}`);
        await openTab('depot');
        await runsTab();
        const nobody = await reviewsNow();
        check(nobody.by === null && nobody.cannot === 'A review runs in a session that can only read, and Codex cannot be held to that on Windows. An agent on Claude Code can, and this workspace has none.' && nobody.codex === 1 && nobody.cards.length === 4 && nobody.cards.every((b) => b === ''), '0i-nobody-can-said-once-with-no-button', JSON.stringify(nobody));
        await pictures('nobody-can', '[data-reviews-cannot]');
        await openTab('shop');
        await runsTab();
        const can = await reviewsNow();
        check(can.by === null && can.cannot === null && [...can.cards].sort((a, b) => b.localeCompare(a)).join() === BUTTONS, '0h-CONTROL-where-the-default-agent-can-nothing-is-said', JSON.stringify(can));
    }

    if (!WIN) {
        writeFileSync(REVIEW, JSON.stringify({ owner: process.pid, version: '0.163.0' }));
        const none = await personRuns('shop', APPLY, FOUND), TOOLCHAIN = `${card(APPLY)} [data-action="open-toolchain"]`;
        const why = await text(`${card(APPLY)} [data-review-ended="no_report"]`) ?? '', again = await text(`${card(APPLY)} [data-action="run-review"]`) ?? '';
        check(none.run.end === 'no_report' && none.was.length === 0 && why.includes('Codex reviews need Codex 0.180.0 or newer, and this computer has 0.163.0.') && why.includes('Ask juniper in this workspace, who can run it.') && await has(TOOLCHAIN) && again.includes('Retry'), '0c-a-codex-too-old-for-a-review-says-so-and-who-can', JSON.stringify({ none, why, again }));
        for (const width of [1440, 480]) for (const look of ['light', 'dark']) {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await page((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); }, look);
            await sleep(500);
            await page((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), card(APPLY));
            await shot(`00-codex-too-old-${width}-${look}`);
        }
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await press(TOOLCHAIN);
        check(await waitFor('[data-settings-toolchain]'), '0d-its-button-opens-toolchain', await text('main'));
        await shot('00-toolchain-opened');
        rmSync(REVIEW, { force: true });
        await openTab('shop');
    }

    const first = await personRuns('shop', APPLY, FOUND);
    const given = () => Object.entries(answersOf('shop')).map(([id, a]) => `${id} ${a.answer} ${a.by}`).sort().join('; ');
    check(first.run.end === 'answers' && first.was.join() === '+.ai/compliance/profile.json', '1a-which-obligations-apply-writes-the-answers-and-nothing-else', JSON.stringify(first));
    // The repo's own line keeps the answers out of git: what is there instead is said when it is gone (Tynn #1307).
    const ignores = readFileSync(join(folders.shop, '.gitignore'), 'utf8');
    check(ignores.startsWith('.ai/compliance/\n'), '1a2-the-repos-own-ignored-line-is-still-there', JSON.stringify(ignores));
    check(given() === 'Q-CARD-DATA yes agent', '1b-only-what-the-code-shows-is-answered', given());

    /** The question window's form, when it is another one than `not`; its driver stays while the window does. */
    let asked = null;
    const formNow = async () => {
        const t = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((x) => x.type === 'page' && x.webSocketDebuggerUrl && isGeniePage(x.url, 'question'));
        if (!t) return null;
        if (asked?.url !== t.webSocketDebuggerUrl) asked = { url: t.webSocketDebuggerUrl, w: drive(await Cdp.connect(t.webSocketDebuggerUrl, 'question')) };
        return asked.w.page(() => document.querySelector('[data-deck-form]')?.getAttribute('data-deck-form') ?? null);
    };
    const otherForm = (not) => until(async () => { const id = await formNow(); return id !== null && id !== not ? id : null; }, 60_000, 300);
    const form = await otherForm(null);
    if (form === null) throw new Error('nobody was asked the rest');
    const headers = await asked.w.page(() => [...document.querySelectorAll('[data-question-header]')].map((e) => e.textContent));
    check(headers.includes('HIPAA'), '1c-the-person-is-asked-the-rest', JSON.stringify(headers));
    for (const [i, name] of headers.entries()) await asked.w.press(`[data-deck-question="${i}"] [data-question-option="${name === 'HIPAA' ? 'No' : 'Not sure'}"]`);
    await asked.w.shot('01-the-person-is-asked-the-rest');
    await asked.w.press('[data-action="deck-submit"]');
    check((await until(() => given() === 'Q-CARD-DATA yes agent; Q-HEALTH-PHI no person', 20_000, 200)) === true, '1d-the-persons-no-is-saved-as-theirs', given());
    // The next ones are put aside: that ends the asking.
    if ((await otherForm(form)) === null) throw new Error('the next questions did not come');
    await asked.w.press('[data-action="question-dismiss"]');
    check((await until(async () => ((await formNow()) === null ? 'none' : null), 20_000, 300)) === 'none', '1e-put-aside-nobody-is-asked-again');

    await tab('workspace');
    const PCI = '[data-obligation="OBL-PCI-DSS"]';
    const applies = await waitFor(`[data-compliance-group="applies"] ${PCI}`);
    if (applies) await press(`${PCI} [data-action="toggle-obligation"]`);
    check(applies && (await until(async () => (await text(`${PCI} [data-seen-in]`)) === 'src/pay.ts:2', 10_000, 200)) === true, '1f-its-result-is-what-applies-with-the-file-that-shows-it', await text('main'));
    await shot('02-which-obligations-apply');

    const gap = await personRuns('shop', GAP, { controls: [...GAPS.controls, WITH_A_KEY] });
    check(gap.run.end === 'report' && onlyReport('repo-gap-review', gap.was), '1g-the-gap-review-writes-its-report-and-nothing-else', JSON.stringify(gap));
    check((await openReport(GAP)) === true && (await text('[data-finding="CTRL-TENANT-01"]'))?.includes('src/orders.ts:1') === true, '1h-its-report-opens-on-the-gap-with-its-place', await text('[data-report]'));
    claimsNothing('1i-the-gap-review-claims-nothing', 'shop', reports('shop').find((f) => f.includes('repo-gap-review')));
    await shot('03-the-gap-review');
    const LEFT_OUT = '[data-finding="CTRL-APP-01"]', said = [await text('[data-report-left-out]') ?? '', await text(LEFT_OUT) ?? ''];
    const inFile = readFileSync(join(folders.shop, '.ai', 'compliance', 'reports', reports('shop').find((f) => f.includes('repo-gap-review'))), 'utf8');
    check(said[0].includes('Genie left out the words of one finding, because they may hold a secret: src/pay.ts:1.') && said[1].includes('because it may hold a secret (src/pay.ts:1)') && said[1].includes('This payment is started without a limit') && !`${said}${inFile}`.includes(MADE_UP), '1i2-a-key-is-not-saved-and-the-page-says-where', JSON.stringify(said));
    for (const width of [1440, 480]) for (const look of ['light', 'dark']) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await page((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); }, look);
        await sleep(500);
        await page((s) => document.querySelector(s)?.scrollIntoView({ block: 'end' }), LEFT_OUT);
        await shot(`03-a-key-was-left-out-${width}-${look}`);
        await page((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), '[data-report-left-out]');
        await shot(`03-a-key-was-left-out-top-${width}-${look}`);
    }
    await page(() => { document.documentElement.classList.remove('dark'); document.documentElement.setAttribute('data-theme', 'light'); });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await press('[data-report-left-out] [data-action="open-place"]');
    check((await waitFor('[data-file-tab="src/pay.ts"]')) === true, '1i3-its-place-opens-the-file', await text('main'));
    await shot('03-a-key-was-left-out-its-file');
    await openTab('shop');

    let chosen = [];
    // The agent names an owner too: that is nobody's word, so it must not be in the plan.
    const plan = await personRuns('shop', PLAN, { controls: [] }, async () => {
        if (!(await waitFor('[data-form-control]'))) throw new Error('there are no controls to choose from');
        await press(`${card(PLAN)} [data-action="choose-applying"]`);
        for (const id of WRAPPING) if (!(await page((s) => document.querySelector(s).checked, `[data-form-control="${id}"] input[type="checkbox"]`))) await press(`[data-form-control="${id}"] input[type="checkbox"]`);
        for (const [width, name] of [[1280, 'at-desktop-width'], [1024, 'in-a-narrow-window']]) {
            await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await sleep(500);
            const list = await page(roomBetweenRows, WRAPPING);
            check(list.rows > 5 && list.tall === WRAPPING.length && (width < 1280 || list.wrapped === WRAPPING.length) && list.tight.length === 0, `1j-the-controls-keep-apart-${name}`, JSON.stringify(list));
            await page((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), `[data-form-control="${WRAPPING[1]}"]`);
            await shot(`04-the-controls-${name}`);
        }
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        const applying = await page(() => [...document.querySelectorAll('[data-form-control]')].filter((e) => e.querySelector('input[type="checkbox"]').checked).map((e) => e.getAttribute('data-form-control')));
        for (const id of applying.slice(2)) await press(`[data-form-control="${id}"] input[type="checkbox"]`);
        chosen = applying.slice(0, 2);
        await typeInto(`input[data-form-owner="${chosen[0]}"]`, 'Office manager');
        theAgentAnswers({ controls: [{ id: chosen[0], owner: 'Robin Example', seen: [CODE] }] });
    });
    check(chosen.length === 2 && plan.run.end === 'report' && onlyReport('evidence-plan', plan.was), '1j-the-evidence-plan-writes-its-report-and-nothing-else', JSON.stringify(plan));
    const planned = (await openReport(PLAN)) === true && await waitFor(`[data-table-row="${chosen[0]}"]`) ? await rows() : [];
    const ownerOf = (id) => planned.find((r) => r.key === id)?.owner ?? '';
    check(planned.length === 2 && ownerOf(chosen[0]).includes('Office manager') && ownerOf(chosen[1]).includes('Not named yet') && planned.every((r) => r.evidence.length > 20 && r.cadence.length > 20) && !JSON.stringify(planned).includes('Robin'), '1k-its-report-has-owner-evidence-and-how-often', JSON.stringify(planned));
    claimsNothing('1l-the-evidence-plan-claims-nothing', 'shop', reports('shop').find((f) => f.includes('evidence-plan')));
    await shot('04-the-evidence-plan');

    const draft = await personRuns('shop', ASKED, DRAFT, async () => {
        await typeInto(`${card(ASKED)} textarea`, QUESTIONS.join('\n'));
        if (!(await waitFor('[data-form-question="3"]'))) throw new Error('the questions were not taken apart');
    });
    check(draft.run.end === 'report' && onlyReport('customer-questionnaire', draft.was), '1m-the-questionnaire-writes-its-report-and-nothing-else', JSON.stringify(draft));
    const drafted = (await openReport(ASKED)) === true && await waitFor('[data-table-row="3"]') ? await rows() : [];
    check(drafted.length === 3 && drafted[0].implemented.includes('src/login.ts:1') && drafted[1].implemented.includes('Nothing listed') && drafted[2].planned.includes('Nothing listed') && drafted.every((r) => r.unverified.length > 20), '1n-its-report-keeps-what-is-done-planned-and-unverified-apart', JSON.stringify(drafted));
    claimsNothing('1o-the-questionnaire-claims-nothing', 'shop', reports('shop').find((f) => f.includes('customer-questionnaire')));
    await shot('05-the-questionnaire');

    // ── 2. AN AGENT STARTS THE GAP REVIEW, over MCP, with the key Genie gave it ──
    say('2 an agent starts the gap review over MCP');
    writeFileSync(RECORD, '');
    await page((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), AGENTS.shop.id);
    const door = await until(() => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => r.servers?.genie).find((s) => s?.enabled && s.bearer), 60_000, 200);
    if (!door) throw new Error('the agent was not given Genie\'s MCP server');
    // From here its turns answer again, also the one its mail wakes it to.
    rmSync(RECORD, { force: true });
    let session = null, calls = 0;
    const post = async (body) => {
        const r = await fetch(door.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...door.headers, Authorization: `Bearer ${door.bearer}`, ...(session ? { 'Mcp-Session-Id': session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
        const answer = await r.text(), line = answer.split('\n').find((l) => l.startsWith('data:'));
        session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : answer); } catch { return null; }
    };
    await post({ jsonrpc: '2.0', id: ++calls, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'compliance-journey', version: '1' } } });
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const tool = async (name, args) => {
        const said = (await post({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name, arguments: args } }))?.result?.content?.[0]?.text;
        if (typeof said !== 'string') throw new Error(`${name} ${args.action} gave no answer`);
        return JSON.parse(said);
    };
    /** Genie's mails to this agent about a run, those it has read too. */
    const mails = async () => ((await tool('agentinbox', { action: 'receive', cursor: 0, limit: 100, acknowledge: false })).messages ?? []).map((m) => m.text).filter((t) => t.startsWith('Genie: ') && t.includes('Repo gap review'));

    const flows = await tool('compliance', { action: 'flows' });
    check([APPLY, GAP, PLAN, ASKED].every((id) => JSON.stringify(flows).includes(`"${id}"`)), '2a-the-tool-lists-the-four-flows', JSON.stringify(flows));
    check((await mails()).length === 0, '2b-no-mail-yet-a-persons-runs-send-none');
    await runsTab();
    const known = (await runsNow()).length, before = filesOf('shop'), had = reports('shop');
    theAgentAnswers(GAPS);
    const started = await tool('compliance', { action: 'run', flow: GAP });
    check(started.ok === true && started.started === 'Repo gap review', '2c-the-agent-starts-it-with-the-tool', JSON.stringify(started));
    const run = await nextRun(known);
    check(run?.end === 'report' && run.text.includes('an agent') && onlyReport('repo-gap-review', changed(before, filesOf('shop'))), '2d-its-report-is-there-and-the-page-says-that-an-agent-started-it', JSON.stringify({ run, was: changed(before, filesOf('shop')) }));
    const fresh = reports('shop').find((f) => !had.includes(f)) ?? '';
    const mail = await until(async () => { const got = await mails(); return got.length > 0 ? got : null; }, 30_000, 300) ?? [];
    check(fresh !== '' && mail.length === 1 && mail[0].includes(`.ai/compliance/reports/${fresh}`), '2e-one-mail-tells-it-how-it-ended-and-where-the-report-is', JSON.stringify(mail));
    const result = await tool('compliance', { action: 'result', id: fresh.replace(/[.]md$/, '') });
    check(result.ok === true && JSON.stringify(result).includes('src/orders.ts:1'), '2f-the-tool-reads-the-report', JSON.stringify(result));
    await shot('06-started-by-an-agent');

    // ── 3. A REPO ON GITHUB, NOTHING IGNORED: the warning holds the report ──
    say('3 the warning holds the write');
    await openTab('storefront');
    const ignored = () => spawnSync('git', ['check-ignore', '-q', '.ai/compliance/reports/x.md'], { cwd: folders.storefront, windowsHide: true }).status === 0;
    const WAITS = '[data-compliance-waiting]';
    const SAYS = WIN ? 'Genie cannot tell whether this repo is public.' : 'This repo is public.';
    const settled = async (option) => (await until(() => text(`[data-compliance-settled="${option}"]`), 20_000, 200)) ?? '';
    const answerWaiting = async (option) => { await press(`[data-waiting-option="${option}"]`); return settled(option); };
    /** A person runs the gap review there; it ends in the warning. */
    const heldRun = async (name) => {
        const held = await personRuns('storefront', GAP, GAPS);
        const warned = (await waitFor(WAITS)) === true ? await text(WAITS) : '';
        // Long enough for a write that did not wait to be there.
        await sleep(1_500);
        check(held.run.end === 'waits' && warned.includes(SAYS) && warned.includes('storefront'), `${name}-the-warning-waits-and-says-why`, JSON.stringify({ run: held.run, warned }));
        return changed(untouched, filesOf('storefront'));
    };
    check(!ignored() && !existsSync(join(folders.storefront, '.ai', 'compliance')), '3a-git-ignores-none-of-it-and-nothing-is-there-yet');
    const untouched = filesOf('storefront');

    const one = await heldRun('3b');
    check(one.length === 0, '3c-nothing-is-on-disk-while-it-waits', JSON.stringify(one));
    await shot('07-the-warning-holds-the-report');
    const dropped = await answerWaiting('drop');
    await sleep(1_500);
    check(dropped === 'Nothing was saved.' && changed(untouched, filesOf('storefront')).length === 0 && (await runsNow())[0]?.end === 'no_report', '3d-dont-save-leaves-nothing-behind', JSON.stringify({ dropped, was: changed(untouched, filesOf('storefront')), run: (await runsNow())[0] }));
    await shot('08-not-saved');

    const two = await heldRun('3e');
    check(two.length === 0, '3f-asked-again-and-still-nothing-on-disk', JSON.stringify(two));
    if (PHONE) await onThePhone();
    const saved = await answerWaiting('ignore');
    const now = changed(untouched, filesOf('storefront')), left = now.filter((f) => f !== '~.gitignore' && f !== '+.gitignore');
    check(saved.startsWith('Saved.') && onlyReport('repo-gap-review', left) && now.length === 2, '3g-once-the-person-answers-the-report-is-there', JSON.stringify({ saved, now }));
    check(ignored() && !git(folders.storefront, 'status', '--porcelain', '-uall').includes('.ai/compliance'), '3h-and-git-leaves-it-out');
    check((await openReport(GAP)) === true && (await text('[data-finding="CTRL-TENANT-01"]'))?.includes('src/orders.ts:1') === true, '3i-it-opens-like-any-other', await text('main'));
    await shot('09-saved-and-opened');

    /** The same warning, still waiting, on the owner's phone. */
    async function onThePhone() {
        const { chromium, devices } = await import('playwright-core');
        const { answerPairOnDesktop } = await import('./mobile-proof/genie-cdp.mjs');
        const act = (action) => page((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
        await act({ kind: 'settings.set', key: 'remote_access', value: true });
        await until(async () => (await page(() => window.genieTest.features.snapshot().then((d) => d.remote))).url, 30_000);
        const pin = (await act({ kind: 'remote.issuePin' })).pin?.code;
        const spki = createHash('sha256').update(new X509Certificate(readFileSync(join(h.genie, 'runtime', 'mobile-tls', 'cert.pem'))).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
        phone = await chromium.launchPersistentContext(join(h.root, 'phone'), { ...devices['Pixel 7'], executablePath: process.env.CHROMIUM, headless: true, args: ['--no-sandbox', `--host-resolver-rules=MAP ${PHONE_NAME} ${process.env.TAILNET_IP}`, `--ignore-certificate-errors-spki-list=${spki}`] });
        const p = phone.pages()[0] ?? await phone.newPage();
        await p.goto(`https://${PHONE_NAME}:7421/mobile#pin=${pin}`);
        await answerPairOnDesktop({ call: page }, true);
        await p.waitForSelector('[data-mobile-ws="storefront"]', { timeout: 30_000 });
        await p.tap('[data-mobile-ws="storefront"]');
        await p.tap('[data-action="open-compliance"]');
        const there = await p.waitForSelector(WAITS, { timeout: 30_000 }).then(() => true, () => false);
        const seen = await p.evaluate((sel) => { const w = document.querySelector(sel), m = document.querySelector('[data-mobile-scroll]'); return { says: w?.textContent ?? '', small: [...(w?.querySelectorAll('button') ?? [])].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44 || r.width < 44).length, wide: m.scrollWidth > m.clientWidth + 1 }; }, WAITS);
        check(there && seen.says.includes(SAYS) && seen.small === 0 && !seen.wide, '3p-the-phone-shows-the-same-warning-and-a-thumb-hits-each-answer', JSON.stringify(seen));
        await sleep(700);
        await p.screenshot({ path: join(OUT, '10-phone-the-warning.png') });
        say('shot 10-phone-the-warning.png');
        await phone.close();
        phone = null;
    }
} catch (error) {
    check(false, 'the-check-threw', error instanceof Error ? error.stack ?? error.message : String(error));
}
await finish();
