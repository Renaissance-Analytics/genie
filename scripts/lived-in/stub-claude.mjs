#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT IS IN THE MIDDLE OF ITS WORK, for the lived-in workspace (Tynn #1665); never in the suite. Its first
 * turn starts helpers and many commands in the background, says its plan, and then goes on calling tools until it is ended. Two
 * accounts are signed in, one a folder of its own.
 */
import { join } from 'node:path';

const VERSION = '2.1.330', MODEL = 'claude-opus-5-5', SESSION = '7d1f0a52-3c4b-4e8a-9b6d-166500000001';
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth') {
    const second = Boolean(process.env.CLAUDE_CONFIG_DIR);
    console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: second ? 'weekend-and-holiday-shift@example.invalid' : 'storefront-team@example.invalid', subscriptionType: 'max' }));
    process.exit(0);
}

const MODELS = [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: MODEL }];
const send = (frame) => process.stdout.write(`${JSON.stringify({ session_id: SESSION, ...frame })}\n`);
const event = (e) => send({ type: 'stream_event', parent_tool_use_id: null, event: e });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usage = { input_tokens: 10, output_tokens: 20 }, file = (path) => join(process.cwd(), path);

let messages = 0, calls = 0;
function message(block) {
    const id = `msg_lived_${++messages}`, text = block.type === 'text';
    event({ type: 'message_start', message: { id, usage } });
    event({ type: 'content_block_start', index: 0, content_block: text ? { type: 'text', text: '' } : { ...block, input: {} } });
    event({ type: 'content_block_delta', index: 0, delta: text ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: text ? 'end_turn' : 'tool_use' }, usage });
    event({ type: 'message_stop' });
    send({ type: 'assistant', parent_tool_use_id: null, message: { id, model: MODEL, content: [block], usage } });
}
function call(name, input) {
    const id = `toolu_lived_${++calls}`;
    message({ type: 'tool_use', id, name, input });
    return { id, ends: (content) => send({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } }) };
}

const HELPERS = ['Check every price in the import against the supplier list', 'Write the release notes for the spring catalogue', 'Look for pages that still use the old checkout'];
const COMMANDS = ['npm run watch -- storefront', 'npm test -- --watch orders', 'node scripts/import-supplier-prices.mjs --supplier riverside --from 2026-01', 'tail -f logs/checkout-service.log'];
const PLAN = [['Read how orders are totalled', 'completed'], ['Move the total into one place, with the discount for returning customers', 'completed'], ['Show the summary on the checkout page before the address is asked for', 'in_progress'], ['Run the whole test suite on both systems', 'pending'], ['Write down what changed for the shop team', 'pending']];
const WORK = [
    ['Read', { file_path: file('src/orders/list.ts') }, 'export const list = 1;'], ['Grep', { pattern: 'orderTotal', path: file('src') }, '6 files'],
    ['Bash', { command: 'npm run build -- --filter storefront-checkout-and-order-history --verbose' }, 'built in 4 s'],
    ['Edit', { file_path: file('src/orders/total.ts'), old_string: 'a', new_string: 'a and b' }, 'updated'], ['mcp__notes__search', { query: 'what the shop team asked for in the spring catalogue' }, '2 notes'],
    ['Edit', { file_path: file('docs/team/releases/2026/spring/what-changes-for-returning-customers.md'), old_string: 'x', new_string: 'x and y' }, 'updated'], ['Bash', { command: 'npm test -- orders' }, '42 passed'],
];
/** 44 commands and three helpers, as an agent that has worked for days has. */
function background() {
    const tasks = [];
    HELPERS.forEach((description, i) => {
        const c = call('Agent', { description, prompt: `${description}. Say in the end what you did.`, run_in_background: true });
        c.ends('It works in the background.');
        tasks.push({ task_id: `helper${i}`, task_type: 'local_agent', description });
        send({ type: 'system', subtype: 'task_started', task_id: `helper${i}`, tool_use_id: c.id, task_type: 'local_agent', description });
    });
    for (let i = 0; i < 44; i += 1) {
        const command = COMMANDS[i % COMMANDS.length], c = call('Bash', { command, description: command, run_in_background: true });
        c.ends('It runs.');
        tasks.push({ task_id: `command${i}`, task_type: 'local_bash', description: command });
        send({ type: 'system', subtype: 'task_started', task_id: `command${i}`, tool_use_id: c.id, task_type: 'local_bash', description: command });
    }
    send({ type: 'system', subtype: 'background_tasks_changed', tasks });
}
async function turn() {
    send({ type: 'system', subtype: 'init', claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], cwd: process.cwd() });
    background();
    call('TodoWrite', { todos: PLAN.map(([content, status]) => ({ content, status, activeForm: content })) }).ends('Noted.');
    message({ type: 'text', text: 'The total now comes from one place. Next is the summary on the checkout page.\n\n| Page | Before | Now |\n|---|---|---|\n| Basket | its own sum | the shared total |\n| Checkout | its own sum | the shared total |\n| Order history | the saved sum | the saved sum |' });
    for (let n = 0; ; n += 1) {
        const [name, input, answer] = WORK[n % WORK.length], c = call(name, input);
        await sleep(1_500 + (n % 4) * 1_500);
        c.ends(answer);
        await sleep(1_000 + (n % 3) * 2_000);
    }
}

/** Genie reads an account's usage with one short turn of its own, which leaves no conversation. */
const reading = args.includes('--no-session-persistence');
function usageTurn() {
    const now = Math.floor(Date.now() / 1000), second = Boolean(process.env.CLAUDE_CONFIG_DIR);
    send({ type: 'system', subtype: 'init', claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], cwd: process.cwd() });
    send({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour', resetsAt: now + 9_000, isUsingOverage: false, unifiedWindows: { five_hour: { utilization: second ? 0.08 : 0.86, resetsAt: now + 9_000 }, seven_day: { utilization: second ? 0.21 : 0.64, resetsAt: now + 3 * 86_400 } } } });
    message({ type: 'text', text: 'OK' });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1, result: 'OK', usage });
}

let begun = false;
function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: MODELS, claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user' && !begun) { begun = true; if (reading) usageTurn(); else void turn(); }
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { process.stderr.write('[lived-in stand-in] a frame that is not JSON\n'); } }
});
process.stdin.on('end', () => process.exit(0));
