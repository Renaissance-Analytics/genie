#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT IS IN THE MIDDLE OF ITS WORK, for the lived-in workspace (Tynn #1665); never in the suite. Its first
 * turn starts helpers and many commands in the background, says its plan, and then goes on calling tools until it is ended. Two
 * accounts are signed in, one a folder of its own. `next.json` beside it says how the turns begun from then on go instead (`next` in
 * world.mjs): one that ends, or what an agent stands still over.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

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

/** How this turn goes: `works` is the one that goes on. */
const HERE = dirname(process.argv[1]);
const goes = () => { try { return JSON.parse(readFileSync(join(HERE, 'next.json'), 'utf8')); } catch { return 'works'; } };
const result = (words, wrong = false, why = 'stop_sequence') => send({ type: 'result', subtype: 'success', is_error: wrong, stop_reason: wrong ? why : 'end_turn', num_turns: 1, result: words, usage });
/** Ended by the provider, as Claude Code says it. */
function refused(error, words) {
    send({ type: 'assistant', parent_tool_use_id: null, error, message: { id: `msg_lived_${++messages}`, model: '<synthetic>', content: [{ type: 'text', text: words }], usage } });
    result(words, true);
}
async function shortTurn() {
    for (const [name, input, answer] of WORK.slice(0, 4)) { const c = call(name, input); await sleep(900); c.ends(answer); await sleep(300); }
    message({ type: 'text', text: 'Done. The total is read from one place now.' });
    result('Done.');
}
/** 300 letters, as a real one can be: with a path in it that has no place to break the line. */
const LONG_REASON = `${`the storefront settings could not be read: /srv/riverside-print-works/shared-storefront/${'orders-and-returns-'.repeat(5)}settings.json is not the file it was when this chat began, so nothing in it was used`.padEnd(299, ', and')}.`;
/** The CLI's own plugin guard, and a plugin from a marketplace that an agent which asks first does not let in: Genie ends such a session (Tynn #1541). */
const GUARD = { name: 'cc-plugin-sec-default', path: 'builtin', source: 'cc-plugin-sec-default@builtin' };
const PLUGIN = 'supplier-price-import-and-catalogue-review', MARKET = 'riverside-print-works-shared-tools';
async function told(how) {
    const plugins = how === 'plugin' ? [GUARD, { name: PLUGIN, path: join(homedir(), '.claude', 'plugins', 'cache', MARKET, PLUGIN, '1.4.0'), source: `${PLUGIN}@${MARKET}` }] : [GUARD];
    send({ type: 'system', subtype: 'init', claude_code_version: VERSION, model: MODEL, tools: [], mcp_servers: [], plugins, cwd: process.cwd() });
    if (how === 'plugin') return;
    if (how === 'ends') return shortTurn();
    call('Read', { file_path: file('src/orders/list.ts') }).ends('export const list = 1;');
    if (how === 'signed-out') return refused('authentication_failed', 'Invalid authentication credentials');
    if (how === 'paused') return refused('billing_error', 'Your payment method was declined');
    if (how === 'limit' || how === 'week') {
        const week = how === 'week', window = week ? 'seven_day' : 'five_hour', resetsAt = Math.floor(Date.now() / 1000) + (week ? 5 * 86_400 : 9_000);
        send({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: window, resetsAt, isUsingOverage: false, unifiedWindows: { [window]: { utilization: 1, resetsAt } } } });
        return refused('rate_limit', 'You have hit your session limit');
    }
    // Its turn ends with the reason, and then the program does. What a page says of it is the reason the turn stopped for, not the turn's words.
    result(LONG_REASON, true, LONG_REASON);
    await sleep(400);
    process.exit(1);
}

/** The policy it was started with, and what was set since, as it says them back. */
const managed = args.indexOf('--managed-settings'), policy = managed < 0 ? {} : JSON.parse(args[managed + 1]);
let flags = {}, begun = false, chain = Promise.resolve();
function handle(frame) {
    if (frame?.type === 'control_request') {
        const what = frame.request?.subtype;
        if (what === 'apply_flag_settings') flags = { ...flags, ...frame.request.settings };
        const response = what === 'initialize' ? { models: MODELS, claude_code_version: VERSION }
            : what === 'list_permission_rules' ? { state: { managedOnly: false, rules: (policy.permissions?.deny ?? []).map((rule) => ({ rule, source: 'policySettings', behavior: 'deny' })) } }
            : what === 'get_settings' ? { effective: { disableSkillShellExecution: flags.disableSkillShellExecution === true, sandbox: flags.sandbox ?? {} } } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user' && !begun) {
        const how = reading ? 'works' : goes();
        if (how !== 'works') chain = chain.then(() => told(how));
        else { begun = true; if (reading) usageTurn(); else void turn(); }
    }
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { process.stderr.write('[lived-in stand-in] a frame that is not JSON\n'); } }
});
process.stdin.on('end', () => { void chain.then(() => process.exit(0)); });
