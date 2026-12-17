#!/usr/bin/env node
/**
 * A LONG MESSAGE IS NEVER CUT OFF ON THE LEFT (Tynn issue #784), measured in a real window. CI/test VM only.
 *
 *   node scripts/chat-long-lines-cdp.mjs [out-dir]      (the `chat-long-lines` row; refuses anywhere but CI or a test machine)
 *
 * The owner's screenshot (2026-12-13): a message holding setup steps — a `claude mcp add --transport http … --header
 * "Authorization: Bearer …"` command and JSON — drew with every line starting mid-word, and the hidden part could not be
 * scrolled to. This opens the built app on the smoke seed, its codex agent `wren` on scripts/stub-codex.mjs in REPLY MODE
 * (the turn answers with exactly the text this script gives it), sends a PERSON's message of the same shape through the
 * composer, and lets the AGENT answer with the same shape in Markdown: prose, a bash and a json code block, an inline
 * token, a table. Then it measures the chat from the DOM.
 *
 * Checks: (0) CONTROL: both messages drawn, each holding the long token, and the reader finds their text lines (so an
 * empty list cannot pass for a clean one); (1) no line of the person's message is drawn left or right of the pane;
 * (2) no line of the agent's message (outside a code block or table, which scroll in their own boxes) is drawn outside
 * the pane; (3) every code block and table box sits inside the pane; (4) the chat does not scroll sideways;
 * (5) the code block holding the command is wider inside than its box AND scrolls sideways (scrollLeft moves).
 *
 * Out (ci-out/chat-long-lines/ by default): 1-person.png, 2-agent.png, 3-code-scrolled.png, 0-window.png, proof.json.
 * Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Ports of this row's own (test/ci-debug-ports-unique.test.ts: no other row's).
const WIN = process.platform === 'win32', PORT = 9425, INSPECT = 9426, started = Date.now(), sessions = [], checks = [];
const OUT = resolve(process.argv[2] ?? 'ci-out/chat-long-lines');
const REPLY_MARKER = join(tmpdir(), 'genie-stub-codex-reply');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
    return Boolean(ok);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
async function until(label, read, ms = 30_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await read().catch(() => null); if (v) return v; await sleep(150); } throw new Error(`${label} was not ready in ${ms} ms`); }

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', (e) => { clearTimeout(t); no(e); }, { once: true }); });
        sessions.push(c); return c;
    }
    send(method, params = {}) {
        const id = ++this.next;
        return new Promise((ok, no) => {
            const t = setTimeout(() => { this.pending.delete(id); no(new Error(`CDP ${method} timed out`)); }, 60_000);
            this.pending.set(id, (frame) => { clearTimeout(t); if (frame.error) no(new Error(frame.error.message)); else ok(frame.result); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const called = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p).then((result) => ({ result }), (e) => ({ error: { message: e.message } })), expression, args) : null;
        if (called?.error) throw new Error(called.error.message);
        const r = called ? called.result : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
}

// The owner's message, in shape (fixture values: no real key, no real person).
const TOKEN = `fixture_${'a1B2c3D4e5F6g7H8'.repeat(6)}`;
const COMMAND = `claude mcp add --transport http omi https://api.example.test/v1/mcp --header "Authorization: Bearer ${TOKEN}"`;
const JSON_LINE = `{"mcpServers":{"omi":{"type":"http","url":"https://api.example.test/v1/mcp","headers":{"Authorization":"Bearer ${TOKEN}"}}}}`;
const PERSON = ['E784 To make a new one, open the developer settings and create a key. Never commit it.', '', COMMAND, '', JSON_LINE].join('\n');
const AGENT = ['To make a new one, open the developer settings and create a key. Never commit it:', '', '```bash', COMMAND, '```', '', '```json', JSON_LINE, '```', '', `Or inline: ${TOKEN}`, '', '| Key | Value |', '|---|---|', `| header | ${JSON_LINE} |`].join('\n');

/**
 * THE CHAT, MEASURED. The pane is the scroller's client box. Every text line is a client rect of a Range over a text
 * node; a line inside a `pre` or a `table` is that box's business (it scrolls), so those are counted apart and the
 * box itself must sit in the pane.
 */
const MEASURE = (chatSelector) => {
  const chat = document.querySelector(chatSelector);
  const scroller = chat?.querySelector('[data-chat-scroll]');
  if (!scroller) return { error: 'no chat scroller' };
  const s = scroller.getBoundingClientRect();
  const pane = { left: s.left + scroller.clientLeft, right: s.left + scroller.clientLeft + scroller.clientWidth };
  const outside = (r) => r.left < pane.left - 0.5 || r.right > pane.right + 0.5;
  const round = (r) => ({ left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) });
  const linesOf = (root) => {
    const lines = [], boxed = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const box = n.parentElement.closest('pre, table');
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of range.getClientRects()) { if (r.width < 1) continue; (box && root.contains(box) ? boxed : lines).push({ r, text: n.textContent.slice(0, 40) }); }
    }
    return { lines, boxed };
  };
  const message = (who) => {
    const m = chat.querySelector('[data-chat-message][data-who="' + who + '"]');
    if (!m) return null;
    const body = who === 'you' ? m.querySelector('[data-chat-user-text]') : m.querySelector('[data-chat-prose]');
    const { lines, boxed } = linesOf(body);
    const out = lines.filter((l) => outside(l.r));
    const boxes = [...body.querySelectorAll('pre, table')].map((b) => ({ tag: b.tagName.toLowerCase(), ...round(b.getBoundingClientRect()), scrollWidth: b.scrollWidth, clientWidth: b.clientWidth, overflowX: getComputedStyle(b).overflowX, outside: outside(b.getBoundingClientRect()) }));
    return { text: body.textContent, body: round(body.getBoundingClientRect()), message: round(m.getBoundingClientRect()), lines: lines.length, boxedLines: boxed.length, outside: out.length, firstOutside: out.slice(0, 3).map((l) => ({ ...round(l.r), text: l.text })), leftmost: Math.round(Math.min(...lines.map((l) => l.r.left))), rightmost: Math.round(Math.max(...lines.map((l) => l.r.right))), boxes };
  };
  return { pane: { left: Math.round(pane.left), right: Math.round(pane.right) }, sideways: { scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth }, you: message('you'), agent: message('agent') };
};

let app, page, main, root, hostRecord, failure = null, code = 1;
const proof = { checks, seen: {} };
try {
    if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-chat-long-lines-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = resolve('scripts/stub-codex.mjs'); chmodSync(stub, 0o755);
    writeFileSync(REPLY_MARKER, JSON.stringify({ owner: process.pid, text: AGENT }));
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    await page.send('Page.enable');
    // One known page size on every machine: the chat dock keeps its own width, the window gives the rest.
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    await closeWhatsNew((expression) => page.evaluate(expression));

    const CHAT = `[data-chat="pinned"][data-chat-subject="${wren.id}"]`;
    const BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
    const shot = async (name, clip) => {
        await sleep(600);
        const s = await page.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
        writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`);
    };
    const chatClip = async () => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: Math.max(0, r.left - 40), y: Math.max(0, r.top), width: Math.min(innerWidth - Math.max(0, r.left - 40), r.width + 40), height: r.height }; }, CHAT);

    // wren, started, with its chat beside it.
    await page.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, wren.id);
    await until('wren with its chat and composer', () => page.evaluate((sel) => Boolean(document.querySelector(sel)), FIELD), 60_000);
    await page.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), wren.id).catch(() => null);
    await until("wren's session", () => page.evaluate((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), wren.id), 90_000);

    // The person's message, typed into the composer and sent, as a person does.
    demand(await page.evaluate((sel) => { const f = document.querySelector(sel); f?.focus(); return document.activeElement === f; }, FIELD), 'the composer takes focus');
    await page.send('Input.insertText', { text: PERSON });
    demand(await page.evaluate((sel) => { const b = document.querySelector(sel); if (!b || b.disabled) return false; b.click(); return true; }, `${BOX} [data-react-fancy-prompt-input-send]`), 'the send button');
    await until("the person's message and wren's reply in the chat", () => page.evaluate((sel) => { const c = document.querySelector(sel); const you = c?.querySelector('[data-chat-message][data-who="you"] [data-chat-user-text]'); const agent = c?.querySelector('[data-chat-message][data-who="agent"] [data-chat-prose] pre'); return Boolean(you && you.textContent.includes('E784') && agent); }, CHAT), 90_000);
    await sleep(1500);

    const m = await page.evaluate(MEASURE, CHAT);
    proof.seen.measure = m;
    if (m.error) throw new Error(m.error);
    console.log(`MEASURE ${JSON.stringify({ pane: m.pane, sideways: m.sideways, you: { body: m.you?.body, leftmost: m.you?.leftmost, outside: m.you?.outside }, agent: { body: m.agent?.body, outside: m.agent?.outside, boxes: m.agent?.boxes } })}`);
    await shot('0-window');
    // The person's message in view, then the agent's code block.
    await page.evaluate((sel) => { document.querySelector(sel).scrollIntoView({ block: 'start' }); return true; }, `${CHAT} [data-chat-message][data-who="you"]`);
    await shot('1-person', await chatClip());
    await page.evaluate((sel) => { document.querySelector(sel).scrollIntoView({ block: 'start' }); return true; }, `${CHAT} [data-chat-message][data-who="agent"] pre`);
    await shot('2-agent', await chatClip());

    const you = m.you, agent = m.agent;
    check('0', you && agent && you.text.includes(TOKEN) && agent.text.includes(TOKEN) && you.lines >= 3 && agent.lines >= 2 && agent.boxes.some((b) => b.tag === 'pre'),
        "CONTROL: the person's and the agent's messages are drawn, each with the long token, and their lines are read", { youLines: you?.lines, agentLines: agent?.lines, agentBoxed: agent?.boxedLines, boxes: agent?.boxes?.length });
    check('1', you && you.outside === 0 && you.body.left >= m.pane.left - 0.5 && you.body.right <= m.pane.right + 0.5,
        "no line of the person's message is drawn outside the pane (left or right)", { pane: m.pane, bubble: you?.body, leftmost: you?.leftmost, rightmost: you?.rightmost, outside: you?.outside, first: you?.firstOutside });
    check('2', agent && agent.outside === 0,
        "no line of the agent's prose is drawn outside the pane", { pane: m.pane, prose: agent?.body, outside: agent?.outside, first: agent?.firstOutside });
    check('3', agent && agent.boxes.length > 0 && agent.boxes.every((b) => !b.outside),
        "every code block and table box sits inside the pane", { pane: m.pane, boxes: agent?.boxes });
    check('4', m.sideways.scrollWidth <= m.sideways.clientWidth + 1, 'the chat does not scroll sideways', m.sideways);

    // 5: the command's code block holds a line wider than itself, and it scrolls: scrollLeft moves.
    const scrolled = await page.evaluate((sel) => {
      const pre = [...document.querySelectorAll(sel)].find((p) => p.textContent.includes('--transport http'));
      if (!pre) return null;
      const before = pre.scrollLeft; pre.scrollLeft = pre.scrollWidth;
      return { scrollWidth: pre.scrollWidth, clientWidth: pre.clientWidth, overflowX: getComputedStyle(pre).overflowX, before, after: pre.scrollLeft };
    }, `${CHAT} [data-chat-message][data-who="agent"] pre`);
    await shot('3-code-scrolled', await chatClip());
    check('5', scrolled && scrolled.scrollWidth > scrolled.clientWidth && /auto|scroll/.test(scrolled.overflowX) && scrolled.after > scrolled.before,
        "the command's code block is wider inside than its box and scrolls sideways inside the bubble", scrolled);
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) { failure = e.stack ?? String(e); console.error(failure); try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, '99-failed.png'), Buffer.from(s.data, 'base64')); } } catch { /* no window */ } }
finally {
    rmSync(REPLY_MARKER, { force: true });
    // Ended, not quit (Tynn #916): a quit asks first when anything runs.
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch {}
    for (const s of sessions) try { s.socket.close(); } catch {}
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch {} }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch {} }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'proof.json'), JSON.stringify({ code, head, platform: process.platform, failure, ...proof }, null, 2));
    console.log(`CHAT_LONG_LINES_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
