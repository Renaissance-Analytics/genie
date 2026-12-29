import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentFilesHealth, FILES_HOLD_WORDS } from '../src/core/agent-files-health.js';
import { OFFICIAL_PLUGINS } from '../src/core/official-plugins.js';
import { parseManifest } from '../src/core/plugins.js';
import { nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent } from '../src/main/agent-create-host.js';
import { writeAgentGitignore } from '../src/main/agent-gitignore.js';
import { filesTrust, type FilesTrust } from '../src/main/agent-files-trust.js';
import { featureWorkspaceFiles } from '../src/main/feature-workspace-files.js';
import { FilesHost } from '../src/main/files-host.js';
import { fileMover } from '../src/main/flow-file-move.js';
import { syncWorkspaceFiles } from '../src/main/host-workspace-files.js';
import { nodeIsDirectory } from '../src/main/missing-workspaces.js';
import { runOfficialTool } from '../src/main/official-tools.js';
import { writePersonsJson } from '../src/main/persons-json.js';
import { removeEarlierStopHook, writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';
import { nodeWorkspaceFs } from '../src/main/workspace-fs.js';
import { moveFolder } from './helpers/move-folder.js';

/**
 * A WORKSPACE WHOSE FOLDER IS GONE KEEPS "LOCATE FOLDER" (Tynn #1490). Genie's start wrote the agent files and the config into
 * every workspace, and the writers made a folder that was not there. So a nearly empty folder stood where the workspace had
 * been, and nothing said any more that it was gone. Here the real gate, the real pass and the real writers, on a real disk.
 */
const FLAGS = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const ENDPOINT = { url: 'http://127.0.0.1:1/mcp', token: 'made-up' };
const soon = (check: () => void) => vi.waitFor(check, { timeout: 4_000, interval: 10 });
const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

let dir: string, gate: FilesTrust | null = null, stop: (() => void) | null = null;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1490-')); vi.spyOn(console, 'error').mockImplementation(() => {}); });
/** The writes under way. On Windows a file's rights are set by a program of its own: its folder is moved or removed once none runs. */
const going = new Set<Promise<unknown>>();
const counted = <T>(write: Promise<T>): Promise<T> => { going.add(write); const over = () => { going.delete(write); }; write.then(over, over); return write; };
const quiet = async () => { while (going.size > 0) { await Promise.allSettled(going); await sleep(0); } };
afterEach(async () => { stop?.(); await quiet(); gate?.close(); stop = null; gate = null; vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

/** What genie-host has around the pass: its writers behind its gate, for these workspaces. `between`: after the gate's yes, before the first write. */
function host(start: { id: string; path: string; asleep?: boolean }[], over: { folderThere?: (path: string) => Promise<boolean>; between?: (part: string, path: string) => void } = {}) {
    let workspaces = start;
    const registry = new Set<() => void>(), serving = new Set<() => void>(), tynn = new Set<() => void>();
    const health = new AgentFilesHealth(), wrote: string[] = [];
    const made = filesTrust({ workspaces: () => workspaces, trust: { mayWriteInto: async () => true, onVerdict: () => () => {} }, hosting: true, health, settleMs: 5,
        folderThere: over.folderThere ?? nodeIsDirectory, againMs: 20 });
    gate = made;
    const may = async (path: string, part: 'docs' | 'config') => { const yes = await made.may(path, part); if (yes) { wrote.push(`${part} ${path}`); over.between?.(part, path); } return yes; };
    const docs = featureWorkspaceFiles({ mayWriteInto: (path) => may(path, 'docs'), settings: { snapshot: () => ({}) } as never, health, tools: () => [], tracking: () => 'files' });
    const config = (path: string) => counted(writeConfig(path));
    const writeConfig = async (path: string) => {
        if (!await may(path, 'config')) return [];
        const results = await writeWorkspaceConfig({ workspacePath: path, flags: FLAGS, endpoint: ENDPOINT });
        if (results.some((r) => !r.ok)) await may(path, 'config');
        health.config(path, results);
        return results;
    };
    return {
        health, wrote,
        begin: () => { stop = syncWorkspaceFiles({ workspaces: () => workspaces, everyWorkspace: () => workspaces, removeEarlierHook: removeEarlierStopHook, tynnSignedIn: () => true, tynnProject: () => 'p1', log: () => {},
            onWorkspacesChanged: (l) => { registry.add(l); return () => { registry.delete(l); }; }, onTynnChanged: (l) => { tynn.add(l); return () => { tynn.delete(l); }; },
            onMcpServing: (l) => { serving.add(l); return () => { serving.delete(l); }; }, onMayWrite: (l) => made.onMayWrite(l),
            syncAgentDocs: (path) => counted(docs.syncAgentDocs(path)), syncConfig: config }); },
        /** Everything else that starts a pass by itself. */
        again: () => { for (const l of [...serving, ...tynn, ...registry]) l(); },
        /** "Sync now". */
        syncNow: async (path: string) => { await counted(docs.syncAgentDocs(path, 'you')); await config(path); },
        locate: (id: string, path: string) => { workspaces = workspaces.map((w) => (w.id === id ? { ...w, path } : w)); for (const l of registry) l(); },
        held: (path: string) => health.holds(path),
    };
}
const complete = (path: string) => { for (const file of ['AGENTS.md', 'RULES.md', '.gitignore', '.mcp.json', '.agents/_genie/shared.md']) expect(existsSync(join(path, file)), file).toBe(true); };

describe('a workspace whose folder is not there', () => {
    it('nothing is made there, at the start or at any later pass, and its Settings say why; the others are written', async () => {
        const gone = join(dir, 'gone'), here = join(dir, 'here');
        mkdirSync(here);
        const h = host([{ id: 'gone', path: gone }, { id: 'here', path: here }]);
        h.begin();
        await soon(() => complete(here));
        h.again();
        await h.syncNow(gone);
        await soon(() => { expect(h.held(gone)).toBe('missing'); });
        await sleep(60);
        expect(existsSync(gone)).toBe(false);
        expect(readdirSync(dir)).toEqual(['here']);
        expect(FILES_HOLD_WORDS['missing' as keyof typeof FILES_HOLD_WORDS]).toContain('Locate folder');
        expect(h.held(here)).toBeNull();
    });

    it('its folder comes back: its files are written then, by themselves, each part once', async () => {
        const path = join(dir, 'away');
        const h = host([{ id: 'away', path }]);
        h.begin();
        await sleep(80);
        expect(existsSync(path)).toBe(false);
        mkdirSync(path);
        writeFileSync(join(path, 'project.json'), '{"name":"away"}\n');
        await soon(() => complete(path));
        await sleep(120);
        expect([...h.wrote].sort()).toEqual([`config ${path}`, `docs ${path}`]);
        expect(h.held(path)).toBeNull();
        expect(readFileSync(join(path, 'project.json'), 'utf8')).toBe('{"name":"away"}\n');
    });

    it('it is located somewhere else: the files are written there, and nothing where it was', async () => {
        const was = join(dir, 'was'), now = join(dir, 'now');
        mkdirSync(now);
        const h = host([{ id: 'moved', path: was }]);
        h.begin();
        await sleep(80);
        h.locate('moved', now);
        await soon(() => complete(now));
        await sleep(80);
        expect(existsSync(was)).toBe(false);
        expect([...h.wrote].sort()).toEqual([`config ${now}`, `docs ${now}`]);
    });

    it('it goes between the look and the write: no folder is made, and it is written when it is back', async () => {
        const path = join(dir, 'slips'), aside = join(dir, 'aside');
        mkdirSync(path);
        let slips = false;
        const h = host([{ id: 'slips', path }], { between: (part) => { if (slips && part === 'docs') { slips = false; renameSync(path, aside); } } });
        h.begin();
        await soon(() => complete(path));
        await sleep(60);
        await quiet();
        // One part after the other from here: nothing else has a file in it open while it goes.
        slips = true;
        await h.syncNow(path);
        expect(h.held(path)).toBe('missing');
        expect(h.health.heldParts(path).sort()).toEqual(['config', 'docs']);
        await sleep(80);
        expect(existsSync(path)).toBe(false);
        await moveFolder(aside, path);
        await soon(() => complete(path));
        await soon(() => { expect(h.held(path)).toBeNull(); });
    });

    it('a folder that could not be looked at is not missing: Genie writes as before', async () => {
        const path = join(dir, 'slow');
        mkdirSync(path);
        const h = host([{ id: 'slow', path }], { folderThere: async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } });
        h.begin();
        await soon(() => complete(path));
        expect(h.held(path)).toBeNull();
    });

    it('a workspace reached through a link gets its files, and one whose link leads nowhere is missing until it does', async () => {
        const real = join(dir, 'real'), link = join(dir, 'link');
        mkdirSync(real);
        // A junction on Windows, which needs no right of its own; a link elsewhere.
        symlinkSync(real, link, 'junction');
        const h = host([{ id: 'linked', path: link }]);
        h.begin();
        await soon(() => complete(real));
        await soon(() => { expect(h.held(link)).toBeNull(); });
        expect(h.health.list().flatMap((r) => r.failed)).toEqual([]);
        const files = new FilesHost({ workspace: () => ({ id: 'linked', path: link }), agentsOf: () => [], eventsOf: () => [] });
        expect(await files.write('linked', 'one/two/three.txt', 'text', null)).toMatchObject({ ok: true });
        expect(readFileSync(join(real, 'one', 'two', 'three.txt'), 'utf8')).toBe('text');

        await quiet();
        await moveFolder(real, join(dir, 'aside'));
        await h.syncNow(link);
        expect(h.held(link)).toBe('missing');
        expect(existsSync(real)).toBe(false);
        await moveFolder(join(dir, 'aside'), real);
        await soon(() => { expect(h.held(link)).toBeNull(); });
        complete(real);
    });

    it('a hibernated workspace’s folder is not looked at', async () => {
        const looked: string[] = [], path = join(dir, 'asleep');
        const h = host([{ id: 'asleep', path, asleep: true }], { folderThere: async (p) => { looked.push(p); return false; } });
        await h.syncNow(path);
        await sleep(60);
        expect(looked).toEqual([]);
        expect(h.held(path)).not.toBe('missing');
    });
});

describe('no writer makes the workspace’s own folder, whatever was looked at before', () => {
    const caller = (workspacePath: string) => ({ agentId: 'a1', agentName: 'Ada', workspaceId: 'w', workspacePath });
    const parsed = parseManifest(OFFICIAL_PLUGINS.find((p) => (p.manifest as { id: string }).id === 'ai.genie.artboard')!.manifest);
    if (!parsed.ok) throw new Error(parsed.reason);
    const board = parsed.manifest;
    const writers: [string, (gone: string) => Promise<unknown>][] = [
        ['the agent files', (gone) => featureWorkspaceFiles({ mayWriteInto: async () => true, settings: { snapshot: () => ({}) } as never, health: new AgentFilesHealth(), tools: () => [], tracking: () => 'files' }).syncAgentDocs(gone)],
        ['the config', (gone) => writeWorkspaceConfig({ workspacePath: gone, flags: FLAGS, endpoint: ENDPOINT })],
        ['.gitignore', (gone) => writeAgentGitignore({ workspacePath: gone })],
        ['project.json', (gone) => writePersonsJson(gone, join(gone, 'project.json'), { name: 'x' }, null)],
        ['a save in Files', (gone) => new FilesHost({ workspace: () => ({ id: 'w', path: gone }), agentsOf: () => [], eventsOf: () => [] }).write('w', 'notes/a.txt', 'text', null)],
        ['a new file in Files', (gone) => new FilesHost({ workspace: () => ({ id: 'w', path: gone }), agentsOf: () => [], eventsOf: () => [] }).create('w', 'notes/a.txt', 'file')],
        ['a new folder in Files', (gone) => new FilesHost({ workspace: () => ({ id: 'w', path: gone }), agentsOf: () => [], eventsOf: () => [] }).create('w', 'notes', 'folder')],
        ['an editor’s bytes', (gone) => new FilesHost({ workspace: () => ({ id: 'w', path: gone }), agentsOf: () => [], eventsOf: () => [] }).writeBytes('w', 'a.xlsx', 'AAAA', null)],
        ['a flow that moves a file', (gone) => fileMover({ workspacePath: () => gone, expectArrival: () => {} })('w', 'in/a.txt', 'done')],
        ['a post on the ArtBoard', (gone) => runOfficialTool({ pluginId: 'ai.genie.artboard', tool: 'post', args: { title: 'A', kind: 'html', html: '<p>A</p>' }, caller: caller(gone), manifest: board })],
    ];
    for (const [name, write] of writers) {
        it(`${name}: not when it is gone`, async () => {
            const gone = join(dir, 'gone');
            await write(gone).catch(() => undefined);
            expect(existsSync(gone)).toBe(false);
        });
    }

    it('a new agent: refused, nothing is made and nobody is registered', async () => {
        const gone = join(dir, 'gone'), register = vi.fn(async () => ({ id: 'a1', name: 'ada' }));
        const made = await createAgent({ ...nodeAgentConfigFs(), workspace: () => ({ id: 'w', path: gone }), agentsOf: () => [], exists: async (p) => existsSync(p), mkdirp: async (d) => { mkdirSync(d, { recursive: true }); }, register }, 'w', { name: 'ada', purpose: 'reviews', provider: 'claude' });
        expect([made.ok, existsSync(gone), register.mock.calls.length]).toEqual([false, false, 0]);
    });

    it('CONTROL: the folders inside it are still made', async () => {
        const path = join(dir, 'there');
        mkdirSync(path);
        const files = new FilesHost({ workspace: () => ({ id: 'w', path }), agentsOf: () => [], eventsOf: () => [] });
        expect(await files.write('w', 'one/two/three.txt', 'text', null)).toMatchObject({ ok: true });
        expect(await files.create('w', 'four/five', 'folder')).toMatchObject({ ok: true });
        expect(await files.rename('w', 'one/two/three.txt', 'six/seven.txt')).toMatchObject({ ok: true });
        expect(readFileSync(join(path, 'six', 'seven.txt'), 'utf8')).toBe('text');
        expect(await runOfficialTool({ pluginId: 'ai.genie.artboard', tool: 'post', args: { title: 'A', kind: 'html', html: '<p>A</p>' }, caller: caller(path), manifest: board })).toMatchObject({ ok: true });
        expect(readdirSync(join(path, '.artboard')).length).toBeGreaterThan(0);
    });

    it('CONTROL: a workspace made on purpose still gets its folder', async () => {
        const path = join(dir, 'new', 'workspace');
        await nodeWorkspaceFs().mkdir(path);
        expect(existsSync(path)).toBe(true);
    });
});

it('genie-host gives the gate the same look the Dashboard’s “not found” is made from', () => {
    const source = readFileSync('src/main/genie-host.ts', 'utf8');
    expect(source).toMatch(/filesTrust\(\{[^\n]*folderThere: nodeIsDirectory/);
    expect(source).toContain("if (results.some((r) => !r.ok)) await agentFilesTrust.may(workspacePath, 'config', source);");
});
