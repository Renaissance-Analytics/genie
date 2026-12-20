import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { HeldTerminal, MoveStatus } from '../src/core/workspace-move.js';
import type { TreeManifest } from '../src/main/workspace-move-copy.js';
import { relinkInside, undoAll } from '../src/main/workspace-move-fixups.js';
import { nodeMoveDisk, volumeCheck, WorkspaceMoves, type MoveAgent, type WorkspaceMovePorts } from '../src/main/workspace-move-host.js';

/**
 * MOVE WORKSPACE FOLLOW-UPS, ON THE HOST (Tynn #1140, issue #827).
 *
 *  - TERMINALS: what the hibernation closed is held, and the wake reopens it: in the new folder after the switch, where it
 *    was after a rollback (`resume` is told both paths).
 *  - SAME DISK: the move is a RENAME after the drain (atomic; nothing copied, nothing checked file by file, nothing to
 *    trash). Its way back renames it back; it NEVER removes the moved folder, which is the only copy. A rename the disk
 *    refuses (another device under one mount, a held file) falls back to the copy.
 *  - CANCEL: during the drain, the copy or the check. A cancel during the copy rolls back exactly as a failure does (the
 *    partial copy removed without following links, the workspace woken where it was), and ends `cancelled`. Once paths are
 *    being fixed it is refused in words.
 *
 * Fixtures name no person.
 */

type Step = { ok: true } | { ok: false; reason: string };
const TERMS: HeldTerminal[] = [{ id: 't1', cwd: '/srv/work/orbit/src', spec: { cwd: '/srv/work/orbit', personal: true, limited: true } }];

function fake(over: { sameVolume?: boolean; failRename?: string; failRenameBack?: boolean; failFixups?: boolean; failCopy?: boolean; holdCopy?: boolean; failSwitch?: boolean } = {}) {
    const events: string[] = [];
    let path = '/srv/work/orbit';
    let asleep = false;
    let releaseCopy: (() => void) | null = null;
    const copyStarted: { resolve: () => void; promise: Promise<void> } = (() => { let resolve = () => {}; const promise = new Promise<void>((r) => { resolve = r; }); return { resolve, promise }; })();
    const agents: MoveAgent[] = [{ id: 'a1', name: 'atlas', running: true, inTurn: true }];
    const manifest = { files: 3, dirs: 1, links: 0, bytes: 30, skipped: [], gitMarkers: ['.git'], entries: new Map(), linkTargets: new Map() } as unknown as TreeManifest;
    const ports: WorkspaceMovePorts = {
        registry: {
            workspace: (id) => (id === 'orbit' ? { id, path, asleep } : null),
            list: () => [{ id: 'orbit', path }],
            setWorkspacePath: async (_id, next) => { events.push(`setPath ${next}`); if (over.failSwitch) return false; path = next; return true; },
        },
        agents: {
            list: () => agents,
            waitForSafe: async (ids) => { events.push(`drain ${ids.join(',')}`); return { interrupted: [] }; },
            stop: async (id): Promise<Step> => { events.push(`stop ${id}`); return { ok: true }; },
            start: async (id): Promise<Step> => { events.push(`start ${id}`); return { ok: true }; },
        },
        runtime: {
            stop: async (id) => { events.push(`runtime.stop ${id}`); asleep = true; return { processes: [], terminals: TERMS }; },
            resume: async (id, held, where) => { events.push(`runtime.resume ${id} terminals=${(held.terminals ?? []).map((t) => t.id).join(',')} ${where.from} -> ${where.to}`); asleep = false; return []; },
            rebase: async (id, from, to) => { events.push(`runtime.rebase ${id} ${from} -> ${to}`); },
        },
        disk: {
            size: async () => ({ bytes: 30, files: 3, truncated: false }),
            free: async () => 10_000_000_000,
            exists: async (p) => p === '/srv/other',
            isEmptyDir: async () => true,
            sameVolume: async (s, d) => { events.push(`sameVolume ${s} ${d}`); return over.sameVolume === true; },
            rename: async (from, to) => {
                events.push(`rename ${from} -> ${to}`);
                if (from === '/srv/work/orbit' && over.failRename) throw Object.assign(new Error(`${over.failRename}: cross-device link not permitted`), { code: over.failRename });
                if (from !== '/srv/work/orbit' && over.failRenameBack) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
            },
            scan: async (p) => { events.push(`scan ${p}`); return manifest; },
            copy: async (from, to, progress, signal) => {
                events.push(`copy ${from} -> ${to}`);
                progress({ files: 1, bytes: 10 });
                copyStarted.resolve();
                if (over.holdCopy) {
                    await new Promise<void>((resolve, reject) => {
                        releaseCopy = resolve;
                        signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })));
                    });
                }
                if (over.failCopy) throw new Error('ENOSPC: no space left on device');
                return manifest;
            },
            verify: async () => { events.push('verify'); return { ok: true }; },
            remove: async (p) => { events.push(`remove ${p}`); },
            trash: async (p) => { events.push(`trash ${p}`); return '/srv/work/.trash/genie-1-abcdef/item'; },
        },
        fixups: {
            apply: async ({ source, target, method }) => {
                events.push(`fixups ${method} ${source} -> ${target}`);
                if (over.failFixups) throw new Error('git worktree repair failed');
                return { notes: [], undo: [{ what: 'fixes', run: async () => { events.push('undo fixups'); } }] };
            },
        },
        caseInsensitive: false,
        log: () => {},
    };
    return { ports, events, path: () => path, asleep: () => asleep, copyStarted: copyStarted.promise, release: () => releaseCopy?.() };
}

describe('terminals: held by the hibernation, reopened by the wake', () => {
    it('after the switch they reopen in the new folder', async () => {
        const f = fake();
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status.phase).toBe('done');
        expect(f.events).toContain('runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/other/orbit');
    });

    it('after a rollback they reopen where they were', async () => {
        const f = fake({ failFixups: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status.phase).toBe('failed');
        expect(f.events).toContain('runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/work/orbit');
    });
});

describe('same disk: a rename, not a copy', () => {
    it('the preview says so, and a move renames after the drain: no copy, no check, no trash', async () => {
        const f = fake({ sameVolume: true });
        const moves = new WorkspaceMoves(f.ports);
        expect(await moves.preview('orbit', '/srv/other')).toMatchObject({ ok: true, sameDisk: true, problem: null });
        f.events.length = 0;
        const status = await moves.run('orbit', '/srv/other');
        expect(status).toMatchObject({ phase: 'done', method: 'rename', trashedTo: null, error: null });
        expect(f.events).toEqual([
            'sameVolume /srv/work/orbit /srv/other',
            'drain a1',
            'stop a1',
            'runtime.stop orbit',
            'rename /srv/work/orbit -> /srv/other/orbit',
            'scan /srv/other/orbit',
            'fixups rename /srv/work/orbit -> /srv/other/orbit',
            'setPath /srv/other/orbit',
            'runtime.rebase orbit /srv/work/orbit -> /srv/other/orbit',
            'runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/other/orbit',
            'start a1',
        ]);
    });

    it('a failure after the rename renames it back, undoes the fixes, and never removes the moved folder', async () => {
        const f = fake({ sameVolume: true, failSwitch: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status.phase).toBe('failed');
        expect(f.events.slice(f.events.indexOf('setPath /srv/other/orbit') + 1)).toEqual([
            'undo fixups',
            'rename /srv/other/orbit -> /srv/work/orbit',
            'runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/work/orbit',
            'start a1',
        ]);
        expect(f.events.some((e) => e.startsWith('remove'))).toBe(false);
        expect(f.path()).toBe('/srv/work/orbit');
    });

    it('a rename back that fails leaves the workspace where its files are, and Genie runs it from there; nothing removed', async () => {
        const f = fake({ sameVolume: true, failFixups: true, failRenameBack: true });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status.phase).toBe('failed');
        expect(f.events.some((e) => e.startsWith('remove'))).toBe(false);
        expect(f.path()).toBe('/srv/other/orbit');
        expect(status.error).toMatch(/\/srv\/other\/orbit/);
        expect(f.events).toContain('runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/other/orbit');
    });

    it('a rename the disk refuses (another device under one mount) falls back to the copy, and says so', async () => {
        const f = fake({ sameVolume: true, failRename: 'EXDEV' });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status).toMatchObject({ phase: 'done', method: 'copy', trashedTo: '/srv/work/.trash/genie-1-abcdef/item' });
        expect(f.events).toContain('copy /srv/work/orbit -> /srv/other/orbit');
        expect(f.events).toContain('fixups copy /srv/work/orbit -> /srv/other/orbit');
        expect(status.notes.join(' ')).toMatch(/copied instead/);
    });

    it('another disk copies, as before', async () => {
        const f = fake({ sameVolume: false });
        const status = await new WorkspaceMoves(f.ports).run('orbit', '/srv/other');
        expect(status).toMatchObject({ phase: 'done', method: 'copy' });
        expect(f.events.some((e) => e.startsWith('rename'))).toBe(false);
    });
});

describe('cancel', () => {
    it('a cancel during the copy rolls back exactly as a failed copy does, and ends cancelled', async () => {
        const failed = fake({ failCopy: true });
        await new WorkspaceMoves(failed.ports).run('orbit', '/srv/other');
        const after = (events: string[]) => events.slice(events.indexOf('copy /srv/work/orbit -> /srv/other/orbit') + 1);

        const f = fake({ holdCopy: true });
        const moves = new WorkspaceMoves(f.ports);
        const seen: MoveStatus[] = [];
        moves.onChange((s) => seen.push(s));
        expect(await moves.start('orbit', '/srv/other')).toEqual({ ok: true });
        await f.copyStarted;
        expect(moves.status('orbit')).toMatchObject({ phase: 'copying', cancellable: true });
        expect(await moves.cancel('orbit')).toEqual({ ok: true });
        const status = (await moves.settled('orbit'))!;
        expect(status.phase).toBe('cancelled');
        expect(status.error).toMatch(/Cancelled/);
        expect(status.error).toMatch(/stays at \/srv\/work\/orbit/);
        expect(after(f.events)).toEqual(after(failed.events));
        expect(after(f.events)).toEqual(['remove /srv/other/orbit', 'runtime.resume orbit terminals=t1 /srv/work/orbit -> /srv/work/orbit', 'start a1']);
        expect(f.path()).toBe('/srv/work/orbit');
        expect(f.asleep()).toBe(false);
        expect(seen.some((s) => s.phase === 'rolling-back')).toBe(true);
    });

    it('once paths are being fixed, a cancel is refused in words; with no move running, too', async () => {
        const f = fake();
        const moves = new WorkspaceMoves(f.ports);
        expect(await moves.cancel('orbit')).toMatchObject({ ok: false, reason: expect.stringMatching(/No move/) });
        let answer: { ok: boolean; reason?: string } | null = null;
        f.ports.fixups.apply = async () => { answer = await moves.cancel('orbit'); return { notes: [], undo: [] }; };
        const status = await moves.run('orbit', '/srv/other');
        expect(status.phase).toBe('done');
        expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/can no longer be cancelled/) });
        expect(moves.status('orbit')?.cancellable).toBe(false);
    });

    it('a cancel during the drain stops before anything is hibernated or copied; the agents start again', async () => {
        const f = fake();
        const moves = new WorkspaceMoves(f.ports);
        f.ports.agents.waitForSafe = async () => { f.events.push('drain'); expect((await moves.cancel('orbit')).ok).toBe(true); return { interrupted: [] }; };
        const status = await moves.run('orbit', '/srv/other');
        expect(status.phase).toBe('cancelled');
        expect(f.events).toEqual(['sameVolume /srv/work/orbit /srv/other', 'drain', 'stop a1', 'start a1']);
    });
});

// ------------------------------------------------------------------------------------------------ the volume, read right
describe('which disk a folder is on', () => {
    const win = { caseInsensitive: true };
    it('Windows: the volume is the device of the REAL path; a junction or a substed drive is followed to it', async () => {
        const real: Record<string, string> = { 'C:\\Work\\orbit': 'C:\\Work\\orbit', 'S:\\': 'C:\\Stash', 'C:\\link': 'D:\\Data', 'D:\\Data': 'D:\\Data' };
        const dev: Record<string, number> = { 'C:\\Work\\orbit': 1, 'C:\\Stash': 1, 'D:\\Data': 2 };
        const ports = { ...win, realpath: async (p: string) => real[p] ?? p, dev: async (p: string) => dev[p] ?? 99 };
        expect(await volumeCheck('C:\\Work\\orbit', 'S:\\', ports)).toEqual({ same: true, source: 'C:\\Work\\orbit', destination: 'C:\\Stash' });
        expect((await volumeCheck('C:\\Work\\orbit', 'C:\\link', ports)).same).toBe(false);
        expect((await volumeCheck('C:\\Work\\orbit', 'D:\\Data', ports)).same).toBe(false);
    });

    it('a workspace reached through a link is copied, never renamed (renaming the real folder would strand the link)', async () => {
        const ports = { caseInsensitive: false, realpath: async (p: string) => (p === '/home/w/orbit' ? '/data/orbit' : p), dev: async () => 7 };
        expect((await volumeCheck('/home/w/orbit', '/data/other', ports)).same).toBe(false);
        expect((await volumeCheck('/data/orbit', '/data/other', ports)).same).toBe(true);
    });

    it('Linux: st_dev decides; a path that cannot be read is not the same disk', async () => {
        const ports = { caseInsensitive: false, realpath: async (p: string) => { if (p === '/gone') throw new Error('ENOENT'); return p; }, dev: async (p: string) => (p.startsWith('/mnt') ? 2 : 1) };
        expect((await volumeCheck('/srv/orbit', '/srv/other', ports)).same).toBe(true);
        expect((await volumeCheck('/srv/orbit', '/mnt/big', ports)).same).toBe(false);
        expect((await volumeCheck('/srv/orbit', '/gone', ports)).same).toBe(false);
    });

    it('on a real disk: two folders of one temp folder are on the same disk', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1140-vol-')));
        roots.push(root);
        await mkdir(join(root, 'a'));
        await mkdir(join(root, 'b'));
        expect(await nodeMoveDisk().sameVolume!(join(root, 'a'), join(root, 'b'))).toBe(true);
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
            if (e.isSymbolicLink()) { out.push(`${rel} ->`); continue; }
            if (e.isDirectory()) { out.push(`${rel}/`); await walk(full); continue; }
            out.push(`${rel} ${(await readFile(full)).toString('base64')}`);
        }
    };
    await walk(dir);
    return out.sort();
}

function realPorts(f: ReturnType<typeof fake>, source: string, disk: WorkspaceMovePorts['disk']) {
    let path = source;
    const ports: WorkspaceMovePorts = {
        ...f.ports,
        registry: { workspace: (id) => (id === 'orbit' ? { id, path, asleep: false } : null), list: () => [{ id: 'orbit', path }], setWorkspacePath: async (_id, next) => { path = next; return true; } },
        disk,
        fixups: { apply: async () => ({ notes: [], undo: [] }) },
        caseInsensitive: process.platform === 'win32',
    };
    return { ports, path: () => path };
}

describe('on a real disk', () => {
    it('a same-disk move renames the folder: every file there, nothing left behind, no trash entry', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1140-rename-')));
        roots.push(root);
        const source = join(root, 'old', 'orbit');
        await mkdir(join(source, 'sandbox'), { recursive: true });
        await writeFile(join(source, 'sandbox', 'a.txt'), 'a');
        await writeFile(join(source, '.env'), 'SECRET=1\n');
        await mkdir(join(root, 'new'), { recursive: true });
        const before = await listing(source);
        const r = realPorts(fake(), source, nodeMoveDisk());
        const status = await new WorkspaceMoves(r.ports).run('orbit', join(root, 'new'));
        expect(status).toMatchObject({ phase: 'done', method: 'rename', trashedTo: null });
        expect(r.path()).toBe(join(root, 'new', 'orbit'));
        expect(await listing(join(root, 'new', 'orbit'))).toEqual(before);
        await expect(lstat(source)).rejects.toThrow();
        await expect(lstat(join(root, 'old', '.trash'))).rejects.toThrow();
    });

    it('a cancel half way through a real copy removes the partial copy, leaves the original byte for byte, and never touches what a link points at', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1140-cancel-')));
        roots.push(root);
        const source = join(root, 'old', 'orbit');
        const outside = join(root, 'outside');
        await mkdir(join(outside, 'shared'), { recursive: true });
        await writeFile(join(outside, 'shared', 'keep.txt'), 'keep');
        for (let i = 0; i < 40; i++) {
            await mkdir(join(source, 'repos', `r${i % 4}`), { recursive: true });
            await writeFile(join(source, 'repos', `r${i % 4}`, `f${i}.txt`), `file ${i}\n`.repeat(i + 1));
        }
        await mkdir(join(source, 'node_modules'), { recursive: true });
        await symlink(join(outside, 'shared'), join(source, 'node_modules', 'shared'), 'junction');
        await mkdir(join(root, 'new'), { recursive: true });
        const before = await listing(source);
        const outsideBefore = await listing(outside);
        let moves: WorkspaceMoves | null = null;
        let n = 0;
        const copying = nodeMoveDisk({ beforeFile: async () => { if (++n === 10) await moves!.cancel('orbit'); } });
        // A different disk, so the copy runs (the same disk would rename).
        const r = realPorts(fake(), source, { ...copying, sameVolume: async () => false });
        moves = new WorkspaceMoves(r.ports);
        const status = await moves.run('orbit', join(root, 'new'));
        expect(status.phase).toBe('cancelled');
        expect(r.path()).toBe(source);
        await expect(lstat(join(root, 'new', 'orbit'))).rejects.toThrow();
        expect(await listing(source)).toEqual(before);
        expect(await listing(outside)).toEqual(outsideBefore);
        expect(n).toBeLessThan(40);
    });

    it('after a rename, a link inside that pointed into the old folder by its absolute path points into the new one; its undo puts it back', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1140-relink-')));
        roots.push(root);
        const from = join(root, 'old', 'orbit');
        const to = join(root, 'new', 'orbit');
        const outside = join(root, 'outside');
        await mkdir(join(to, 'repos', 'app'), { recursive: true });
        await mkdir(outside, { recursive: true });
        // As the rename left them: an absolute link into the OLD folder, one to a folder outside, and (POSIX) a relative one outside.
        await symlink(join(from, 'repos', 'app'), join(to, 'app-link'), 'junction');
        await symlink(outside, join(to, 'outside-link'), 'junction');
        const result = await relinkInside({ target: to, from, to, caseInsensitive: process.platform === 'win32' });
        const strip = (p: string) => p.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
        expect(strip(await readlink(join(to, 'app-link')))).toBe(join(to, 'repos', 'app'));
        expect(strip(await readlink(join(to, 'outside-link')))).toBe(outside);
        expect(result.changed).toEqual([join(to, 'app-link')]);
        expect(await undoAll(result.undo)).toEqual([]);
        expect(strip(await readlink(join(to, 'app-link')))).toBe(join(from, 'repos', 'app'));
    });

    it.skipIf(process.platform === 'win32')('POSIX: a relative link that reached outside the workspace still reaches it after a rename (written absolute)', async () => {
        const root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1140-relrel-')));
        roots.push(root);
        const from = join(root, 'old', 'orbit');
        const to = join(root, 'deeper', 'new', 'orbit');
        await mkdir(to, { recursive: true });
        await mkdir(join(root, 'old', 'shared'), { recursive: true });
        await symlink('../shared', join(to, 'shared'));
        await symlink('./repos', join(to, 'inner'));
        const result = await relinkInside({ target: to, from, to, caseInsensitive: false });
        expect(await readlink(join(to, 'shared'))).toBe(join(root, 'old', 'shared'));
        expect(await readlink(join(to, 'inner'))).toBe('./repos');
        expect(result.changed).toEqual([join(to, 'shared')]);
    });
});
