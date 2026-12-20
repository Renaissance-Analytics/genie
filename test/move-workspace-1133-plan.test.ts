import { describe, expect, it } from 'vitest';
import {
    bytesWords,
    claudeProjectKey,
    moveNeedBytes,
    movePhaseWords,
    moveTarget,
    planMove,
    rebasePath,
    rewriteGitConfigWorktree,
    rewriteGitPointer,
    type MovePlanInput,
} from '../src/core/workspace-move.js';

/**
 * MOVE WORKSPACE, THE PURE HALF (Tynn #1133; the owner, 2026-12-18, Tynn issue #820: "we need a "Move Workspace" option in
 * the workspace settings for moving an entire workspace, including untracked files, into a new folder/disk. This is for
 * local operations, not x-station").
 *
 * What is decided before anything is touched:
 * - where the workspace lands: the picked folder, holding a folder of the workspace's own name;
 * - the refusals, in words: a relative path, the folder it is already in, a folder inside itself, a folder that is or holds
 *   another workspace, a target that already has files in it, a destination that does not exist, too little free space
 *   (the size plus headroom), a hibernated workspace;
 * - how paths are carried: a path at or inside the old folder is rebased onto the new one, any other path is left alone;
 *   Windows compares without case;
 * - Claude Code's per-path session folder name for a path;
 * - the two git pointers a move breaks (a `.git` file's `gitdir:` and a worktree's `gitdir` back-pointer) and a
 *   submodule's absolute `core.worktree`, rewritten only when they point into the old folder.
 *
 * Fixtures name no person.
 */

const POSIX: MovePlanInput = {
    workspaceId: 'orbit',
    source: '/srv/work/orbit',
    destination: '/mnt/big',
    asleep: false,
    otherWorkspaces: [{ id: 'ledger', path: '/srv/work/ledger' }],
    destinationExists: true,
    targetExists: false,
    targetEmpty: true,
    sizeBytes: 10 * 1024 * 1024,
    freeBytes: 50 * 1024 * 1024 * 1024,
    caseInsensitive: false,
};

describe('where it lands', () => {
    it('the picked folder, holding a folder of the workspace’s own name, in the picked folder’s separators', () => {
        expect(moveTarget('/srv/work/orbit', '/mnt/big')).toBe('/mnt/big/orbit');
        expect(moveTarget('/srv/work/orbit/', '/mnt/big/')).toBe('/mnt/big/orbit');
        expect(moveTarget('C:\\Work\\orbit', 'D:\\Projects')).toBe('D:\\Projects\\orbit');
        expect(moveTarget('C:\\Work\\orbit', 'D:/Projects')).toBe('D:/Projects/orbit');
        // A drive's root is a folder too.
        expect(moveTarget('C:\\Work\\orbit', 'E:\\')).toBe('E:\\orbit');
        expect(moveTarget('/srv/work/orbit', '/')).toBe('/orbit');
    });
});

describe('the plan: refused in words, before anything is touched', () => {
    it('a good destination: its target and the bytes it needs (the size plus headroom)', () => {
        const plan = planMove(POSIX);
        expect(plan).toEqual({ ok: true, target: '/mnt/big/orbit', needBytes: moveNeedBytes(10 * 1024 * 1024) });
        expect(moveNeedBytes(10 * 1024 * 1024)).toBeGreaterThan(10 * 1024 * 1024);
        // Headroom grows with the size: 5% of a big tree, never less than a fixed floor.
        expect(moveNeedBytes(100 * 1024 ** 3)).toBeGreaterThanOrEqual(105 * 1024 ** 3);
    });

    it('a relative path', () => {
        const plan = planMove({ ...POSIX, destination: 'big' });
        expect(plan.ok).toBe(false);
        expect(!plan.ok && plan.reason).toMatch(/full path/);
    });

    it('the folder it is already in', () => {
        const plan = planMove({ ...POSIX, destination: '/srv/work' });
        expect(!plan.ok && plan.reason).toMatch(/already/);
    });

    it('a folder inside the workspace itself', () => {
        const plan = planMove({ ...POSIX, destination: '/srv/work/orbit/sandbox' });
        expect(!plan.ok && plan.reason).toMatch(/inside the workspace/);
    });

    it('a folder that is, holds or sits inside another workspace', () => {
        expect(planMove({ ...POSIX, destination: '/srv/work/ledger' }).ok).toBe(false);
        const inside = planMove({ ...POSIX, destination: '/srv/work/ledger/repos' });
        expect(!inside.ok && inside.reason).toMatch(/ledger/);
        const holds = planMove({ ...POSIX, otherWorkspaces: [{ id: 'ledger', path: '/mnt/big/orbit/x' }] });
        expect(!holds.ok && holds.reason).toMatch(/ledger/);
    });

    it('a destination that does not exist', () => {
        const plan = planMove({ ...POSIX, destinationExists: false });
        expect(!plan.ok && plan.reason).toMatch(/does not exist/);
    });

    it('a target that already has files in it; an empty one is used', () => {
        const full = planMove({ ...POSIX, targetExists: true, targetEmpty: false });
        expect(!full.ok && full.reason).toMatch(/already has files/);
        expect(planMove({ ...POSIX, targetExists: true, targetEmpty: true }).ok).toBe(true);
    });

    it('too little free space, saying how much it needs and how much there is', () => {
        const plan = planMove({ ...POSIX, sizeBytes: 10 * 1024 ** 3, freeBytes: 2 * 1024 ** 3 });
        expect(plan.ok).toBe(false);
        expect(!plan.ok && plan.reason).toMatch(/needs .*GB.*2\.0 GB free/);
    });

    it('an unknown size or free space is not a refusal (the copy still checks itself)', () => {
        expect(planMove({ ...POSIX, sizeBytes: null }).ok).toBe(true);
        expect(planMove({ ...POSIX, freeBytes: null }).ok).toBe(true);
    });

    it('a hibernated workspace: wake it first', () => {
        const plan = planMove({ ...POSIX, asleep: true });
        expect(!plan.ok && plan.reason).toMatch(/hibernat/i);
    });

    it('Windows compares without case', () => {
        const win: MovePlanInput = { ...POSIX, source: 'C:\\Work\\orbit', destination: 'c:\\work', otherWorkspaces: [], caseInsensitive: true };
        expect(planMove(win).ok).toBe(false);
        expect(planMove({ ...win, destination: 'c:\\WORK\\Orbit\\x' }).ok).toBe(false);
        expect(planMove({ ...win, destination: 'D:\\Projects' })).toMatchObject({ ok: true, target: 'D:\\Projects\\orbit' });
    });
});

describe('carrying a path', () => {
    it('at or inside the old folder: onto the new one; anywhere else: left alone (null)', () => {
        expect(rebasePath('/srv/work/orbit', '/srv/work/orbit', '/mnt/big/orbit')).toBe('/mnt/big/orbit');
        expect(rebasePath('/srv/work/orbit/repos/app/.git', '/srv/work/orbit', '/mnt/big/orbit')).toBe('/mnt/big/orbit/repos/app/.git');
        expect(rebasePath('/srv/work/orbit-other/x', '/srv/work/orbit', '/mnt/big/orbit')).toBeNull();
        expect(rebasePath('/srv/shared/node_modules', '/srv/work/orbit', '/mnt/big/orbit')).toBeNull();
    });

    it('Windows: without case, either slash, in the new folder’s separators', () => {
        expect(rebasePath('c:/work/ORBIT/repos/app', 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true)).toBe('D:\\Projects\\orbit\\repos\\app');
        expect(rebasePath('C:\\Work\\orbit\\wt', 'C:\\Work\\orbit', 'D:/Projects/orbit', true)).toBe('D:/Projects/orbit/wt');
        // Case matters on POSIX.
        expect(rebasePath('/srv/Work/orbit/x', '/srv/work/orbit', '/mnt/big/orbit', false)).toBeNull();
    });
});

describe('Claude Code’s per-path session folder', () => {
    it('every character that is not a letter or a digit becomes a dash', () => {
        expect(claudeProjectKey('C:\\_Projects\\orbit.api')).toBe('C---Projects-orbit-api');
        expect(claudeProjectKey('/srv/work/orbit')).toBe('-srv-work-orbit');
    });
});

describe('the git pointers a move breaks', () => {
    it('a .git file’s gitdir: into the old folder is rebased; one elsewhere or relative is left alone (null)', () => {
        expect(rewriteGitPointer('gitdir: /srv/work/orbit/repos/app/.git/worktrees/feat\n', '/srv/work/orbit', '/mnt/big/orbit')).toBe('gitdir: /mnt/big/orbit/repos/app/.git/worktrees/feat\n');
        expect(rewriteGitPointer('gitdir: ../../.git/modules/lib\n', '/srv/work/orbit', '/mnt/big/orbit')).toBeNull();
        expect(rewriteGitPointer('gitdir: /elsewhere/.git/worktrees/x\n', '/srv/work/orbit', '/mnt/big/orbit')).toBeNull();
    });

    it('a worktree’s gitdir back-pointer (a bare path) is rebased the same way', () => {
        expect(rewriteGitPointer('/srv/work/orbit/wt/feat/.git\n', '/srv/work/orbit', '/mnt/big/orbit')).toBe('/mnt/big/orbit/wt/feat/.git\n');
        expect(rewriteGitPointer('C:/Work/orbit/wt/feat/.git\n', 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true)).toBe('D:/Projects/orbit/wt/feat/.git\n');
    });

    it('a submodule’s absolute core.worktree is rebased; a relative one and every other line stay', () => {
        const config = '[core]\n\trepositoryformatversion = 0\n\tworktree = /srv/work/orbit/repos/lib\n[remote "origin"]\n\turl = /srv/work/orbit/remote.git\n';
        expect(rewriteGitConfigWorktree(config, '/srv/work/orbit', '/mnt/big/orbit')).toBe(config.replace('worktree = /srv/work/orbit/repos/lib', 'worktree = /mnt/big/orbit/repos/lib'));
        expect(rewriteGitConfigWorktree('[core]\n\tworktree = ../../../repos/lib\n', '/srv/work/orbit', '/mnt/big/orbit')).toBeNull();
    });
});

describe('words', () => {
    it('sizes and phases a person reads', () => {
        expect(bytesWords(0)).toBe('0 B');
        expect(bytesWords(1536)).toBe('1.5 KB');
        expect(bytesWords(5 * 1024 ** 3)).toBe('5.0 GB');
        expect(movePhaseWords('draining')).toMatch(/stop/i);
        expect(movePhaseWords('copying')).toMatch(/cop/i);
        expect(movePhaseWords('verifying')).toMatch(/check/i);
        expect(movePhaseWords('rolling-back')).toMatch(/back/i);
    });
});
