#!/usr/bin/env node
/**
 * A CLAUDE CODE AND A CODEX THAT DO NOT START (Tynn #1220), for `MOBILE_PROOF=why scripts/mobile-proof/run.sh` alone. The same file
 * under both names, on the PATH: it is the one its name says. `/tmp/genie-stub-why.json` holds what the next Claude Code does:
 * the lines it says before it quits, or a plugin it loads. Codex always finds a damaged entry in the workspace's own file.
 * The lines are Claude Code's and Codex's own, as Genie's tests have them (claude-start-failure, codex-entry-switched-off-1246).
 */
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const args = process.argv.slice(2), codex = basename(process.argv[1]).startsWith('codex');
if (args.includes('--version')) { console.log(codex ? 'codex-cli 0.180.0' : '2.1.330 (Claude Code)'); process.exit(0); }
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
/** Every whole line of what it is sent. */
function frames(handle) {
    let buffer = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch (error) { process.stderr.write(`[stub-why] ${error?.message}\n`); } }
    });
    process.stdin.on('end', () => process.exit(0));
}

if (codex) {
    if (!args.includes('app-server')) process.exit(0);
    const file = join(process.cwd(), '.codex', 'config.toml');
    frames((f) => {
        if (f.id === undefined || f.method === undefined) return;
        if (f.method === 'initialize') send({ id: f.id, result: { serverInfo: { name: 'codex', version: '0.180.0' }, capabilities: {} } });
        else send({ id: f.id, error: { code: -32603, message: `failed to read configuration layers: Error parsing project config file ${file}: TOML parse error at line 6, column 7\n  |\n6 | url = https://catalogue.example.com/mcp\n  |       ^\ninvalid string` } });
    });
} else {
    if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'storefront-team@example.invalid', subscriptionType: 'max' })); process.exit(0); }
    if (!args.includes('stream-json')) process.exit(0);
    let why = {};
    try { why = JSON.parse(readFileSync('/tmp/genie-stub-why.json', 'utf8')); } catch { /* nothing asked for: it works */ }
    if (Array.isArray(why.says)) { process.stderr.write(`${why.says.join('\n')}\n`, () => process.exit(1)); }
    else {
        const response = { models: [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }], claude_code_version: '2.1.330' };
        // The limits of a tool setting: it has the rules it was launched with and the settings it is given, and says so when asked, as the real one does.
        const at = args.indexOf('--managed-settings'), policy = at >= 0 ? JSON.parse(args[at + 1]) : {};
        let flags = {};
        const answers = {
            initialize: () => response,
            list_permission_rules: () => ({ state: { managedOnly: false, rules: (policy.permissions?.deny ?? []).map((rule) => ({ rule, source: 'policySettings', behavior: 'deny' })) } }),
            apply_flag_settings: (request) => { flags = request.settings ?? {}; return {}; },
            get_settings: () => ({ effective: { disableSkillShellExecution: flags.disableSkillShellExecution === true, sandbox: flags.sandbox ?? {} } }),
        };
        frames((f) => {
            if (f.type === 'control_request') send({ type: 'control_response', response: { subtype: 'success', request_id: f.request_id, response: answers[f.request?.subtype]?.(f.request) ?? {} } });
            if (f.type === 'user') send({ type: 'system', subtype: 'init', session_id: '5f0c2a4e-8b1d-4c3a-9e7f-122000000001', claude_code_version: '2.1.330', model: 'claude-opus-5-5', tools: [], mcp_servers: [], cwd: process.cwd(),
                plugins: [{ name: 'cc-plugin-sec-default', path: 'builtin', source: 'cc-plugin-sec-default@builtin' }, ...(why.plugin ? [why.plugin] : [])] });
        });
    }
}
