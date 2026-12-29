#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE FOR THE CLOUD ACCOUNTS ROW (Tynn #752, scripts/cloud-accounts-cdp.mjs); test machines only, never in the suite.
 *
 * It answers what Genie asks of Claude Code and pays nobody. How it answers stands in `claude.json` beside this file: `uses` is the model it says
 * it runs on a cloud, `delayMs` how long a test turn takes, `fail` the provider's words of a test turn that fails, `signedOut` that no turn there gets credentials (Tynn #1462).
 * With an API key (Tynn #1452, scripts/account-key-cdp.mjs): `refuses` is the end of a key it does not take, `prints` that it says its key. Every start is a line in
 * `claude-calls.jsonl`: its process, its arguments, and those names of its environment that say who pays; of a key only the last four characters.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), VERSION = '2.1.330', SESSION = '5b0c6a1e-84d2-4c3f-9e7a-0752aaaa0001';
const how = () => { try { return JSON.parse(readFileSync(join(HERE, 'claude.json'), 'utf8')); } catch { return {}; } };
const pays = Object.fromEntries(Object.entries(process.env).filter(([name]) => /^(CLAUDE_CODE_USE_|CLAUDE_CODE_PROVIDER|ANTHROPIC_|AWS_|GOOGLE_|CLOUD_ML_|VERTEX_|AZURE_)/.test(name)));
const secret = pays.ANTHROPIC_API_KEY;
if (secret !== undefined) pays.ANTHROPIC_API_KEY = secret.slice(-4);
const cloud = Object.keys(pays).some((name) => name.startsWith('CLAUDE_CODE_USE_')), keyed = secret !== undefined && !cloud, test = args.includes('--no-session-persistence');
appendFileSync(join(HERE, 'claude-calls.jsonl'), `${JSON.stringify({ pid: process.pid, args, pays, cloud, test })}\n`);

if (args[0] === '--version' || args[0] === '-v') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') {
    console.log(JSON.stringify(process.env.CLAUDE_CONFIG_DIR ? { loggedIn: false, authMethod: 'none' } : { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max' }));
    process.exit(process.env.CLAUDE_CONFIG_DIR ? 1 : 0);
}

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const asked = args.includes('--model') ? args[args.indexOf('--model') + 1] : undefined;
const model = () => (!cloud ? 'claude-opus-5-5' : how().uses ?? pays[`ANTHROPIC_DEFAULT_${String(asked ?? 'opus').toUpperCase()}_MODEL`] ?? 'claude-sonnet-5-5');
let turn = 0;
async function answer() {
    const id = `msg_752_${++turn}`, { fail, signedOut, refuses, prints, delayMs = 0 } = how(), usage = { input_tokens: 5, output_tokens: 1 };
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: VERSION, model: model(), tools: [], mcp_servers: [], cwd: process.cwd() });
    if (test && (cloud || keyed)) await new Promise((done) => { setTimeout(done, delayMs); });
    if (test && cloud && typeof fail === 'string') {
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: 'invalid_request', message: { id, model: '<synthetic>', content: [{ type: 'text', text: fail }], usage } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: fail, usage });
        return;
    }
    if (cloud && signedOut === true) {
        const said = 'API Error: Could not load credentials from any providers';
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: 'cloud_credential_error', message: { id, model: '<synthetic>', content: [{ type: 'text', text: said }], usage } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: said, usage });
        return;
    }
    if (keyed && refuses === pays.ANTHROPIC_API_KEY) {
        const said = 'Invalid API key';
        send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, error: 'authentication_failed', message: { id, model: '<synthetic>', content: [{ type: 'text', text: said }], usage } });
        send({ type: 'result', subtype: 'success', is_error: true, stop_reason: 'stop_sequence', session_id: SESSION, num_turns: 1, result: said, usage });
        return;
    }
    if (!cloud && !keyed) send({ type: 'rate_limit_event', session_id: SESSION, rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400, isUsingOverage: false, unifiedWindows: { seven_day: { utilization: 0.12, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 } } } });
    const text = test ? 'OK' : keyed && prints === true ? `My key is ${secret}.` : `turn ${turn} done`;
    const event = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
    event({ type: 'message_start', message: { id, usage } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    // In two pieces, cut in the middle: a key can come like that.
    for (const piece of [text.slice(0, 20), text.slice(20)]) if (piece !== '') event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } });
    event({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id, model: model(), content: [{ type: 'text', text }], usage } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: text, usage });
}

let chain = Promise.resolve(), buffer = '';
function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }, { value: 'opus', displayName: 'Opus', description: 'Opus', resolvedModel: 'claude-opus-5-5' }], claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user') chain = chain.then(answer).catch((e) => { process.stderr.write(`[752-stub] ${e?.message ?? e}\n`); });
}
process.stdin.setEncoding('utf8').on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { /* not a frame */ } }
});
process.stdin.on('end', () => { void chain.then(() => process.exit(0)); });
