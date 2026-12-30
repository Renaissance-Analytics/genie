#!/usr/bin/env node
/**
 * THE DASHBOARD'S ROWS STAND WHERE THEY ARE (Tynn #1525), in the real app, whatever comes or goes above them by itself or by a press:
 *
 *   1. Questions nobody waits for: the page opens with both "Dismiss all" buttons.
 *   2. "Dismiss all stale" is refused (the host had put them aside a moment before): it is said at once, on top of everything, whole, and
 *      stays until it is put away; no row moves, also when it goes.
 *   3. "Dismiss all older" is done, and its button goes.
 *   4. An agent is taken over in a terminal: the legend of the marks comes.
 *   5. Agents set to work: more is counted in the header.
 *
 *   node scripts/dashboard-still-cdp.mjs [out-dir]     each at a window of 1440, 1050 and 480, each from a fresh start
 *
 * Every frame's table head, tabs and rows are measured (scripts/cdp-still.mjs), not only the two ends. In 4 and 5 an agent's row may go to
 * another place in the list for what it now is, so there the table's head and the tabs are what must stand.
 * One picture of each state. `### dashboard-still <check>=PASS|FAIL`, then `### dashboard-still=`.
 */
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mainWindow } from './cdp-main-window.mjs';
import { movesInWords, readStill, watchStill } from './cdp-still.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' && process.env.CI !== 'true') {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.DASHBOARD_STILL_CDP_PORT ?? 9583);
const WIN = process.platform === 'win32', OS = WIN ? 'windows' : 'linux';
const OUT = resolve(process.argv[2] ?? 'ci-out/dashboard-still');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### dashboard-still ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const NAMES = ['release-captain', 'docs-gardener', 'flaky-test-hunter', 'api-contract-keeper', 'search-indexer', 'schema-cartographer'];
const AGENTS = NAMES.map((name, i) => ({ name, id: `agent_${(0xd0 + i).toString(16).repeat(16)}` }));
const DAY = 24 * 60 * 60_000, BOARD = '[data-surface="dashboard"]';
const WATCHED = { head: [`${BOARD} [data-dashboard-columns]`, 'data-dashboard-columns'], tab: [`${BOARD} [data-dashboard-tab]`, 'data-dashboard-tab'], row: [`${BOARD} [role="row"][data-agent]`, 'data-agent'] };
const stub = resolve('scripts/stub-codex.mjs');
chmodSync(stub, 0o755);
const PLAN = join(tmpdir(), 'genie-stub-codex-plan');

async function at(width, height) {
    const as = `${width}`, began = Date.now();
    const root = mkdtempSync(join(tmpdir(), 'dashboard-still-')), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), workspace = join(root, 'northwind');
    for (const dir of [runtime, workspace, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'Northwind' })}\n`);
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'northwind', path: workspace }]));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify(AGENTS.map((a) => ({ id: a.id, workspaceId: 'northwind', provider: 'codex', name: a.name, instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }))));
    writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    // Two of an agent that is there no more, one of an agent that is: all three older than a day.
    const asked = (id, agent, what) => ({ id, key: id, agentId: agent.id, agentName: agent.name, workspaceId: 'northwind', questions: [{ header: what, question: `${what}: which one?`, options: [{ label: 'The first' }, { label: 'The second' }] }], priority: 'normal', askedAt: new Date(began - 2 * DAY).toISOString() });
    const gone = { id: `agent_${'9a'.repeat(16)}`, name: 'changelog-writer' };
    writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], questions: [asked('q_still0001', gone, 'Changelog'), asked('q_still0002', gone, 'Release date'), asked('q_still0003', AGENTS[1], 'Docs')] }));
    seedWhatsNewSeen(genie);
    const env = {
        ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie,
        XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub,
    };
    const log = join(OUT, `electron-${as}.log`), out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
    if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const app = spawn(createRequire(import.meta.url)('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
    const hostPid = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const stop = async () => {
        const host = hostPid();
        if (WIN) return (await endOwnRun({ app, hostPid: host, since: began })).ok;
        for (const signal of ['SIGTERM', 'SIGKILL']) {
            try { process.kill(-app.pid, signal); } catch { /* gone */ }
            if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
            await sleep(3_000);
        }
        return host === null || !alive(host);
    };
    let p = null;
    const shot = (name) => p.shot(join(OUT, `${OS}-${as}-${name}.png`));
    const there = (selector) => p.evaluate((s) => document.querySelector(s) !== null, selector);
    const press = (selector) => p.evaluate((s) => { const b = document.querySelector(s); if (!b || b.disabled) return false; b.click(); return true; }, selector);
    const act = (action) => p.evaluate((a) => window.genieTest.features.act(a).then(() => 'ok', (e) => String(e?.message ?? e)), action);
    /** What `happens` moves of what is named: nothing, in any frame from before it until a second and a half after it. */
    const stands = async (name, names, happens) => {
        await p.evaluate((s) => { document.querySelector(s)?.closest('main')?.scrollTo(0, 0); }, BOARD);
        await watchStill(p, Object.fromEntries(names.map((n) => [n, WATCHED[n]])), BOARD);
        await sleep(700);
        const came = await happens();
        await sleep(1_500);
        const seen = await readStill(p), words = movesInWords(seen.moves);
        check(came === true, `${name}-CONTROL-it-happened`, came === true ? '' : came);
        check(seen.things >= names.length && words === '', name, words === '' ? { stood: seen.things } : words);
    };
    try {
        const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
        if (!target) throw new Error('the window never appeared on its debugger port');
        p = await Page.connect(target.webSocketDebuggerUrl);
        await waitForPageProbe(p);
        await p.size(width, height);
        await closeWhatsNew((e) => p.evaluate(e));
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
        const STALE = `${BOARD} [data-action="deck-dismiss-stale"]`, OLDER = `${BOARD} [data-action="deck-dismiss-older"]`, REFUSED = '[data-page-foot] [data-deck-refusal="deck:stale"]';
        // The agents of this machine have not run yet: "Stopped" lists them, so there are rows to stand still.
        await until(() => press(`${BOARD} [data-dashboard-controls] [data-dashboard-filter="stopped"]`), 30_000);
        const ready = await until(async () => (await there(STALE)) && (await there(OLDER)) && (await p.evaluate((s) => document.querySelectorAll(s).length, WATCHED.row[0])) >= AGENTS.length, 60_000);
        check(Boolean(ready), `${as}-1-CONTROL-both-buttons-are-there`);
        await sleep(2_000);
        const buttons = await p.evaluate((...list) => list.map((s) => { const b = document.querySelector(s)?.getBoundingClientRect(); const hit = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null; return b ? { right: Math.round(b.right), room: Math.round(document.querySelector(s).closest('[data-dashboard-controls]')?.getBoundingClientRect().right ?? window.innerWidth), presses: hit !== null && document.querySelector(s).contains(hit), title: document.querySelector(s).title } : null; }), STALE, OLDER);
        check(buttons.every((b) => b !== null && b.right <= b.room && b.presses && b.title !== ''), `${as}-1b-each-can-be-pressed`, buttons);
        await shot('1-both-dismiss-buttons');

        await stands(`${as}-2-no-row-moves-when-dismiss-all-is-refused`, ['head', 'tab', 'row'], async () => {
            // The host puts them aside first; the press, in the same moment, finds none of them left.
            const done = p.evaluate((s) => { const first = window.genieTest.features.act({ kind: 'deck.dismissStale', ids: ['q_still0001', 'q_still0002'] }).then(() => 'ok', (e) => String(e?.message ?? e)); document.querySelector(s).click(); return first; }, STALE);
            const said = await until(() => there(REFUSED), 10_000, 100);
            return (await done) === 'ok' && said ? true : { act: await done, said: Boolean(said) };
        });
        const refusal = await p.evaluate((s) => {
            const el = document.querySelector(s);
            if (!el) return null;
            const range = document.createRange(); range.selectNodeContents(el);
            const b = range.getBoundingClientRect(), on = [[b.left + 3, b.top + 3], [b.right - 3, b.bottom - 3], [(b.left + b.right) / 2, (b.top + b.bottom) / 2]].map(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit !== null && (el.contains(hit) || el.parentElement.contains(hit) && el.parentElement.getAttribute('role') === 'alert'); });
            return { text: el.textContent.trim(), alert: el.closest('[role="alert"]') !== null, inside: b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight, onTop: on.every(Boolean), whole: el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 };
        }, REFUSED);
        check(refusal !== null && /nothing was dismissed/.test(refusal.text) && refusal.alert && refusal.inside && refusal.onTop && refusal.whole, `${as}-2b-the-refusal-is-read-whole`, refusal);
        await shot('2-refused');
        await sleep(6_000);
        check(await there(REFUSED), `${as}-2c-and-stays-until-it-is-put-away`);
        await stands(`${as}-2d-no-row-moves-when-it-is-put-away`, ['head', 'tab', 'row'], async () => {
            const pressed = await press('[data-page-foot] [data-action="deck-refusal-dismiss"]');
            return pressed && await until(async () => !(await there(REFUSED)), 5_000, 100) ? true : { pressed };
        });

        await stands(`${as}-3-no-row-moves-when-dismiss-all-older-is-done`, ['head', 'tab', 'row'], async () => {
            const pressed = await press(OLDER);
            return pressed && await until(async () => !(await there(OLDER)), 15_000, 100) ? true : { pressed };
        });
        await shot('3-nothing-to-dismiss');

        await stands(`${as}-4-nothing-moves-when-the-legend-comes`, ['head', 'tab'], async () => {
            const taken = await p.evaluate((id) => window.genieTest.takeOver(id).then((r) => r, (e) => String(e)), AGENTS[5].id);
            return await until(() => there(`${BOARD} [data-legend]`), 40_000, 200) ? true : { taken };
        });
        await shot('4-the-legend');

        const chips = () => p.evaluate((s) => [...document.querySelectorAll(`${s} [data-view-header] [data-chip]`)].map((c) => c.getAttribute('data-chip')), BOARD);
        const were = await chips();
        await stands(`${as}-5-nothing-moves-when-more-is-counted`, ['head', 'tab'], async () => {
            writeFileSync(PLAN, JSON.stringify({ owner: process.pid, steps: [{ content: 'Move the tables to the new schema', status: 'in_progress' }] }));
            for (const a of AGENTS.slice(0, 2)) {
                await p.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then(() => 'ok', (e) => String(e)), a.id);
                await until(() => p.evaluate((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), a.id), 40_000);
                await p.evaluate((id) => window.genieTest.prompt(id, 'go on').then(() => 'ok', (e) => String(e)), a.id);
            }
            return await until(async () => (await chips()).filter((c) => !were.includes(c)).length > 0, 30_000, 200) ? true : { were, now: await chips() };
        });
        await shot('5-more-counted');
        console.log(`    ${as}: counted ${were.join(', ') || 'nothing'}, then ${(await chips()).join(', ')}`);
    } catch (error) {
        check(false, `${as}-the-run-finished`, error instanceof Error ? error.stack : String(error));
        try { await p?.shot(join(OUT, `${OS}-${as}-99-at-the-failure.png`)); } catch { /* gone */ }
    } finally {
        p?.close();
        rmSync(PLAN, { force: true }); rmSync(`${PLAN}.result`, { force: true });
        check(await stop(), `${as}-z-everything-started-is-ended`);
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    }
}

for (const [width, height] of [[1440, 900], [1050, 800], [480, 900]]) await at(width, height);
console.log(`### dashboard-still=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
