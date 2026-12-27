import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';
import { startWait } from '../src/main/start-wait.js';
import { mcpPolicyOptions } from '../src/main/session-host.js';
import { TYNN_TOML_BEGIN, TYNN_TOML_END } from '../src/main/tynn-agent-token.js';
import { writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';

/**
 * NOTHING IN A WORKSPACE'S MCP FILES STOPS AN AGENT (Tynn #1230). A `tynn` entry Genie did not write, or a file it cannot read,
 * used to refuse every agent of the workspace and to leave every one of Genie's files unwritten. Now each file stands alone:
 *
 * - Claude Code starts with its own Tynn key, whatever the files hold;
 * - Codex merges what Genie hands it into its own file's entry of the same name, so with a `tynn` there that is not Genie's (or
 *   a file Genie cannot tell) it starts WITHOUT Tynn's tools, that entry off, no key made or handed out, and the chat says so;
 * - no file that is not understood is changed.
 */
const SHARED = 'synthetic-shared-credential';
const GENIE = { url: 'http://127.0.0.1:1/mcp', token: 'synthetic-genie' };
const BOM = String.fromCharCode(0xfeff);
const managed = { type: 'http', url: 'https://tynn.ai/mcp/tynn', headers: { Authorization: `Bearer ${SHARED}` } };
const json = (tynn: unknown) => JSON.stringify({ mcpServers: { tynn, keep: { command: 'user-server' } } });
const all = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const CLAUDE = '.mcp.json', CURSOR = '.cursor/mcp.json', CODEX = '.codex/config.toml', HOOKS = '.claude/settings.local.json';

let dir: string;
let ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'mcp-config-1230-')); ws = join(dir, 'ws'); await mkdir(ws); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const put = async (file: string, text: string) => { await mkdir(dirname(join(ws, file)), { recursive: true }); await writeFile(join(ws, file), text); };
const read = (file: string) => readFile(join(ws, file), 'utf8');
/** The file's folder is a link to one outside the workspace; Windows makes a junction, which needs no right of its own. */
const linkFolder = async (file: string, text: string): Promise<string> => {
    const outside = join(dir, 'outside'); await mkdir(outside);
    const target = join(outside, file.slice(file.lastIndexOf('/') + 1)); await writeFile(target, text);
    await symlink(outside, dirname(join(ws, file)), process.platform === 'win32' ? 'junction' : 'dir');
    return target;
};

/** `waitMs` only where Tynn never answers: a key that is made takes about 160 ms on Windows, where the private files take their time. */
function keys({ signedIn = true, waitMs }: { readonly signedIn?: boolean; readonly waitMs?: number } = {}) {
    const state = { minted: 0, requests: 0 }, tynn = { signedIn, slow: null as Promise<void> | null };
    const rows: Array<{ id: string; name: string; external_id: string; status: string; tokens: Array<{ public_id: string; active: boolean }> }> = [];
    const held = new Map<string, string>();
    const account = { status: () => ({ signedIn: tynn.signedIn }), userId: () => 'user-7', savedUserId: () => null,
        request: async (path: string, init: { method: string; body?: any; signal?: AbortSignal }) => {
            state.requests += 1;
            if (tynn.slow) { await tynn.slow; if (init.signal?.aborted) throw new Error('cut off'); }
            const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
            if (init.method === 'GET') return answer({ project_id: 'project-42', agents: rows });
            if (path.endsWith('/agents')) {
                const row = { id: `remote-${rows.length}`, name: init.body.name, external_id: init.body.external_id, status: 'active', tokens: [] };
                rows.push(row); return answer({ agent: row });
            }
            state.minted += 1;
            const row = rows.find((r) => r.name === init.body.agent_name)!;
            const publicId = String(state.minted).padStart(26, '0'); row.tokens.push({ public_id: publicId, active: true });
            return answer({ token: `rpk_${publicId}.${'a'.repeat(64)}`, mcp_url: managed.url, agent: { id: row.id } });
        } };
    const read = hostAgentKeys({ vaultFile: join(dir, 'home', 'agents.json'), tynn: () => account as never, workspaces: () => [{ id: 'workspace', path: ws }], ...(waitMs === undefined ? {} : { starts: startWait({ ms: waitMs }) }),
        keychain: { probe: async () => ({ ok: true as const }),
            get: async (name: string) => { const value = held.get(name); return value === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value }; },
            set: async (name: string, value: string) => { held.set(name, value); return { ok: true as const }; }, delete: async (name: string) => { held.delete(name); return { ok: true as const }; } } });
    return { state, tynn, keys: read, start: (agent: AgentRecord) => read(agent, ws) };
}
const agentOf = (provider: 'claude' | 'codex') => agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name: `agent-${provider}` });
const bearer = (servers: readonly McpServer[]) => servers.map((s) => ('headers' in s ? s.headers.find((h) => h.name === 'Authorization')?.value : undefined));

/** What a person or another tool left in `.mcp.json`: none of it is Genie's to change. */
const JSON_KINDS: ReadonlyArray<readonly [string, string]> = [
    ['a tynn entry with another URL', json({ ...managed, url: 'https://custom.example/mcp' })],
    ['a stdio tynn entry', json({ command: 'custom-tynn' })],
    ['the entry an old Genie wrote, with its shared key', json(managed)],
    ['the entry the Tynn site shows', json({ url: managed.url, headers: managed.headers })],
    ['a tynn entry with an extra header', json({ ...managed, headers: { ...managed.headers, 'X-Custom': 'keep' } })],
    ['invalid JSON', '{not json'],
    ['a list where the servers belong', JSON.stringify({ mcpServers: [] })],
    ['a byte-order mark', `${BOM}${JSON.stringify({ mcpServers: { keep: { command: 'user-server' } } })}`],
];
/** The same in `.codex/config.toml`, in every way TOML can write it. */
const TOML_KINDS: ReadonlyArray<readonly [string, string]> = [
    ['a tynn entry with another URL', '[mcp_servers.tynn]\nurl = "https://custom.example/mcp"\n'],
    ['a stdio tynn entry', '[mcp_servers.tynn]\ncommand = "custom-tynn"\n'],
    ['a tynn entry with an extra header', `[mcp_servers.tynn]\nurl = "${managed.url}"\nhttp_headers = { X-Custom = "keep" }\n`],
    ['a tynn entry in dotted keys', 'mcp_servers.tynn.url = "https://custom.example/mcp"\n'],
    ['a tynn entry in an inline table', 'mcp_servers = { tynn = { url = "https://custom.example/mcp" } }\n'],
    ['a tynn entry under a key written with an escape', '[mcp_servers."\\u0074ynn"]\ncommand = "custom-tynn"\n'],
    ['invalid TOML', 'model = \n[mcp_servers.keep\n'],
];

describe('Claude Code starts with its own Tynn key', () => {
    for (const [kind, text] of JSON_KINDS) it(`with ${kind} in .mcp.json, which is left as it was`, async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CLAUDE, text);
        const got = await t.start(agentOf('claude'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']);
        expect(bearer(got.servers)[0]).toMatch(/^Bearer rpk_/);
        expect(got.note).toBeNull();
        expect(await read(CLAUDE)).toBe(text);
        expect(JSON.stringify(got).includes(SHARED), 'the key in the file is not the agent’s').toBe(false);
        // The denial by name is for a start with no key: it would take Genie's own server away too.
        expect(mcpPolicyOptions({}, got.servers).disabledMcpServers ?? []).not.toContain('tynn');
    });

    // WHAT MAKES IT SAFE TO LEAVE AN OLD ENTRY IN ITS FILE: with a key Claude Code takes Genie's whole entry (measured with the real
    // CLI, test/live/mcp-precedence-1230.live.ts), and with none the name is denied.
    for (const [kind, text] of JSON_KINDS) it(`without a key, ${kind} in .mcp.json is not used in its place`, async () => {
        const t = keys({ signedIn: false }); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CLAUDE, text);
        const got = await t.start(agentOf('claude'));
        expect(got.servers).toEqual([]); expect(got.note).toMatch(/Tynn unavailable/);
        expect(mcpPolicyOptions({}, [{ name: 'genie' }, ...got.servers]).disabledMcpServers).toContain('tynn');
        expect(await read(CLAUDE)).toBe(text);
    });

    it('with .mcp.json a link, which is neither followed nor replaced', async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } }));
        const outside = join(dir, 'outside'); await mkdir(outside); await writeFile(join(outside, 'mcp.json'), json(managed));
        const win = process.platform === 'win32';
        await symlink(win ? outside : join(outside, 'mcp.json'), join(ws, CLAUDE), win ? 'junction' : 'file');
        expect((await t.start(agentOf('claude'))).servers.map((s) => s.name)).toEqual(['tynn']);
        expect(await readFile(join(outside, 'mcp.json'), 'utf8')).toBe(json(managed));
    });

    for (const [kind, text] of TOML_KINDS) it(`with ${kind} in Codex’s file`, async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CODEX, text);
        const got = await t.start(agentOf('claude'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(got.note).toBeNull();
    });
});

describe('Take Over asks for the agent’s own key, and changes nothing its session goes by', () => {
    const linked = () => put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } }));

    it('it is the key its session has, whatever tynn entry the workspace holds', async () => {
        const t = keys(); await linked(); await put(CLAUDE, json(managed));
        const agent = agentOf('claude'), session = await t.start(agent);
        expect(await t.keys.takeOver(agent)).toEqual({ server: session.servers[0], why: null });
        expect(t.state.minted).toBe(1);
        expect(await read(CLAUDE)).toBe(json(managed));
    });

    it('none to be had: none is given, and no sign-in restarts an agent for a Take Over alone', async () => {
        const t = keys({ signedIn: false }); await linked();
        const agent = agentOf('claude');
        expect(await t.keys.takeOver(agent)).toEqual({ server: null, why: 'refused' });
        t.tynn.signedIn = true;
        expect(await t.keys.recovery()).toEqual([]);
    });

    it('CONTROL: a session that started without one is named at the sign-in, a Take Over in between or not', async () => {
        const t = keys({ signedIn: false }); await linked();
        const agent = agentOf('claude'); await t.start(agent);
        t.tynn.signedIn = true;
        expect((await t.keys.takeOver(agent)).server).not.toBeNull();
        expect(await t.keys.recovery()).toEqual([agent.id]);
    });

    it('Tynn is slow: the key it already has is used when the wait ends', async () => {
        const t = keys({ waitMs: 1_500 }); await linked();
        const agent = agentOf('claude'), session = await t.start(agent);
        t.tynn.slow = new Promise(() => {});
        expect(await t.keys.takeOver(agent)).toEqual({ server: session.servers[0], why: null });
    });

    it('Tynn is slow and it has none yet: that is said, and the end of the wait cuts nothing off: the one key is made, and its session gets it', async () => {
        const t = keys({ waitMs: 150 }); await linked();
        const agent = agentOf('claude');
        let answer: () => void = () => {};
        t.tynn.slow = new Promise((done) => { answer = done; });
        const takeOver = t.keys.takeOver(agent), session = t.start(agent);
        expect(await takeOver).toEqual({ server: null, why: 'offline' });
        expect((await session).servers, 'they wait together (Tynn #1356)').toEqual([]);
        answer();
        await expect.poll(async () => bearer((await t.start(agent)).servers)[0], { timeout: 10_000 }).toMatch(/^Bearer rpk_/);
        expect(t.state.minted).toBe(1);
    });

    it('a workspace not linked to Tynn has none, and nothing to say; one whose link cannot be read says so', async () => {
        expect(await keys().keys.takeOver(agentOf('claude'))).toEqual({ server: null, why: null });
        await put('project.json', '{not json');
        expect(await keys().keys.takeOver(agentOf('claude'))).toEqual({ server: null, why: 'workspace' });
    });
});

describe('Codex starts with its own Tynn key', () => {
    // Under which name it is handed over, beside an entry of that name, is codex-own-names-1230.test.ts's.
    for (const [kind, text] of TOML_KINDS) it(`with ${kind} in its file, which is left as it was, and the chat says nothing of it`, async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CODEX, text);
        const got = await t.start(agentOf('codex'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(got.note).toBeNull();
        expect(t.state.minted).toBe(1); expect(await read(CODEX)).toBe(text);
    });

    it('with .codex a link: the same, and the file behind it is not changed', async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } }));
        const target = await linkFolder(CODEX, '[mcp_servers.tynn]\ncommand = "custom-tynn"\n');
        const got = await t.start(agentOf('codex'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(got.note).toBeNull();
        expect(await readFile(target, 'utf8')).toBe('[mcp_servers.tynn]\ncommand = "custom-tynn"\n');
    });

    it('a byte-order mark is no reason to go without: it starts with its key', async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CODEX, `${BOM}model = "user-model"\n`);
        const got = await t.start(agentOf('codex'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(got.note).toBeNull();
        expect(await read(CODEX)).toBe(`${BOM}model = "user-model"\n`);
    });

    for (const [kind, text] of JSON_KINDS) it(`${kind} in Claude Code’s and Cursor’s files is nothing to Codex`, async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } })); await put(CLAUDE, text); await put(CURSOR, text);
        const got = await t.start(agentOf('codex'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(got.note).toBeNull();
    });
});

describe('only what is provably Genie’s goes', () => {
    it('its marked block in Codex’s file; an old entry in a JSON file stays byte for byte', async () => {
        const t = keys(); await put('project.json', JSON.stringify({ tynn: { projectId: 'project-42' } }));
        await put(CLAUDE, json(managed)); await put(CURSOR, json({ url: managed.url, headers: managed.headers }));
        await put(CODEX, `model = "user-model"\n${TYNN_TOML_BEGIN}\n[mcp_servers.tynn]\nurl = "${managed.url}"\nhttp_headers = { Authorization = "Bearer ${SHARED}" }\n${TYNN_TOML_END}\n`);
        const got = await t.start(agentOf('codex'));
        expect(got.servers.map((s) => s.name)).toEqual(['tynn']); expect(JSON.stringify(got).includes(SHARED)).toBe(false);
        expect(await read(CODEX)).toBe('model = "user-model"\n');
        expect(await read(CLAUDE) === json(managed)).toBe(true);
        expect(await read(CURSOR) === json({ url: managed.url, headers: managed.headers })).toBe(true);
    });
});

describe('the sync: each file stands alone', () => {
    const run = async () => Object.fromEntries((await writeWorkspaceConfig({ workspacePath: ws, flags: all, endpoint: GENIE })).map((r) => [r.id, r]));
    const files = { claude: CLAUDE, cursor: CURSOR, codex: CODEX, hooks: HOOKS } as const;
    const LABELS = { claude: 'Claude Code (.mcp.json)', cursor: 'Cursor (.cursor/mcp.json)', codex: 'Codex (.codex/config.toml)', hooks: 'Claude Code Stop hook (.claude/settings.local.json)' };

    const bad: ReadonlyArray<readonly [keyof typeof files, string, string]> = [
        ['claude', 'invalid JSON', '{not json secret-of-the-file'], ['claude', 'a list instead of an object', '["secret-of-the-file"]'],
        ['claude', 'a list where the servers belong', '{"mcpServers":["secret-of-the-file"]}'],
        ['cursor', 'invalid JSON', '{not json secret-of-the-file'],
        ['claude', 'a genie entry that starts a program', '{"mcpServers":{"genie":{"command":"secret-of-the-file"}}}'],
        ['cursor', 'a genie entry at another address', '{"mcpServers":{"genie":{"url":"https://secret-of-the-file.example/mcp"}}}'],
        ['codex', 'invalid TOML', 'model = secret-of-the-file\n[mcp_servers.keep\n'],
        ['codex', 'half of Genie’s own block', '# >>> genie — managed by Genie; edits between the markers are replaced on sync\n[mcp_servers.genie]\nurl = "http://127.0.0.1:2/secret-of-the-file"\n'],
        ['codex', 'a genie entry of its own', '[mcp_servers.genie]\ncommand = "secret-of-the-file"\n'],
        ['hooks', 'invalid JSON', '{not json secret-of-the-file'], ['hooks', 'hooks that are no object', '{"hooks":"secret-of-the-file"}'],
    ];
    for (const [id, kind, text] of bad) it(`${kind} in ${files[id]}: left byte for byte and named; the other three and .gitignore are written`, async () => {
        await put(files[id], text);
        const got = await run();
        expect(Object.keys(got).sort()).toEqual(['claude', 'codex', 'cursor', 'hooks']);
        for (const other of ['claude', 'cursor', 'codex', 'hooks'] as const) {
            expect(got[other], other).toMatchObject({ label: LABELS[other], ok: other !== id });
            if (other !== id) expect(await read(files[other]), other).toContain(GENIE.url);
        }
        expect(await read(files[id])).toBe(text);
        expect(got[id]!.error, 'said without what is in it, and with nothing to edit').not.toMatch(/secret-of-the-file|\b(edit|remove|rename|check|fix)\b/i);
        expect(await read('.gitignore')).toContain(CLAUDE);
    });

    it('a tynn entry of the person’s stays beside Genie’s own entry', async () => {
        const mine = { command: 'custom-tynn' };
        await put(CLAUDE, json(mine)); await put(CODEX, '[mcp_servers.tynn]\ncommand = "custom-tynn"\n');
        const got = await run();
        expect(Object.values(got).every((r) => r.ok), JSON.stringify(got)).toBe(true);
        const servers = JSON.parse(await read(CLAUDE)).mcpServers;
        expect(servers.tynn).toEqual(mine); expect(servers.genie.url).toBe(GENIE.url);
        expect((await read(CODEX)).startsWith('[mcp_servers.tynn]\ncommand = "custom-tynn"\n')).toBe(true); expect(await read(CODEX)).toContain(GENIE.url);
    });

    it.each([['another port', { type: 'http', url: 'http://127.0.0.1:2/mcp', headers: { Authorization: 'Bearer old' } }], ['a variable', { url: '${GENIE_MCP_URL}' }]])('Genie’s own entry from before, with %s, is brought up to date', async (_what, before) => {
        await put(CLAUDE, JSON.stringify({ mcpServers: { genie: before } }));
        expect((await run())['claude']!.ok).toBe(true);
        expect(JSON.parse(await read(CLAUDE)).mcpServers.genie.url).toBe(GENIE.url);
    });

    it('a byte-order mark is read, and stays', async () => {
        await put(CLAUDE, `${BOM}${JSON.stringify({ mcpServers: { keep: { command: 'user-server' } } })}`); await put(CODEX, `${BOM}model = "user-model"\n`);
        const got = await run();
        expect(Object.values(got).every((r) => r.ok), JSON.stringify(got)).toBe(true);
        const text = await read(CLAUDE); expect(text.startsWith(BOM)).toBe(true);
        expect(Object.keys(JSON.parse(text.slice(1)).mcpServers).sort()).toEqual(['genie', 'keep']);
        const toml = await read(CODEX); expect(toml.startsWith(`${BOM}model`)).toBe(true); expect(toml).toContain(GENIE.url);
    });

    it('a link is not written through, and the rest is written', async () => {
        const target = await linkFolder(CODEX, 'model = "outside"\n');
        const got = await run();
        expect(got.codex).toMatchObject({ ok: false }); expect(await readFile(target, 'utf8')).toBe('model = "outside"\n');
        for (const other of ['claude', 'cursor', 'hooks'] as const) { expect(got[other]!.ok, other).toBe(true); expect(await read(files[other])).toContain(GENIE.url); }
    });

    it('a workspace whose own folder is a link is written like any other', async () => {
        const real = ws; ws = join(dir, 'linked'); await symlink(real, ws, process.platform === 'win32' ? 'junction' : 'dir');
        const got = await run();
        expect(Object.values(got).every((r) => r.ok), JSON.stringify(got)).toBe(true);
        expect(await readFile(join(real, CLAUDE), 'utf8')).toContain(GENIE.url);
    });

    it('a .gitignore that cannot be written is named, and the four are written', async () => {
        await mkdir(join(ws, '.gitignore'));
        const got = await run();
        expect(got.gitignore).toMatchObject({ label: '.gitignore', ok: false });
        for (const id of ['claude', 'cursor', 'codex', 'hooks'] as const) expect(got[id]!.ok, id).toBe(true);
    });
});

/** A sentence that asks for a step on a file: it begins with the step, or says the person must take it. */
const ASKS = /(?:^|[.!?:;,] )(?:please |then |or |and )*(?:edit|open|change|fix|repair|remove|delete|rename|correct|check|restore|move|add|put|replace)\b(?:[^.!?]|[.](?=\S))*?(?:\bfiles?\b|[.]json\b|[.]toml\b|\bentry\b|\bentries\b|\bconfig\b)|\b(?:must|please|by hand|you (?:can|need to|have to))\b(?:[^.!?]|[.](?=\S))*?(?:[.]json\b|[.]toml\b|(?:tynn|genie|mcp|server) entry\b)/i;
/** What an agent reads (its tools), and the compliance pages: no step for the person about an agent's MCP files. */
const NOT_FOR_THE_PERSON = /^(?:main[/]mcp-tools|core[/]mcp-tool-summaries|core[/]compliance[/])/;
const textsOf = (code: string): string[] => [...code.replace(/[/][*][^]*?[*][/]|^ *[/][/].*$/gm, '').matchAll(/'([^'\n]*)'|`([^`]*)`|"([^"\n]*)"|>([^<>{}]+)</g)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim());

describe('no words ask a person to edit an MCP file', () => {
    it('in what Genie says when an agent’s Tynn cannot be prepared', async () => {
        const words = await readFile('src/main/mcp-preparation-error.ts', 'utf8');
        expect(words).toMatch(/Tynn could not be reached/);
        expect(words).not.toMatch(/\.mcp\.json|config\.toml|conflicting custom tynn entry/);
    });

    it('in any other text of Genie’s about its agents’ servers and their files', async () => {
        const files = (await readdir('src', { recursive: true })).map((f) => f.split(sep).join('/')).filter((f) => /[.]tsx?$/.test(f) && !NOT_FOR_THE_PERSON.test(f));
        const found: string[] = [];
        let read = 0;
        for (const file of files) {
            const texts = textsOf(await readFile(join('src', file), 'utf8')).filter((t) => t.length > 25 && t.length < 900 && /mcp|codex|cursor|claude code|tynn|toml|genie entry/i.test(t));
            read += texts.length;
            found.push(...texts.filter((t) => ASKS.test(t)).map((t) => `${file}: ${t}`));
        }
        expect(read).toBeGreaterThan(200);
        expect(found).toEqual([]);
    }, 60_000);

    it('CONTROL: such words are seen, and what Genie did itself is none', () => {
        for (const text of ['Remove the tynn entry from .mcp.json, then restart.', 'Codex did not start. Fix .codex/config.toml, then start it again.', 'Your .mcp.json is not valid. Please edit the file.', 'It has another one. You need to rename the tynn entry.'])
            expect(ASKS.test(text), text).toBe(true);
        for (const text of ['It has a genie entry that Genie did not write, so Genie left it as it is.', 'Codex did not start: the keep server in .codex/config.toml has no address and no command.'])
            expect(ASKS.test(text), text).toBe(false);
    });
});
