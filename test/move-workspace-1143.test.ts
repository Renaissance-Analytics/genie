import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planMove, type MovePlanInput } from '../src/core/workspace-move.js';
import { copyTree, removeTreeNoFollow, type TreeManifest } from '../src/main/workspace-move-copy.js';
import { nodeMoveDisk, realThroughLinks, WorkspaceMoves, type MoveAgent, type WorkspaceMovePorts } from '../src/main/workspace-move-host.js';

/**
 * MOVE WORKSPACE SAFETY GAPS (Tynn #1143, issue #830; found by the independent review of #2280/#2283).
 *  1. A destination that IS a link, or passes through one, into the workspace itself is refused: the real paths (the
 *     destination's deepest existing ancestor and the source, links followed) are compared, not only the text. A copy into
 *     its own source would recurse into itself.
 *  2. A same-disk rename the disk refuses falls back to a copy; the plan skipped the free-space check for a rename, so it is
 *     made again before that copy, and a copy that will not fit fails cleanly, in words, with nothing written.
 *  3. A workspace registered INSIDE the one being moved is refused in the plan, by name (its registry path would name the
 *     trashed or renamed folder).
 *  4. The copy keeps folder modes on POSIX (a 0700 folder stays 0700), and its rollback still removes a read-only folder.
 *  5. A Cancel during the drain ends the wait for safe points at once, not after its 120 s bound.
 *
 * Fixtures name no person.
 */

type Step = { ok: true } | { ok: false; reason: string };
const roots: string[] = [];
afterEach(async () => {
    for (const r of roots.splice(0)) {
        await chmodTree(r).catch(() => {});
        await rm(r, { recursive: true, force: true });
    }
});
async function chmodTree(dir: string): Promise<void> {
    if (process.platform === 'win32') return;
    await chmod(dir, 0o700);
    for (const e of await readdir(dir, { withFileTypes: true })) if (e.isDirectory()) await chmodTree(join(dir, e.name));
}
async function tempRoot(tag: string): Promise<string> {
    const root = await realpath(await mkdtemp(join(tmpdir(), `genie-move-1143-${tag}-`)));
    roots.push(root);
    return root;
}
async function listing(dir: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (d: string) => {
        for (const e of await readdir(d, { withFileTypes: true })) {
            const full = join(d, e.name);
            const rel = relative(dir, full).split('\\').join('/');
            if (e.isSymbolicLink()) { out.push(`${rel} ->`); continue; }
            if (e.isDirectory()) { out.push(`${rel}/`); await walk(full); continue; }
            out.push(`${rel} ${(await readFile(full)).toString('base64')}`);
        }
    };
    await walk(dir);
    return out.sort();
}

const base: MovePlanInput = {
    workspaceId: 'orbit', source: '/srv/work/orbit', destination: '/srv/other', asleep: false, otherWorkspaces: [],
    destinationExists: true, targetExists: false, targetEmpty: true, sizeBytes: 1024, freeBytes: 10 * 1024 ** 3,
};

// ------------------------------------------------------------------------------------------------ 1. through a link
describe('a destination through a link into the workspace', () => {
    it('is refused when its real path is inside the workspace, in words that say so', () => {
        const plan = planMove({ ...base, destination: '/srv/door', realSource: '/srv/work/orbit', realDestination: '/srv/work/orbit/sandbox' });
        expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/through a link/) });
        expect(plan.ok ? '' : plan.reason).toMatch(/inside the workspace itself/);
        expect(plan.ok ? '' : plan.reason).toMatch(/\/srv\/work\/orbit\/sandbox/);
    });

    it('is refused when the workspace itself is reached through a link and the destination is inside its real folder', () => {
        const plan = planMove({ ...base, source: '/home/w/orbit', destination: '/data/orbit/sub', realSource: '/data/orbit', realDestination: '/data/orbit/sub' });
        expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/inside the workspace itself/) });
    });

    it('is refused when it is, through a link, the folder the workspace is already in', () => {
        const plan = planMove({ ...base, destination: '/srv/alias', realSource: '/srv/work/orbit', realDestination: '/srv/work' });
        expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/already in/) });
    });

    it('a link to a folder outside the workspace may go, and Windows compares the real paths without case', () => {
        expect(planMove({ ...base, destination: '/srv/door', realSource: '/srv/work/orbit', realDestination: '/mnt/big' })).toMatchObject({ ok: true, target: '/srv/door/orbit' });
        expect(planMove({ ...base, source: 'C:\\Work\\orbit', destination: 'D:\\door', caseInsensitive: true, realSource: 'C:\\Work\\orbit', realDestination: 'c:\\work\\ORBIT\\x' })).toMatchObject({ ok: false, reason: expect.stringMatching(/through a link/) });
    });

    it('on a real disk, the deepest existing folder is followed: a destination that does not exist yet under a link into the source', async () => {
        const root = await tempRoot('real');
        await mkdir(join(root, 'work', 'orbit', 'sandbox'), { recursive: true });
        await symlink(join(root, 'work', 'orbit', 'sandbox'), join(root, 'door'), 'junction');
        expect(await realThroughLinks(join(root, 'door'))).toBe(join(root, 'work', 'orbit', 'sandbox'));
        expect(await realThroughLinks(join(root, 'door', 'not', 'yet'))).toBe(join(root, 'work', 'orbit', 'sandbox', 'not', 'yet'));
        expect(await realThroughLinks(join(root, 'work'))).toBe(join(root, 'work'));
    });

    it('on a real disk, a move to a junction into its own folder is refused before anything stops or is copied', async () => {
        const root = await tempRoot('door');
        const source = join(root, 'work', 'orbit');
        await mkdir(join(source, 'sandbox'), { recursive: true });
        await writeFile(join(source, 'sandbox', 'a.txt'), 'a');
        await writeFile(join(source, '.env'), 'SECRET=1\n');
        await symlink(join(source, 'sandbox'), join(root, 'door'), 'junction');
        const before = await listing(source);
        const f = fake();
        let path = source;
        const ports: WorkspaceMovePorts = {
            ...f.ports,
            registry: { workspace: (id) => (id === 'orbit' ? { id, path, asleep: false } : null), list: () => [{ id: 'orbit', path }], setWorkspacePath: async (_id, next) => { path = next; return true; } },
            disk: { ...nodeMoveDisk(), sameVolume: async () => false },
            caseInsensitive: process.platform === 'win32',
        };
        const moves = new WorkspaceMoves(ports);
        const preview = await moves.preview('orbit', join(root, 'door'));
        expect(preview).toMatchObject({ ok: true, problem: expect.stringMatching(/through a link/) });
        const status = await moves.run('orbit', join(root, 'door'));
        expect(status).toMatchObject({ phase: 'failed', error: expect.stringMatching(/through a link/) });
        expect(f.events).toEqual([]);
        expect(path).toBe(source);
        expect(await listing(source)).toEqual(before);
        await expect(lstat(join(source, 'sandbox', 'orbit'))).rejects.toThrow();
    });
});

// ------------------------------------------------------------------------------------------------ 3. nested workspaces
describe('a workspace registered inside the one being moved', () => {
    it('is refused in the plan, by name and path', () => {
        const plan = planMove({ ...base, otherWorkspaces: [{ id: 'inner', path: '/srv/work/orbit/repos/inner' }] });
        expect(plan).toMatchObject({ ok: false, reason: expect.stringMatching(/inner/) });
        expect(plan.ok ? '' : plan.reason).toMatch(/\/srv\/work\/orbit\/repos\/inner/);
        expect(plan.ok ? '' : plan.reason).toMatch(/inside this workspace/);
    });

    it('Windows compares without case; a neighbour that only shares a prefix, or the folder holding it, is not inside', () => {
        expect(planMove({ ...base, source: 'C:\\Work\\orbit', destination: 'D:\\', caseInsensitive: true, otherWorkspaces: [{ id: 'inner', path: 'c:\\work\\ORBIT\\inner' }] })).toMatchObject({ ok: false, reason: expect.stringMatching(/inner/) });
        expect(planMove({ ...base, otherWorkspaces: [{ id: 'twin', path: '/srv/work/orbit-other' }, { id: 'outer', path: '/srv/work' }] })).toMatchObject({ ok: true });
    });

    it('the host refuses it before any agent is drained', async () => {
        const f = fake();
        f.ports.registry.list = () => [{ id: 'orbit', path: '/srv/work/orbit' }, { id: 'inner', path: '/srv/work/orbit/repos/inner' }];
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status).toMatchObject({ phase: 'failed', error: expect.stringMatching(/inner/) });
        expect(f.events.filter((e) => !e.startsWith('sameVolume'))).toEqual([]);
    });
});

// ------------------------------------------------------------------------------------------------ 2. rename refused, no room
function fake(over: { failRename?: string; free?: number | null; sameVolume?: boolean } = {}) {
    const events: string[] = [];
    let path = '/srv/work/orbit';
    const agents: MoveAgent[] = [{ id: 'a1', name: 'atlas', running: true, inTurn: true }];
    const manifest = { files: 3, dirs: 1, links: 0, bytes: 30, skipped: [], gitMarkers: [], entries: new Map(), linkTargets: new Map() } as unknown as TreeManifest;
    const ports: WorkspaceMovePorts = {
        registry: {
            workspace: (id) => (id === 'orbit' ? { id, path, asleep: false } : null),
            list: () => [{ id: 'orbit', path }],
            setWorkspacePath: async (_id, next) => { events.push(`setPath ${next}`); path = next; return true; },
        },
        agents: {
            list: () => agents,
            waitForSafe: async (ids) => { events.push(`drain ${ids.join(',')}`); return { interrupted: [] }; },
            stop: async (id): Promise<Step> => { events.push(`stop ${id}`); return { ok: true }; },
            start: async (id, resume): Promise<Step> => { events.push(`start ${id}${resume ? ' resume' : ''}`); return { ok: true }; },
        },
        runtime: {
            stop: async (id) => { events.push(`runtime.stop ${id}`); return { processes: [] }; },
            resume: async (id, _held, where) => { events.push(`runtime.resume ${id} ${where.from} -> ${where.to}`); return []; },
            rebase: async (id, from, to) => { events.push(`runtime.rebase ${id} ${from} -> ${to}`); },
        },
        disk: {
            size: async () => ({ bytes: 50 * 1024 ** 3, files: 3, truncated: false }),
            free: async () => (over.free === undefined ? 10 * 1024 ** 4 : over.free),
            exists: async (p) => p === '/srv/other',
            isEmptyDir: async () => true,
            sameVolume: async (s, d) => { events.push(`sameVolume ${s} ${d}`); return over.sameVolume !== false; },
            rename: async (from, to) => {
                events.push(`rename ${from} -> ${to}`);
                if (over.failRename) throw Object.assign(new Error(`${over.failRename}: resource busy or locked`), { code: over.failRename });
            },
            scan: async (p) => { events.push(`scan ${p}`); return manifest; },
            copy: async (from, to) => { events.push(`copy ${from} -> ${to}`); return manifest; },
            verify: async () => { events.push('verify'); return { ok: true }; },
            remove: async (p) => { events.push(`remove ${p}`); },
            trash: async (p) => { events.push(`trash ${p}`); return '/srv/work/.trash/genie-1-abcdef/item'; },
        },
        fixups: { apply: async ({ method }) => { events.push(`fixups ${method}`); return { notes: [], undo: [] }; } },
        caseInsensitive: false,
        log: () => {},
    };
    return { ports, events, path: () => path };
}

describe('a same-disk rename the disk refuses, with no room for a copy', () => {
    it('fails cleanly in words before any copy: nothing written, nothing removed, the workspace woken where it was', async () => {
        const f = fake({ failRename: 'EBUSY', free: 1024 ** 3 });
        const moves = new WorkspaceMoves(f.ports);
        expect(await moves.preview('orbit', '/srv/other')).toMatchObject({ ok: true, sameDisk: true, problem: null });
        f.events.length = 0;
        const status = await moves.run('orbit', '/srv/other');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/rename was refused/);
        expect(status.error).toMatch(/needs 52\.\d GB/);
        expect(status.error).toMatch(/1\.0 GB free/);
        expect(status.error).toMatch(/stays at \/srv\/work\/orbit/);
        expect(f.events.some((e) => e.startsWith('copy') || e.startsWith('remove') || e.startsWith('setPath'))).toBe(false);
        expect(f.events.slice(-2)).toEqual(['runtime.resume orbit /srv/work/orbit -> /srv/work/orbit', 'start a1']);
        expect(f.path()).toBe('/srv/work/orbit');
    });

    it('with room, it still copies instead, as before', async () => {
        const f = fake({ failRename: 'EBUSY' });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status).toMatchObject({ phase: 'done', method: 'copy' });
        expect(f.events).toContain('copy /srv/work/orbit -> /srv/other/orbit');
    });

    it('a same-disk move that copies because the disk has no rename is held to the same check', async () => {
        const f = fake({ free: 1024 ** 3 });
        delete (f.ports.disk as { rename?: unknown }).rename;
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status.phase).toBe('failed');
        expect(status.error).toMatch(/needs 52\.\d GB/);
        expect(f.events.some((e) => e.startsWith('copy'))).toBe(false);
    });
});

// ------------------------------------------------------------------------------------------------ 5. cancel during the drain
describe('a cancel during the drain', () => {
    it('ends the wait for safe points at once, then rolls back as before', async () => {
        const f = fake();
        let release: () => void = () => {};
        let began: () => void = () => {};
        const draining = new Promise<void>((r) => { began = r; });
        f.ports.agents.waitForSafe = (ids, signal) => new Promise((resolve) => {
            f.events.push(`drain ${ids.join(',')}`);
            release = () => resolve({ interrupted: [] });
            signal?.addEventListener('abort', () => resolve({ interrupted: ['a1'] }));
            began();
        });
        const moves = new WorkspaceMoves(f.ports);
        expect(await moves.start('orbit', '/srv/other')).toEqual({ ok: true });
        await draining;
        expect(await moves.cancel('orbit')).toEqual({ ok: true });
        const ended = await Promise.race([moves.settled('orbit'), new Promise<'still waiting'>((r) => setTimeout(() => r('still waiting'), 300))]);
        release();
        expect(ended).not.toBe('still waiting');
        expect(ended).toMatchObject({ phase: 'cancelled' });
        expect(f.events.filter((e) => !e.startsWith('sameVolume'))).toEqual(['drain a1', 'stop a1', 'start a1 resume']);
    });
});

// ------------------------------------------------------------------------------------------------ 4. folder modes
describe.skipIf(process.platform === 'win32')('POSIX: the copy keeps folder modes', () => {
    it('a 0700 folder stays 0700, a read-only folder stays read-only with its file in it, and the root keeps its mode', async () => {
        const root = await tempRoot('modes');
        const source = join(root, 'orbit');
        await mkdir(join(source, 'private'), { recursive: true });
        await mkdir(join(source, 'shared', 'deep'), { recursive: true });
        await mkdir(join(source, 'sealed'), { recursive: true });
        await writeFile(join(source, 'private', 'key'), 'k');
        await writeFile(join(source, 'sealed', 'note.txt'), 'n');
        await chmod(join(source, 'private'), 0o700);
        await chmod(join(source, 'shared'), 0o775);
        await chmod(join(source, 'shared', 'deep'), 0o750);
        await chmod(join(source, 'sealed'), 0o555);
        await chmod(source, 0o710);
        const target = join(root, 'new', 'orbit');
        const manifest = await copyTree(source, target, { caseInsensitive: false });
        expect(manifest.files).toBe(2);
        const mode = async (p: string) => (await stat(p)).mode & 0o7777;
        expect(await mode(join(target, 'private'))).toBe(0o700);
        expect(await mode(join(target, 'shared'))).toBe(0o775);
        expect(await mode(join(target, 'shared', 'deep'))).toBe(0o750);
        expect(await mode(join(target, 'sealed'))).toBe(0o555);
        expect(await mode(target)).toBe(0o710);
        expect(await readFile(join(target, 'sealed', 'note.txt'), 'utf8')).toBe('n');
    });

    it('the rollback still removes a copy holding read-only folders, and the original keeps its modes', async () => {
        const root = await tempRoot('rmro');
        const source = join(root, 'orbit');
        await mkdir(join(source, 'sealed', 'inner'), { recursive: true });
        await writeFile(join(source, 'sealed', 'inner', 'a.txt'), 'a');
        await chmod(join(source, 'sealed', 'inner'), 0o500);
        await chmod(join(source, 'sealed'), 0o500);
        const target = join(root, 'new', 'orbit');
        await copyTree(source, target, { caseInsensitive: false });
        await removeTreeNoFollow(target);
        await expect(lstat(target)).rejects.toThrow();
        expect((await stat(join(source, 'sealed'))).mode & 0o7777).toBe(0o500);
    });
});
