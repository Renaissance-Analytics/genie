/**
 * Tynn #1192: EVERY BUILT-IN TOOL OF THE REAL CLAUDE CODE IS ONE GENIE KNOWS, ON A TEST VM.
 *
 *   npx tsx test/live/claude-tools.live.ts <the CLI's binary, or its .js>
 *
 * It reads the tools the CLI reports as it starts (deferred ones too), with no login and nothing sent to a provider, and
 * fails on one that is in neither list of src/core/claude-tools.ts. Run it when Claude Code has a new version.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CLAUDE_COMMAND_TOOLS, unknownClaudeTools } from '../../src/core/claude-tools.js';

const program = process.argv[2];
if (!program) { console.error('name the Claude CLI to start'); process.exit(2); }
const home = mkdtempSync(join(tmpdir(), 'genie-claude-tools-'));
const api = createServer((_req, res) => { res.writeHead(400, { 'content-type': 'application/json' }); res.end('{"type":"error","error":{"type":"invalid_request_error","message":"stand-in"}}'); });
await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
const { port } = api.address() as { port: number };
const [file, ...first] = /\.[cm]?js$/.test(program) ? [process.execPath, program] : [program];
const cli = spawn(file!, [...first, '-p', 'hello', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions'], {
    cwd: home, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: 'not-a-key', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' },
});
const end = (code: number, words: string): never => { console.log(words); cli.kill(); process.exit(code); };
setTimeout(() => end(1, 'FAIL  the CLI reported no tools in 60 s'), 60_000);
cli.on('error', (e) => end(1, `FAIL  the CLI did not start: ${e.message}`));
for await (const line of createInterface({ input: cli.stdout })) {
    let said: { type?: string; subtype?: string; tools?: string[]; claude_code_version?: string };
    try { said = JSON.parse(line); } catch { continue; }
    if (said.type !== 'system' || said.subtype !== 'init' || !said.tools) continue;
    const unknown = unknownClaudeTools(said.tools), missing = said.tools.includes(CLAUDE_COMMAND_TOOLS[0]) ? '' : ' (and no Bash: not a normal start)';
    console.log(`Claude Code ${said.claude_code_version ?? '?'}: ${said.tools.join(', ')}`);
    end(unknown.length === 0 && missing === '' ? 0 : 1, unknown.length === 0 && missing === '' ? 'PASS  Genie knows each of them' : `FAIL  not in src/core/claude-tools.ts: ${unknown.join(', ') || 'none'}${missing}`);
}
end(1, 'FAIL  the CLI ended before it reported its tools');
