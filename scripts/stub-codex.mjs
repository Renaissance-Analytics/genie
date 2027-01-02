#!/usr/bin/env node
/**
 * A STUB CODEX APP SERVER — enough of the real protocol to park a real approval.
 *
 * ## Why this exists
 *
 * "No approval has ever been seen on screen" was an unproven item on this build's status, and
 * it could not be closed by a unit test: producing one needs a provider that sends permission
 * requests. `ClaudeDriver.permissionRequests` is `false` in prism-acp 0.6.1 — claude does not
 * send them over ACP yet — and `CodexDriver`'s is `true`. There is no codex binary in the
 * smoke container.
 *
 * So this speaks the App Server's newline-framed stdio JSON-RPC, well enough for the REAL
 * `CodexDriver` to complete its handshake and hand a REAL `PermissionRequest` to the session.
 * Nothing is mocked above this process: the driver, the session, the host, the bridge, the
 * registry and the UI are all the shipping code.
 *
 * ## It is a BINARY, not a hook
 *
 * Genie points at it the way it would point at any provider install — the same
 * `GENIE2_CODEX_BINARY` a user with a non-standard path would set. **The product behaves
 * identically**, which is the distinction the previous build got wrong: its `GENIE_E2E` env
 * var short-circuited the single-instance lock, so the suite tested an application that
 * behaved differently from the shipped one.
 *
 * ## What it deliberately does NOT do
 *
 * It is not a codex emulator and must never grow into one. It answers the startup/model frames below and asks one
 * question. Anything it cannot answer it says so about, loudly, on stderr — a stub that
 * silently ignores an unexpected frame would make a protocol change look like a UI bug.
 */

import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { providerTickLine } from './provider-ticks.mjs';

// Opt-in protocol-test journal: public method names only, never frame params or credentials.
const methodLogIndex = process.argv.indexOf('--record-methods');
const methodLog = methodLogIndex < 0 ? undefined : process.argv[methodLogIndex + 1];
function recordMethod(method, unhandled = false) {
    if (methodLog && typeof method === 'string' && /^[A-Za-z0-9_/.]+$/.test(method)) {
        appendFileSync(methodLog, `${unhandled ? 'unhandled:' : ''}${method}\n`, { mode: 0o600 });
    }
}

// Opt-in (Tynn #1114): the `skills` part of the per-thread config a thread/start or thread/resume carried, as one JSON line
// each — what decides which skills this Codex may use. Only that part: never servers, headers or credentials.
const threadConfigIndex = process.argv.indexOf('--record-thread-config');
const threadConfigLog = threadConfigIndex < 0 ? undefined : process.argv[threadConfigIndex + 1];
function recordThreadConfig(method, params) {
    if (!threadConfigLog) return;
    const config = params && typeof params.config === 'object' && params.config !== null ? params.config : {};
    const skills = Object.fromEntries(Object.entries(config).filter(([key]) => key === 'skills' || key.startsWith('skills.')));
    appendFileSync(threadConfigLog, `${JSON.stringify({ method, skills })}\n`, { mode: 0o600 });
}

/**
 * TICKER MODE (scripts/quit-keeps-host-cdp.mjs, the host split P1b): while `<tmpdir>/genie-stub-codex-ticker` names a LIVE pid when this
 * stub STARTS, a turn asks nothing and streams `tick <n> pid <pid>` four times a second, for ever — an agent that is
 * visibly streaming, whose ledger names the very process that streams for it. Each process gets its own thread id, so
 * three ticker agents are three threads. Without the file nothing below changes (smoke-cdp's one reply, its approval).
 */
const TICKER = (() => {
    // The marker holds the pid of the script that wrote it; a marker whose script is gone (killed before its cleanup)
    // is ignored, so it can never turn a later smoke's provider into a ticker.
    const marker = join(tmpdir(), 'genie-stub-codex-ticker');
    if (!existsSync(marker)) return false;
    const owner = Number(readFileSync(marker, 'utf8').trim());
    if (!Number.isInteger(owner) || owner <= 0) return false;
    try { process.kill(owner, 0); return true; } catch (e) { return e.code === 'EPERM'; }
})();
// One identity per actual stub process, even when Windows reuses another process's PID.
const TICKER_PROCESS = TICKER ? { pid: process.pid, generation: randomUUID(), bornAt: Date.now() } : null;
/**
 * MEASURE MODE (scripts/agent-reads-measure.mjs, Tynn #564): while `<tmpdir>/genie-stub-codex-measure` names a live pid, a turn
 * writes `rows` whole messages (each its own ledger row) and then streams `rate` events a second. Read at each turn, so the
 * measuring script sets what the next agent does. Without the file nothing below changes.
 */
function measureScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-measure');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return script;
    } catch { return null; }
}
/**
 * PLAN MODE (scripts/plan-popover-cdp.mjs, Tynn #1021): while `<tmpdir>/genie-stub-codex-plan` holds `{ owner, steps }` with a
 * live owner pid, a turn reports that plan the way an agent in Genie does: a `tools/call` of Genie's own `plan` tool, on the
 * `genie` MCP server this provider was given at thread start (its URL and bearer), each step `{ content, status }`. That
 * is the path a Claude agent's plan takes to the Dashboard (Codex's own `turn/plan/updated` arrives as ACP `plan`, which
 * Genie does not map yet). What Genie answered goes to `<tmpdir>/genie-stub-codex-plan.result`. Then the turn streams a
 * tick a second, for ever: an agent mid-turn whose Dashboard row carries the plan. Without the file nothing below changes.
 */
function planScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-plan');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return Array.isArray(script.steps) ? script : null;
    } catch { return null; }
}
/**
 * COMMAND MODE (scripts/council-notices-cdp.mjs --cards, Tynn #1255): while `<tmpdir>/genie-stub-codex-command` holds
 * `{ owner, command }` with a live owner pid, the next turn asks for approval of exactly that command. The file is taken
 * away by the turn that reads it, so one agent asks, once. Without the file nothing below changes. The same in
 * `<that file>-next` is asked as soon as an approval has its answer (scripts/approval-request-cdp.mjs, Tynn #1332).
 * With `says: true` in it, the one that waits for its answer goes on writing, as an agent with a helper at work does: the words in
 * `<that file>-says` are one message of it (scripts/message-stays-cdp.mjs, Tynn #1718).
 */
function commandScript(which = '') {
    const marker = join(tmpdir(), `genie-stub-codex-command${which}`);
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        if (typeof script.command !== 'string') return null;
        rmSync(marker);
        if (script.says === true) saysWhileItWaits(`${marker}-says`);
        return script.command;
    } catch { return null; }
}
function saysWhileItWaits(from) {
    const timer = setInterval(() => {
        if (!existsSync(from)) return;
        let text;
        try { text = JSON.parse(readFileSync(from, 'utf8')).text; } catch { return; }
        clearInterval(timer);
        rmSync(from);
        send({ jsonrpc: '2.0', method: 'item/completed', params: { threadId, turnId: TURN_ID, item: { type: 'agentMessage', id: `stub_says_${Date.now()}`, text } } });
    }, 200);
    timer.unref();
}
/**
 * STOP MODE (scripts/after-stop-cdp.mjs, Tynn #1804): while `<tmpdir>/genie-stub-codex-stop` holds `{ owner, stops, after }` with a live owner
 * pid, each turn first writes what it was given to `<that file>.given`. The next `stops` turns end `after` ms later as OpenAI's policy
 * ends one; the others come through at once.
 */
function stopScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-stop');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        const stopped = script.stops > 0;
        if (stopped) writeFileSync(marker, JSON.stringify({ ...script, stops: script.stops - 1 }));
        return { marker, stopped, after: script.after };
    } catch { return null; }
}
/**
 * REPLY MODE (scripts/chat-long-lines-cdp.mjs, Tynn #784): while `<tmpdir>/genie-stub-codex-reply` holds `{ owner, text }`
 * with a live owner pid, a turn answers with exactly that text, one whole agent message, and ends. Read at each turn.
 * Without the file nothing below changes.
 */
function replyScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-reply');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return typeof script.text === 'string' ? script : null;
    } catch { return null; }
}
/**
 * HANDOFF MODE (scripts/workspace-buttons-cdp.mjs, Tynn #1285): while `<tmpdir>/genie-stub-codex-handoff` holds `{ owner }` with a
 * live owner pid, every turn hands its work back the way an agent in Genie does (a `tools/call` of Genie's own `imDone` on the
 * `genie` MCP server this provider was given) and ends; each process has its own thread id. A turn begun in MEASURE MODE goes on
 * as it is: that agent is busy, and leaves none. What Genie answered goes to `<that file>.result`. Without the file nothing changes.
 */
function handsBack() {
    const marker = join(tmpdir(), 'genie-stub-codex-handoff');
    if (!existsSync(marker)) return false;
    try { process.kill(JSON.parse(readFileSync(marker, 'utf8')).owner, 0); return true; } catch { return false; }
}
async function handBack() {
    const say = (line) => { appendFileSync(join(tmpdir(), 'genie-stub-codex-handoff.result'), `${line}\n`); note(line); };
    if (!genieServer) { say('no genie MCP server was given at thread start'); return; }
    const call = async (id, method, params) => {
        const res = await fetch(genieServer.url, { method: 'POST', headers: genieServer.headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
        return `${method} ${res.status} ${(await res.text()).slice(0, 400)}`;
    };
    try {
        say(await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stub-codex', version: '0.0.0' } }));
        say(await call(2, 'tools/call', { name: 'imDone', arguments: { handoff: `Turn ${turnsBegun}: the import is written; its test is next.` } }));
    } catch (error) { say(`imDone call failed: ${String(error)}`); }
}
/**
 * COMPACT MODE (scripts/chat-activity-cdp.mjs, Tynn #1549): while `<tmpdir>/genie-stub-codex-compact` holds `{ owner, before, ms,
 * after, text }` with a live owner pid, a turn works for `before` ms, compacts its context for `ms` as Codex says it (a
 * `contextCompaction` item, begun and done), works for `after` ms, answers with `text` and ends. Read at each turn.
 * Without the file nothing below changes.
 */
function compactScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-compact');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return typeof script.text === 'string' && [script.before, script.ms, script.after].every((n) => typeof n === 'number') ? script : null;
    } catch { return null; }
}
/**
 * LIMITS MODE (scripts/notices-letters-cdp.mjs, Tynn #1342): while `<tmpdir>/genie-stub-codex-limits` holds `{ owner, usedPercent,
 * resetsAt }` with a live owner pid, a turn first says that much of the 5-hour window is used, as Codex does. Read at each turn.
 * Without the file nothing below changes.
 */
function limitsScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-limits');
    if (!existsSync(marker)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return typeof script.usedPercent === 'number' && typeof script.resetsAt === 'number' ? script : null;
    } catch { return null; }
}
/**
 * A REVIEW (Tynn #1461): launched with a permission profile of Genie's, it says what the real Codex 0.180.0 says of one in force, for
 * the look Genie takes before each review. `<tmpdir>/genie-stub-codex-review` with `{ owner, version }` and a live owner pid makes
 * it another version, and `without` leaves a tool out of its own list, as a version that has no word for it does. Launched without a profile nothing below changes.
 */
const REVIEW = process.argv.map((a) => /^default_permissions="(genie-review-.*)"$/.exec(a)).find(Boolean)?.[1] ?? null;
/** What its launch says of the tools, `name=value` as in Codex's settings: it is told back, never made up. */
const TOOLS = process.argv.map((a) => /^(web_search|features[.][a-z0-9_]+)=(.*)$/.exec(a)).filter(Boolean).map(([, name, value]) => [name, JSON.parse(value)]);
if (REVIEW !== null && process.argv.includes('--version')) {
    let version = '0.180.0';
    try { const s = JSON.parse(readFileSync(join(tmpdir(), 'genie-stub-codex-review'), 'utf8')); process.kill(s.owner, 0); version = s.version; } catch { /* the usual one */ }
    console.log(`codex-cli ${version}`);
    process.exit(0);
}
function leftOut(tool) {
    try { const s = JSON.parse(readFileSync(join(tmpdir(), 'genie-stub-codex-review'), 'utf8')); process.kill(s.owner, 0); return s.without === tool; } catch { return false; }
}
/** The `genie` MCP server this provider was given (thread/start or thread/resume): `{ url, headers }`, or null. */
let genieServer = null;
function keepGenieServer(params) {
    const server = params?.config?.mcp_servers?.genie;
    if (!server || typeof server.url !== 'string' || server.enabled === false) return;
    const headers = { 'content-type': 'application/json', accept: 'application/json', ...(server.http_headers ?? {}) };
    const bearer = server.bearer_token_env_var ? process.env[server.bearer_token_env_var] : undefined;
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    genieServer = { url: server.url, headers };
}
async function reportPlanToGenie(steps) {
    const result = join(tmpdir(), 'genie-stub-codex-plan.result');
    const say = (line) => { appendFileSync(result, `${line}\n`); note(line); };
    if (!genieServer) { say('no genie MCP server was given at thread start'); return; }
    const call = async (id, method, params) => {
        const res = await fetch(genieServer.url, { method: 'POST', headers: genieServer.headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
        return `${method} ${res.status} ${(await res.text()).slice(0, 400)}`;
    };
    try {
        say(await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stub-codex', version: '0.0.0' } }));
        say(await call(2, 'tools/call', { name: 'plan', arguments: { steps } }));
    } catch (error) { say(`plan call failed: ${String(error)}`); }
}
/**
 * ASK MODE (scripts/ftq-survives-restart-cdp.mjs, Tynn #1085): while `<tmpdir>/genie-stub-codex-ask` holds `{ owner, questions }`
 * with a live owner pid, a turn asks those questions the way an agent in Genie does — a `tools/call` of Genie's own
 * `ForceTheQuestion` on the `genie` MCP server this provider was given, with the agent's own key — and ENDS: FTQ never
 * blocks, so the agent is idle, waiting for its mail. Asked once per marker (the marker's `asked` file records it), so a
 * restarted run does not ask again. What Genie answered goes to `<tmpdir>/genie-stub-codex-ask.result`. Without the file
 * nothing below changes.
 *
 * After it asked, whatever a row writes to `<marker>.then` is called too, at any moment, turn or no turn: ForceTheQuestion with
 * those arguments (ask, update or cancel; scripts/question-draft-kept-cdp.mjs, Tynn #1250). `quiet: true` in the marker ends
 * every later turn at once, so the mail that wakes the agent leaves no approval on the Dashboard.
 */
function askScript() {
    const marker = join(tmpdir(), 'genie-stub-codex-ask');
    if (!existsSync(marker) || existsSync(`${marker}.asked`)) return null;
    try {
        const script = JSON.parse(readFileSync(marker, 'utf8'));
        process.kill(script.owner, 0);
        return Array.isArray(script.questions) ? script : null;
    } catch { return null; }
}
/** Each `<marker>.then`, taken once and called, in order. */
function followCalls(marker, run) {
    let id = 3;
    let busy = false;
    setInterval(() => {
        if (busy || !existsSync(`${marker}.then`)) return;
        busy = true;
        let args = null;
        try { args = JSON.parse(readFileSync(`${marker}.then`, 'utf8')); rmSync(`${marker}.then`, { force: true }); } catch { busy = false; return; }
        void run(id++, args).catch((error) => { appendFileSync(`${marker}.result`, `ForceTheQuestion call failed: ${String(error)}\n`); }).finally(() => { busy = false; });
    }, 50).unref();
}
/** The marker asked for quiet: a turn after the ask ends at once. */
function quietAfterAsk() {
    const marker = join(tmpdir(), 'genie-stub-codex-ask');
    if (!existsSync(`${marker}.asked`)) return false;
    try { return JSON.parse(readFileSync(marker, 'utf8')).quiet === true; } catch { return false; }
}
async function askGenie(questions) {
    const marker = join(tmpdir(), 'genie-stub-codex-ask');
    appendFileSync(`${marker}.asked`, `${process.pid}
`);
    const say = (line) => { appendFileSync(`${marker}.result`, `${line}
`); note(line); };
    if (!genieServer) { say('no genie MCP server was given at thread start'); return; }
    const call = async (id, method, params) => {
        const res = await fetch(genieServer.url, { method: 'POST', headers: genieServer.headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
        return `${method} ${res.status} ${(await res.text()).slice(0, 400)}`;
    };
    try {
        say(await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stub-codex', version: '0.0.0' } }));
        say(await call(2, 'tools/call', { name: 'ForceTheQuestion', arguments: { questions } }));
        followCalls(marker, async (id, args) => { say(await call(id, 'tools/call', { name: 'ForceTheQuestion', arguments: args })); });
    } catch (error) { say(`ForceTheQuestion call failed: ${String(error)}`); }
}
/**
 * RECORD MODE (scripts/agent-key-no-window-cdp.mjs, genie#1457): while `<tmpdir>/genie-stub-codex-record-servers` exists, a
 * thread's start appends the MCP servers this provider was REALLY given, the bearer read from the variable Genie bound it to.
 * The file exists only in a test VM. Without it nothing below changes. With it a turn also ENDS at once, with no approval to ask: a stub parked on a question nobody
 * answers is mid-turn for ever, and recovery waits for an agent's idle (host-tynn-recovery.ts).
 */
const RECORD_SERVERS = join(tmpdir(), 'genie-stub-codex-record-servers');
function recordServers(params, method = 'thread/start') {
    if (!existsSync(RECORD_SERVERS)) return;
    const given = params?.config?.mcp_servers ?? {};
    const servers = Object.fromEntries(Object.entries(given).map(([name, server]) => [name, {
        // `enabled: false` is how Genie stops a provider inheriting a server (session-host.ts): named, and not given.
        enabled: server.enabled !== false, url: server.url, headers: server.http_headers ?? {}, bearer: server.bearer_token_env_var ? process.env[server.bearer_token_env_var] ?? null : null,
    }]));
    appendFileSync(RECORD_SERVERS, `${JSON.stringify({ pid: process.pid, servers, method, threadId: params?.threadId ?? null })}\n`, { mode: 0o600 });
}
const THREAD_ID = TICKER || handsBack() ? `stub_thread_${process.pid}` : 'stub_thread_0001';
/**
 * The thread this process speaks for: its own, or the one a `thread/resume` asked for. A real Codex resumes the thread it
 * is asked for, and prism-acp refuses a resume that answers another id ("thread/resume did not return the requested Codex
 * thread id"): a ticker's per-process id made every start after a relaunch fail (scripts/safe-mode-cdp.mjs, B2 and E1).
 */
let threadId = THREAD_ID;
/** Each turn has its own id, as Codex gives it: the driver (prism-acp) takes the end of a turn once per id (Tynn #516). */
let TURN_ID = 'stub_turn_0001', turnsBegun = 0;

let nextId = 1000;

function send(frame) {
    process.stdout.write(`${JSON.stringify(frame)}\n`);
}

function respond(id, result) {
    send({ jsonrpc: '2.0', id, result });
}

function note(text) {
    // stderr, because stdout is the protocol channel. The driver surfaces these through
    // `onStderr`, so a human reading a failed smoke sees what the stub was doing.
    process.stderr.write(`[stub-codex] ${text}\n`);
}

/** The reply after the approval: a code block, a table and a result card (smoke checks 33a–c). */
const STUB_REPLY = [
    'Migrated. Run this to check:',
    '',
    '```bash',
    'php artisan migrate:status',
    '```',
    '',
    '| Table | Rows |',
    '|---|---|',
    '| users | 3 |',
    '',
    '<result>',
    '**Migrated:** users',
    '</result>',
].join('\n');

/**
 * THE REPLY ARRIVES IN TWO PIECES (smoke check 33d, react-fancy 5.68 `streaming="progressive"`): first everything up to
 * the middle of the <result> body (`**Migrated:** us`), as `item/agentMessage/delta` frames the way Codex streams a
 * reply; then, once the smoke has looked at the card mid-stream, the rest and the completed item. The smoke says it has
 * looked by creating STREAM_RELEASE (it runs on the same machine as this stub); without it the rest follows after
 * STREAM_HOLD_MS anyway, so a harness that never looks is not held up for ever.
 */
const STREAM_CUT = STUB_REPLY.indexOf('users\n</result>') + 'us'.length;
// The same name as smoke-cdp.mjs's (it is a file both processes see, not an import: importing this script would run it).
const STREAM_RELEASE = join(tmpdir(), 'genie-stub-codex-stream-release');
const STREAM_HOLD_MS = 45_000;
const MESSAGE_ID = 'stub_msg_0001';

function delta(text) {
    send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { threadId, turnId: TURN_ID, itemId: MESSAGE_ID, delta: text } });
}

function streamReply() {
    rmSync(STREAM_RELEASE, { force: true });
    const head = STUB_REPLY.slice(0, STREAM_CUT);
    // Two chunks, cut mid-table, as a model's tokens arrive: the renderer sees the text grow.
    const mid = head.indexOf('| users');
    delta(head.slice(0, mid));
    delta(head.slice(mid));
    note(`reply streamed up to ${JSON.stringify(head.slice(-24))}; holding for the smoke`);
    const since = Date.now();
    const timer = setInterval(() => {
        const released = existsSync(STREAM_RELEASE);
        if (!released && Date.now() - since < STREAM_HOLD_MS) return;
        clearInterval(timer);
        rmSync(STREAM_RELEASE, { force: true });
        note(released ? 'released by the smoke: the rest of the reply' : 'not released in time: the rest of the reply anyway');
        delta(STUB_REPLY.slice(STREAM_CUT));
        send({
            jsonrpc: '2.0',
            method: 'item/completed',
            params: { threadId, turnId: TURN_ID, item: { type: 'agentMessage', id: MESSAGE_ID, text: STUB_REPLY } },
        });
    }, 100);
}

/** The approval we park, once, on the first turn. */
let askedOnce = false;

function askForApproval(command = 'php artisan migrate --force') {
    const id = nextId++;
    note(`asking for approval (request ${id})`);
    send({
        jsonrpc: '2.0',
        id,
        // One of prism-acp's `APPROVAL_METHODS`. The driver maps it into a `PermissionRequest`
        // whose `toolCall.title` is the command — which is what the human reads.
        method: 'item/commandExecution/requestApproval',
        params: {
            threadId,
            itemId: 'stub_call_0001',
            command,
            cwd: process.cwd(),
            /**
             * **The decisions the server is willing to accept**, and the stub was silently
             * wrong without them.
             *
             * `prism-acp` builds the option list from this array — it does not assume a
             * default set, because what codex will accept depends on the request. With it
             * absent the driver added NO options and fell back to a lone `cancel`, so the
             * approval rendered on screen with one red button and no way to say yes.
             *
             * That read as a UI bug for a while. It was the stub not speaking the protocol,
             * which is the risk every stub carries: it is only as honest as the frames it
             * sends, and a thin one teaches you something false about the product.
             */
            availableDecisions: ['accept', 'acceptForSession', 'decline', 'cancel'],
        },
    });
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;

    // Newline-framed. A partial frame stays in the buffer until its newline arrives — reading
    // chunk boundaries as frame boundaries is the classic way a stdio protocol stub works on a
    // fast machine and hangs on a slow one.
    let newline = buffer.indexOf('\n');
    while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (line.length === 0) continue;

        let frame;
        try {
            frame = JSON.parse(line);
        } catch {
            note(`unparseable frame, ignoring: ${line.slice(0, 120)}`);
            continue;
        }

        handle(frame);
    }
});

function handle(frame) {
    const { id, method, result, error } = frame;
    if (id !== undefined) recordMethod(method);

    // A RESPONSE to our approval request: the human answered, and this is the decision coming
    // back through the real driver. Saying so on stderr is what makes the round trip visible
    // when the smoke reports.
    if (method === undefined && id !== undefined) {
        note(`approval answered: ${JSON.stringify(result ?? error)}`);
        const next = commandScript('-next');
        if (next !== null) { setTimeout(() => askForApproval(next), 50); return; }
        // Then a REPLY in Genie's chat markup (genie#1263), so the smoke can see react-fancy's copy buttons in a real
        // window: one code block, one table, one <result>. STREAMED, as Codex's App Server sends one (`streamReply`), so the
        // smoke also sees the <result> card while its body is still arriving.
        streamReply();
        return;
    }

    switch (method) {
        case 'initialize':
            respond(id, { serverInfo: { name: 'stub-codex', version: '0.0.0' }, capabilities: {}, ...(REVIEW === null ? {} : { codexHome: dirname(process.argv[1]) }) });
            return;

        case 'initialized':
            // A notification; no id, no reply.
            return;

        case 'config/read':
            // This fixture has no inherited MCP servers or shell-policy overrides.
            respond(id, { config: { mcp_servers: {}, shell_environment_policy: {}, ...(REVIEW === null ? {} : { default_permissions: REVIEW, ...Object.fromEntries(TOOLS.filter(([name]) => !name.includes('.'))) }) } });
            return;

        case 'experimentalFeature/list':
            if (REVIEW === null) { recordMethod(method, true); note(`unhandled request ${method}`); respond(id, {}); return; }
            respond(id, { data: TOOLS.filter(([name]) => name.includes('.') && !leftOut(name.split('.')[1])).map(([name, enabled]) => ({ name: name.split('.')[1], enabled })), nextCursor: null });
            return;

        case 'command/exec':
            if (REVIEW === null) { recordMethod(method, true); note(`unhandled request ${method}`); respond(id, {}); return; }
            respond(id, { exitCode: 0, stdout: 'reads-the-workspace\nhas PATH\nhas PWD\n', stderr: '' });
            return;

        case 'account/rateLimits/read':
            // No account usage is available in this fixture: null windows, no invented quota or reset.
            respond(id, { ordinaryUsageAllowed: null, rateLimits: { primary: null, secondary: null } });
            return;

        case 'thread/start':
            recordServers(frame?.params);
            recordThreadConfig('thread/start', frame?.params);
            keepGenieServer(frame?.params);
            respond(id, { thread: { id: threadId }, ...(REVIEW === null ? {} : { approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, activePermissionProfile: { id: REVIEW } }) });
            return;

        case 'thread/resume':
            recordServers(frame?.params, 'thread/resume');
            recordThreadConfig('thread/resume', frame?.params);
            keepGenieServer(frame?.params);
            if (typeof frame?.params?.threadId === 'string' && frame.params.threadId.length > 0) threadId = frame.params.threadId;
            respond(id, { thread: { id: threadId } });
            return;

        case 'thread/turns/list':
            // One synthetic turn exercises the resume item's page without inventing conversation text.
            respond(id, { data: [{ id: TURN_ID, status: 'completed', items: [], error: null }], nextCursor: null });
            return;

        case 'thread/items/list':
            respond(id, { data: [], nextCursor: null });
            return;

        // The model list (prism-acp 0.22 `listModels` / `modelState`): two models the picker shows, one it must not —
        // Codex's own picker leaves `hidden` ones out, and so does prism.
        case 'model/list':
            respond(id, {
                data: [
                    { id: 'gpt-6.1-sol', model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', description: 'The everyday model', isDefault: true },
                    { id: 'gpt-6.1-sol-mini', model: 'gpt-6.1-sol-mini', displayName: 'GPT-6.1 Sol mini', description: 'Smaller and faster' },
                    { id: 'stub-hidden-model', model: 'stub-hidden-model', displayName: 'Hidden', hidden: true },
                ],
                nextCursor: null,
            });
            return;

        case 'turn/start': {
            turnsBegun += 1;
            TURN_ID = `stub_turn_${String(turnsBegun).padStart(4, '0')}`;
            const command = commandScript();
            const quiet = command === null && !existsSync(RECORD_SERVERS) && askScript() === null && quietAfterAsk();
            respond(id, { turn: { id: TURN_ID } });
            const limits = limitsScript();
            if (limits) send({ jsonrpc: '2.0', method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: limits.usedPercent, windowDurationMins: 300, resetsAt: limits.resetsAt }, secondary: null } } });

            if (command !== null) {
                setTimeout(() => askForApproval(command), 50);
                return;
            }

            const stop = stopScript();
            if (stop) {
                const turnId = TURN_ID, text = (frame?.params?.input ?? []).map((part) => part?.text ?? '').join('');
                appendFileSync(`${stop.marker}.given`, `${JSON.stringify({ at: Date.now(), pid: process.pid, stopped: stop.stopped, text })}\n`);
                setTimeout(() => {
                    if (!stop.stopped) send({ jsonrpc: '2.0', method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: `stub_stop_${turnId}_${process.pid}`, text: 'Done, and noted in the plan.' } } });
                    send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: turnId, status: stop.stopped ? 'failed' : 'completed', items: [], error: stop.stopped ? { message: 'This request was stopped by a sample policy.', codexErrorInfo: 'cyberPolicy' } : null } } });
                }, stop.stopped ? stop.after : 50);
                return;
            }

            if (existsSync(RECORD_SERVERS)) {
                send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: TURN_ID, status: 'completed', items: [], error: null } } });
                return;
            }

            const asking = askScript();
            if (asking) {
                note(`ask: ${asking.questions.length} question(s)`);
                void askGenie(asking.questions).finally(() => {
                    send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: TURN_ID, status: 'completed', items: [], error: null } } });
                });
                return;
            }

            if (quiet) {
                send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: TURN_ID, status: 'completed', items: [], error: null } } });
                return;
            }

            const compacting = compactScript();
            if (compacting) {
                const turnId = TURN_ID, item = { type: 'contextCompaction', id: `stub_compact_${turnId}` };
                const say = (method, params) => send({ jsonrpc: '2.0', method, params: { threadId, turnId, ...params } });
                setTimeout(() => say('item/started', { item }), compacting.before);
                setTimeout(() => say('item/completed', { item }), compacting.before + compacting.ms);
                setTimeout(() => {
                    say('item/completed', { item: { type: 'agentMessage', id: `stub_compacted_${turnId}`, text: compacting.text } });
                    send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed', items: [], error: null } } });
                }, compacting.before + compacting.ms + compacting.after);
                return;
            }

            const replying = replyScript();
            if (replying) {
                note(`reply: ${replying.text.length} characters`);
                const item = { type: 'agentMessage', id: `stub_reply_${Date.now()}`, text: replying.text };
                setTimeout(() => {
                    send({ jsonrpc: '2.0', method: 'item/completed', params: { threadId, turnId: TURN_ID, item } });
                    send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: TURN_ID, status: 'completed', items: [], error: null } } });
                }, 50);
                return;
            }

            const busy = measureScript();
            if (handsBack() && !(busy && (busy.rows > 0 || busy.rate > 0))) {
                void handBack().finally(() => {
                    send({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn: { id: TURN_ID, status: 'completed', items: [], error: null } } });
                });
                return;
            }

            const planned = planScript();
            if (planned) {
                note(`plan: ${planned.steps.length} steps`);
                void reportPlanToGenie(planned.steps);
                // `child`: a program of its own beside it, as a helper's command is (Tynn #1771): it ends with the agent, or not.
                if (planned.child === true) spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
                let tick = 0;
                setInterval(() => { tick += 1; delta(`plan tick ${tick}\n`); }, 1000);
                return;
            }

            const measure = measureScript();
            if (measure && (measure.rows > 0 || measure.rate > 0)) {
                let row = 0, tick = 0;
                const stream = () => { if (measure.rate > 0) setInterval(() => { tick += 1; delta(`tick ${tick} pid ${process.pid}\n`); }, 1000 / measure.rate); };
                if (measure.rows === 0) { stream(); return; }
                const burst = setInterval(() => {
                    for (let n = 0; n < 200 && row < measure.rows; n += 1, row += 1) {
                        send({ jsonrpc: '2.0', method: 'item/completed', params: { threadId, turnId: TURN_ID, item: { type: 'agentMessage', id: `stub_measure_${row}`, text: `row ${row} of the measured ledger, about as long as a line of a reply` } } });
                    }
                    if (row >= measure.rows) { clearInterval(burst); stream(); }
                }, 10);
                return;
            }

            if (TICKER) {
                let tick = 0;
                note(`ticker: streaming as pid ${process.pid}`);
                setInterval(() => { tick += 1; delta(providerTickLine(tick, TICKER_PROCESS)); }, 250);
                return;
            }

            // Ask ONCE. A stub that re-asks every turn would make "answering did nothing" and
            // "answering worked and it asked again" indistinguishable on screen.
            if (!askedOnce) {
                askedOnce = true;
                setTimeout(askForApproval, 50);
            }
            return;
        }

        default:
            if (id !== undefined) {
                recordMethod(method, true);
                // Answer rather than hang: an unanswered request blocks the driver forever, and
                // the symptom is an app that looks frozen rather than a stub that is incomplete.
                note(`unhandled request ${method} — answering empty so the driver does not hang`);
                respond(id, {});
            } else {
                note(`unhandled notification ${method}`);
            }
    }
}

process.stdin.on('end', () => process.exit(0));
note('ready');
