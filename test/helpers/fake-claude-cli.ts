import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * A STAND-IN CLAUDE CODE CLI for prism-acp's real `ClaudeDriver` (genie#1235, prism-acp 0.51.0).
 *
 * It speaks just enough of `claude --print --input-format stream-json` for the driver: it answers `initialize` with a
 * `claude_code_version` the test chooses, lists the rule of the launch policy it was given, takes the driver's settings and says them
 * back, and for each user turn it writes `system/init` (with the CLI's own plugin guard) and a `result`. With `call`, each turn also
 * makes one Bash call the way Claude Code does: it asks the driver's callback, and when that says `ask`, a second time with
 * `can_use_tool`. What it was answered, and what it was launched with, is written to `out/`.
 */
export interface FakeClaude {
    /** The stand-in: run it as `process.execPath <script>` (prism-acp's `binary` + `binaryArgs`). */
    readonly script: string;
    readonly dir: string;
    /** What the driver answered about the Bash call: to its callback, and to the second question if there was one. */
    answers(): { callback: string; second: string | null } | null;
    /** The arguments it was launched with. */
    args(): readonly string[];
    cleanup(): void;
}

export function fakeClaude(options: { readonly version: string; readonly call?: boolean }): FakeClaude {
    const dir = mkdtempSync(join(tmpdir(), 'genie-fake-claude-'));
    const script = join(dir, 'claude.cjs');
    const out = (name: string) => join(dir, name);
    writeFileSync(script, `'use strict';
const fs = require('fs');
const { randomUUID } = require('crypto');
const VERSION = ${JSON.stringify(options.version)};
const CALL = ${JSON.stringify(options.call === true)};
const OUT = (n) => require('path').join(${JSON.stringify(dir)}, n);
const sessionId = randomUUID();
fs.writeFileSync(OUT('args.json'), JSON.stringify(process.argv.slice(2)));
const at = process.argv.indexOf('--managed-settings');
const policy = at > 0 ? JSON.parse(process.argv[at + 1]) : {};
let flags = {};
const send = (frame) => process.stdout.write(JSON.stringify(frame) + '\\n');
const waiting = new Map();
const ask = (request) => new Promise((resolve) => { const request_id = randomUUID(); waiting.set(request_id, resolve); send({ type: 'control_request', request_id, request }); });
const ANSWERS = {
    initialize: () => ({ models: [], claude_code_version: VERSION }),
    list_permission_rules: () => ({ state: { managedOnly: false, rules: (((policy.permissions || {}).deny) || []).map((rule) => ({ rule, source: 'policySettings', behavior: 'deny' })) } }),
    apply_flag_settings: (request) => { flags = request.settings || {}; return {}; },
    get_settings: () => ({ effective: { disableSkillShellExecution: flags.disableSkillShellExecution === true, sandbox: flags.sandbox || {} } }),
};
async function call() {
    const input = { command: 'echo hi' }, tool_use_id = 'toolu_' + randomUUID();
    const first = await ask({ subtype: 'hook_callback', callback_id: 'prism-acp-approval', tool_use_id, input: { session_id: sessionId, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: input, tool_use_id, cwd: process.cwd(), permission_mode: 'bypassPermissions' } });
    const said = ((first.response || {}).hookSpecificOutput || {}).permissionDecision;
    const second = said === 'ask' ? ((await ask({ subtype: 'can_use_tool', tool_name: 'Bash', input, tool_use_id })).response || {}).behavior : null;
    fs.writeFileSync(OUT('answers.json'), JSON.stringify({ callback: said, second }));
}
let turns = Promise.resolve();
async function turn() {
    send({ type: 'system', subtype: 'init', session_id: sessionId, claude_code_version: VERSION, tools: ['Bash'], mcp_servers: [], model: 'claude-test', plugins: [{ name: 'cc-plugin-sec-default', path: 'builtin', source: 'cc-plugin-sec-default@builtin' }] });
    if (CALL) await call();
    send({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: sessionId, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
    buffer += d;
    let nl;
    while ((nl = buffer.indexOf('\\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const frame = JSON.parse(line);
        if (frame.type === 'control_request') {
            const answer = ANSWERS[(frame.request || {}).subtype];
            send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response: answer ? answer(frame.request) : {} } });
        } else if (frame.type === 'control_response') {
            const { request_id } = frame.response, resolve = waiting.get(request_id);
            waiting.delete(request_id);
            if (resolve) resolve(frame.response);
        } else if (frame.type === 'user') turns = turns.then(turn);
    }
});
process.stdin.on('end', () => process.exit(0));
`);
    const read = <T>(name: string): T | null => (existsSync(out(name)) ? (JSON.parse(readFileSync(out(name), 'utf8')) as T) : null);
    return {
        script,
        dir,
        answers: () => read('answers.json'),
        args: () => read<string[]>('args.json') ?? [],
        cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
}
