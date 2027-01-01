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
 *   6. The numbers on the tabs (Tynn #1611): none, 9, 10, 99 and 100 of each, each from a fresh start, move no tab at 1440, 1100 and 480, the
 *      chat closed and open; and what needs the person is told from what is new without a title or a colour, alone and together.
 *
 *   node scripts/dashboard-still-cdp.mjs [out-dir]     each at a window of 1440, 1050 and 480, each from a fresh start
 *   7. The Activity tab (Tynn #1134): while somebody types a search, letter by letter, and when only what is new is shown, its controls and its
 *      columns stand where they are, at 1440, 1280, 1050 and 480; a name cut in the middle has no hole. DASHBOARD_STILL_ONLY=7 runs this one alone.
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
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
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

/** A Genie of its own, on a home with the six agents and what `seed` puts there. */
async function started(as, seed) {
    const began = Date.now();
    const root = mkdtempSync(join(tmpdir(), 'dashboard-still-')), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), workspace = join(root, 'northwind');
    for (const dir of [runtime, workspace, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'Northwind' })}\n`);
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'northwind', path: workspace }]));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify(AGENTS.map((a) => ({ id: a.id, workspaceId: 'northwind', provider: 'codex', name: a.name, instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }))));
    seedSettings(genie, { theme: 'dark' });
    seed({ genie, runtime, began });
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
    const page = async () => {
        const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
        if (!target) throw new Error('the window never appeared on its debugger port');
        const p = await Page.connect(target.webSocketDebuggerUrl);
        await waitForPageProbe(p);
        return p;
    };
    const end = async (p) => {
        p?.close();
        rmSync(PLAN, { force: true }); rmSync(`${PLAN}.result`, { force: true });
        check(await stop(), `${as}-z-everything-started-is-ended`);
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    };
    return { page, end };
}

async function at(width, height) {
    const as = `${width}`;
    const { page, end } = await started(as, ({ runtime, began }) => {
        // Two of an agent that is there no more, one of an agent that is: all three older than a day.
        const asked = (id, agent, what) => ({ id, key: id, agentId: agent.id, agentName: agent.name, workspaceId: 'northwind', questions: [{ header: what, question: `${what}: which one?`, options: [{ label: 'The first' }, { label: 'The second' }] }], priority: 'normal', askedAt: new Date(began - 2 * DAY).toISOString() });
        const gone = { id: `agent_${'9a'.repeat(16)}`, name: 'changelog-writer' };
        writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], questions: [asked('q_still0001', gone, 'Changelog'), asked('q_still0002', gone, 'Release date'), asked('q_still0003', AGENTS[1], 'Docs')] }));
    });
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
        p = await page();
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
        await end(p);
    }
}

// ── 6. THE NUMBERS ON THE TABS ──
const stood = [];
/** `news` events nobody has seen, the first `asks` of them asking the person; `pins`; or, `alert`, a leaked secret still open whose row was seen: it needs the person and nothing is new. */
async function counted(name, { news = 0, asks = 0, pins = 0, alert = false }, said, pictures) {
    const as = `6-${name}`;
    const { page, end } = await started(as, ({ genie, runtime, began }) => {
        const who = AGENTS[1], from = { agentId: who.id, agentName: who.name, workspaceId: 'northwind', workspaceName: 'Northwind' };
        writeFileSync(join(runtime, 'pins.json'), JSON.stringify({ v: 1, pins: Array.from({ length: pins }, (_, i) => ({ id: `pin_n${i}`, kind: 'info', title: `Note ${i + 1}`, text: `Note ${i + 1}.`, ...from, at: began - i * 60_000, pinnedAt: began - i * 60_000, rev: 1, seen: i === 0 ? 0 : 1 })) }));
        const rows = Array.from({ length: news }, (_, i) => ({ id: `count:${i}`, kind: i < asks ? 'question' : 'finished', workspaceId: 'northwind', agentId: who.id, who: who.name, detail: i < asks ? 'Which one?' : 'Finished', at: began - (i + 1) * 60_000 }));
        const seen = {};
        if (alert) {
            const key = 'acme/storefront:secret-scanning:3', about = { ref: 'acme/storefront#3', title: 'Example API token in a fixture', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/secret-scanning/3' }, when = began - 60_000;
            writeFileSync(join(genie, 'security-notices.json'), JSON.stringify({ alerts: [{ key, ...about, at: when, handled: null, github: { state: 'open', reason: null } }], dismissed: [] }));
            rows.push({ id: 'count:alert', kind: 'ghsecurity', workspaceId: null, agentId: null, who: null, detail: 'Security alert', at: when, about: [{ ...about, deckId: `genie:security:${key}` }] });
            seen.owner = ['count:alert'];
        }
        writeFileSync(join(genie, 'activity-log.json'), JSON.stringify({ version: 1, rows, seen }));
    });
    let p = null;
    try {
        p = await page();
        await p.size(1440, 900);
        await closeWhatsNew((e) => p.evaluate(e));
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
        const TOP = `${BOARD} [data-dashboard-top]`;
        const read = () => p.evaluate((top) => [...['activity-new', 'activity-needs', 'pins-count'].map((x) => document.querySelector(`${top} [data-${x}]`)?.textContent.match(/^[0-9]+[+]?/)?.[0] ?? null), document.querySelectorAll(`${top} [data-dashboard-tab]`).length], TOP);
        const right = await until(async () => JSON.stringify(await read()) === JSON.stringify([...said, 4]), 60_000, 300);
        check(Boolean(right), `${as}-CONTROL-the-numbers-are-said`, await read());
        const hands = await p.evaluate((top) => ['new', 'needs'].map((x) => (document.querySelector(`${top} [data-activity-${x}] svg`)?.getBoundingClientRect().width ?? 0) > 5), TOP);
        check(hands[0] === false && hands[1] === (said[1] !== null), `${as}-what-needs-the-person-has-a-hand-and-what-is-new-has-none`, hands);
        // What needs the person, and a pin not looked at, are filled in their colour; what is new is as quiet as how many agents there are.
        const [quiet, ...grounds] = await p.evaluate((top) => ['agents-count', 'activity-new', 'activity-needs', 'pins-count'].map((x) => { const e = document.querySelector(`${top} [data-${x}]`); return e && getComputedStyle(e).backgroundColor; }), TOP);
        check(Boolean(quiet) && grounds.every((ground, i) => ground === null || (ground === quiet) === (i === 0)), `${as}-what-needs-the-person-and-a-new-pin-are-filled-and-what-is-new-is-quiet`, [quiet, ...grounds]);
        for (const [width, over] of [[1440, false], [1100, false], [480, false], [480, true]]) {
            await p.size(width, 900); await sleep(500);
            if (over) check(await p.evaluate(() => { const b = document.querySelector('[data-chat-strip]'); b?.click(); return b !== null; }), `${as}-CONTROL-the-chat-opens-over-it`);
            await sleep(over ? 700 : 0);
            stood.push({ name, where: `${width}${over ? '-chat-opened' : ''}`, ...await p.evaluate((top) => {
                const bar = document.querySelector(top).getBoundingClientRect(), tabs = [...document.querySelectorAll(`${top} [data-dashboard-tab]`)].map((e) => e.getBoundingClientRect());
                return { left: tabs.map((b) => Math.round(b.left * 10) / 10), whole: tabs.every((b) => b.left >= bar.left && b.right <= bar.right) };
            }, TOP) });
            if (over) for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        }
        if (pictures) for (const [theme, width] of [['dark', 1440], ['dark', 480], ['light', 480], ['light', 1440]]) {
            await p.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), theme);
            const lit = await until(() => p.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, theme === 'dark'), 10_000);
            check(Boolean(lit), `${as}-CONTROL-${width}-is-${theme}`);
            await p.size(width, 900); await sleep(600);
            await p.shot(join(OUT, `${OS}-${as}-${width}-${theme}.png`));
        }
    } catch (error) {
        check(false, `${as}-the-run-finished`, error instanceof Error ? error.stack : String(error));
    } finally {
        await end(p);
    }
}

// ── 7. THE ACTIVITY TAB WHILE SOMEBODY TYPES ──
async function typed() {
    const as = '7-activity';
    const { page, end } = await started(as, ({ genie, runtime, began }) => {
        const KINDS = ['replied', 'plans', 'finished'], LONG = ['storefront-release-captain', 'storefront-release-checker', 'invoicing-rounding-keeper'];
        const rows = Array.from({ length: 107 }, (_, i) => { const a = AGENTS[i % AGENTS.length]; return { id: `day:${i}`, kind: KINDS[i % 3], workspaceId: 'northwind', ...(i % 3 === 0 ? { agentId: null, who: LONG[(i % 9) / 3] } : { agentId: a.id, who: a.name }), detail: 'Replied', context: i % 2 ? 'The settings page saves on blur.' : 'Nothing left to do.', at: began - (i + 1) * 40 * 60_000 }; });
        const who = AGENTS[3], text = 'Which rounding should invoices follow?';
        rows.unshift({ id: 'day:ask', kind: 'question', workspaceId: 'northwind', agentId: who.id, who: who.name, detail: text, deckId: 'q_still01', at: began - 60_000 });
        writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], questions: [{ id: 'q_still01', key: 'q_still01', agentId: who.id, agentName: who.name, workspaceId: 'northwind', questions: [{ header: 'Rounding', question: text, options: [{ label: 'Half-up' }, { label: 'Half-even' }] }], priority: 'normal', askedAt: new Date(began - 60_000).toISOString() }] }));
        writeFileSync(join(genie, 'activity-log.json'), JSON.stringify({ version: 1, rows, seen: { owner: rows.slice(20).map((r) => r.id) } }));
    });
    let p = null;
    try {
        p = await page();
        await p.size(1440, 900);
        await closeWhatsNew((e) => p.evaluate(e));
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
        const press = (s) => p.evaluate((x) => { const b = document.querySelector(x); if (!b || b.disabled) return false; b.click(); return true; }, s);
        await until(() => press(`${BOARD} [data-dashboard-tab="activity"]`), 60_000);
        const count = () => p.evaluate(() => document.querySelectorAll('[data-activity-row]').length);
        check(Boolean(await until(async () => (await count()) > 50, 30_000)), `${as}-CONTROL-a-full-list`, await count());
        check(Boolean(await until(() => p.evaluate(() => document.querySelector('[data-activity-act="answer"]') !== null), 30_000)), `${as}-CONTROL-a-row-with-a-press`);
        // Each control and each column's head: its left, top, width and height.
        const places = () => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-activity-filters] button, [data-activity-filters] [data-activity-workspace], [data-activity-search], [data-activity] [role="columnheader"]')].map((e, i) => {
            const b = e.getBoundingClientRect(), name = [...e.attributes].filter((a) => a.name.startsWith('data-activity')).map((a) => a.name.slice(14) + (a.value && a.name !== 'data-activity-workspace' ? `=${a.value}` : ''))[0] ?? `in-the-search-${i}`;
            return [name, [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10)];
        }).filter(([name]) => !name.startsWith('in-the-search'))));
        const moved = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !a[k] || !b[k] || a[k].some((v, i) => Math.abs(v - b[k][i]) > 0.15)).map((k) => [k, a[k] ?? null, b[k] ?? null]);
        for (const width of [1440, 1280, 1050, 480]) {
            await p.size(width, 900); await sleep(700);
            const first = await places(), seen = [];
            await p.evaluate(() => { const f = document.querySelector('[data-activity-search] input'); f.focus(); f.select(); });
            for (const letter of 'nothing like it') {
                await p.send('Input.insertText', { text: letter }); await sleep(120);
                const now = moved(first, await places()); if (now.length > 0) seen.push([letter, now.slice(0, 3)]);
            }
            check(await count() === 0, `${as}-CONTROL-nothing-matches-at-${width}`, await count());
            await p.shot(join(OUT, `${OS}-${as}-typed-${width}.png`));
            check(Object.keys(first).length >= 14 && seen.length === 0, `${as}-nothing-moves-while-somebody-types-at-${width}`, seen.length === 0 ? { stood: Object.keys(first).length } : seen.slice(0, 2));
            await p.evaluate(() => { const f = document.querySelector('[data-activity-search] input'); f.focus(); f.select(); });
            await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 }); await sleep(400);
            check(await count() > 50, `${as}-CONTROL-emptied-it-shows-all-at-${width}`, await count());
            check(await press('[data-activity-unseen-only]'), `${as}-CONTROL-only-what-is-new-at-${width}`); await sleep(300);
            const only = moved(first, await places()); check(only.length === 0 && await count() < 50, `${as}-nor-when-only-what-is-new-is-shown-at-${width}`, only.slice(0, 3));
            await press('[data-activity-unseen-only]'); await sleep(300);
            // Where a name is cut, its end stands right behind what is left of its start.
            const names = await p.evaluate(() => [...document.querySelectorAll('[data-name-start]')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); const a = r.getBoundingClientRect(), b = e.parentElement.querySelector('[data-name-end]').getBoundingClientRect(); return { said: e.textContent, hole: Math.round((b.left - a.right) * 10) / 10 }; }));
            const sideways = await p.evaluate(() => { const t = document.querySelector('[data-activity] [role="table"]'); return t.scrollWidth - t.clientWidth; });
            check(sideways === 0, `${as}-the-list-does-not-scroll-sideways-at-${width}`, sideways);
            // On a line of its own a name is whole, and inside its line.
            const own = await p.evaluate(() => [...document.querySelectorAll('[data-activity-agent-line] [data-activity-name]')].map((e) => { const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(); return { said: e.textContent, whole: e.textContent === e.title && e.scrollWidth <= e.clientWidth + 1 && a.right <= b.right + 1 && a.bottom <= b.bottom + 1 }; }));
            check(own.every((n) => n.whole), `${as}-a-name-on-its-own-line-is-whole-at-${width}`, { own: own.length, cut: own.filter((n) => !n.whole).slice(0, 3) });
            check(names.length + own.length > 20 && names.every((n) => Math.abs(n.hole) <= 1), `${as}-no-name-has-a-hole-at-${width}`, { names: names.length, cut: names.filter((n) => n.said.endsWith('…')).length, holes: names.filter((n) => Math.abs(n.hole) > 1).slice(0, 3) });
        }
    } catch (error) {
        check(false, `${as}-the-run-finished`, error instanceof Error ? error.stack : String(error));
        try { await p?.shot(join(OUT, `${OS}-${as}-99-at-the-failure.png`)); } catch { /* gone */ }
    } finally {
        await end(p);
    }
}

await typed();
if (process.env.DASHBOARD_STILL_ONLY === '7') { console.log(`### dashboard-still=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`); process.exit(failures.length === 0 ? 0 : 1); }
for (const [width, height] of [[1440, 900], [1050, 800], [480, 900]]) await at(width, height);
await counted('none', {}, [null, null, null], true);
await counted('only-new', { news: 7 }, ['7', null, null], true);
await counted('only-need-you', { alert: true }, [null, '1', null], true);
await counted('both', { news: 7, asks: 2 }, ['7', '2', null], true);
for (const [n, word] of [[9, '9'], [10, '10'], [99, '99'], [100, '99+']]) await counted(`${n}-of-each`, { news: n, asks: n, pins: n }, [word, word, word], n === 100);
for (const where of ['1440', '1100', '480', '480-chat-opened']) {
    const all = stood.filter((x) => x.where === where), said = all.map((x) => [x.name, ...x.left]);
    check(all.length === 8 && all.every((x) => x.left.length === 4 && x.left.every((v, i) => Math.abs(v - all[0].left[i]) < 0.15)), `6-no-number-moves-a-tab-at-${where}`, said);
    check(all.length === 8 && all.every((x) => x.whole), `6b-every-tab-is-whole-at-${where}`);
}
console.log(`### dashboard-still=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
