import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { type FileHandle, chmod, lstat, mkdir, mkdtemp, open, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOwnerOnlyFile } from '../src/main/private-credentials.js';
import { writeTextPrivate } from '../src/main/store.js';
import { removeEarlierStopHook, writeWorkspaceConfig } from '../src/main/workspace-config-sync.js';

/**
 * WHAT GENIE WRITES INTO A WORKSPACE IS THE PERSON'S OWN: the files with its MCP entry are theirs only, and a Stop hook an earlier
 * Genie wrote is taken out wherever it still is.
 */
/** Every write of a text with the key in it, and whose the file is then. */
const writes = vi.hoisted(() => ({ watched: false, seen: [] as Array<{ path: string; own: boolean }> }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const watchedWrite = async (...args: Parameters<typeof real.writeFile>): Promise<void> => {
        if (writes.watched && typeof args[0] === 'string' && String(args[1]).includes(TOKEN)) {
            const { isOwnerOnlyFile: own } = await import('../src/main/private-credentials.js');
            writes.seen.push({ path: args[0], own: await own(args[0]) });
        }
        await real.writeFile(...args);
    };
    return { ...real, writeFile: watchedWrite };
});
const watching = async (run: () => Promise<unknown>): Promise<Array<{ path: string; own: boolean }>> => {
    writes.seen = []; writes.watched = true;
    try { await run(); } finally { writes.watched = false; }
    return writes.seen;
};
let ws: string;
beforeEach(async () => { ws = await mkdtemp(join(tmpdir(), 'genie-own-files-')); });
afterEach(async () => { await rm(ws, { recursive: true, force: true }); });
const put = async (file: string, text: string): Promise<string> => {
    const path = join(ws, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    if (process.platform !== 'win32') await chmod(path, 0o644);
    return path;
};
const TOKEN = 'tok-0123456789abcdef';
/** All of an open file, from its start, whatever was read before. */
const readAll = async (held: FileHandle): Promise<string> => { const bytes = Buffer.alloc(65_536); return bytes.toString('utf8', 0, (await held.read(bytes, 0, bytes.length, 0)).bytesRead); };
const endpoint = { url: 'http://127.0.0.1:4100/mcp', token: TOKEN };
const all = { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true };
const onlyHook = { ...all, mcp_sync_claude: false, mcp_sync_cursor: false, mcp_sync_codex: false };
const LOCAL = '.claude/settings.local.json';
const EARLIER = `curl -s -X POST -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -H "Mcp-Param-TerminalId: $GENIE_TERMINAL_ID" --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"imDone","arguments":{"terminalId":"$GENIE_TERMINAL_ID"}}}' http://127.0.0.1:4100/mcp > /dev/null`;
const earlier = { type: 'command', command: EARLIER };
const theirs = { type: 'command', command: 'say imDone' };

describe('the files Genie writes its MCP entry into', () => {
    it('are the person’s only, new or there before; the others stay as they are', async () => {
        await put('.mcp.json', '{"mcpServers":{"tynn":{"url":"https://tynn.ai/mcp"}}}');
        const beside = await put('notes.json', '{}');
        const local = await put(LOCAL, '{}');
        expect((await writeWorkspaceConfig({ workspacePath: ws, endpoint, flags: all })).filter((r) => !r.ok)).toEqual([]);
        for (const file of ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml']) {
            expect(await readFile(join(ws, file), 'utf8'), file).toContain(TOKEN);
            expect(await isOwnerOnlyFile(join(ws, file)), file).toBe(true);
        }
        expect(await readFile(local, 'utf8')).not.toContain(TOKEN);
        expect(await isOwnerOnlyFile(local)).toBe(false);
        expect(await isOwnerOnlyFile(beside)).toBe(false);
    }, 60_000);

    it('are not written again while nothing in them changes, and each is the person’s only after every sync', async () => {
        const files = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'].map((file) => join(ws, file));
        const sync = async (token = TOKEN) => { expect((await writeWorkspaceConfig({ workspacePath: ws, endpoint: { ...endpoint, token }, flags: all })).filter((r) => !r.ok)).toEqual([]); };
        await sync();
        const then = new Date(1_000_000_000_000);
        for (const file of files) await utimes(file, then, then);
        // As an editor leaves it that saves by a new file.
        const text = await readFile(files[0]!, 'utf8');
        await rm(files[0]!);
        await writeFile(files[0]!, text);
        await utimes(files[0]!, then, then);
        expect(await isOwnerOnlyFile(files[0]!)).toBe(false);
        await sync();
        for (const file of files) {
            expect((await stat(file)).mtimeMs, file).toBe(then.getTime());
            expect(await isOwnerOnlyFile(file), file).toBe(true);
        }
        await sync('tok-another-0123456789');
        for (const file of files) expect(await readFile(file, 'utf8'), 'CONTROL: a new key is written').toContain('tok-another-0123456789');
    }, 60_000);
});

// CI: WINDOWS ONLY. A folder whose files the person may change, and no more.
describe.runIf(process.platform === 'win32')('in a folder that gives the person no more than to change its files', () => {
    it('a file there is the person’s only after a sync', async () => {
        await promisify(execFile)('icacls', [ws, '/inheritance:r', '/grant', `${process.env['USERNAME']}:(OI)(CI)M`, '*S-1-5-32-545:(OI)(CI)RX']);
        const flags = { ...all, mcp_sync_hooks: false }, sync = async (token: string) => (await writeWorkspaceConfig({ workspacePath: ws, endpoint: { ...endpoint, token }, flags })).filter((r) => !r.ok);
        const path = join(ws, '.mcp.json');
        expect(await sync(TOKEN)).toEqual([]);
        expect(await isOwnerOnlyFile(path), 'CONTROL: a new one is').toBe(true);
        const text = await readFile(path, 'utf8');
        await rm(path);
        await writeFile(path, text);
        expect(await isOwnerOnlyFile(path), 'CONTROL: saved by an editor').toBe(false);
        expect(await sync(TOKEN)).toEqual([]);
        expect(await isOwnerOnlyFile(path), 'the same text').toBe(true);
    }, 60_000);
});

describe('a file with the key in it is the person’s only from its start', () => {
    const FILES = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'];
    const sync = () => writeWorkspaceConfig({ workspacePath: ws, endpoint, flags: all });
    const sayOf = async (label: RegExp) => (await sync()).filter((r) => label.test(r.label) || label.test(r.id)).map((r) => r.ok);

    it.each([['new files', false], ['files that are there', true]])('%s', async (_what, before) => {
        if (before) { await put('.mcp.json', '{"mcpServers":{}}'); await put('.cursor/mcp.json', '{}'); await put('.codex/config.toml', 'model = "m"\n'); }
        const seen = await watching(async () => { expect((await sync()).filter((r) => !r.ok)).toEqual([]); });
        expect(seen.length).toBe(3);
        expect(seen.filter((w) => !w.own).map((w) => w.path)).toEqual([]);
        for (const file of FILES) {
            expect(await readFile(join(ws, file), 'utf8'), file).toContain(TOKEN);
            expect(await isOwnerOnlyFile(join(ws, file)), file).toBe(true);
            expect((await readdir(dirname(join(ws, file)))).filter((name) => name.endsWith('.tmp')), 'nothing is left beside it').toEqual([]);
        }
    }, 60_000);

    it('a file that is there gives way to a new one of the person’s', async () => {
        const path = await put('.mcp.json', '{"mcpServers":{}}');
        const held = await open(path, 'r'), refused = async () => (await sync()).filter((r) => !r.ok).map((r) => [r.id, r.error]);
        try {
            // Windows puts no new file in the place of one that is open: it is written once that is closed, and until then the person reads why.
            const windows = process.platform === 'win32';
            expect(await refused()).toEqual(windows ? [['claude', 'It could not be written because another program is using it.']] : []);
            expect((await readFile(path, 'utf8')).includes(TOKEN), 'CONTROL').toBe(!windows);
            expect(await held.readFile('utf8')).not.toContain(TOKEN);
            // Tried again while it is still open: the same.
            expect((await refused()).length).toBe(windows ? 1 : 0);
            expect((await readAll(held))).not.toContain(TOKEN);
        } finally { await held.close(); }
        expect(await refused()).toEqual([]);
        expect(await readFile(path, 'utf8')).toContain(TOKEN);
        expect((await readdir(ws)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    }, 60_000);

    it('and so it does for every new key', async () => {
        await sync();
        const path = join(ws, '.mcp.json');
        await rm(path);
        await put('.mcp.json', '{"mcpServers":{}}');
        await sync();
        // The same text in between: the file stays.
        const text = await readFile(path, 'utf8');
        await rm(path);
        await writeFile(path, text);
        const held = await open(path, 'r');
        try {
            await sync();
            expect(await isOwnerOnlyFile(path)).toBe(true);
            await writeWorkspaceConfig({ workspacePath: ws, endpoint: { ...endpoint, token: 'tok-the-next-key' }, flags: all });
            expect(await readAll(held)).not.toContain('tok-the-next-key');
        } finally { await held.close(); }
        await writeWorkspaceConfig({ workspacePath: ws, endpoint: { ...endpoint, token: 'tok-the-next-key' }, flags: all });
        expect(await readFile(path, 'utf8'), 'CONTROL').toContain('tok-the-next-key');
    }, 60_000);

    it('the endpoint file and the host’s own key are written the same way', async () => {
        const file = join(ws, 'mcp-endpoint.json');
        for (const text of [`first ${TOKEN}`, `second ${TOKEN}`]) {
            expect((await watching(() => writeTextPrivate(file, text))).map((w) => w.own)).toEqual([true]);
            expect(await readFile(file, 'utf8')).toBe(text);
            expect(await isOwnerOnlyFile(file)).toBe(true);
        }
        expect(await readdir(ws)).toEqual(['mcp-endpoint.json']);
    }, 60_000);

    it('where no private file can be made, a secret of Genie’s own is not written; a workspace’s file is, on a drive without permissions', async () => {
        const create = () => Promise.reject(new Error('no permissions here')), said = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            await expect(writeTextPrivate(join(ws, 'own'), TOKEN, { create })).rejects.toThrow('no permissions here');
            const there = writeTextPrivate(join(ws, 'theirs'), TOKEN, { create, onAnyDrive: true });
            if (process.platform === 'win32') { await there; expect(await readFile(join(ws, 'theirs'), 'utf8')).toBe(TOKEN); expect(said).toHaveBeenCalledOnce(); }
            else await expect(there).rejects.toThrow('no permissions here');
            expect(await readdir(ws)).toEqual(process.platform === 'win32' ? ['theirs'] : []);
        } finally { said.mockRestore(); }
    });

    // What stands at such a path is treated as before.
    it.skipIf(process.platform === 'win32')('a link is refused, and what it leads to stays', async () => {
        const elsewhere = await put('elsewhere.json', '{"mcpServers":{}}');
        await symlink(elsewhere, join(ws, '.mcp.json'));
        expect(await sayOf(/claude/i)).toContain(false);
        expect(await readFile(elsewhere, 'utf8')).toBe('{"mcpServers":{}}');
        expect((await stat(elsewhere)).mode & 0o777).toBe(0o644);
    });

    it.skipIf(process.platform === 'win32')('a read-only file is refused in words and stays as it is', async () => {
        const path = await put('.mcp.json', '{"mcpServers":{}}');
        for (const mode of [0o400, 0o444]) {
            await chmod(path, mode);
            const refused = (await sync()).filter((r) => !r.ok);
            expect(refused.map((r) => r.label), 'which file').toEqual([expect.stringContaining('.mcp.json')]);
            expect(refused[0]!.error, 'and why').toMatch(/permission|allowed|read-only/i);
            expect(await readFile(path, 'utf8')).toBe('{"mcpServers":{}}');
            expect((await stat(path)).mode & 0o777).toBe(mode);
        }
    });

    it.skipIf(process.platform === 'win32')('one made read-only with the key of now in it stays read-only, and is the person’s only', async () => {
        const path = join(ws, '.mcp.json');
        await sync();
        await chmod(path, 0o444);
        expect((await sync()).filter((r) => !r.ok)).toEqual([]);
        expect((await stat(path)).mode & 0o777).toBe(0o400);
    });

    it.runIf(process.platform === 'win32')('a read-only file is refused and stays', async () => {
        const path = await put('.mcp.json', '{"mcpServers":{}}');
        await chmod(path, 0o444);
        try {
            expect(await sayOf(/claude/i)).toContain(false);
            expect(await readFile(path, 'utf8')).toBe('{"mcpServers":{}}');
        } finally { await chmod(path, 0o666); }
    }, 60_000);
});

describe('Genie is ended while it writes a file with the key in it', () => {
    const FILES = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'];
    const sync = async (flags = all) => { expect((await writeWorkspaceConfig({ workspacePath: ws, endpoint, flags })).filter((r) => !r.ok)).toEqual([]); };
    const git = (...args: string[]) => promisify(execFile)('git', args, { cwd: ws, encoding: 'utf8' }).then((r) => r.stdout);
    const isThere = (path: string) => lstat(path).then(() => true, () => false);

    it('git does not take what is left, by the names Genie really writes under', async () => {
        await git('init', '-q');
        const names = (await watching(() => sync())).map((w) => w.path);
        expect(names.length).toBe(3);
        for (const name of names) {
            expect(name, 'CONTROL: not under the file’s own name').toMatch(/\.tmp$/);
            await writeFile(name, `left ${TOKEN}`);
        }
        await put('theirs.json.tmp', '{}');
        await git('add', '-A');
        const taken = (await git('ls-files')).split('\n');
        expect(taken, 'CONTROL: another file of that ending is taken').toContain('theirs.json.tmp');
        expect(taken.filter((file) => file.includes('mcp.json') || file.includes('config.toml'))).toEqual([]);
    }, 60_000);

    it('the next sync removes it, also where the setting is off now, and nothing else', async () => {
        const left = await Promise.all(FILES.map((file) => put(`${file}.${randomUUID()}.tmp`, `left ${TOKEN}`)));
        const others = await Promise.all(['.mcp.json.tmp', '.mcp.json.4242.7.tmp', `.mcp.json.${randomUUID()}.tmp.bak`, `.mcp.json.${randomUUID()}`, `notes.json.${randomUUID()}.tmp`, `.cursor/.mcp.json.${randomUUID()}.tmp`].map((file) => put(file, 'theirs')));
        const folder = join(ws, `.mcp.json.${randomUUID()}.tmp`);
        await mkdir(folder);
        await sync({ ...all, mcp_sync_cursor: false });
        for (const path of left) expect(await isThere(path), path).toBe(false);
        for (const path of others) expect(await readFile(path, 'utf8'), path).toBe('theirs');
        expect(await isThere(folder)).toBe(true);
    }, 60_000);

    it('under the names Genie’s own writes have, too, and not one a process number gives', async () => {
        const names = (await watching(() => sync())).map((w) => w.path);
        expect(names.length).toBe(3);
        for (const name of names) await writeFile(name, `left ${TOKEN}`);
        const others = await Promise.all(['.mcp.json.483920.7.tmp', '.mcp.json.0483920.7.tmp.bak', 'notes.json.0483920.7.tmp'].map((file) => put(file, 'theirs')));
        await sync();
        for (const name of names) expect(await isThere(name), name).toBe(false);
        for (const path of others) expect(await readFile(path, 'utf8'), path).toBe('theirs');
    }, 60_000);

    it.skipIf(process.platform === 'win32')('never through a link: neither one of that name nor a folder that is one', async () => {
        const target = await put('target.json', 'theirs'), name = join(ws, `.mcp.json.${randomUUID()}.tmp`);
        await symlink(target, name);
        const beyond = await put(`elsewhere/mcp.json.${randomUUID()}.tmp`, 'theirs');
        await symlink(join(ws, 'elsewhere'), join(ws, '.cursor'));
        await sync({ ...all, mcp_sync_cursor: false });
        expect((await lstat(name)).isSymbolicLink()).toBe(true);
        for (const path of [target, beyond]) expect(await readFile(path, 'utf8')).toBe('theirs');
    });
});

describe('a Stop hook an earlier Genie wrote', () => {
    const read = async () => JSON.parse(await readFile(join(ws, LOCAL), 'utf8')) as unknown;

    it('is taken out, and what a person put there stays', async () => {
        await put(LOCAL, JSON.stringify({ env: { A: '1' }, hooks: { Stop: [{ matcher: 'x', hooks: [theirs, earlier] }, { matcher: '', hooks: [earlier] }], SessionStart: [{ hooks: [theirs] }] } }));
        expect(await removeEarlierStopHook(ws)).toBe(true);
        expect(await read()).toEqual({ env: { A: '1' }, hooks: { Stop: [{ matcher: 'x', hooks: [theirs] }], SessionStart: [{ hooks: [theirs] }] } });
        expect(await removeEarlierStopHook(ws)).toBe(false);
    });

    it('leaves no empty hooks behind', async () => {
        await put(LOCAL, JSON.stringify({ env: { A: '1' }, hooks: { Stop: [{ matcher: '', hooks: [earlier] }] } }));
        expect(await removeEarlierStopHook(ws)).toBe(true);
        expect(await read()).toEqual({ env: { A: '1' } });
    });

    it.each([
        ['today’s hook', null],
        ['a hook that only speaks of imDone', JSON.stringify({ hooks: { Stop: [{ hooks: [theirs] }] } })],
        ['a file that is not JSON', '{ "hooks": '],
        ['a file with no hooks', '{"env":{}}'],
    ])('%s: the file stays byte for byte', async (_what, text) => {
        if (text === null) await writeWorkspaceConfig({ workspacePath: ws, endpoint, flags: onlyHook });
        else await put(LOCAL, text);
        const before = await readFile(join(ws, LOCAL), 'utf8');
        expect(await removeEarlierStopHook(ws)).toBe(false);
        expect(await readFile(join(ws, LOCAL), 'utf8')).toBe(before);
    });

    it('one in a file that is not JSON is left and said', async () => {
        const text = `{ "hooks": ${JSON.stringify(EARLIER)}`;
        await put(LOCAL, text);
        await expect(removeEarlierStopHook(ws)).rejects.toThrow();
        expect(await readFile(join(ws, LOCAL), 'utf8')).toBe(text);
    });

    it('where there is none, nothing is made', async () => {
        expect(await removeEarlierStopHook(ws)).toBe(false);
        await expect(readFile(join(ws, LOCAL))).rejects.toThrow();
    });

    it.skipIf(process.platform === 'win32')('a link is not followed', async () => {
        const elsewhere = await put('elsewhere.json', JSON.stringify({ hooks: { Stop: [{ hooks: [earlier] }] } }));
        const before = await readFile(elsewhere, 'utf8');
        await mkdir(join(ws, '.claude'));
        await symlink(elsewhere, join(ws, LOCAL));
        await expect(removeEarlierStopHook(ws)).rejects.toThrow();
        expect(await readFile(elsewhere, 'utf8')).toBe(before);
    });
});
