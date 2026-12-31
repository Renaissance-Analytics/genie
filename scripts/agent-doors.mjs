/**
 * THE DOOR AN AGENT WAS REALLY GIVEN (Tynn #1268), for rows whose agents are the stub Codex (stub-codex.mjs, record mode): started as the
 * person starts it, its AgentInbox used through Genie's own MCP server with its own key.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { until } from './two-genies-relay.mjs';

const HERE = dirname(fileURLToPath(import.meta.url)), WIN = process.platform === 'win32';
/** The seed of a side writes this file, empty: from then on the stand-in writes each start's servers in it. */
export const record = (side) => join(side.temp, 'genie-stub-codex-record-servers');
const servers = (side) => readFileSync(record(side), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.servers?.genie?.enabled).map((r) => r.servers.genie);
export const doors = new Map();
/** Started as the person does it; its door is what Genie gave it. */
export async function startAgent(side, agent) {
    const before = servers(side).length;
    const said = await side.page.evaluate((a) => (window.genieTest ?? window.genie).agents.restart(a, 'graceful').then((r) => JSON.stringify(r), String), agent);
    const server = await until(() => servers(side)[before]);
    if (!server) throw new Error(`${side.name}: ${agent} did not start: ${said}`);
    doors.set(agent, { server, session: null, n: 0 });
}
export async function inbox(agent, args) {
    const door = doors.get(agent);
    const send = async (body) => {
        const r = await fetch(door.server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${door.server.bearer}`, ...door.server.headers, ...(door.session ? { 'Mcp-Session-Id': door.session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) });
        const text = await r.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
        door.session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : text); } catch { return null; }
    };
    if (door.n === 0) {
        door.n = 1;
        await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-doors', version: '1' } } });
        await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    }
    const answer = await send({ jsonrpc: '2.0', id: ++door.n, method: 'tools/call', params: { name: 'agentinbox', arguments: args } });
    const text = answer?.result?.content?.[0]?.text;
    if (typeof text !== 'string') throw new Error(`agentinbox ${args.action}: ${JSON.stringify(answer).slice(0, 200)}`);
    try { return JSON.parse(text); } catch { return { ok: false, error: text }; }
}
/** On Windows the stand-in is an .exe, as Codex is (Tynn #1165), built here from the one the drain row uses. */
export function codex() {
    if (!WIN) return undefined;
    const dir = mkdtempSync(join(tmpdir(), 'stand-in-codex-')), out = join(dir, 'codex.exe');
    writeFileSync(join(dir, 'node-path.txt'), process.execPath);
    writeFileSync(join(dir, 'stub-claude-cli-1067.mjs'), `import ${JSON.stringify(pathToFileURL(join(HERE, 'stub-codex.mjs')).href)};\n`);
    const built = spawnSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', `/out:${out}`, join(HERE, 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) throw new Error(`csc could not build the stand-in: ${`${built.stdout}${built.stderr}`.slice(-300)}`);
    return out;
}
