#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE FOR THE USAGE-ON-SWITCH ROW (Tynn #1084, scripts/usage-on-switch-cdp.mjs); never in the suite, never
 * on a desktop.
 *
 * It answers what Genie asks of Claude Code, per CLAUDE_CONFIG_DIR, as the real CLI does:
 *  - `auth status --json`: who is signed in where, from `status.json` beside this file (the default home: no variable);
 *  - `auth login`: it names a page, asks for the code and, once one came, is signed in as `login.json` beside this file says for
 *    that folder (Tynn #1325);
 *  - `--print --input-format stream-json` with `--no-session-persistence`: Genie's usage probe. It waits PROBE_DELAY_MS (so the
 *    window's "Reading usage…" can be seen), reports that folder's limits as a `rate_limit_event`, and ends the turn;
 *    A folder whose entry names `fail` (a Claude Code assistant `error`, e.g. "oauth_org_not_allowed", Tynn #789) reports no
 *    limit: its probe turn ends with that error, as the real CLI's does when the account may not be used;
 *  - the same without it: an agent. Its first turn reports the folder's limit; a prompt that asks for "a long piece of work"
 *    then runs one Bash call that takes HOLD_MS (the agent is busy: a switch ends the call after 30 seconds, Tynn #1248); one that asks
 *    it to "ask Claude Design" gets a tool call refused for want of `/design-login`, in Claude Code's own words (Tynn #1381); any other
 *    turn ends at once. What an agent is sent is a line in `said.jsonl` beside this file.
 *    One that asks it to "ask me before you build" waits for a yes to a Bash call, for as long as it takes (Tynn #1749).
 *    One that asks it to "start two helpers and a command" leaves those at work in the background, for as long as it runs (Tynn #1542).
 *    `servers` in its entry: the MCP servers a turn reports, each with one tool when it is connected; `holdMs`: how long that Bash call takes (Tynn #1483).
 *    `spent: true` in its entry: an agent's turn is refused there, as Claude Code refuses a used-up 5-hour window (Tynn #1643).
 *    `held: true` in its entry: the read of its usage gives no answer until that is gone (Tynn #1738).
 *  - `auth logout`: nobody is signed in to that folder any more; and `noStart` in its entry: an agent does not start there (Tynn #1480).
 * Every launch is written to `calls.jsonl` beside this file (its arguments and folder), which is how the row proves the probe
 * ran in the right folder with the right flags. prism-acp hands the child a filtered environment, so the place is beside the
 * file, never a variable.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dir = process.env.CLAUDE_CONFIG_DIR || null;
const probe = args.includes('--no-session-persistence');
appendFileSync(join(HERE, 'calls.jsonl'), `${JSON.stringify({ at: Date.now(), args, dir, probe })}\n`);
const status = () => { try { return JSON.parse(readFileSync(join(HERE, 'status.json'), 'utf8')); } catch { return {}; } };

if (args[0] === '--version' || args[0] === '-v') { console.log('2.1.330 (Claude Code)'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
    const s = status()[dir ?? ''];
    if (!s) { console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', ...(dir ? { configDirectory: dir } : {}) })); process.exit(1); }
    console.log(JSON.stringify(s)); process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'login') {
    console.log("If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=true&client_id=stand-in&state=proof");
    process.stdout.write('Paste code here if prompted > ');
    let got = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) { got += chunk; if (got.includes('\n')) break; }
    if (!got.includes('\n')) process.exit(1);
    writeFileSync(join(HERE, 'status.json'), JSON.stringify({ ...status(), [dir ?? '']: JSON.parse(readFileSync(join(HERE, 'login.json'), 'utf8'))[dir ?? ''] }));
    console.log('Login successful.');
    process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'logout') {
    const { [dir ?? '']: _gone, ...left } = status();
    writeFileSync(join(HERE, 'status.json'), JSON.stringify(left));
    console.log('Successfully logged out from your Anthropic account.');
    process.exit(0);
}
if (!probe && status()[dir ?? '']?.noStart === true) { console.error('stand-in: it does not start here'); process.exit(1); }

const PROBE_DELAY_MS = 4_000;
const HOLD_MS = 240_000;
const CLI_VERSION = '2.1.330';
/** The conversation it goes on with, else the one it always had. */
const SESSION = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : '5b0c6a1e-84d2-4c3f-9e7a-1084aaaa0001';
const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }];
/** What Claude Code answers a Design tool in a session with no terminal (test/no-design-login-1381.test.tsx has the measured one). */
const DESIGN_REFUSED = 'DesignSync needs design-system authorization, and /design-login cannot run in this non-interactive session. Run claude in a terminal on this machine and use /design-login there, then retry.';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const event = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
/**
 * This folder's limits, from `status.json` (`limit`: the share USED per window, 0..1), as the CLI's rate_limit_event carries
 * them; `limit: null` reports none (a turn with no rate-limit frame).
 */
function limit() {
    const s = status()[dir ?? ''];
    const now = Math.floor(Date.now() / 1000);
    const windows = {};
    if (s?.limit === null) return null;
    for (const [name, used] of Object.entries(s?.limit ?? { seven_day: 0.5 })) windows[name] = { utilization: used, resetsAt: now + (name === 'five_hour' ? 3 * 3600 : 3 * 86400) };
    return { status: 'allowed', rateLimitType: Object.keys(windows)[0], resetsAt: now + 3 * 86400, isUsingOverage: false, unifiedWindows: windows };
}

let turn = 0;
let answered = () => {};
async function answer(n, long, design, helpers, asks) {
    const id = `msg_1084_${n}`, servers = status()[dir ?? '']?.servers ?? [];
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: CLI_VERSION, model: 'claude-opus-5-5', tools: servers.filter((x) => x.status === 'connected').map((x) => `mcp__${x.name}__find`), mcp_servers: servers, cwd: process.cwd(), ...(limits ? { plugins: [{ name: 'cc-plugin-sec-default', path: 'builtin', source: 'cc-plugin-sec-default@builtin' }] } : {}) });
    // `delayMs` in status.json, else: the default home's read is slower, so the row can see "Reading usage…" right after
    // switching to it.
    const delay = status()[dir ?? '']?.delayMs;
    while (probe && status()[dir ?? '']?.held === true) await sleep(100);
    if (probe) await sleep(typeof delay === 'number' ? delay : dir === null ? 3 * PROBE_DELAY_MS + 3_000 : PROBE_DELAY_MS);
    const fail = status()[dir ?? '']?.fail;
    if (probe && typeof fail === 'string') {
        // As Claude Code ends a turn it may not run (Tynn #789): an assistant message carrying the error, then an error result.
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: fail, message: { id, model: '<synthetic>', content: [{ type: 'text', text: `API Error: ${fail}` }], usage: { input_tokens: 0, output_tokens: 0 } } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: `API Error: ${fail}`, usage: { input_tokens: 0, output_tokens: 0 } });
        return;
    }
    if (!probe && status()[dir ?? '']?.spent === true) {
        const at = Math.floor(Date.now() / 1000) + 3 * 3600, words = "You've hit your session limit";
        send({ type: 'rate_limit_event', session_id: SESSION, rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: at, isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 1, resetsAt: at } } } });
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: 'rate_limit', message: { id, model: '<synthetic>', content: [{ type: 'text', text: words }], usage: { input_tokens: 0, output_tokens: 0 } } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: words, usage: { input_tokens: 0, output_tokens: 0 } });
        return;
    }
    const reported = probe || n === 1 ? limit() : null;
    if (reported) send({ type: 'rate_limit_event', rate_limit_info: reported, session_id: SESSION });
    event({ type: 'message_start', message: { id, usage: { input_tokens: 5, output_tokens: 1 } } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    const words = 1;
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: probe ? 'OK' : 'working' } });
    event({ type: 'content_block_stop', index: 0 });
    if (!probe && long) {
        event({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: {} } });
        event({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: 'npm run build', description: 'Build it' }) } });
        event({ type: 'content_block_stop', index: 1 });
        await sleep(status()[dir ?? '']?.holdMs ?? HOLD_MS);
        send({ type: 'user', session_id: SESSION, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: 'built' }] } });
    }
    if (!probe && asks) {
        event({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: {} } });
        event({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: 'npm run build', description: 'Build it' }) } });
        event({ type: 'content_block_stop', index: 1 });
        // As Claude Code asks: Genie's callback before the call, and the question itself when that says `ask`.
        const input = { command: 'npm run build', description: 'Build it' }, tool_use_id = `toolu_${n}`;
        const ask = (request_id, request) => new Promise((ok) => { answered = ok; send({ type: 'control_request', request_id, request }); });
        const first = await ask(`before_${n}`, { subtype: 'hook_callback', callback_id: 'prism-acp-approval', tool_use_id, input: { session_id: SESSION, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: input, tool_use_id, cwd: process.cwd(), permission_mode: 'bypassPermissions' } });
        if (first?.response?.response?.hookSpecificOutput?.permissionDecision === 'ask') await ask(`ask_${n}`, { subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id });
        send({ type: 'user', session_id: SESSION, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: 'built' }] } });
    }
    if (!probe && design) {
        event({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: `toolu_${n}`, name: 'DesignSync', input: {} } });
        event({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{}' } });
        event({ type: 'content_block_stop', index: 1 });
        send({ type: 'user', session_id: SESSION, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, is_error: true, content: DESIGN_REFUSED }] } });
    }
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: words } });
    event({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: probe ? 'OK' : `turn ${n} done` }], usage: { input_tokens: 5, output_tokens: words } } });
    if (!probe && helpers) {
        const tasks = [];
        for (const [i, [tool, task_type, description]] of [['Agent', 'local_agent', 'Read the tests'], ['Agent', 'local_agent', 'Read the docs'], ['Bash', 'local_bash', 'Run the tests']].entries()) {
            const call = `toolu_${n}_${i}`, task_id = `task${n}${i}`, input = tool === 'Agent' ? { description, prompt: `${description}. Say in the end what you did.`, run_in_background: true } : { command: 'npm test', description, run_in_background: true };
            send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id: `${id}_${i}`, model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: call, name: tool, input }], usage: { input_tokens: 5, output_tokens: words } } });
            send({ type: 'user', session_id: SESSION, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'It works in the background.' }] } });
            send({ type: 'system', subtype: 'task_started', session_id: SESSION, task_id, tool_use_id: call, task_type, description });
            tasks.push({ task_id, task_type, description });
            send({ type: 'system', subtype: 'background_tasks_changed', session_id: SESSION, tasks: [...tasks] });
        }
    }
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: probe ? 'OK' : `turn ${n} done`, usage: { input_tokens: 5, output_tokens: words } });
}

let chain = Promise.resolve();
/** Under "ask before shell commands" the driver gives its limits and asks whether they are in force, as of the real one (Tynn #1749). */
let limits = null;
const ANSWERS = {
    initialize: () => ({ models: MODELS, claude_code_version: CLI_VERSION }),
    list_permission_rules: () => ({ state: { managedOnly: false, rules: ((args.includes('--managed-settings') ? JSON.parse(args[args.indexOf('--managed-settings') + 1]) : {}).permissions?.deny ?? []).map((rule) => ({ rule, source: 'policySettings', behavior: 'deny' })) } }),
    apply_flag_settings: (request) => { limits = request.settings ?? {}; return {}; },
    get_settings: () => ({ effective: { disableSkillShellExecution: limits?.disableSkillShellExecution === true, sandbox: limits?.sandbox ?? {} } }),
};
function handle(frame) {
    if (frame?.type === 'control_response') return answered(frame);
    if (frame?.type === 'control_request') {
        const subtype = frame.request?.subtype;
        const response = ANSWERS[subtype]?.(frame.request) ?? {};
        return send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    }
    if (frame?.type === 'user') {
        const n = ++turn;
        const content = frame.message?.content;
        const said = typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (b && b.type === 'text' ? b.text : '')).join(' ') : '';
        // What is asked now, not what Genie carried above it: a new chat opens with the record, the long piece of work in it (Tynn #1244).
        const asked = said.split('\n---\n').at(-1);
        const long = asked.includes('long piece of work'), design = asked.includes('ask Claude Design'), helpers = asked.includes('start two helpers and a command'), asks = asked.includes('ask me before you build');
        if (!probe) appendFileSync(join(HERE, 'said.jsonl'), `${JSON.stringify({ at: Date.now(), dir, session: SESSION, text: said })}\n`);
        chain = chain.then(() => answer(n, long, design, helpers, asks)).catch((e) => process.stderr.write(`[1084-stub] turn failed: ${e?.message ?? e}\n`));
    }
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    for (let nl = buffer.indexOf('\n'); nl !== -1; nl = buffer.indexOf('\n')) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) { try { handle(JSON.parse(line)); } catch { /* not a frame */ } }
    }
});
process.stdin.on('end', () => { void chain.then(() => process.exit(0)); });
