#!/usr/bin/env node
/**
 * THE ACCOUNTS POPOVER, AS A PERSON SEES IT, in the real app (Tynn #988; the owner: "the accounts popover should be wider
 * with the active account being the main view on the left with active stats and account info. additional account are to
 * the right of that stacking in a column, sorted by the account I should switch to next").
 *
 *   node scripts/accounts-popover-cdp.mjs            (Linux: under xvfb-run)
 *
 * It starts the app itself, with a home folder and a debugger port of its own, and SEEDS that home before the launch: the
 * account book (`.genie/runtime/accounts.json`) with five Claude accounts, and each one's last readings
 * (`.genie/headroom-board.json`), as the host itself saves them. Run on CI and the test VMs, never on a desktop.
 *
 *   the title bar's Claude chip → a click opens the popover → it is wide, two panes side by side → the left is the signed-in
 *   account with its email, plan and a bar per window → the right lists the others in switch-next order (a close call goes
 *   to the earliest reset; a spent one last) → an account with no plan has no "unknown" chip → Add account is there → every
 *   plan reads by its name, whichever way the account was added (Tynn #1236).
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { spawn } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { clearSuspended } from './suspended-stand-in.mjs';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
process.env.GENIE_PAGE_PROBE ??= '1';

let PORT = Number(process.env.ACCOUNTS_POPOVER_CDP_PORT ?? 9351);
const failures = [];
/** When this row began: nothing older is ever taken for one of its own processes (end-own-tree.mjs). */
const RUN_BEGAN = Date.now();
function check(ok, label, detail = '') {
    console.log(`${ok ? '  PASS' : '  FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
    if (!ok) failures.push(label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A home of its own for one launch: a fresh folder, What's new seen, and an environment that points only at it. */
function freshHome() {
    const r = mkdtempSync(join(tmpdir(), 'accounts-popover-'));
    const h = join(r, 'home');
    mkdirSync(join(h, 'AppData', 'Roaming'), { recursive: true });
    mkdirSync(join(h, 'AppData', 'Local'), { recursive: true });
    // What's new for this version already seen: a fresh home would open it late, over the chip (Tynn #1009).
    seedWhatsNewSeen(join(h, '.genie'));
    const e = {
        ...process.env,
        HOME: h,
        USERPROFILE: h,
        APPDATA: join(h, 'AppData', 'Roaming'),
        LOCALAPPDATA: join(h, 'AppData', 'Local'),
        XDG_CONFIG_HOME: join(h, '.config'),
        XDG_DATA_HOME: join(h, '.local', 'share'),
    };
    // Nobody is signed in to Claude here: the host's identity read at boot must not move the seeded active account.
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'GENIE_HOME']) delete e[key];
    return { root: r, home: h, log: join(r, 'electron.log'), env: e };
}
let { root, home, log, env } = freshHome();
const electron = createRequire(import.meta.url)('electron');

// THE SEED. Names are fixtures (no person). The expected order on the right, by the rule (core/switch-next.ts):
//   Soon (82 %, back in 30 min) before Lab (88 %, back in 2 h): a close call, the earliest reset first;
//   then Old (spent), last. Spare says no plan, so how it is paid is not known: it is listed apart, under them (Tynn #1205).
const HOUR = 3_600_000;
const NOW = Date.now();
const hex = (c) => `account_${c.repeat(32)}`;
const ACTIVE = 'account_legacy_claude';
const LAB = hex('c'), SPARE = hex('b'), OLD = hex('d'), SOON = hex('e');
const EXPECTED_RIGHT = [SOON, LAB, OLD, SPARE];
const created = new Date(NOW - 86_400_000).toISOString();
const account = (id, label, email, plan, legacy = false, provider = 'claude') => ({
    id, provider, legacy, label, labelEdited: true, home: join(home, legacy ? `.${provider}` : join('.genie', 'accounts', provider, id)),
    identity: { name: null, email, plan }, createdAt: created,
});
const book = {
    version: 1,
    active: { claude: ACTIVE },
    accounts: [
        account(ACTIVE, 'Work', 'work@example.invalid', 'max 20x', true),
        account('account_legacy_codex', 'Account 1', null, null, true, 'codex'),
        account(LAB, 'Lab', 'lab@example.invalid', 'pro'),
        account(SPARE, 'Spare', 'spare@example.invalid', null),
        account(OLD, 'Old', 'old@example.invalid', 'pro'),
        account(SOON, 'Soon', 'soon@example.invalid', 'max'),
    ],
};
const win = (window, leftPct, resetsInMs, over = false) => ({ window, usedPct: 100 - leftPct, leftPct, resetsAtMs: NOW + resetsInMs, over });
const reading = (accountId, windows) => ({ source: { provider: 'claude', accountId }, runId: 'seed', room: { plan: null, window: windows[0].window, leftPct: windows[0].leftPct, resetsAtMs: windows[0].resetsAtMs, over: windows[0].over, windows } });
const board = [
    reading(ACTIVE, [win('5h', 20, HOUR), win('7d', 55, 40 * HOUR)]),
    reading(LAB, [win('5h', 90, 2 * HOUR), win('7d', 88, 60 * HOUR)]),
    reading(SPARE, [win('5h', 30, 3 * HOUR)]),
    reading(OLD, [win('5h', 0, HOUR, true)]),
    reading(SOON, [win('5h', 82, 30 * 60_000), win('7d', 95, 80 * HOUR)]),
];
mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
writeFileSync(join(home, '.genie', 'runtime', 'accounts.json'), JSON.stringify(book, null, 2));
// The board as the host saves it since Tynn #1070 (a bare list is from before and is not brought back).
writeFileSync(join(home, '.genie', 'headroom-board.json'), JSON.stringify({ format: 2, readings: board }));

function launch() {
    const out = openSync(log, 'a');
    const args = ['.', `--remote-debugging-port=${PORT}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
    return spawn(electron, args, { env, stdio: ['ignore', out, out], detached: process.platform !== 'win32', windowsHide: false });
}
function hostPid() {
    try {
        const raw = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'host.json'), 'utf8'));
        return typeof raw.pid === 'number' ? raw.pid : null;
    } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; } };
/** genie-host is detached and outlives the window: this run's host is stopped by the pid in its own record, never a pattern. */
async function stopHost(pid) {
    if (pid === null || !alive(pid)) return;
    try { process.kill(pid, 'SIGTERM'); } catch { /* it has gone */ }
    for (const end = Date.now() + 15_000; alive(pid) && Date.now() < end;) await sleep(100);
    if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* it has gone */ } }
}
async function stop(app) {
    const host = hostPid();
    const gone = new Promise((r) => { if (app.exitCode !== null) r(); else app.once('exit', r); });
    if (process.platform === 'win32') {
        // Tynn #1031: the app's tree, this run's genie-host and what they started (its updater helper is under neither the
        // app nor a tree kill of the host's pid), ended, waited for and said by one helper (end-own-tree.mjs).
        const ended = await endOwnRun({ app, hostPid: host, since: RUN_BEGAN });
        check(ended.ok, 'nothing of this run is left running by its own cleanup', ended.ok ? '' : `LEFT RUNNING by this row's own cleanup: ${ended.words}`);
        // The host has ended: a stand-in it was just starting may sleep for good (suspended-stand-in.mjs says when this line goes).
        await clearSuspended(join(root, 'claude-1070.mjs'));
    } else {
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* it has gone */ }
    }
    await Promise.race([gone, sleep(20_000)]);
    if (app.exitCode === null && process.platform !== 'win32') { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* it has gone */ } }
    await stopHost(host);
}

class Cdp {
    #ws; #id = 1; #pending = new Map();
    static async connect() {
        const until = Date.now() + 90_000;
        let page = null;
        let last = 'no attempt';
        while (Date.now() < until && !page) {
            try {
                const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5_000) })).json();
                page = mainWindow(targets);
                last = `no page yet (${targets.length})`;
            } catch (error) { last = String(error); }
            if (!page) await sleep(500);
        }
        if (!page) throw new Error(`no window on the debugger port: ${last}`);
        const c = new Cdp();
        c.#ws = new WebSocket(page.webSocketDebuggerUrl);
        c.#ws.addEventListener('message', (ev) => { const f = JSON.parse(ev.data); const r = c.#pending.get(f.id); if (typeof r === 'function') { c.#pending.delete(f.id); r(f); } });
        await new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('the page\'s debugger socket did not open within 15 s')), 15_000);
            c.#ws.addEventListener('open', () => { clearTimeout(timer); res(); }, { once: true });
            c.#ws.addEventListener('error', () => { clearTimeout(timer); rej(new Error('CDP socket error')); }, { once: true });
        });
        return c;
    }
    send(method, params = {}) {
        const id = this.#id++;
        return new Promise((r, rej) => {
            const timer = setTimeout(() => { this.#pending.delete(id); rej(new Error(`no answer to ${method} within 120 s`)); }, 120_000);
            this.#pending.set(id, (f) => { clearTimeout(timer); r(f); });
            this.#ws.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs), or [fn, ...args]. */
    async evaluate(expression, ...args) {
        if (Array.isArray(expression)) [expression, ...args] = expression;
        const f = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(`CDP: ${JSON.stringify(f.error)}`);
        if (f.result.exceptionDetails) throw new Error(`page threw: ${f.result.exceptionDetails.exception?.description ?? '?'}`);
        return f.result.result.value;
    }
    close() { this.#ws.close(); }
}
async function waitFor(cdp, expression, ms = 30_000) {
    for (const until = Date.now() + ms; Date.now() < until;) {
        if (await cdp.evaluate(expression)) return true;
        await sleep(200);
    }
    return false;
}
/** A real click, as a person's: the mouse pressed and released at the middle of what the selector finds. */
async function click(cdp, selector) {
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const at = await cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, selector);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
    return true;
}

console.log('\nTHE ACCOUNTS POPOVER — what a person sees, in the real app\n');
const CHIP = '[data-title-bar] [data-account-chip="claude"]';
const POP = '[data-account-popover="claude"]';
// Page-side checks as [function, ...arguments] (scripts/cdp-call.mjs): the selectors go in as values, never as code text.
const present = (sel) => [(s) => Boolean(document.querySelector(s)), sel];
const textOf = (sel, none) => [(s, d) => document.querySelector(s)?.textContent ?? d, sel, none];
const reaches = (sel) => [(s) => { const el = document.querySelector(s); if (!el) return false; const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return Boolean(at && at.closest('[data-account-chip]')); }, sel];
const onScreenOf = (sel) => [(s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return Boolean(r && r.left >= 0 && r.top >= 0); }, sel];
let app = launch();
let cdp = null;
try {
    cdp = await Cdp.connect();
    check(await waitFor(cdp, `Boolean(document.querySelector('[data-route]'))`, 60_000), '0. the app is up, on a seeded home of its own');
    check(await waitFor(cdp, present(CHIP), 30_000), '1. the title bar has the Claude account chip');
    const chipText = await cdp.evaluate(textOf(CHIP, ''));
    check(chipText.includes('Work'), '2. the chip names the signed-in (seeded active) account', chipText);

    // What is under the mouse, and which element a click reaches: if the popover does not open, this says why.
    await cdp.evaluate(`(() => { window.__clicks = []; window.addEventListener('click', (e) => { window.__clicks.push((e.target.closest?.('[data-account-chip]') ? 'chip: ' : 'other: ') + (e.target.outerHTML ?? '').slice(0, 120)); }, true); return true; })()`);
    // A fresh home can open with a modal over the window (measured: a backdrop took the first real click). A person closes
    // it first; so does this run, with Escape, saying what it was. The click below is then a real one on the chip.
    const hitChip = reaches(CHIP);
    for (let i = 0; i < 3 && !(await cdp.evaluate(hitChip)); i++) {
        const modal = await cdp.evaluate(`(() => { const d = document.querySelector('[role="dialog"], [aria-modal="true"]'); return d ? d.innerText.replace(/\\s+/g, ' ').slice(0, 200) : '(no dialog element)'; })()`);
        console.log(`  a modal covers the window: ${modal}; pressing Escape`);
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await waitFor(cdp, hitChip, 3_000);
    }
    check(await cdp.evaluate(hitChip), '2b. nothing covers the chip: the mouse reaches it');
    const under = await cdp.evaluate((sel) => { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return JSON.stringify({ rect: [r.left, r.top, r.width, r.height].map(Math.round), viewport: [innerWidth, innerHeight], under: at ? (at.closest('[data-account-chip]') ? 'the chip' : at.outerHTML.slice(0, 160)) : null }); }, CHIP);
    console.log(`  under the mouse: ${under}`);
    check(await click(cdp, CHIP), '3. the chip takes a mouse click');
    let opened = await waitFor(cdp, present(POP), 5_000);
    console.log(`  clicks the page saw: ${await cdp.evaluate('JSON.stringify(window.__clicks)')}`);
    check(opened, '4. a mouse click on the chip opens the popover');
    if (!opened) {
        // CONTROL: the chip's own click handler, so the layout below is still measured and the failure above stays named.
        await cdp.evaluate((sel) => { document.querySelector(sel).click(); return true; }, CHIP);
        opened = await waitFor(cdp, present(POP), 5_000);
        console.log(`  control (element.click()): ${opened ? 'the popover opened' : 'it did not open either'}`);
    }
    if (!opened) throw new Error('the popover never opened');
    // The popover is drawn off screen (-9999) until it is positioned under its chip: measure it there, not before.
    check(await waitFor(cdp, [(s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return Boolean(r && r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1); }, POP], 5_000), '4b. it is positioned on screen, under the chip');
    const seen = JSON.parse(await cdp.evaluate((POP, SPARE) => JSON.stringify((() => {
        const pop = document.querySelector(POP);
        const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
        const left = pop.querySelector('[data-accounts-pane="active"]');
        const right = pop.querySelector('[data-accounts-pane="others"]');
        const another = pop.querySelector('[data-action="account-add"]');
        return {
            layout: pop.getAttribute('data-layout'),
            pop: box(pop), left: box(left), right: box(right), viewport: window.innerWidth,
            leftIds: left ? [...left.querySelectorAll('[data-account]')].map((s) => s.getAttribute('data-account')) : [],
            leftText: left?.textContent ?? '',
            leftPlan: left?.querySelector('[data-account-plan]')?.textContent ?? null,
            leftBars: left ? left.querySelectorAll('[data-account-window] [role="progressbar"]').length : 0,
            leftSignedIn: /Signed in/.test(left?.textContent ?? ''),
            rightIds: right ? [...right.querySelectorAll('[data-account]')].map((s) => s.getAttribute('data-account')) : [],
            rightRanks: right ? [...right.querySelectorAll('[data-account]')].map((s) => s.getAttribute('data-switch-rank')) : [],
            rightTops: right ? [...right.querySelectorAll('[data-account]')].map((s) => s.getBoundingClientRect().top) : [],
            switches: right ? [...right.querySelectorAll('[data-account]')].filter((s) => s.querySelectorAll('[data-action="account-switch"], [data-action="account-sign-in"]').length === 1).length : 0,
            plans: [...pop.querySelectorAll('[data-account-plan]')].map((p) => p.textContent),
            apart: pop.querySelector('[data-accounts-per-use]')?.textContent ?? null,
            apartIds: [...pop.querySelectorAll('[data-accounts-per-use] [data-account]')].map((s) => s.getAttribute('data-account')),
            sparePlan: Boolean(pop.querySelector(`[data-account="${SPARE}"] [data-account-plan]`)),
            another: box(another),
            design: /design/i.test(pop.textContent ?? '') || Boolean(pop.querySelector('[data-design-auth], [data-action*="design"]')),
        };
 })()), POP, SPARE));
    console.log(`  seen: ${JSON.stringify({ ...seen, leftText: seen.leftText.slice(0, 120) })}`);
    check(seen.layout === 'two-pane', '5. the popover is the two-pane layout', String(seen.layout));
    check(seen.pop && seen.pop.width >= Math.min(560, seen.viewport - 32), '6. it is wide (>= 560 px, or the window allows less)', `${seen.pop?.width} of ${seen.viewport}`);
    check(seen.left && seen.right && seen.right.left >= seen.left.right - 1 && Math.abs(seen.right.top - seen.left.top) < 4,
        '7. the panes sit side by side: the others to the RIGHT of the active one, tops aligned', `left ${JSON.stringify(seen.left)} right ${JSON.stringify(seen.right)}`);
    check(seen.left && seen.right && seen.left.width > seen.right.width, '8. the active pane is the main (wider) view', `${seen.left?.width} vs ${seen.right?.width}`);
    check(JSON.stringify(seen.leftIds) === JSON.stringify([ACTIVE]), '9. the left pane is the signed-in account only', JSON.stringify(seen.leftIds));
    check(seen.leftText.includes('work@example.invalid') && seen.leftPlan === 'Ultra' && !seen.leftSignedIn, '10. with its email and plan, and no "Signed in", which no Claude Code said (Tynn #1325)', `${seen.leftPlan}, signed in ${seen.leftSignedIn}`);
    check(seen.leftBars === 2, '11. and a bar per window (5h, 7d)', String(seen.leftBars));
    check(JSON.stringify(seen.rightIds) === JSON.stringify(EXPECTED_RIGHT), '12. the right column is in switch-next order: Soon, Lab, Old; then Spare, whose payment is not known', JSON.stringify(seen.rightIds));
    check(JSON.stringify(seen.rightRanks) === JSON.stringify(['1', '2', '3', null]), '13. ranked 1..3, and Spare not at all', JSON.stringify(seen.rightRanks));
    check(JSON.stringify(seen.apartIds) === JSON.stringify([SPARE]) && /^Payment not known/.test(seen.apart ?? '') && !/Paid per use/.test(seen.apart ?? ''), '13b. Spare is under a heading that says only that, never Paid per use (Tynn #1205)', String(seen.apart));
    check(seen.rightTops.every((t, i) => i === 0 || t > seen.rightTops[i - 1]), '14. stacked in a column, top to bottom', JSON.stringify(seen.rightTops.map(Math.round)));
    check(seen.switches === 4, '15. each other account has its ONE action: Switch, or (not signed in now) Sign in in the browser (Tynn #1011)', String(seen.switches));
    check(!seen.sparePlan && !seen.plans.includes('unknown'), '16. no "unknown" plan chip: an account with no plan has none', JSON.stringify(seen.plans));
    check(seen.plans.includes('Pro') && seen.plans.includes('Max or Ultra'), '17. CONTROL: a known plan does draw its chip, by its name (Tynn #1236)', JSON.stringify(seen.plans));
    check(Boolean(seen.another && seen.another.width > 0 && seen.another.bottom <= seen.pop.bottom + 1), '18. Add account is there, inside the popover', JSON.stringify(seen.another));
    check(seen.design === false, '19. nothing in it speaks of Claude Design (Tynn #1333)');
    // A picture for the person: what this run saw.
    try {
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        if (shot.result?.data) { mkdirSync('ci-out', { recursive: true }); writeFileSync(join('ci-out', 'accounts-popover-988.png'), Buffer.from(shot.result.data, 'base64')); console.log('  screenshot: ci-out/accounts-popover-988.png'); }
    } catch (error) { console.log(`  screenshot: none (${String(error)})`); }
} catch (error) {
    check(false, 'the run did not finish', error instanceof Error ? error.message : String(error));
} finally {
    if (cdp) {
        try {
            if (failures.length > 0) console.log(`  on screen: ${String(await cdp.evaluate(`document.body?.innerText?.slice(0, 600) ?? ''`)).replace(/\s+/g, ' ')}`);
        } catch { /* the page has gone */ }
        cdp.close();
    }
    await stop(app);
    if (failures.length > 0 && existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    if (failures.length > 0) {
        const hostLog = join(home, '.genie', 'logs', 'genie-host.log');
        if (existsSync(hostLog)) console.log(`  genie-host.log (accounts):\n    ${readFileSync(hostLog, 'utf8').split(/\r?\n/).filter((l) => /account|identity|headroom/i.test(l)).slice(-20).join('\n    ')}`);
    }
}

/*
 * EVERY ACCOUNT'S OWN WINDOWS (Tynn #1070; the owner: "ALL FUCKING ACCOUNTS ARE SHARING THE SAME FUCKING 5 HR RATE counter").
 * The home seeded again, then the app started again, twice: Main active (5 h spent, its week at 64 %, a switch offer standing),
 * then Weekly active (an account with NO 5 h window, its week at 95 % and a per-model weekly cap at half). A third account was
 * never read. Each phase draws the popover and Settings → Providers and takes their pictures for the owner's review.
 */
// Main is the default home's account, as the first seed's active one is: a book with no default-home Claude account showed no window.
const MAIN = 'account_legacy_claude', WEEKLY = hex('2'), NEVER = hex('3');
const dir1070 = (id) => join(home, '.genie', 'accounts', 'claude', id);
const book1070 = (active) => ({
    version: 1,
    active: { claude: active },
    accounts: [
        account(MAIN, 'Main', 'main@example.invalid', 'max 20x', true),
        { ...account(WEEKLY, 'Weekly', 'weekly@example.invalid', 'max 5x'), configDir: dir1070(WEEKLY), method: 'subscription' },
        { ...account(NEVER, 'Never read', 'never@example.invalid', 'pro'), configDir: dir1070(NEVER), method: 'subscription' },
        account('account_legacy_codex', 'Account 1', null, null, true, 'codex'),
    ],
});
const main5h = win('5h', 0, 72 * 60_000);
const board1070 = { format: 2, readings: [
    reading(MAIN, [main5h, win('7d', 64, 116 * HOUR)]),
    reading(WEEKLY, [win('7d', 95, 140 * HOUR), win('7d fable', 50, 140 * HOUR)]),
] };
// A standing offer made when Main had 4 % left: it must say the bar's figure now (0 %), not the one it was made with.
const offer1070 = { offered: { [`${MAIN}|5h`]: main5h.resetsAtMs }, pending: [{ id: `switch-offer:${MAIN}:5h:${main5h.resetsAtMs}`, provider: 'claude', accountId: MAIN, label: 'Main', window: '5h', leftPct: 4, over: false, resetsAtMs: main5h.resetsAtMs }] };
/**
 * Everybody is signed in, by a stand-in Claude Code that answers `auth status` and nothing else: an offer names only signed-in
 * accounts (Tynn #1160). A usage read ends at once with no reading, so each account keeps the one seeded.
 */
function standIn1070() {
    const signedIn = { '': 'main@example.invalid', [dir1070(WEEKLY)]: 'weekly@example.invalid', [dir1070(NEVER)]: 'never@example.invalid' };
    for (const id of [WEEKLY, NEVER]) mkdirSync(dir1070(id), { recursive: true });
    writeFileSync(join(root, 'signed-in.json'), JSON.stringify(signedIn));
    const file = join(root, 'claude-1070.mjs');
    writeFileSync(file, `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2), dir = process.env.CLAUDE_CONFIG_DIR || '';
if (args[0] === '--version' || args[0] === '-v') { console.log('2.1.330 (Claude Code)'); process.exit(0); }
const email = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'signed-in.json'), 'utf8'))[dir];
if (args[0] !== 'auth' || args[1] !== 'status' || !email) process.exit(1);
console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', ...(dir ? { configDirectory: dir } : {}) }));
`);
    chmodSync(file, 0o755);
    env.GENIE2_CLAUDE_BINARY = file;
}
function seed1070(active) {
    writeFileSync(join(home, '.genie', 'runtime', 'accounts.json'), JSON.stringify(book1070(active), null, 2));
    writeFileSync(join(home, '.genie', 'headroom-board.json'), JSON.stringify(board1070));
    writeFileSync(join(home, '.genie', 'switch-offers.json'), JSON.stringify(offer1070));
}
async function shoot(c, name) {
    try {
        const shot = await c.send('Page.captureScreenshot', { format: 'png' });
        if (shot.result?.data) { mkdirSync('ci-out', { recursive: true }); writeFileSync(join('ci-out', name), Buffer.from(shot.result.data, 'base64')); console.log(`  screenshot: ci-out/${name}`); }
    } catch (error) { console.log(`  screenshot ${name}: none (${String(error)})`); }
}
const windowsIn = async (c, id) => JSON.parse(await c.evaluate((sel) => JSON.stringify([...document.querySelectorAll(sel)].map((w) => w.getAttribute('data-account-window'))), `${POP} [data-account="${id}"] [data-account-window]`));
const escape = async (c) => { for (const type of ['keyDown', 'keyUp']) await c.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); };
async function phase1070(active, tag) {
    console.log(`\n#1070 — ${tag}\n`);
    // A home and a debugger port of its own, as the first launch had: nothing of an earlier launch is inherited.
    ({ root, home, log, env } = freshHome());
    PORT += 1;
    mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
    seed1070(active);
    standIn1070();
    const app2 = launch();
    let c = null;
    try {
        c = await Cdp.connect();
        check(await waitFor(c, present(CHIP), 60_000), `${tag} 1. the app is up, with the Claude chip`);
        const reach = reaches(CHIP);
        for (let i = 0; i < 3 && !(await c.evaluate(reach)); i++) { await escape(c); await sleep(500); }
        check(await click(c, CHIP), `${tag} 2. a click on the chip`);
        // Measured (the weekly phase, Linux): a fresh window can take its first click as focus. A person clicks again; so does this.
        const onScreen = onScreenOf(POP);
        let shown = await waitFor(c, onScreen, 4_000);
        for (let i = 0; i < 2 && !shown; i++) { console.log(`  the popover is not up after a click: clicking again (${i + 1})`); await click(c, CHIP); shown = await waitFor(c, onScreen, 4_000); }
        check(shown, `${tag} 3. opens the popover, on screen`);
        const main = await windowsIn(c, MAIN), weekly = await windowsIn(c, WEEKLY), never = await windowsIn(c, NEVER);
        check(JSON.stringify(main) === JSON.stringify(['5h', '7d']), `${tag} 4. Main shows ITS windows: 5h and 7d`, JSON.stringify(main));
        check(JSON.stringify(weekly) === JSON.stringify(['7d', '7d fable']), `${tag} 5. Weekly shows its week and its per-model weekly cap, and NO 5h bar`, JSON.stringify(weekly));
        const pct = JSON.parse(await c.evaluate((sel) => JSON.stringify(Object.fromEntries([...document.querySelectorAll(sel)].map((w) => [w.closest('[data-account]').getAttribute('data-account') + ' ' + w.getAttribute('data-account-window'), ((w.textContent || '').match(/\d+% used|over/) || [''])[0]]))), `${POP} [data-account] [data-account-window]`));
        // ONE meaning, said on screen, the provider's own (Tynn #1070 review: Claude's page says "95% used"): the share USED.
        check(pct[`${MAIN} 5h`] === '100% used' && pct[`${MAIN} 7d`] === '36% used' && pct[`${WEEKLY} 7d`] === '5% used' && pct[`${WEEKLY} 7d fable`] === '50% used', `${tag} 6. different accounts, different figures, each said as the share used`, JSON.stringify(pct));
        const pill = await c.evaluate(textOf(CHIP, ''));
        check(active === MAIN ? pill.includes('100% used') && pill.includes('5h') : pill.includes('50% used') && pill.includes('7d fable'), `${tag} 6b. the chip headlines the account's TIGHTEST window, as the share used`, pill);
        const unknown = await c.evaluate(textOf(`${POP} [data-account="${NEVER}"] [data-account-usage-unknown]`, null));
        check(never.length === 0 && /unknown/.test(String(unknown)), `${tag} 7. the account never read says unknown, with no bars`, `${JSON.stringify(never)} ${unknown}`);
        // Who is signed in is asked of Claude Code as the window opens: the suggestions come with its answer.
        if (active === MAIN) for (const end = Date.now() + 30_000; Date.now() < end && !String(await c.evaluate(textOf(`${POP} [data-switch-offer]`, null))).includes('Weekly');) await sleep(300);
        const callout = await c.evaluate(textOf(`${POP} [data-switch-offer]`, null));
        if (active === MAIN) {
            check(String(callout).includes('Main: 100% used in the 5-hour window.') && !/window window|of its/.test(String(callout)), `${tag} 8. the switch offer says the bar's figure, in words that read`, String(callout));
            check(String(callout).includes('Weekly (50% used in the 7d fable window)') && String(callout).includes('Never read (room not known yet)'), `${tag} 9. its suggestions name each account's own tightest window`, String(callout));
        } else {
            check(callout === null, `${tag} 8. no offer stands for Weekly, whose windows have room`, String(callout));
        }
        await shoot(c, `accounts-1070-popover-${tag}.png`);
        // Settings → Providers → Accounts: the same accounts, each with its own windows.
        await escape(c);
        await c.evaluate(`window.location.hash = '#genie://settings'; true`);
        if (await waitFor(c, `Boolean(document.querySelector('[data-settings-nav="providers"]'))`, 15_000)) await click(c, '[data-settings-nav="providers"]');
        const listed = await waitFor(c, present(`[data-settings-account="${WEEKLY}"]`), 15_000);
        check(listed, `${tag} 10. Settings → Providers lists the accounts`);
        if (listed) {
            await c.evaluate((id) => { document.querySelector(`[data-settings-account="${id}"]`).scrollIntoView({ block: 'start' }); return true; }, MAIN);
            await sleep(300);
            const rows = await c.evaluate((ids) => JSON.stringify(Object.fromEntries(ids.map((id) => { const r = document.querySelector('[data-settings-account="' + id + '"]'); return [id, r ?[...r.querySelectorAll('[data-account-usage]')].map((u) => u.getAttribute('data-account-usage')).concat(r.querySelector('[data-account-usage-unknown]') ? ['unknown'] : []) : null]; }))), [MAIN, WEEKLY, NEVER]);
            check(rows === JSON.stringify({ [MAIN]: ['5h', '7d'], [WEEKLY]: ['7d', '7d fable'], [NEVER]: ['unknown'] }), `${tag} 11. there too: Main 5h+7d, Weekly 7d+7d fable, Never read unknown`, rows);
            await shoot(c, `accounts-1070-settings-${tag}.png`);
        }
    } catch (error) {
        check(false, `${tag}: the phase did not finish`, error instanceof Error ? error.message : String(error));
        if (existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
        const phaseHostLog = join(home, '.genie', 'logs', 'genie-host.log');
        if (existsSync(phaseHostLog)) console.log(`  genie-host.log:\n    ${readFileSync(phaseHostLog, 'utf8').split(/\r?\n/).slice(-30).join('\n    ')}`);
    } finally {
        if (c) c.close();
        await stop(app2);
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    }
}
try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
await phase1070(MAIN, 'main-active');
await phase1070(WEEKLY, 'weekly-active');

/*
 * A USAGE READ THAT FAILS, AND THE PILL (Tynn #789; the owner's screenshot, beta.67). Org's read ends as Claude Code ends a
 * turn its organization does not allow (oauth_org_not_allowed, from the stand-in CLI), and its last 7d reading is past its
 * reset. Before: the raw text and JSON ran off Org's card and gave the popover a sideways scrollbar, its 7d row said
 * "Refreshed" with no bar, and the pill read "<email>15% used7d" with the logo over the text. Measured here in the real
 * window: no pane scrolls sideways, nothing of Org's card reaches past its edge (details closed and open), the words are
 * plain, the 7d row says "Usage unavailable", and the pill's parts stand apart with the long email cut short.
 */
const LONG = 'a-rather-long-fixture-address-for-the-pill@example.invalid';
const ORG = hex('7');
async function phase789() {
    const tag = '#789';
    console.log(`\n${tag} — a failed usage read, and the pill\n`);
    ({ root, home, log, env } = freshHome());
    PORT += 1;
    const orgDir = join(home, '.genie', 'accounts', 'claude', ORG);
    mkdirSync(orgDir, { recursive: true });
    mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
    // The stand-in Claude Code (scripts/usage-on-switch-stub-claude.mjs): the default home is signed in to Work, which reads
    // fine; Org's folder is signed in, and its probe turn ends with oauth_org_not_allowed.
    const stubDir = join(root, 'stub');
    mkdirSync(stubDir);
    const stub = join(stubDir, 'claude.mjs');
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub);
    chmodSync(stub, 0o755);
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: LONG, subscriptionType: 'max', limit: { seven_day: 0.15 }, delayMs: 0 },
        [orgDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'org@example.invalid', subscriptionType: 'max', configDirectory: orgDir, fail: 'oauth_org_not_allowed', delayMs: 0 },
    }));
    env.GENIE2_CLAUDE_BINARY = stub;
    writeFileSync(join(home, '.genie', 'runtime', 'accounts.json'), JSON.stringify({ version: 1, active: { claude: MAIN }, accounts: [
        account(MAIN, LONG, LONG, 'max', true),
        account('account_legacy_codex', 'Account 1', null, null, true, 'codex'),
        { ...account(ORG, 'org@example.invalid', 'org@example.invalid', 'max'), configDir: orgDir, method: 'subscription' },
    ] }, null, 2));
    writeFileSync(join(home, '.genie', 'headroom-board.json'), JSON.stringify({ format: 2, readings: [
        reading(MAIN, [win('7d', 85, 40 * HOUR)]),
        // Past its reset: before #789 this row said "Refreshed", with no bar, under the failure.
        reading(ORG, [win('7d', 60, -HOUR)]),
    ] }));
    const app3 = launch();
    let c = null;
    try {
        c = await Cdp.connect();
        check(await waitFor(c, present(CHIP), 60_000), `${tag} 1. the app is up, with the Claude chip`);
        await waitFor(c, [(s) => /\d+% used/.test(document.querySelector(s)?.textContent ?? ''), CHIP], 15_000);
        // THE PILL: the logo, the email and what follows it, each a box of its own, left to right, apart.
        const pill = JSON.parse(await c.evaluate((CHIP) => JSON.stringify((() => {
            const chip = document.querySelector(CHIP);
            const label = chip.querySelector('[data-account-chip-label]');
            const logo = chip.querySelector('[data-provider-logo]');
            const after = []; for (let n = label?.nextElementSibling; n; n = n.nextElementSibling) after.push(n);
            const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, text: (el.textContent || '').slice(0, 80) }; };
            return { parts: [logo, label, ...after].filter(Boolean).map(box), chip: box(chip), title: label?.getAttribute('title') ?? null, cut: label ? label.scrollWidth > label.clientWidth : false, text: chip.textContent };
        })()), CHIP));
        console.log(`  pill: ${JSON.stringify(pill)}`);
        const gaps = pill.parts.slice(1).map((p, i) => Math.round((p.left - pill.parts[i].right) * 10) / 10);
        check(pill.parts.length >= 4 && gaps.every((g) => g >= 3), `${tag} 2. the pill's parts (logo, email, share used, window) stand apart: no overlap, a gap of 3 px or more`, `gaps ${JSON.stringify(gaps)} for ${JSON.stringify(pill.parts.map((p) => p.text))}`);
        check(pill.parts.every((p) => p.left >= pill.chip.left - 1 && p.right <= pill.chip.right + 1), `${tag} 3. every part is inside the pill`, JSON.stringify(pill.chip));
        check(pill.cut && pill.title === LONG, `${tag} 4. the long email is cut short, and says itself in full as a tooltip`, `cut ${pill.cut}, title ${pill.title}`);
        try {
            const r = pill.chip;
            const shot = await c.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 6), width: r.right - r.left + 24, height: r.bottom - r.top + 12, scale: 3 } });
            if (shot.result?.data) { mkdirSync('ci-out', { recursive: true }); writeFileSync(join('ci-out', 'accounts-789-pill.png'), Buffer.from(shot.result.data, 'base64')); console.log('  screenshot: ci-out/accounts-789-pill.png'); }
        } catch (error) { console.log(`  screenshot accounts-789-pill.png: none (${String(error)})`); }

        // THE POPOVER, with Org's read failed.
        const reach = reaches(CHIP);
        for (let i = 0; i < 3 && !(await c.evaluate(reach)); i++) { await escape(c); await sleep(500); }
        await click(c, CHIP);
        const onScreen = onScreenOf(POP);
        let shown = await waitFor(c, onScreen, 4_000);
        for (let i = 0; i < 2 && !shown; i++) { await click(c, CHIP); shown = await waitFor(c, onScreen, 4_000); }
        check(shown, `${tag} 5. the chip opens the popover, on screen`);
        const ORG_CARD = `${POP} [data-account="${ORG}"]`;
        // Opening the panel asks for readings (Tynn #1084); if Org's read has not run, Check usage now runs it.
        let failedRead = await waitFor(c, present(`${ORG_CARD} [data-account-usage-failed]`), 20_000);
        if (!failedRead) {
            await c.evaluate((sel) => { const b = document.querySelector(sel); if (b) b.click(); return true; }, `${ORG_CARD} [data-action="check-usage"]`);
            failedRead = await waitFor(c, present(`${ORG_CARD} [data-account-usage-failed]`), 30_000);
        }
        check(failedRead, `${tag} 6. Org's usage read failed (the stand-in's oauth_org_not_allowed), and its card says so`);
        // The card says it on one line (Tynn #1591); Why opens the rest.
        const WHY = `${ORG_CARD} [data-usage-why] > summary`;
        const said = await c.evaluate((sel) => document.querySelector(sel)?.innerText ?? null, WHY);
        check(/organization/i.test(said ?? '') && !/oauth_org_not_allowed|[{]|"reason"/.test(said ?? ''), `${tag} 6b. the card's one line says why in plain words`, said);
        await c.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'nearest' }), WHY);
        await click(c, WHY);
        await sleep(300);
        const measure = [(POP, ORG_CARD) => JSON.stringify((() => {
            const pop = document.querySelector(POP);
            const card = document.querySelector(ORG_CARD);
            const note = card?.querySelector('[data-account-usage-failed]');
            const sideways = [pop, pop?.querySelector('[data-accounts-others-list]'), pop?.querySelector('[data-accounts-pane="active"]'), pop?.querySelector('[data-accounts-pane="others"]')]
                .filter(Boolean).map((el) => ({ name: el.getAttribute('data-accounts-pane') ?? (el.hasAttribute('data-accounts-others-list') ? 'others-list' : 'popover'), scroll: el.scrollWidth, client: el.clientWidth }));
            const cr = card?.getBoundingClientRect();
            const past = cr ? [...card.querySelectorAll('*')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > cr.right + 1; }).map((el) => el.tagName + ':' + (el.textContent || '').slice(0, 40)).slice(0, 5) : ['no card'];
            const row = card?.querySelector('[data-account-window="7d"]');
            return { sideways, past, seen: note ? note.innerText : null, row: row ? { level: row.getAttribute('data-level'), text: row.textContent } : null, details: Boolean(note?.querySelector('details')) };
        })()), POP, ORG_CARD];
        const closed = JSON.parse(await c.evaluate(measure));
        console.log(`  details closed: ${JSON.stringify(closed)}`);
        check(closed.sideways.every((s) => s.scroll <= s.client + 1), `${tag} 7. no part of the popover scrolls sideways`, JSON.stringify(closed.sideways));
        check(closed.past.length === 0, `${tag} 8. nothing in Org's card reaches past its right edge`, JSON.stringify(closed.past));
        check(typeof closed.seen === 'string' && /organization/i.test(closed.seen) && !/oauth_org_not_allowed|\{|"reason"/.test(closed.seen), `${tag} 9. the failure reads as plain words, with no code or JSON in sight`, closed.seen);
        check(closed.row?.level === 'unavailable' && /Usage unavailable/.test(closed.row.text), `${tag} 10. Org's 7d row says "Usage unavailable", not "Refreshed"`, JSON.stringify(closed.row));
        await shoot(c, 'accounts-789-popover.png');
        // The raw detail, opened: it wraps inside the card too.
        const opened = await c.evaluate((sel) => { const s = document.querySelector(sel); if (!s) return false; s.scrollIntoView({ block: 'nearest' }); s.click(); return true; }, `${ORG_CARD} [data-account-usage-failed] details summary`);
        check(opened, `${tag} 11. the raw detail is behind a "details" disclosure`);
        await sleep(300);
        const open = JSON.parse(await c.evaluate(measure));
        console.log(`  details open: ${JSON.stringify(open)}`);
        check(opened && open.sideways.every((s) => s.scroll <= s.client + 1) && open.past.length === 0 && /oauth_org_not_allowed/.test(open.seen ?? ''), `${tag} 12. opened, the raw detail is there and wraps inside the card: still nothing sideways`, JSON.stringify({ sideways: open.sideways, past: open.past }));
        await shoot(c, 'accounts-789-details.png');
    } catch (error) {
        check(false, `${tag}: the phase did not finish`, error instanceof Error ? error.message : String(error));
        if (existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    } finally {
        if (c) c.close();
        await stop(app3);
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    }
}
await phase789();

/*
 * EVERY PLAN BY ITS NAME (Tynn #1236; the owner has Ultra and Genie said "max 20x" and "max"). The default home's account, whose
 * CLI prints the tier, and accounts added in folders of their own, whose tier prism-acp does not pass on: there the name comes
 * from the `.claude.json` Claude Code keeps in that folder. Every account is in the book under an OLD name, so what is seen here was
 * corrected by Genie's own check at the start. One account has no such file: it must say the two it can be.
 */
const OWN_ULTRA = hex('4'), OWN_MAX = hex('5'), OWN_UNSURE = hex('6');
const PLANS_1236 = { [MAIN]: 'Ultra', [OWN_ULTRA]: 'Ultra', [OWN_MAX]: 'Max', [OWN_UNSURE]: 'Max or Ultra' };
async function phase1236() {
    const tag = '#1236';
    console.log(`\n${tag} — every plan by its name\n`);
    ({ root, home, log, env } = freshHome());
    PORT += 1;
    mkdirSync(join(home, '.genie', 'runtime'), { recursive: true });
    const own = [[OWN_ULTRA, 'Added, Ultra', 'added-ultra@example.invalid', 'Ultra'], [OWN_MAX, 'Added, Max', 'added-max@example.invalid', 'Max'], [OWN_UNSURE, 'Added, no name kept', 'added-unsure@example.invalid', null]];
    const says = { '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', planTier: 'max_20x', limit: { seven_day: 0.15 }, delayMs: 0 } };
    const kept = {};
    for (const [id, , email, planDisplayName] of own) {
        const folder = dir1070(id);
        mkdirSync(folder, { recursive: true });
        // The CLI prints the tier here too, as the real one does: prism-acp's status leaves it out.
        says[folder] = { loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', ...(planDisplayName ? { planTier: planDisplayName === 'Ultra' ? 'max_20x' : 'max_5x' } : {}), configDirectory: folder, limit: { seven_day: 0.3 }, delayMs: 0 };
        if (planDisplayName) { kept[join(folder, '.claude.json')] = JSON.stringify({ oauthAccount: { emailAddress: email, planDisplayName } }); writeFileSync(join(folder, '.claude.json'), kept[join(folder, '.claude.json')]); }
    }
    const stubDir = join(root, 'stub');
    mkdirSync(stubDir);
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), join(stubDir, 'claude.mjs'));
    chmodSync(join(stubDir, 'claude.mjs'), 0o755);
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify(says));
    env.GENIE2_CLAUDE_BINARY = join(stubDir, 'claude.mjs');
    writeFileSync(join(home, '.genie', 'runtime', 'accounts.json'), JSON.stringify({ version: 1, active: { claude: MAIN }, accounts: [
        account(MAIN, 'Main', 'main@example.invalid', 'max 20x', true),
        account('account_legacy_codex', 'Account 1', null, null, true, 'codex'),
        ...own.map(([id, label, email]) => ({ ...account(id, label, email, 'max'), configDir: dir1070(id), method: 'subscription' })),
    ] }, null, 2));
    const app4 = launch();
    let c = null;
    const plansOf = async (scope, attr) => JSON.parse(await c.evaluate((scope, attr) => JSON.stringify(Object.fromEntries([...document.querySelectorAll(`${scope} [${attr}]`)].map((s) => [s.getAttribute(attr), s.querySelector('[data-account-plan]')?.textContent ?? null]))), scope, attr));
    const same = (seen) => Object.entries(PLANS_1236).every(([id, name]) => seen[id] === name);
    try {
        c = await Cdp.connect();
        check(await waitFor(c, present(CHIP), 60_000), `${tag} 1. the app is up, with the Claude chip`);
        // The check at the start asks each account; the book is what a new Genie would open with.
        const inBook = () => { try { return Object.fromEntries(JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'accounts.json'), 'utf8')).accounts.map((a) => [a.id, a.identity.plan])); } catch { return {}; } };
        for (const end = Date.now() + 60_000; Date.now() < end && !same(inBook());) await sleep(500);
        const booked = inBook();
        check(same(booked), `${tag} 2. every account recorded under an old name is corrected by the check at the start, with no sign-in`, JSON.stringify(booked));
        const reach = reaches(CHIP);
        for (let i = 0; i < 3 && !(await c.evaluate(reach)); i++) { await escape(c); await sleep(500); }
        await click(c, CHIP);
        let shown = await waitFor(c, onScreenOf(POP), 4_000);
        for (let i = 0; i < 2 && !shown; i++) { await click(c, CHIP); shown = await waitFor(c, onScreenOf(POP), 4_000); }
        check(shown, `${tag} 3. the chip opens the panel, on screen`);
        let seen = {};
        for (const end = Date.now() + 20_000; Date.now() < end; await sleep(500)) { seen = await plansOf(POP, 'data-account'); if (same(seen)) break; }
        check(same(seen), `${tag} 4. the panel names each plan: Ultra for the default home and for the added one, Max, and the two it can be where nothing tells`, JSON.stringify(seen));
        await shoot(c, 'accounts-1236-panel.png');
        await escape(c);
        await c.evaluate(`window.location.hash = '#genie://settings'; true`);
        if (await waitFor(c, `Boolean(document.querySelector('[data-settings-nav="providers"]'))`, 15_000)) await click(c, '[data-settings-nav="providers"]');
        check(await waitFor(c, present(`[data-settings-account="${OWN_UNSURE}"]`), 15_000), `${tag} 5. Settings → Providers lists them`);
        const settings = await plansOf('body', 'data-settings-account');
        check(same(settings), `${tag} 6. with the same names`, JSON.stringify(settings));
        await c.evaluate((id) => { document.querySelector(`[data-settings-account="${id}"]`).scrollIntoView({ block: 'start' }); return true; }, MAIN);
        await sleep(300);
        await shoot(c, 'accounts-1236-settings.png');
        const raw = await c.evaluate(() => (document.body.innerText.match(/max[ _](5|20)x/gi) ?? []).join(', '));
        check(raw === '', `${tag} 7. no raw value is on screen`, raw);
        check(Object.entries(kept).every(([file, text]) => readFileSync(file, 'utf8') === text), `${tag} 8. Claude Code's own files are as they were`);
    } catch (error) {
        check(false, `${tag}: the phase did not finish`, error instanceof Error ? error.message : String(error));
        if (existsSync(log)) console.log(readFileSync(log, 'utf8').slice(-2000));
    } finally {
        if (c) c.close();
        await stop(app4);
        try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    }
}
await phase1236();

if (failures.length > 0) {
    console.log(`\nACCOUNTS POPOVER FAILED — ${failures.length} check(s):`);
    for (const f of failures) console.log(`  - ${f}`);
    process.exit(1);
}
console.log('\nACCOUNTS POPOVER OK');
process.exit(0);
