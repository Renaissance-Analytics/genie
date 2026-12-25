#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT DOES A REVIEW (Tynn #521, scripts/compliance-journey-cdp.mjs on Windows), on a test machine only.
 *
 * A review runs in a session that can only read, and on Windows Genie holds only Claude Code to that
 * (src/core/compliance/review-rules.ts). So a row that runs reviews there needs a Claude Code to answer them. It is pointed
 * at through GENIE2_CLAUDE_BINARY, the way a non-standard install would be; the product behaves identically.
 *
 * It takes the same files as scripts/stub-codex.mjs, read at each turn, each only while the script that wrote it lives:
 *  - `<tmpdir>/genie-stub-codex-reply` `{ owner, text }`: the turn answers exactly that text, and ends;
 *  - `<tmpdir>/genie-stub-codex-measure` `{ owner }`: the turn stays at work, until the session is ended;
 *  - `<tmpdir>/genie-stub-codex-record-servers`: a session's start writes there the MCP servers it was really given.
 * It says which tools and servers it was started with, as Claude Code does: Genie ends a review that came up with a server.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const VERSION = '2.1.330';
if (args[0] === '--version' || args[0] === '-v') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@example.com', subscriptionType: 'max' })); process.exit(0); }

const after = (flag) => { const at = args.indexOf(flag); return at < 0 ? null : args[at + 1] ?? null; };
const SESSION = after('--session-id') ?? after('--resume') ?? '5b0c6a1e-84d2-4c3f-9e7a-0521aaaa0001';
const mark = (name) => join(tmpdir(), `genie-stub-codex-${name}`);
/** What a script left for the next turn, while that script lives. */
const left = (name) => {
    try { const v = JSON.parse(readFileSync(mark(name), 'utf8')); process.kill(v.owner, 0); return v; } catch { return null; }
};
const servers = (() => { try { return JSON.parse(readFileSync(after('--mcp-config') ?? '', 'utf8')).mcpServers ?? {}; } catch { return {}; } })();
if (existsSync(mark('record-servers'))) {
    const given = Object.fromEntries(Object.entries(servers).map(([name, s]) => {
        const { Authorization, ...headers } = s.headers ?? {};
        return [name, { enabled: true, url: s.url, headers, bearer: Authorization?.replace(/^Bearer /, '') ?? null }];
    }));
    appendFileSync(mark('record-servers'), `${JSON.stringify({ pid: process.pid, servers: given })}\n`, { mode: 0o600 });
}

const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`);
const event = (e) => send({ type: 'stream_event', session_id: SESSION, parent_tool_use_id: null, event: e });
let turn = 0;
function answer() {
    send({ type: 'system', subtype: 'init', session_id: SESSION, claude_code_version: VERSION, model: 'claude-opus-5-5', tools: (after('--tools') ?? '').split(',').filter(Boolean), mcp_servers: Object.keys(servers).map((name) => ({ name, status: 'connected' })), cwd: process.cwd() });
    if (left('measure') !== null) return;
    const id = `msg_0521_${process.pid}_${++turn}`, text = String(left('reply')?.text ?? 'Done.'), usage = { input_tokens: 5, output_tokens: 1 };
    event({ type: 'message_start', message: { id, usage } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } });
    event({ type: 'message_stop' });
    send({ type: 'assistant', session_id: SESSION, parent_tool_use_id: null, message: { id, model: 'claude-opus-5-5', content: [{ type: 'text', text }], usage } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', session_id: SESSION, num_turns: 1, result: text, usage });
}
function handle(frame) {
    if (frame?.type === 'user') return answer();
    if (frame?.type !== 'control_request') return;
    const response = frame.request?.subtype === 'initialize' ? { models: [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: 'claude-opus-5-5' }], claude_code_version: VERSION } : {};
    send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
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
process.stdin.on('end', () => process.exit(0));
