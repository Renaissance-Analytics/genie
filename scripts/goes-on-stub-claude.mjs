#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT WAITS FOR A BACKGROUND COMMAND (Tynn #1537), for the host-update row (scripts/launcher-updates-row.mjs);
 * never in the suite. It does what the owner's agent did on 2026-12-29:
 *
 * - `Wait for the check`: it starts the wait in the background, says so, and its turn is over;
 * - asked after a restart to start its background work again: it starts nothing, and says of each that what it waited for is gone;
 * - told to go on: it does the check again itself.
 *
 * Its conversation is kept by folder, as the real one's is, so that Genie finds it again. Every message it is given is a line in
 * `given.jsonl` BESIDE THIS FILE, with its process: the row copies this file into a folder of its own.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), VERSION = '2.1.310', MODEL = 'claude-opus-5-5';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'stub' })); process.exit(0); }

const after = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const SESSION = after('--resume') ?? after('--session-id') ?? randomUUID();
const kept = join(process.env.CLAUDE_CONFIG_DIR || join(process.env.HOME || process.env.USERPROFILE || homedir(), '.claude'), 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
const usage = { input_tokens: 10, output_tokens: 20 };
const send = (frame) => process.stdout.write(`${JSON.stringify({ session_id: SESSION, ...frame })}\n`);
const event = (e) => send({ type: 'stream_event', parent_tool_use_id: null, event: e });
let n = 0;
function message(block) {
    const id = `msg_${process.pid}_${++n}`, text = block.type === 'text';
    event({ type: 'message_start', message: { id, usage } });
    event({ type: 'content_block_start', index: 0, content_block: text ? { type: 'text', text: '' } : { ...block, input: {} } });
    event({ type: 'content_block_delta', index: 0, delta: text ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: text ? 'end_turn' : 'tool_use' }, usage });
    event({ type: 'message_stop' });
    send({ type: 'assistant', parent_tool_use_id: null, message: { id, model: MODEL, content: [block], usage } });
}

function answer(text) {
    send({ type: 'system', subtype: 'init', claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], cwd: process.cwd() });
    let last = 'Nothing is open.';
    if (text.includes('In this turn do only this')) {
        const ids = text.split('\n').flatMap((l) => /^- ([0-9A-Za-z_-]+): /.exec(l)?.[1] ?? []);
        last = ids.map((id) => `- ${id}: the check it waited for ended with the old process`).join('\n');
    } else if (text.includes('Go on now with the work you had open')) last = 'The check was gone, so I started it again. It passed, and I did the rest of the work.';
    else if (text.includes('Wait for the check')) {
        const id = `toolu_${process.pid}`, description = 'Wait for the check of the push';
        message({ type: 'tool_use', id, name: 'Bash', input: { command: 'bash wait-for-check.sh', description, run_in_background: true } });
        send({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'It runs in the background.' }] } });
        send({ type: 'system', subtype: 'task_started', task_id: 'bcheck1', tool_use_id: id, task_type: 'local_bash', description });
        send({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'bcheck1', task_type: 'local_bash', description }] });
        last = 'I wait for the check. When it has passed I do the rest.';
    }
    message({ type: 'text', text: last });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1, result: last, usage });
}

function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: MODEL }], claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user') {
        const content = frame.message?.content, text = typeof content === 'string' ? content : (content ?? []).map((c) => c.text ?? '').join(' ');
        mkdirSync(kept, { recursive: true });
        appendFileSync(join(kept, `${SESSION}.jsonl`), `${JSON.stringify(frame)}\n`);
        appendFileSync(join(HERE, 'given.jsonl'), `${JSON.stringify({ pid: process.pid, at: Date.now(), text })}\n`);
        answer(text);
    }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch (error) { process.stderr.write(`[goes-on-stub] ${error?.message ?? error}\n`); } }
});
process.stdin.on('end', () => process.exit(0));
