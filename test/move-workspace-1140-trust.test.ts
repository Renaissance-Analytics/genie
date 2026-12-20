import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { carryClaudeTrust, claudeConfigFiles, undoAll } from '../src/main/workspace-move-fixups.js';

/**
 * MOVE WORKSPACE: CLAUDE CODE'S FOLDER TRUST FOLLOWS THE MOVE (Tynn #1140, issue #827).
 *
 * Claude Code keeps what a person accepted for a folder (its trust question, its allowed tools, its MCP choices) in its
 * global config file, `.claude.json`, under `projects[<folder>]`: `~/.claude.json` for the default config folder, or
 * `<CLAUDE_CONFIG_DIR>/.claude.json` for an account's own. Claude Code has no command that writes a project's entry, so
 * Genie writes that one key itself, and only that key:
 *  - only when none of the workspace's Claude processes runs (the move has drained them): `idle`;
 *  - re-read right before the write, and written as a temp file renamed over the original (atomic); a file that changed
 *    between the read and the rename is read again, so a running Claude elsewhere never loses what it wrote;
 *  - every other key (the account, its settings) is left exactly as it was; credentials are never read for anything;
 *  - a file Genie cannot read as JSON is left alone, and said;
 *  - the undo removes only the keys it added.
 *
 * Fixtures name no person; the "account" values are placeholders.
 */

const roots: string[] = [];
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }); });

async function home() {
    const root = await mkdtemp(join(tmpdir(), 'genie-move-1140-trust-'));
    roots.push(root);
    return root;
}
const CONFIG = {
    numStartups: 12,
    oauthAccount: { accountUuid: '00000000-0000-0000-0000-000000000000', emailAddress: 'someone@example.invalid' },
    projects: {
        '/srv/work/orbit': { hasTrustDialogAccepted: true, allowedTools: ['Bash(npm test)'], mcpServers: {} },
        '/srv/work/orbit/repos/app': { hasTrustDialogAccepted: true },
        '/srv/work/ledger': { hasTrustDialogAccepted: true },
    },
};

describe('carrying the folder trust', () => {
    it('the workspace’s entries are carried to the new path; every other key is exactly as it was', async () => {
        const dir = await home();
        const file = join(dir, '.claude.json');
        await writeFile(file, JSON.stringify(CONFIG, null, 2));
        const result = await carryClaudeTrust({ files: [file], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        const after = JSON.parse(await readFile(file, 'utf8')) as typeof CONFIG & { projects: Record<string, unknown> };
        expect(after.projects['/mnt/big/orbit']).toEqual(CONFIG.projects['/srv/work/orbit']);
        expect(after.projects['/mnt/big/orbit/repos/app']).toEqual(CONFIG.projects['/srv/work/orbit/repos/app']);
        const { projects: _p, ...rest } = after;
        const { projects: _q, ...restBefore } = CONFIG;
        expect(rest).toEqual(restBefore);
        for (const [k, v] of Object.entries(CONFIG.projects)) expect(after.projects[k]).toEqual(v);
        expect(Object.keys(after.projects)).toHaveLength(5);
        expect(result.changed).toEqual([file]);
        expect(result.notes.join(' ')).toMatch(/folder trust/i);
        // Atomic: nothing left beside it.
        expect((await readdir(dir)).sort()).toEqual(['.claude.json']);
    });

    it.skipIf(process.platform === 'win32')('the file keeps its permissions (it is private to its owner)', async () => {
        const dir = await home();
        const file = join(dir, '.claude.json');
        await writeFile(file, JSON.stringify(CONFIG, null, 2));
        await chmod(file, 0o600);
        await carryClaudeTrust({ files: [file], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        expect((await stat(file)).mode & 0o777).toBe(0o600);
    });

    it('a write by someone else between the read and the rename is kept: the file is read again first', async () => {
        const dir = await home();
        const file = join(dir, '.claude.json');
        await writeFile(file, JSON.stringify(CONFIG, null, 2));
        let writes = 0;
        await carryClaudeTrust({
            files: [file], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true,
            beforeWrite: async () => {
                if (writes++ > 0) return;
                // A Claude session elsewhere saves its own state just then.
                const now = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
                await writeFile(file, JSON.stringify({ ...now, numStartups: 13, projects: { ...(now.projects as object), '/srv/work/ledger': { hasTrustDialogAccepted: true, lastCost: 1 } } }, null, 2));
            },
        });
        const after = JSON.parse(await readFile(file, 'utf8')) as { numStartups: number; projects: Record<string, unknown> };
        expect(after.numStartups).toBe(13);
        expect(after.projects['/srv/work/ledger']).toEqual({ hasTrustDialogAccepted: true, lastCost: 1 });
        expect(after.projects['/mnt/big/orbit']).toEqual(CONFIG.projects['/srv/work/orbit']);
        expect(writes).toBeGreaterThanOrEqual(2);
    });

    it('the undo removes only the keys it added, and keeps what was written since', async () => {
        const dir = await home();
        const file = join(dir, '.claude.json');
        await writeFile(file, JSON.stringify(CONFIG, null, 2));
        const result = await carryClaudeTrust({ files: [file], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        const now = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
        await writeFile(file, JSON.stringify({ ...now, numStartups: 14 }, null, 2));
        expect(await undoAll(result.undo)).toEqual([]);
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...CONFIG, numStartups: 14 });
    });

    it('an entry already at the new path is not overwritten', async () => {
        const dir = await home();
        const file = join(dir, '.claude.json');
        const config = { ...CONFIG, projects: { ...CONFIG.projects, '/mnt/big/orbit': { hasTrustDialogAccepted: false } } };
        await writeFile(file, JSON.stringify(config, null, 2));
        await carryClaudeTrust({ files: [file], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        const after = JSON.parse(await readFile(file, 'utf8')) as { projects: Record<string, unknown> };
        expect(after.projects['/mnt/big/orbit']).toEqual({ hasTrustDialogAccepted: false });
    });

    it('a file that is not JSON, or not there, is left alone; a running Claude in the workspace means nothing is written', async () => {
        const dir = await home();
        const bad = join(dir, 'bad.json');
        await writeFile(bad, '{ not json');
        const missing = join(dir, 'missing.json');
        const result = await carryClaudeTrust({ files: [bad, missing], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        expect(await readFile(bad, 'utf8')).toBe('{ not json');
        expect(result.changed).toEqual([]);
        expect(result.notes.join(' ')).toMatch(/bad\.json/);

        const good = join(dir, '.claude.json');
        await writeFile(good, JSON.stringify(CONFIG, null, 2));
        const busy = await carryClaudeTrust({ files: [good], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => false });
        expect(JSON.parse(await readFile(good, 'utf8'))).toEqual(CONFIG);
        expect(busy.changed).toEqual([]);
        expect(busy.notes.join(' ')).toMatch(/running/);
    });
});

describe('which files hold it', () => {
    it('the default config folder’s is ~/.claude.json; an account’s own folder holds its own .claude.json', async () => {
        const h = join('/', 'home', 'w');
        expect(claudeConfigFiles({ home: h, legacyHome: join(h, '.claude'), accountDirs: [join(h, '.genie', 'accounts', 'claude', 'a1')] })).toEqual([
            join(h, '.claude.json'),
            join(h, '.genie', 'accounts', 'claude', 'a1', '.claude.json'),
        ]);
        expect(claudeConfigFiles({ home: h, legacyHome: join('/', 'cfg', 'claude'), accountDirs: [join('/', 'cfg', 'claude')] })).toEqual([join('/', 'cfg', 'claude', '.claude.json')]);
    });

    it('a real folder: carried in each file that has the entry', async () => {
        const dir = await home();
        await mkdir(join(dir, 'acct'), { recursive: true });
        const a = join(dir, '.claude.json');
        const b = join(dir, 'acct', '.claude.json');
        await writeFile(a, JSON.stringify(CONFIG, null, 2));
        await writeFile(b, JSON.stringify({ projects: { '/srv/work/other': {} } }, null, 2));
        const result = await carryClaudeTrust({ files: [a, b], from: '/srv/work/orbit', to: '/mnt/big/orbit', caseInsensitive: false, idle: () => true });
        expect(result.changed).toEqual([a]);
        expect(JSON.parse(await readFile(b, 'utf8'))).toEqual({ projects: { '/srv/work/other': {} } });
    });
});
