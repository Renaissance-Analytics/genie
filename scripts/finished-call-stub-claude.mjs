#!/usr/bin/env node
/**
 * A STUB CLAUDE CODE WITH THREE CALLS AT ONCE, for the finished-call proof (Tynn #1296, scripts/finished-call-cdp.mjs); never
 * in the suite. Its first turn starts a command, an MCP call and an edit in one message, the way the real CLI streams them.
 * Each ends only when the proof writes `end-<n>` BESIDE THIS FILE (prism-acp hands the child a filtered environment, so the
 * place is not a variable), and the turn ends once all have.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SESSION = '3b6e0c1a-5d2f-4a7b-9c8e-0f1a2b3c4d5e';
const VERSION = '2.1.310';
const MODEL = 'claude-opus-5-5';
const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: MODEL }];
const CALLS = [
    { id: 'toolu_1', name: 'Bash', input: { command: 'npm run build' }, answer: 'built in 4 s' },
    { id: 'toolu_2', name: 'mcp__notes__search', input: { query: 'release checklist' }, answer: '2 notes' },
    { id: 'toolu_3', name: 'Edit', input: { file_path: join(process.cwd(), 'notes.md'), old_string: 'one', new_string: 'one\ntwo' }, answer: 'The file notes.md has been updated.' },
];

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const event = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
const usage = { input_tokens: 10, output_tokens: 20 };

async function turn() {
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], cwd: process.cwd() });
    event({ type: 'message_start', message: { id: 'msg_calls', usage } });
    for (const [index, call] of CALLS.entries()) {
        event({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} } });
        event({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } });
        event({ type: 'content_block_stop', index });
    }
    event({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage });
    event({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id: 'msg_calls', model: MODEL, content: CALLS.map(({ id, name, input }) => ({ type: 'tool_use', id, name, input })), usage } });
    const left = new Map(CALLS.map((call, i) => [i + 1, call]));
    while (left.size > 0) {
        for (const [n, call] of left) {
            if (!existsSync(join(HERE, `end-${n}`))) continue;
            left.delete(n);
            send({ type: 'user', session_id: SESSION, parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: call.answer }] } });
        }
        await sleep(100);
    }
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id: 'msg_end', model: MODEL, content: [{ type: 'text', text: 'All three are done.' }], usage } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: 'All three are done.', usage });
}

let started = false;
function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: MODELS, claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user' && !started) {
        started = true;
        void turn();
    }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { process.stderr.write('[finished-call-stub] a frame that is not JSON\n'); } }
});
process.stdin.on('end', () => process.exit(0));
