#!/usr/bin/env node
/**
 * A REAL MODEL ANSWERS IN GENIE (Tynn #1324). A Linux test machine only, one whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/real-claude-cdp.mjs [out-dir]
 *
 * The built Genie and the published Claude Code (real-claude.mjs), no stand-in between them. Two short turns:
 *   0  CONTROL: the same program in the same home, started without the token, is not signed in
 *   1  a sum is typed and sent with the mouse; its answer, which nobody wrote anywhere, is drawn in the chat
 *   2  the second question can only be answered by a model that has the first one: the same conversation
 *   3  Claude Code's own record of it names the model
 *   4  the token is in no file of Genie's or Claude Code's, in no picture's folder, and in no environment of Genie's processes. The same
 *      search finds the question that was typed, and finds a variable Genie does have. Never printed: a check says yes or no
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, failures, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf } from './crash-cdp-lib.mjs';
import { MODEL, TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('real-claude-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/real-claude-1324'), PORT = 9531, INSPECT = 9532;
mkdirSync(OUT, { recursive: true });
const token = readFileSync(TOKEN_FILE, 'utf8').trim();

/** Every file under `dir` that holds `words`. */
function holding(dir, words) {
    const found = [];
    for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!e.isFile()) continue;
        const file = join(e.parentPath, e.name);
        try { if (readFileSync(file).includes(words)) found.push(file); } catch { /* it has gone */ }
    }
    return found;
}
/** The processes started in this home that are Genie's, by what Genie put in their environment; the real program is not one of them. */
function genies(home) {
    return readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).map((pid) => ({ pid, env: readOr(`/proc/${pid}/environ`), line: readOr(`/proc/${pid}/cmdline`).replaceAll(String.fromCharCode(0), ' ') }))
        .filter((p) => p.env.includes(`HOME=${home}`) && /electron/i.test(p.line));
}

const h = makeHome('real-claude');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
let app = null, cdp = null, code = 1;
try {
    step('0', 'the published Claude Code, installed for this run only');
    const program = installClaude(join(h.root, 'cli'));
    console.log(`  ${spawnSync(program, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000 }).stdout.trim()}`);
    const signedIn = (file) => { try { return JSON.parse(spawnSync(file, ['auth', 'status', '--json'], { env: h.env, cwd: h.ws, encoding: 'utf8', timeout: 60_000 }).stdout).loggedIn; } catch { return null; } };
    h.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(h.root, 'claude'), program });
    check(signedIn(program) === false, '0a. CONTROL: started without the token it is not signed in');
    check(signedIn(h.env.GENIE2_CLAUDE_BINARY) === true, '0b. as Genie starts it, it is');

    step('1', 'Genie, an agent on it, and a sum');
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'real' });
    ({ cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'real' }));
    const inPage = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const shot = async (name) => { await sleep(500); const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); };
    const press = async (selector) => {
        const at = await until(() => inPage((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 30_000, 200);
        if (!at) throw new Error(`${selector} could not be pressed`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const BOX = '[data-chat="pinned"] [data-chat-composer]';
    const say = async (text) => { await press(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await cdp.send('Input.insertText', { text }); await press(`${BOX} [data-react-fancy-prompt-input-send]`); };
    /** What the agent said, as drawn; the person's own words are not among it. */
    const said = () => inPage(() => [...document.querySelectorAll('[data-chat="pinned"] [data-chat-message][data-who="agent"]')].map((e) => e.innerText));
    const answers = (n) => until(async () => ((await said()).some((t) => new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(t.replaceAll(',', ''))) ? true : null), 120_000);

    const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
    const added = await inPage((ws) => window.genieTest.addAgent(ws, { name: 'atlas', purpose: 'Answers short questions.', provider: 'claude' }), workspace);
    if (!check(added?.ok === true, '1a. an agent on Claude Code is added', added?.reason)) throw new Error('no agent');
    await inPage((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, added.id);
    const pick = () => 23 + Math.floor(Math.random() * 70), [a, b] = [pick(), pick()], sum = a * b;
    const question = `What is ${a} times ${b}? Answer with the number only, and use no tools.`;
    await say(question);
    const first = await answers(sum);
    if (!check(first === true, `1b. the chat shows the answer to ${a} times ${b}: ${sum}`, JSON.stringify(await said()).slice(0, 300))) console.log(`  why: ${await whyOf(cdp, added.id)}`);
    await shot('01-a-real-answer');

    step('2', 'a second question that needs the first');
    await until(() => inPage((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true && !d.session.inTurn), added.id), 60_000);
    await say('Add 1000 to the number you just gave. Answer with the number only, and use no tools.');
    check(await answers(sum + 1000) === true, `2a. it is answered from the same conversation: ${sum + 1000}`, JSON.stringify(await said()).slice(0, 300));
    await shot('02-the-same-conversation');

    step('3', 'who answered');
    const records = holding(h.home, question).filter((f) => f.endsWith('.jsonl') && f.includes('/projects/'));
    const models = [...new Set(records.flatMap((f) => readOr(f).split('\n')).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((l) => l?.type === 'assistant').map((l) => l.message?.model))];
    check(records.length > 0 && models.length === 1 && String(models[0]).startsWith(MODEL), `3a. Claude Code’s own record names the model: ${MODEL}`, JSON.stringify(models));

    step('4', 'where the token is not');
    const host = hostPid(h), running = genies(h.home);
    check(holding(h.root, question).length > 0 && holding(h.root, token).length === 0, '4a. no file of this run holds the token; the same search finds the question', `${holding(h.root, question).length} file(s) hold the question`);
    // Each by its kind, never by its values: what it was started as, whose child it is, and yes or no.
    const parent = (pid) => /^PPid:\s+(\d+)$/m.exec(readOr(`/proc/${pid}/status`))?.[1];
    const under = (pid) => { for (let p = pid, n = 0; p && p !== '1' && n < 20; p = parent(p), n += 1) if (readOr(`/proc/${p}/cmdline`).includes(join(h.root, 'cli'))) return true; return false; };
    const kinds = running.map((p) => ({ is: Number(p.pid) === host ? 'genie-host' : /--type=([a-z-]+)/.exec(p.line)?.[1] ?? (/([\w.-]+\.c?m?js)\b/.exec(p.line)?.[1] || 'main'), knows: p.env.includes('GENIE2_CLAUDE_BINARY='), token: p.env.includes(token), underClaude: under(p.pid) }));
    for (const k of kinds) console.log(`    ${k.is}: the variable ${k.knows ? 'yes' : 'no'}, the token ${k.token ? 'YES' : 'no'}${k.underClaude ? ', started by Claude Code' : ''}`);
    check(kinds.length > 1 && kinds.some((k) => k.is === 'genie-host' && k.knows), '4b. CONTROL: genie-host’s environment is read, and has a variable it was started with', `${running.length} processes`);
    check(kinds.every((k) => !k.token), '4b2. no process of Genie’s has the token, the host included', kinds.filter((k) => k.token).map((k) => k.is).join(', '));
    const chatText = await inPage(() => document.body.innerText);
    check(!chatText.includes(token) && holding(OUT, token).length === 0, '4c. it is not on the page, nor in what this run leaves behind');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    for (const file of [h.hostLog, h.lifecycle]) console.log(`  ${file}\n${readOr(file).split('\n').slice(-30).map((l) => `    ${l.slice(0, 240).replaceAll(token, '[token]')}`).join('\n')}`);
} finally {
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'real-claude OK' : `real-claude FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
