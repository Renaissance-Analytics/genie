#!/usr/bin/env node
/**
 * WHEN AN AGENT CANNOT GO ON, THE CHAT SHOWS ITS NEWEST LINE (Tynn #1521), in the real app: a chat longer than its window, whose Claude Code
 * (the row's stand-in) quits as it starts, again and again. Nothing in this row scrolls the chat but the wheel in part 3.
 *
 *   1. CONTROL: six long messages answered, the chat stands at its end.
 *   2. Four starts that fail, each with another reason: after each one the end is in view, the card whole, and there is no "Jump to latest".
 *   3. Scrolled up with the wheel to read: the next failure moves nothing of what is read, and "Jump to latest" is there.
 *
 *   node scripts/chat-end-cdp.mjs [out-dir]
 *
 * One picture of each state. `### chat-end <check>=PASS|FAIL`, then `### chat-end=`.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.CHAT_END_CDP_PORT ?? 9581);
const WIN = process.platform === 'win32', OS = WIN ? 'windows' : 'linux', BEGAN = Date.now();
const OUT = resolve(process.argv[2] ?? 'ci-out/chat-end');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### chat-end ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'chat-end-')), workspace = join(root, 'workspace'), genie = join(root, '.genie'), stubDir = join(root, 'stub'), log = join(OUT, 'electron.log');
for (const dir of [workspace, stubDir, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
// An agent's start says what mode.json holds and ends with 1, as Claude Code does; with nothing in it, it is the stand-in of the limit-hold row.
copyFileSync(resolve('scripts/limit-hold-stub-claude.mjs'), join(stubDir, 'base.mjs'));
const stub = join(stubDir, 'claude.mjs');
writeFileSync(stub, `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const args = process.argv.slice(2), said = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'mode.json'), 'utf8'));
if (said !== '' && args.includes('--print') && !args.includes('--no-session-persistence')) process.stderr.write(said, () => process.exit(1));
else await import('./base.mjs');
`);
chmodSync(stub, 0o755);
let binary = stub;
if (WIN) {
    writeFileSync(join(stubDir, 'node-path.txt'), process.execPath);
    writeFileSync(join(stubDir, 'stub-claude-cli-1067.mjs'), "import './claude.mjs';\n");
    binary = join(stubDir, 'claude.exe');
    const built = spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', `/out:${binary}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', windowsHide: true });
    if (built.status !== 0) throw new Error(`the stand-in was not built: ${built.stdout}${built.stderr}`);
}
const signedIn = { loggedIn: true, authMethod: 'claude.ai', email: 'dev@example.invalid', subscriptionType: 'max' };
writeFileSync(join(stubDir, 'status.json'), JSON.stringify({ '': signedIn, [join(root, '.claude')]: signedIn }));
const says = (said) => writeFileSync(join(stubDir, 'mode.json'), JSON.stringify(said));
says('');
const env = {
    ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie,
    XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: binary,
};
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[name];
execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', windowsHide: true });
seedWhatsNewSeen(genie);
const atlas = JSON.parse(readFileSync(join(genie, 'runtime', 'agents.json'), 'utf8')).find((a) => a.name === 'atlas' && a.provider === 'claude');

const out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const app = spawn(createRequire(import.meta.url)('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
const hostPid = () => { try { return JSON.parse(readFileSync(join(genie, 'runtime', 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    const host = hostPid();
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}

const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`, CARD = `${CHAT} [data-start-failure]`;
const FIELD = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input] textarea, ${CHAT} [data-chat-composer] [data-react-fancy-prompt-input] [contenteditable="true"]`;
let p = null;
const shot = (name) => p.shot(join(OUT, `${OS}-${name}.png`));
const restart = () => p.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then(() => 'ok', (e) => String(e)), atlas.id);
/** Where the chat stands: how far from its end, whether the card is whole in view, and the first message in view with its place. */
const stands = () => p.evaluate((chat) => {
    const c = document.querySelector(chat), s = c.querySelector('[data-chat-scroll]'), box = s.getBoundingClientRect(), card = c.querySelector('[data-start-failure]')?.getBoundingClientRect() ?? null;
    const first = [...s.querySelectorAll('[data-chat-message]')].find((m) => m.getBoundingClientRect().bottom > box.top + 1);
    return {
        below: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop), long: s.scrollHeight > 2 * s.clientHeight, card: card === null ? null : card.bottom <= box.bottom + 1,
        jump: c.querySelector('[data-chat-jump]') !== null, reading: first ? { id: first.dataset.chatMessage || first.textContent.slice(0, 40), top: Math.round(first.getBoundingClientRect().top - box.top) } : null,
    };
}, CHAT);
/** A failed start whose card says this. */
const failed = async (word) => { says(`${Array.from({ length: 7 }, (_, n) => `${word}: line ${n + 1} of what Claude Code said`).join('\n')}\n`); const said = await restart(); return (await until(() => p.evaluate((sel, w) => document.querySelector(sel)?.textContent.includes(w) === true, CARD, word), 60_000)) ? 'ok' : said; };

try {
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, atlas.id);
    if (!(await until(() => p.evaluate((sel) => document.querySelector(sel) !== null, FIELD), 60_000))) throw new Error('the chat has no composer');
    for (let n = 1; n <= 6; n += 1) {
        await p.evaluate((sel) => { document.querySelector(sel).focus(); }, FIELD);
        await p.send('Input.insertText', { text: `Message ${n}. ${'A long thing to say, so the chat is longer than its window. '.repeat(14)}` });
        if (!(await until(() => p.evaluate((sel) => { const b = document.querySelector(sel); if (!b || b.disabled) return false; b.click(); return true; }, `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input-send]`), 10_000))) throw new Error(`message ${n} was not sent`);
        if (!(await until(() => p.evaluate((sel, w) => document.querySelector(sel)?.textContent.includes(w) === true, CHAT, `got: Message ${n}.`), 60_000))) throw new Error(`message ${n} was not answered`);
    }
    await sleep(1_500);
    const before = await stands();
    check(before.long && before.below <= 2 && !before.jump, '1-CONTROL-a-long-chat-at-its-end', before);
    await shot('1-before');
    for (const [n, word] of ['Amber', 'Birch', 'Cedar', 'Delta'].entries()) {
        const came = await failed(word);
        await sleep(1_500);
        const at = await stands();
        check(came === 'ok' && at.below <= 2 && at.card === true && !at.jump, `2-the-end-is-in-view-after-failure-${n + 1}`, came === 'ok' ? at : came);
        if (n === 0 || n === 3) await shot(`2-failure-${n + 1}`);
    }
    for (const [width, height] of [[1050, 800], [480, 900], [1440, 900]]) {
        await p.size(width, height);
        await sleep(1_500);
        const at = await p.evaluate((sel) => document.querySelector(sel) !== null && document.querySelector(sel).getBoundingClientRect().width > 0, CHAT) ? await stands() : null;
        if (at) check(at.below <= 2 && at.card === true, `2b-and-when-the-window-is-${width}-wide`, at);
        await shot(`2b-${width}`);
    }
    const middle = await p.evaluate((sel) => { const b = document.querySelector(`${sel} [data-chat-scroll]`).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, CHAT);
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...middle, button: 'none' });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...middle, deltaX: 0, deltaY: -700 });
    await sleep(1_500);
    const up = await stands();
    check(up.below > 300 && up.jump, '3-CONTROL-scrolled-up-with-the-wheel', up);
    const came = await failed('Elder');
    await sleep(1_500);
    const still = await stands();
    check(came === 'ok' && still.jump && still.reading?.id === up.reading?.id && Math.abs(still.reading.top - up.reading.top) <= 2, '3b-what-is-being-read-stays-where-it-is', { up: up.reading, now: still.reading, came });
    await shot('3-reading-further-up');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### chat-end=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
