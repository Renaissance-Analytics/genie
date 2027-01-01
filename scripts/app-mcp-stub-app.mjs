#!/usr/bin/env node
/**
 * A STAND-IN APP THAT SERVES MCP AT /mcp (Tynn #1033), for scripts/app-mcp-cdp.mjs; never in the suite. As a site's own server or a
 * background process: `node app-mcp-stub-app.mjs --port N [--tool name] [--locked] [--none]`.
 *
 * Streamable HTTP with JSON answers: `initialize`, `tools/list` (one tool) and `tools/call`. `--locked`: it wants a key first.
 * `--none`: an app with no MCP server.
 */
import { createServer } from 'node:http';

const flag = (name) => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const port = Number(flag('--port') ?? process.env.PORT), tool = flag('--tool') ?? 'shop_ping', locked = process.argv.includes('--locked'), none = process.argv.includes('--none');
if (!Number.isInteger(port) || port <= 0) { console.error('app-mcp-stub-app: --port N'); process.exit(2); }

createServer((req, res) => {
    const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(value === undefined ? undefined : JSON.stringify(value)); };
    const { pathname } = new URL(req.url ?? '/', 'http://stub');
    if (pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>The shop</title><h1>The shop</h1>'); return; }
    if (pathname !== '/mcp' || none) return json(404);
    if (locked) return json(401);
    if (req.method !== 'POST') return json(405);
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
        let msg;
        try { msg = JSON.parse(body); } catch { return json(400); }
        if (msg.id === undefined) return json(202);
        const reply = (result) => json(200, { jsonrpc: '2.0', id: msg.id, result });
        if (msg.method === 'initialize') return reply({ protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1.0.0' } });
        if (msg.method === 'tools/list') return reply({ tools: [{ name: tool, description: 'Says whether the shop answers.', inputSchema: { type: 'object', properties: {} } }] });
        if (msg.method === 'tools/call') return reply({ content: [{ type: 'text', text: 'pong' }] });
        if (msg.method === 'ping') return reply({});
        return json(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } });
    });
}).listen(port, '127.0.0.1', () => console.log(`The shop listens on http://127.0.0.1:${port}`));
