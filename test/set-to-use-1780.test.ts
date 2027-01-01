import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FlowStore } from '../src/main/flow-store.js';
import { ProcessBook } from '../src/main/process-book.js';
import { namedUnder } from '../src/main/patch-replace.js';
import { setToUse, type SetToUsePorts } from '../src/main/set-to-use.js';

/**
 * WHAT IS SET TO USE A VERSION, WHETHER IT RUNS OR NOT (Tynn #1780, #1237). Every workspace is read from its own files, the sleeping ones
 * too, and what could not be read is said: nobody knows then, and no version goes.
 */
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-set-')); mkdirSync(join(root, 'shop')); mkdirSync(join(root, 'home')); });
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const put = (path: string, what: unknown): void => { const at = join(root, path); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, typeof what === 'string' ? what : JSON.stringify(what)); };
const shop = () => ({ id: 'ws1', name: 'shop', path: join(root, 'shop') });
const look = (over: Partial<SetToUsePorts> = {}) => setToUse({ workspaces: () => [shop()], processes: () => [], flows: () => [], files: () => [], ...over });
const php = (name: string, version?: string) => ({ repo: '', runMode: 'host', kind: 'http', enabled: true, name, genName: `${name}.gen`, hostServe: { mode: 'php', root: 'public', ...(version ? { version } : {}) } });
const NODE = '/t/node-versions/26.14.0';

describe('the sites of every workspace', () => {
    it('the PHP each is set to, from the workspace’s own file; also of one Genie cannot serve as it is', async () => {
        put('shop/project.json', { sites: { a: php('shop', '=8.4.28'), b: php('blog'), c: { ...php('old', '=8.4.27'), runMode: 'explicit' } } });
        expect(await look()).toMatchObject({ sites: [{ host: 'shop.gen', pin: '=8.4.28', workspace: 'shop' }, { host: 'old.gen', pin: '=8.4.27', workspace: 'shop' }], unread: [] });
    });

    it('the command of a stopped dev server that names the folder', async () => {
        put('shop/project.json', { sites: { a: { repo: '', enabled: false, name: 'web', genName: 'web.gen', command: [`${NODE}/bin/node`, 'server.js', '--port=3000'] } } });
        expect(namedUnder(NODE, (await look()).commands, 'linux')).toEqual(['web.gen in shop']);
    });

    it('a workspace with no project.json has no sites; one that cannot be read, or whose folder is away, is said', async () => {
        expect(await look()).toEqual({ sites: [], commands: [], unread: [] });
        put('shop/project.json', '{ "sites": ');
        expect((await look()).unread).toEqual(['project.json in shop']);
        mkdirSync(join(root, 'docs', 'project.json'), { recursive: true });
        expect((await look({ workspaces: () => [{ id: 'ws2', name: 'docs', path: join(root, 'docs') }] })).unread).toEqual(['project.json in docs']);
        expect((await look({ workspaces: () => [{ id: 'ws3', name: 'away', path: join(root, 'away') }] })).unread).toEqual(['the folder of away']);
    });
});

describe('the processes, the flows and the MCP settings', () => {
    it('each that names the folder, with its workspace', async () => {
        const all = await look({
            processes: () => [{ name: 'nightly', workspaceId: 'ws1', command: `${NODE}/bin/node report.js` }, { name: 'queue', workspaceId: 'gone', command: 'node work.js' }],
            flows: () => [{ name: 'Deploy', workspaceId: 'ws1', document: { graph: { nodes: [{ config: { command: `${NODE}/bin/npm run deploy` } }] } } }],
        });
        expect(namedUnder(NODE, all.commands, 'linux')).toEqual(['nightly in shop', 'the flow Deploy in shop']);
    });

    it('not read yet is said of both', async () => {
        expect((await look({ processes: () => null, flows: () => null })).unread).toEqual(['the background processes', 'the flows']);
    });

    it.each(['.mcp.json', '.cursor/mcp.json', '.codex/config.toml', '.claude/settings.json', '.claude/settings.local.json'])('a server or a hook in %s of a workspace', async (file) => {
        put(`shop/${file}`, file.endsWith('.toml') ? `[mcp_servers.prices]\ncommand = "${NODE}/bin/node"\n` : { mcpServers: { prices: { command: `${NODE}/bin/node` } } });
        expect(namedUnder(NODE, (await look()).commands, 'linux')).toEqual([`${file} in shop`]);
    });

    it('a server whose PATH ends its word with the folder', async () => {
        put('shop/.mcp.json', { mcpServers: { prices: { command: 'node', env: { PATH: `${NODE};C:/Windows` } } } });
        expect(namedUnder(NODE, (await look()).commands, 'linux')).toEqual(['.mcp.json in shop']);
    });

    it('a path of Windows as JSON writes it', async () => {
        put('shop/.mcp.json', { mcpServers: { prices: { command: 'C:\\t\\node-versions\\26.14.0\\node.exe' } } });
        expect(namedUnder('C:\\t\\node-versions\\26.14.0', (await look()).commands, 'win32')).toEqual(['.mcp.json in shop']);
    });

    it('of the person’s own settings only the servers and the hooks are read, not what else is kept there', async () => {
        const file = join(root, 'home', '.claude.json'), named = async () => namedUnder(NODE, (await look({ files: () => [file] })).commands, 'linux');
        put('home/.claude.json', { projects: { '/w': { history: [`${NODE}/bin/node x`], mcpServers: {} } } });
        expect(await named()).toEqual([]);
        put('home/.claude.json', { projects: { '/w': { mcpServers: { prices: { command: `${NODE}/bin/node` } } } } });
        expect(await named()).toEqual([file]);
        put('home/.claude.json', 'no json');
        expect((await look({ files: () => [file] })).unread).toEqual([file]);
        expect((await look({ files: () => [join(root, 'home', 'none.json')] })).unread).toEqual([]);
    });

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('one Genie may not read is said', async () => {
        put('shop/.mcp.json', {}); chmodSync(join(root, 'shop', '.mcp.json'), 0o000);
        expect((await look()).unread).toEqual(['.mcp.json in shop']);
    });
});

describe('what the host keeps is all given, hidden or not', () => {
    const kept = { changedAt: 1, cwd: '/w', restart: 'never', command: 'node x.js' };
    it('a scheduled task, a stopped process and those of a sleeping workspace', async () => {
        put('data/runtime/processes.json', { processes: [
            { ...kept, id: 'a', workspaceId: 'ws1', name: 'nightly', wanted: true, schedule: { cron: '0 3 * * *', kind: 'command' } },
            { ...kept, id: 'b', workspaceId: 'ws1', name: 'queue', wanted: false }, { ...kept, id: 'c', workspaceId: 'asleep', name: 'worker', wanted: true }] });
        const book = await ProcessBook.open(join(root, 'data'), { supervisor: { list: () => [] } as never, envFor: () => ({}), asleep: (id) => id === 'asleep' });
        expect(book.kept().map((p) => p.name)).toEqual(['nightly', 'queue']);
        expect(book.everyOne().map((p) => p.name)).toEqual(['nightly', 'queue', 'worker']);
    });

    it('a flow of a sleeping workspace', async () => {
        const flow = (id: string, workspaceId: string) => ({ id, workspaceId, name: id, document: {}, armed: false, createdBy: { kind: 'user' }, createdAt: '', updatedAt: '', refusals: [], runs: [] });
        put('data/runtime/flows.json', { flows: [flow('a', 'ws1'), flow('b', 'asleep')] });
        const store = await FlowStore.open(join(root, 'data')); store.setHiddenWorkspaces(() => ['asleep']);
        expect(store.list().map((f) => f.name)).toEqual(['a']);
        expect(store.everyOne().map((f) => f.name)).toEqual(['a', 'b']);
    });
});
