#!/usr/bin/env node
/**
 * A WAITING QUESTION'S CARD IS WHOLE (Tynn #1536), in the real app, at a window of 1440, 1050 and 480: every button of it in view, its title
 * to be read, no sideways scrollbar. The card of an agent that is gone and of one that is there; on the Dashboard, in the pop-up on another
 * page, folded and opened to answer.
 *
 *   node scripts/deck-card-cdp.mjs [out-dir]
 *
 * One picture of each state. `### deck-card <check>=PASS|FAIL`, then `### deck-card=`.
 */
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' && process.env.CI !== 'true') {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.DECK_CARD_CDP_PORT ?? 9585);
const WIN = process.platform === 'win32', OS = WIN ? 'windows' : 'linux';
const OUT = resolve(process.argv[2] ?? 'ci-out/deck-card');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### deck-card ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const NAMES = ['release-captain', 'docs-gardener', 'flaky-test-hunter', 'api-contract-keeper', 'search-indexer', 'schema-cartographer'];
const AGENTS = NAMES.map((name, i) => ({ name, id: `agent_${(0xd0 + i).toString(16).repeat(16)}` }));
const DAY = 24 * 60 * 60_000, BOARD = '[data-surface="dashboard"]';
const stub = resolve('scripts/stub-codex.mjs');
chmodSync(stub, 0o755);
async function run() {
    const began = Date.now();
    const root = mkdtempSync(join(tmpdir(), 'deck-card-')), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), workspace = join(root, 'northwind');
    for (const dir of [runtime, workspace, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    const now = new Date().toISOString();
    writeFileSync(join(workspace, 'project.json'), `${JSON.stringify({ name: 'Northwind' })}\n`);
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'northwind', path: workspace }]));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify(AGENTS.map((a) => ({ id: a.id, workspaceId: 'northwind', provider: 'codex', name: a.name, instructions: null, threadId: null, createdAt: now, lastUsedAt: null, mode: 'manual', accessScope: 'none' }))));
    writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }));
    // Two of an agent that is there no more, one of an agent that is: all three older than a day.
    const asked = (id, agent, what) => ({ id, key: id, agentId: agent.id, agentName: agent.name, workspaceId: 'northwind', questions: [{ header: what, question: `${what}: which one?`, options: [{ label: 'The first' }, { label: 'The second' }] }], priority: 'normal', askedAt: new Date(began - 2 * DAY).toISOString() });
    const gone = { id: `agent_${'9a'.repeat(16)}`, name: 'changelog-writer' }, long = { id: `agent_${'9b'.repeat(16)}`, name: 'keeper-of-the-old-release-notes-and-changelogs' };
    writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], questions: [asked('q_card0001', gone, 'Changelog'), asked('q_card0002', long, 'Which day the release goes out'), asked('q_card0003', AGENTS[1], 'Docs')] }));
    seedWhatsNewSeen(genie);
    const env = {
        ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie,
        XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub,
    };
    const log = join(OUT, 'electron.log'), out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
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
    const shot = (name) => p.shot(join(OUT, `${OS}-${name}.png`));
    const there = (selector) => p.evaluate((s) => document.querySelector(s) !== null, selector);
    const press = (selector) => p.evaluate((s) => { const b = document.querySelector(s); if (!b || b.disabled) return false; b.click(); return true; }, selector);
    /** Each card in view: its title, its buttons cut off at a side or not to be pressed, and whether anything of it is wider than its place. */
    const cards = () => p.evaluate(() => [...document.querySelectorAll('[data-deck-item]')].filter((c) => c.checkVisibility({ visibilityProperty: true })).map((c) => {
        const wide = [], cut = [];
        for (let el = c; el !== null && el !== document.body; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) wide.push(`${el.dataset.noticeToast !== undefined ? 'card' : el.tagName}: ${el.scrollWidth} in ${el.clientWidth}`);
        const buttons = [...c.querySelectorAll('button, a')].filter((b) => b.getClientRects().length > 0);
        for (const b of buttons) {
            b.scrollIntoView({ block: 'center', inline: 'nearest' });
            for (let el = c; el !== null; el = el.parentElement) el.scrollLeft = 0;
            const r = b.getBoundingClientRect(), y = r.top + r.height / 2;
            if (![r.left + 3, r.right - 3].every((x) => { const hit = document.elementFromPoint(x, y); return hit !== null && (b.contains(hit) || hit.contains(b)) && r.right <= window.innerWidth; })) cut.push(b.textContent.trim() || b.getAttribute('aria-label') || '?');
        }
        c.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const title = c.querySelector('[data-deck-title]');
        const head = [...c.querySelectorAll('[data-deck-head] :is([data-action="deck-open"], [data-action="deck-answer-anyway"], [data-action="question-dismiss"])')].map((b) => `${Math.round(b.getBoundingClientRect().height)} high, corners ${getComputedStyle(b).borderRadius}`);
        return { id: c.dataset.deckItem, head, buttons: buttons.map((b) => b.textContent.trim() || b.getAttribute('aria-label')), cut, wide, title: title === null ? null : Math.round(title.getBoundingClientRect().width), short: title !== null && c.closest('[data-notice-toast]') !== null && title.scrollWidth > title.clientWidth + 1 };
    }));
    const whole = async (name, ids, button) => {
        await sleep(1_000);
        const seen = await cards(), mine = seen.filter((c) => ids.some((id) => c.id.includes(id)));
        check(mine.length > 0 && mine.every((c) => c.buttons.includes(button)), `${name}-CONTROL-the-card-is-there-with-${button}`, seen.map((c) => [c.id, c.buttons.join(' | ')]));
        check(mine.every((c) => c.cut.length === 0), `${name}-every-button-is-whole`, mine.map((c) => c.cut));
        check(mine.every((c) => c.wide.length === 0), `${name}-nothing-scrolls-sideways`, mine.map((c) => c.wide));
        check(mine.every((c) => c.title !== null && c.title >= 100 && !c.short), `${name}-its-title-can-be-read`, mine.map((c) => c.title));
        check(mine.every((c) => c.head.length > 0 && new Set(c.head).size === 1), `${name}-the-buttons-beside-each-other-are-alike`, mine.map((c) => c.head));
        await shot(name);
    };
    /** Where one card is open at a time: this one. */
    const unfold = (id) => p.evaluate((i) => { const f = document.querySelector(`[data-toast-id*="${i}"]`); if (f && !f.querySelector('[data-deck-item]')?.checkVisibility({ visibilityProperty: true })) f.querySelector('button')?.click(); return true; }, id);
    try {
        const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
        if (!target) throw new Error('the window never appeared on its debugger port');
        p = await Page.connect(target.webSocketDebuggerUrl);
        await waitForPageProbe(p);
        await p.size(1440, 900);
        await closeWhatsNew((e) => p.evaluate(e));
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
        await until(() => press(`${BOARD} [data-dashboard-controls] [data-dashboard-filter="stopped"]`), 30_000);
        if (!(await until(() => there('[data-deck-item*="q_card0001"], [data-toast-fold]'), 60_000))) throw new Error('no card came');
        for (const [width, height] of [[1440, 900], [1050, 800], [480, 900]]) {
            await p.size(width, height);
            await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
            await sleep(1_500);
            await whole(`${width}-1-its-agent-is-gone`, ['q_card0001', 'q_card0002'], 'Dismiss');
            if (width === 480) { await unfold('q_card0002'); await whole(`${width}-1b-the-one-with-the-long-name`, ['q_card0002'], 'Dismiss'); }
            // The one of an agent that is there opens under its row.
            const badge = `${BOARD} [data-waiting-badge]`;
            if (!(await there('[data-waiting-items] [data-deck-item*="q_card0003"]'))) await press(badge);
            check(Boolean(await until(() => there('[data-waiting-items] [data-deck-item*="q_card0003"]'), 10_000)), `${width}-2-CONTROL-it-opened-under-its-row`);
            await whole(`${width}-2-its-agent-is-there`, ['q_card0003'], 'Dismiss');
            await press(badge);
            // On another page it is a pop-up too.
            await p.evaluate(() => { window.location.hash = '#genie://inbox'; });
            await sleep(1_500);
            await unfold('q_card0003');
            await whole(`${width}-3-the-pop-ups-on-another-page`, ['q_card000'], 'Dismiss');
        }
        // Opened to answer: from here on it stays open.
        await p.evaluate(() => { window.location.hash = '#genie://dashboard'; });
        await sleep(1_500);
        await press('[data-deck-item*="q_card0001"] [data-action="deck-answer-anyway"]');
        for (const [width, height] of [[1440, 900], [1050, 800], [480, 900]]) {
            await p.size(width, height);
            await unfold('q_card0001');
            check(Boolean(await until(() => p.evaluate(() => document.querySelector('[data-deck-item*="q_card0001"] [data-question-foot]')?.checkVisibility() === true || document.querySelector('[data-deck-item*="q_card0001"] [data-action="deck-submit"]')?.checkVisibility() === true), 5_000)), `${width}-4-CONTROL-its-form-is-open`);
            await whole(`${width}-4-opened-to-answer`, ['q_card0001', 'q_card0002'], 'Dismiss');
        }
    } catch (error) {
        check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
        try { await p?.shot(join(OUT, `${OS}-99-at-the-failure.png`)); } catch { /* gone */ }
    } finally {
        p?.close();
        check(await stop(), 'z-everything-started-is-ended');
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    }
}

await run();
console.log(`### deck-card=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
