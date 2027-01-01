#!/usr/bin/env node
/**
 * A STAND-IN CLAUDE CODE THAT USES THE MCP SERVERS IT IS HANDED (Tynn #1033), for scripts/app-mcp-cdp.mjs; never in the suite. It reads
 * them where Claude Code does (`--mcp-config`), and a message makes it a client of them:
 *
 *   TOOLS <label>        asks every server for its tools
 *   CALL <label> <json>  calls one tool of Genie's own server: { "name", "arguments" }
 *
 * What came back is a line in `answers.jsonl` BESIDE THIS FILE, with the label; the row copies this file into a folder of its own.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), VERSION = '2.1.330', MODEL = 'claude-opus-5-5', args = process.argv.slice(2);
if (args[0] === '--version') { console.log(`${VERSION} (Claude Code)`); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'storefront-team@example.invalid', subscriptionType: 'max' })); process.exit(0); }

const after = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const SESSION = after('--resume') ?? after('--session-id') ?? randomUUID();
const servers = (() => { try { return JSON.parse(readFileSync(after('--mcp-config') ?? '', 'utf8')).mcpServers ?? {}; } catch { return {}; } })();
const usage = { input_tokens: 10, output_tokens: 20 };
const send = (frame) => process.stdout.write(`${JSON.stringify({ session_id: SESSION, ...frame })}\n`);
const event = (e) => send({ type: 'stream_event', parent_tool_use_id: null, event: e });

/** One request to a server, as a client of it. */
async function rpc(server, method, params = {}) {
    const res = await fetch(server.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(server.headers ?? {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const text = await res.text();
    return JSON.parse(text.split('\n').find((line) => line.startsWith('data:'))?.slice(5) ?? text);
}
const HELLO = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stub-claude', version: '1' } };
async function toolsOf(server) {
    try { await rpc(server, 'initialize', HELLO); return (await rpc(server, 'tools/list')).result.tools.map((t) => t.name); } catch (error) { return `no answer: ${error.message}`; }
}

async function turn(text) {
    // With a tool of each: a server of Genie's that reports none is taken for one that did not come up, and the agent is started again.
    send({ type: 'system', subtype: 'init', claude_code_version: VERSION, model: MODEL, tools: Object.keys(servers).map((name) => `mcp__${name}__one`), mcp_servers: Object.keys(servers).map((name) => ({ name, status: 'connected' })), cwd: process.cwd() });
    const tools = /^TOOLS (\S+)/m.exec(text), call = /^CALL (\S+) (\{.*\})/m.exec(text);
    let say = 'I am ready.';
    if (tools) {
        const own = {};
        // Genie's own servers on the web are not asked by a test.
        for (const [name, s] of Object.entries(servers)) own[name] = { url: s.url, tools: /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(s.url ?? '') ? await toolsOf(s) : 'not asked' };
        appendFileSync(join(HERE, 'answers.jsonl'), `${JSON.stringify({ label: tools[1], servers: own })}\n`);
        say = `My MCP servers: ${Object.entries(own).map(([name, s]) => `${name} (${Array.isArray(s.tools) ? `${s.tools.length} tools` : s.tools})`).join(', ')}.`;
    } else if (call) {
        await rpc(servers.genie, 'initialize', HELLO);
        const answer = await rpc(servers.genie, 'tools/call', JSON.parse(call[2]));
        appendFileSync(join(HERE, 'answers.jsonl'), `${JSON.stringify({ label: call[1], isError: answer.result?.isError ?? true, text: answer.result?.content?.[0]?.text ?? JSON.stringify(answer.error) })}\n`);
        say = answer.result?.isError ? 'That was not done.' : 'Done.';
    }
    const id = `msg_${randomUUID()}`;
    event({ type: 'message_start', message: { id, usage } });
    event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: say } });
    event({ type: 'content_block_stop', index: 0 });
    event({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage });
    event({ type: 'message_stop' });
    send({ type: 'assistant', parent_tool_use_id: null, message: { id, model: MODEL, content: [{ type: 'text', text: say }], usage } });
    send({ type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1, result: say, usage });
}

function handle(frame) {
    if (frame?.type === 'control_request') {
        const response = frame.request?.subtype === 'initialize' ? { models: [{ value: 'default', displayName: 'Default (recommended)', description: 'Use the default model', resolvedModel: MODEL }], claude_code_version: VERSION } : {};
        send({ type: 'control_response', response: { subtype: 'success', request_id: frame.request_id, response } });
    } else if (frame?.type === 'user') {
        const content = frame.message?.content, text = typeof content === 'string' ? content : (content ?? []).map((c) => c.text ?? '').join('\n');
        void turn(text).catch((error) => process.stderr.write(`[app-mcp stand-in] ${error.stack}\n`));
    }
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) { try { handle(JSON.parse(line)); } catch { process.stderr.write('[app-mcp stand-in] a frame that is not JSON\n'); } }
});
process.stdin.on('end', () => process.exit(0));
