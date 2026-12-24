import { expect, it } from 'vitest';
import type { SyncFs } from '../src/main/config-sync-targets.js';
import { TYNN_TOML_BEGIN, TYNN_TOML_END } from '../src/main/tynn-agent-token.js';

const token = 'synthetic-obsolete-key';
const managed = { type: 'http', url: 'https://tynn.ai/mcp/tynn', headers: { Authorization: `Bearer ${token}` } };
const json = (entry: unknown) => JSON.stringify({ keep: 42, mcpServers: { tynn: entry, other: { command: 'keep-server' } } });
function fixture(seed: Record<string, string>) {
    const files = new Map(Object.entries(seed)); const writes: string[] = [];
    const fs: SyncFs = { read: async (p) => files.get(p.replace(/\\/g, '/')) ?? null,
        write: async (p, text) => { writes.push(p); files.set(p.replace(/\\/g, '/'), text); } };
    const run = async () => {
        const module = await import('../src/main/tynn-config-cleanup.js');
        return module.reconcileLegacyTynnConfig({ workspacePath: '/workspace', fs });
    };
    return { files, writes, fs, run };
}

it('removes the JSON entries and both generations of marked Codex block while preserving unrelated data', async () => {
    const t = fixture({ '/workspace/.mcp.json': json(managed), '/workspace/.cursor/mcp.json': json(managed),
        '/workspace/.codex/config.toml': `model = "keep-model"\r\n${TYNN_TOML_BEGIN}\r\n[mcp_servers.tynn]\r\nurl = "https://tynn.ai/mcp/tynn"\r\n${TYNN_TOML_END}\r\n# BEGIN GENIE MCP: tynn\r\n[mcp_servers.tynn]\r\nbearer_token_env_var = "TYNN_AGENT_TOKEN"\r\n# END GENIE MCP: tynn\r\n[mcp_servers.other]\r\ncommand = "keep-server"\r\n` });
    await t.run();
    for (const file of ['/workspace/.mcp.json', '/workspace/.cursor/mcp.json']) {
        const parsed = JSON.parse(t.files.get(file)!);
        expect(parsed.mcpServers.tynn).toBeUndefined(); expect(parsed.mcpServers.other.command).toBe('keep-server'); expect(parsed.keep).toBe(42);
    }
    const toml = t.files.get('/workspace/.codex/config.toml')!;
    expect(toml.includes('tynn')).toBe(false); expect(toml.includes('keep-model')).toBe(true); expect(toml.includes('keep-server')).toBe(true);
    const count = t.writes.length; await t.run(); expect(t.writes).toHaveLength(count);
});

it.each([
    ['{invalid-json', 'invalid'],
    [JSON.stringify({ mcpServers: [] }), 'invalid'],
    [json({ command: 'custom-tynn' }), 'own-entry'],
    [json({ ...managed, url: 'https://custom.example/mcp' }), 'own-entry'],
    [json({ ...managed, headers: { Authorization: 'Bearer synthetic', 'X-Custom': 'keep' } }), 'own-entry'],
])('leaves ambiguous JSON as it is, says which file, and still cleans the others (Tynn #1230)', async (text, state) => {
    const t = fixture({ '/workspace/.mcp.json': json(managed), '/workspace/.cursor/mcp.json': text });
    expect(await t.run()).toEqual({ '.mcp.json': 'clear', '.cursor/mcp.json': state, '.codex/config.toml': 'clear' });
    expect(t.files.get('/workspace/.cursor/mcp.json') === text).toBe(true);
    expect(t.writes).toHaveLength(1); expect(t.files.get('/workspace/.mcp.json')!.includes(token)).toBe(false);
});

it.each([
    [`${TYNN_TOML_BEGIN}\n[mcp_servers.tynn]\n`, 'own-entry'],
    // A marker alone holds no server: there is nothing here an agent could load.
    [`${TYNN_TOML_END}\n`, 'clear'],
    ['# BEGIN GENIE MCP: tynn\n[mcp_servers.tynn]\n', 'own-entry'],
    ['[mcp_servers.tynn]\ncommand = "custom-server"\n', 'own-entry'],
    ['[mcp_servers."tynn"]\ncommand = "custom-server"\n', 'own-entry'],
])('leaves ambiguous Codex ownership as it is, without discarding a custom table (Tynn #1230)', async (text, state) => {
    const t = fixture({ '/workspace/.codex/config.toml': text });
    expect(await t.run()).toEqual({ '.mcp.json': 'clear', '.cursor/mcp.json': 'clear', '.codex/config.toml': state }); expect(t.writes).toEqual([]);
});

it('a read or write error stops nothing and is told apart, without any upstream error text (Tynn #1230)', async () => {
    const t = fixture({ '/workspace/.mcp.json': json(managed) });
    const error = () => { throw new Error(`untrusted error ${token}`); };
    t.fs.read = error;
    expect(await t.run()).toEqual({ '.mcp.json': 'unavailable', '.cursor/mcp.json': 'unavailable', '.codex/config.toml': 'unavailable' });
    t.fs.read = async (p) => t.files.get(p.replace(/\\/g, '/')) ?? null; t.fs.write = error;
    expect(await t.run()).toEqual({ '.mcp.json': 'unavailable', '.cursor/mcp.json': 'clear', '.codex/config.toml': 'clear' });
});

it('preserves marker-like text inside a TOML string instead of deleting user instructions', async () => {
    const text = `developer_instructions = """\n${TYNN_TOML_BEGIN}\nexample text for a user\n${TYNN_TOML_END}\n"""\n`;
    const t = fixture({ '/workspace/.codex/config.toml': text });
    expect(await t.run()).toMatchObject({ '.codex/config.toml': 'clear' });
    expect(t.files.get('/workspace/.codex/config.toml') === text).toBe(true); expect(t.writes).toEqual([]);
});
