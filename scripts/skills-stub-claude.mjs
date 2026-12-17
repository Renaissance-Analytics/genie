#!/usr/bin/env node
/**
 * A STUB CLAUDE CODE THAT REPORTS SKILLS, for the skill switches proof (Tynn #1114, scripts/ui-shots-cdp.mjs with a spec
 * that names it); never in the suite.
 *
 * Its `system/init` reports three skills and a command, as the real CLI's does (prism-acp maps it to the agent's skills
 * and commands). Each launch writes down the arguments it was started with, one JSON line in `skills-stub-argv.jsonl`
 * BESIDE THIS FILE (prism-acp hands the child a filtered environment, so the place is not an env var; the proof copies
 * this file into its own output folder). That record is what the CLI was really told: a skill switched off for the agent
 * is on it as `--disallowed-tools Skill(<name>) …` from the next launch.
 *
 * Pointed at through `GENIE2_CLAUDE_BINARY`, the way a non-standard install would be; the product behaves identically.
 */
import { appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARGV = join(dirname(fileURLToPath(import.meta.url)), 'skills-stub-argv.jsonl');
const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }];
const SESSION = '5b2e8c1a-7d3f-4a9b-9e0c-2f1a3b4c5d6e';
const CLI_VERSION = '2.1.310';
const SKILLS = ['deploy', 'fancy-ui:components', 'review-pr'];

appendFileSync(ARGV, `${JSON.stringify({ at: Date.now(), argv: process.argv.slice(2) })}\n`);
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const event = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
let turn = 0;

function answer(n) {
    const id = `msg_skills_${n}`;
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: CLI_VERSION, model: 'claude-opus-5-5', tools: ['Skill'], mcp_servers: [], cwd: process.cwd(), slash_commands: ['compact'], skills: SKILLS });
    event({ type: 'message_start', message: { id, usage: { input_tokens: 10, output_tokens: 1 } } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ready' } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } });
    event({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text: 'ready' }], usage: { input_tokens: 10, output_tokens: 1 } } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: 'ready', usage: { input_tokens: 10, output_tokens: 1 } });
}

function handle(frame) {
    if (frame?.type === 'control_request') {
        const id = frame.request_id;
        if (frame.request?.subtype === 'initialize') return send({ type: 'control_response', response: { subtype: 'success', request_id: id, response: { models: MODELS, claude_code_version: CLI_VERSION } } });
        return send({ type: 'control_response', response: { subtype: 'success', request_id: id, response: {} } });
    }
    if (frame?.type === 'user') answer(++turn);
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch { /* not a frame */ }
    }
});
process.stdin.on('end', () => process.exit(0));
