import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MoveStatus } from '../src/core/workspace-move.js';
import type { TreeManifest } from '../src/main/workspace-move-copy.js';
import { ProcessBook } from '../src/main/process-book.js';
import { nodeMoveDisk, WorkspaceMoves, type MoveAgent, type WorkspaceMovePorts } from '../src/main/workspace-move-host.js';

/**
 * MOVE WORKSPACE, THE ORDER OF THINGS AND THE WAY BACK (Tynn #1133).
 *
 * genie-host runs the move; every port is injected here.
 * 1. Drain: the running agents are asked to reach a safe point (the host update's drain), then stopped; then the
 *    workspace's terminals, processes, sites and services stop (it hibernates, so nothing can start in it meanwhile).
 * 2. Copy everything, then verify the copy against what was copied.
 * 3. Fix the path-bound state (git, Claude Code's sessions, …).
 * 4. Switch the registry to the new folder, carry the host's own records (a kept process's folder), wake the workspace and
 *    start what ran, then start the agents on their conversations: the ones the drain cut mid-turn are told to carry on.
 * 5. Only then is the original moved to the trash. A failed trash is said; the move still stands.
 *
 * ANY failure before the switch takes hold rolls back: the copy is removed (without following a link), the fixes are
 * undone, the registry keeps the old folder, the workspace wakes and its agents start again where they were. An agent that
 * will not stop refuses the move before anything is copied.
 *
 * And on a real disk: a failure half way through the copy leaves the original byte for byte as it was, removes the
 * partial copy, and never touches what a link inside points at.
 *
 * Fixtures name no person.
 */

type Step = { ok: true } | { ok: false; reason: string };

function fake(over: { failCopy?: boolean; failVerify?: boolean; failFixups?: boolean; failSwitch?: boolean; failTrash?: boolean; refuseStop?: string; targetExists?: boolean; targetEmpty?: boolean; free?: number } = {}) {
    const events: string[] = [];
    let path = '/srv/work/orbit';
    let asleep = false;
    const agents: MoveAgent[] = [
        { id: 'a1', name: 'atlas', running: true, inTurn: true },
        { id: 'a2', name: 'orbit', running: true, inTurn: false },
        { id: 'a3', name: 'ledger', running: false, inTurn: false },
    ];
    const manifest = { files: 3, dirs: 1, links: 0, bytes: 30, skipped: [], gitMarkers: [], entries: new Map(), linkTargets: new Map() } as unknown as TreeManifest;
    const ports: WorkspaceMovePorts = {
        registry: {
            workspace: (id) => (id === 'orbit' ? { id, path, asleep } : null),
            list: () => [{ id: 'orbit', path }, { id: 'ledger', path: '/srv/work/ledger' }],
            setWorkspacePath: async (id, next) => { events.push(`setPath ${next}`); if (over.failSwitch) return false; path = next; return true; },
        },
        agents: {
            list: (workspaceId) => (workspaceId === 'orbit' ? agents.filter(() => true) : []),
            waitForSafe: async (ids) => { events.push(`drain ${ids.join(',')}`); return { interrupted: ['a1'] }; },
            stop: async (id): Promise<Step> => { events.push(`stop ${id}`); return over.refuseStop === id ? { ok: false, reason: 'a process of it is still running' } : { ok: true }; },
            start: async (id, resume): Promise<Step> => { events.push(`start ${id}${resume ? ' resume' : ''}`); return { ok: true }; },
        },
        runtime: {
            stop: async (id) => { events.push(`runtime.stop ${id}`); asleep = true; return { processes: ['proc_1'] }; },
            resume: async (id, held) => { events.push(`runtime.resume ${id} ${held.processes.join(',')} at ${path}`); asleep = false; return []; },
            rebase: async (id, from, to) => { events.push(`runtime.rebase ${id} ${from} -> ${to}`); },
        },
        disk: {
            size: async () => ({ bytes: 30, files: 3, truncated: false }),
            free: async () => over.free ?? 10_000_000_000,
            exists: async (p) => p === '/mnt/big' || (p === '/mnt/big/orbit' && over.targetExists === true),
            isEmptyDir: async () => over.targetEmpty !== false,
            copy: async (from, to, progress) => {
                events.push(`copy ${from} -> ${to}`);
                progress({ files: 1, bytes: 10 });
                if (over.failCopy) throw new Error('ENOSPC: no space left on device');
                return manifest;
            },
            verify: async () => { events.push('verify'); return over.failVerify ? { ok: false, reason: 'repos/app/a.txt differs' } : { ok: true }; },
            remove: async (p) => { events.push(`remove ${p}`); },
            trash: async (p) => { events.push(`trash ${p}`); if (over.failTrash) throw new Error('EBUSY'); return '/srv/work/.trash/genie-1-abcdef/item'; },
        },
        fixups: {
            apply: async ({ source, target }) => {
                events.push(`fixups ${source} -> ${target}`);
                if (over.failFixups) throw new Error('git worktree repair failed');
                return { notes: ['carried 2 Claude Code session folders'], undo: [{ what: 'git pointers', run: async () => { events.push('undo fixups'); } }] };
            },
        },
        caseInsensitive: false,
        log: () => {},
    };
    return { ports, events, path: () => path, asleep: () => asleep };
}

describe('the preview', () => {
    it('says the size, the free space, where it lands, and any problem, before anything is touched', async () => {
        const f = fake();
        const p = await new WorkspaceMoves(f.ports).preview('orbit', '/mnt/big');
        expect(p).toMatchObject({ ok: true, source: '/srv/work/orbit', target: '/mnt/big/orbit', sizeBytes: 30, files: 3, freeBytes: 10_000_000_000, problem: null });
        const full = await new WorkspaceMoves(fake({ targetExists: true, targetEmpty: false }).ports).preview('orbit', '/mnt/big');
        expect(full.ok && full.problem).toMatch(/already has files/);
        expect(f.events).toEqual([]);
        expect(await new WorkspaceMoves(f.ports).preview('nowhere', '/mnt/big')).toMatchObject({ ok: false });
    });
});

describe('however a move ends', () => {
    it.each([{}, { failCopy: true }, { failVerify: true }, { failFixups: true }, { failSwitch: true }, { failTrash: true }, { refuseStop: 'a2' }] as const)('%j: each agent it wanted to stop is let go of once, after the starts (Tynn #1542)', async (how) => {
        const f = fake(how), over: string[] = [];
        const ports: WorkspaceMovePorts = { ...f.ports, agents: { ...f.ports.agents, over: (id) => { over.push(id); f.events.push(`over ${id}`); } } };
        await new WorkspaceMoves(ports).run('orbit', '/mnt/big');
        expect(over).toEqual(['a1', 'a2']);
        expect(f.events.lastIndexOf('start a1 resume')).toBeLessThan(f.events.indexOf('over a1'));
    });

    it('also one that broke off with an error nobody expected', async () => {
        const f = fake(), over: string[] = [];
        const exists = (path: string): Promise<boolean> => { if (f.events.includes('stop a2')) throw new Error('gone'); return f.ports.disk.exists(path); };
        const ports: WorkspaceMovePorts = { ...f.ports, disk: { ...f.ports.disk, exists }, agents: { ...f.ports.agents, over: (id) => { over.push(id); } } };
        await expect(new WorkspaceMoves(ports).run('orbit', '/mnt/big')).rejects.toThrow('gone');
        expect(over).toEqual(['a1', 'a2']);
    });
});

describe('a move that works', () => {
    it('drains, stops, copies, verifies, fixes, switches, wakes, resumes, and only then trashes the original', async () => {
        const f = fake();
        const moves = new WorkspaceMoves(f.ports);
        const seen: MoveStatus['phase'][] = [];
        moves.onChange((s) => { if (seen.at(-1) !== s.phase) seen.push(s.phase); });
        const status = await moves.run('orbit', '/mnt/big');
        expect(f.events).toEqual([
            'drain a1,a2',
            'stop a1',
            'stop a2',
            'runtime.stop orbit',
            'copy /srv/work/orbit -> /mnt/big/orbit',
            'verify',
            'fixups /srv/work/orbit -> /mnt/big/orbit',
            'setPath /mnt/big/orbit',
            'runtime.rebase orbit /srv/work/orbit -> /mnt/big/orbit',
            'runtime.resume orbit proc_1 at /mnt/big/orbit',
            'start a1 resume',
            'start a2',
            'trash /srv/work/orbit',
        ]);
        expect(status).toMatchObject({ workspaceId: 'orbit', phase: 'done', source: '/srv/work/orbit', target: '/mnt/big/orbit', error: null, trashedTo: '/srv/work/.trash/genie-1-abcdef/item' });
        expect(status.notes.join(' ')).toMatch(/Claude Code/);
        expect(seen).toEqual(['draining', 'copying', 'verifying', 'fixing', 'switching', 'restarting', 'trashing', 'done']);
        expect(moves.status('orbit')).toMatchObject({ phase: 'done' });
        expect(f.path()).toBe('/mnt/big/orbit');
        expect(f.asleep()).toBe(false);
    });

    it('a trash that fails is said; the move still stands', async () => {
        const f = fake({ failTrash: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('done');
        expect(status.trashedTo).toBeNull();
        expect(status.notes.join(' ')).toMatch(/\/srv\/work\/orbit/);
        expect(f.path()).toBe('/mnt/big/orbit');
    });
});

describe('the way back: the workspace stays where it was', () => {
    const rollback = ['remove /mnt/big/orbit', 'runtime.resume orbit proc_1 at /srv/work/orbit', 'start a1 resume', 'start a2'];

    it('a copy that fails', async () => {
        const f = fake({ failCopy: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/ENOSPC/);
        expect(status.error).toMatch(/stay|stays|stayed/);
        expect(f.events.slice(f.events.indexOf('copy /srv/work/orbit -> /mnt/big/orbit') + 1)).toEqual(rollback);
        expect(f.path()).toBe('/srv/work/orbit');
        expect(f.events.some((e) => e.startsWith('trash'))).toBe(false);
    });

    it('a verify that fails', async () => {
        const f = fake({ failVerify: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/repos\/app\/a\.txt differs/);
        expect(f.events.slice(f.events.indexOf('verify') + 1)).toEqual(rollback);
    });

    it('a fix that fails', async () => {
        const f = fake({ failFixups: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/git worktree repair failed/);
        expect(f.events.slice(f.events.indexOf('fixups /srv/work/orbit -> /mnt/big/orbit') + 1)).toEqual(rollback);
    });

    it('a switch the registry refuses: the fixes are undone too', async () => {
        const f = fake({ failSwitch: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('failed');
        expect(f.events.slice(f.events.indexOf('setPath /mnt/big/orbit') + 1)).toEqual(['undo fixups', ...rollback]);
        expect(f.path()).toBe('/srv/work/orbit');
    });

    it('an agent that will not stop refuses the move before anything is copied; the ones stopped start again', async () => {
        const f = fake({ refuseStop: 'a2' });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/mnt/big');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/orbit did not stop/);
        expect(f.events).toEqual(['drain a1,a2', 'stop a1', 'stop a2', 'start a1 resume']);
    });
});

describe('one move at a time, and a refused plan touches nothing', () => {
    it('a second start while one runs is refused; a bad destination is refused before the drain', async () => {
        const f = fake();
        const moves = new WorkspaceMoves(f.ports);
        const first = moves.start('orbit', '/mnt/big');
        expect(await moves.start('orbit', '/mnt/big')).toMatchObject({ ok: false });
        expect(await first).toEqual({ ok: true });
        await moves.settled('orbit');
        const g = fake({ targetExists: true, targetEmpty: false });
        expect(await new WorkspaceMoves(g.ports).start('orbit', '/mnt/big')).toMatchObject({ ok: false, reason: expect.stringMatching(/already has files/) });
        expect(g.events).toEqual([]);
    });
});

// ------------------------------------------------------------------------------------------------ on a real disk
const roots: string[] = [];
afterEach(async () => { for (const r of roots.splice(0)) await rm(r, { recursive: true, force: true }); });

async function listing(dir: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (d: string) => {
        for (const e of await readdir(d, { withFileTypes: true })) {
            const full = join(d, e.name);
            const rel = relative(dir, full).split('\\').join('/');
            if (e.isSymbolicLink()) { out.push(`${rel} -> ${(await readlink(full)).replace(/^\\\\\?\\/, '')}`); continue; }
            if (e.isDirectory()) { out.push(`${rel}/`); await walk(full); continue; }
            out.push(`${rel} ${(await readFile(full)).toString('base64')}`);
        }
    };
    await walk(dir);
    return out.sort();
}

describe('a failure half way through a real copy', () => {
    it('leaves the original byte for byte, removes the partial copy, and never touches what a link points at', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1133-host-')));
        roots.push(root);
        const source = join(root, 'old', 'orbit');
        const outside = join(root, 'outside');
        await mkdir(join(outside, 'shared'), { recursive: true });
        await writeFile(join(outside, 'shared', 'keep.txt'), 'keep');
        for (let i = 0; i < 40; i++) {
            await mkdir(join(source, 'repos', `r${i % 4}`), { recursive: true });
            await writeFile(join(source, 'repos', `r${i % 4}`, `f${i}.txt`), `file ${i}\n`.repeat(i + 1));
        }
        await writeFile(join(source, '.env'), 'SECRET=1\n');
        await mkdir(join(source, 'node_modules'), { recursive: true });
        await symlink(join(outside, 'shared'), join(source, 'node_modules', 'shared'), 'junction');
        await mkdir(join(root, 'new'), { recursive: true });
        const before = await listing(source);
        const outsideBefore = await listing(outside);

        let n = 0;
        // Tynn #1140: a same-disk move renames, so this copy-path case says the destination is on another disk.
        const disk = { ...nodeMoveDisk({ beforeFile: () => { if (++n === 20) throw new Error('the disk went away (simulated)'); } }), sameVolume: async () => false };
        const f = fake();
        let path = source;
        const ports: WorkspaceMovePorts = {
            ...f.ports,
            registry: { workspace: (id) => (id === 'orbit' ? { id, path, asleep: false } : null), list: () => [{ id: 'orbit', path }], setWorkspacePath: async (_id, next) => { path = next; return true; } },
            disk,
            caseInsensitive: process.platform === 'win32',
        };
        const status = await new WorkspaceMoves(ports).run('orbit', join(root, 'new'));
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/simulated/);
        expect(path).toBe(source);
        await expect(lstat(join(root, 'new', 'orbit'))).rejects.toThrow();
        expect(await listing(source)).toEqual(before);
        expect(await listing(outside)).toEqual(outsideBefore);
    });

    it('and a real move that works: the copy is verified, the original goes to a trash beside it, not deleted', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1133-host-')));
        roots.push(root);
        const source = join(root, 'old', 'orbit');
        await mkdir(join(source, 'sandbox'), { recursive: true });
        await writeFile(join(source, 'sandbox', 'a.txt'), 'a');
        await writeFile(join(source, '.env'), 'SECRET=1\n');
        await mkdir(join(root, 'new'), { recursive: true });
        const before = await listing(source);
        const f = fake();
        let path = source;
        const ports: WorkspaceMovePorts = {
            ...f.ports,
            registry: { workspace: (id) => (id === 'orbit' ? { id, path, asleep: false } : null), list: () => [{ id: 'orbit', path }], setWorkspacePath: async (_id, next) => { path = next; return true; } },
            // Tynn #1140: another disk, so the copy path (verify, then trash) is the one under test.
            disk: { ...nodeMoveDisk(), sameVolume: async () => false },
            fixups: { apply: async () => ({ notes: [], undo: [] }) },
            caseInsensitive: process.platform === 'win32',
        };
        const status = await new WorkspaceMoves(ports).run('orbit', join(root, 'new'));
        expect(status.phase).toBe('done');
        expect(path).toBe(join(root, 'new', 'orbit'));
        expect(await listing(join(root, 'new', 'orbit'))).toEqual(before);
        await expect(lstat(source)).rejects.toThrow();
        expect(status.trashedTo).toBeTruthy();
        expect(await listing(status.trashedTo!)).toEqual(before);
        // The shared .trash entry format (trash-entry.ts): the moved thing as `item`, its origin in genie-trash.json.
        const record = JSON.parse(await readFile(join(status.trashedTo!, '..', 'genie-trash.json'), 'utf8')) as { version?: number; origin?: unknown };
        expect(record).toMatchObject({ version: 1, origin: { kind: 'moved-workspace', from: source, to: join(root, 'new', 'orbit'), workspaceId: 'orbit' } });
        expect(status.trashedTo!.startsWith(join(root, 'old', '.trash'))).toBe(true);
    });
});

describe('the host’s own records follow the folder', () => {
    it('a kept process’s folder is carried onto the new one; another workspace’s is not', async () => {
        const home = await mkdtemp(join(tmpdir(), 'genie-move-1133-book-'));
        roots.push(home);
        await mkdir(join(home, 'runtime'), { recursive: true });
        const rows = [
            { id: 'proc_a', workspaceId: 'orbit', name: 'queue', command: 'php artisan queue:work', cwd: '/srv/work/orbit/repos/app', restart: 'on-failure', wanted: true, changedAt: 0 },
            { id: 'proc_b', workspaceId: 'orbit', name: 'root', command: 'npm run watch', cwd: '/srv/work/orbit', restart: 'never', wanted: false, changedAt: 0 },
            { id: 'proc_c', workspaceId: 'ledger', name: 'other', command: 'npm start', cwd: '/srv/work/ledger', restart: 'never', wanted: true, changedAt: 0 },
        ];
        await writeFile(join(home, 'runtime', 'processes.json'), JSON.stringify({ processes: rows }));
        const book = await ProcessBook.open(home, { supervisor: { start: () => { throw new Error('not started here'); }, stop: () => true, forget: () => {}, list: () => [] } as never, envFor: () => ({}), asleep: () => false });
        expect(await book.rebaseWorkspace('orbit', '/srv/work/orbit', '/mnt/big/orbit', false)).toBe(2);
        const kept = book.kept();
        expect(kept.find((p) => p.id === 'proc_a')?.cwd).toBe('/mnt/big/orbit/repos/app');
        expect(kept.find((p) => p.id === 'proc_b')?.cwd).toBe('/mnt/big/orbit');
        expect(kept.find((p) => p.id === 'proc_c')?.cwd).toBe('/srv/work/ledger');
        const saved = JSON.parse(await readFile(join(home, 'runtime', 'processes.json'), 'utf8')) as { processes: { id: string; cwd: string }[] };
        expect(saved.processes.find((p) => p.id === 'proc_a')?.cwd).toBe('/mnt/big/orbit/repos/app');
    });
});
