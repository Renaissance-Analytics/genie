import { describe, expect, it } from 'vitest';
import {
    CANCELLABLE_PHASES, carryClaudeProjects, movePhaseWords, moveStepWords, moveSteps, planMove, reopenTerminalsPlan, retargetTerminalTabs,
    type HeldTerminal, type MovePlanInput,
} from '../src/core/workspace-move.js';
import { parseTabs, serializeTabs } from '../src/core/workspace-tabs.js';

/**
 * MOVE WORKSPACE FOLLOW-UPS, THE PURE HALF (Tynn #1140, issue #827; after #1133 shipped). The owner asked that everything
 * keeps working after a move:
 *  1. its TERMINALS reopen, each in its folder carried to the new path, as the same kind of shell, in the same tab cell;
 *  2. Claude Code's FOLDER TRUST for the workspace (its `projects` entry in .claude.json) is carried to the new path;
 *  3. a move on the SAME DISK is a rename, not a copy (no free space needed for a copy);
 *  4. a move can be CANCELLED while it drains, copies or checks, and a cancel is a rollback.
 *
 * Fixtures name no person.
 */

const base: MovePlanInput = {
    workspaceId: 'orbit', source: '/srv/work/orbit', destination: '/srv/other', asleep: false, otherWorkspaces: [],
    destinationExists: true, targetExists: false, targetEmpty: true, sizeBytes: 50 * 1024 ** 3, freeBytes: 1024 ** 3,
};

describe('same disk: a rename needs no room for a copy', () => {
    it('a copy that does not fit is refused, but the same move on the same disk may go', () => {
        expect(planMove(base)).toMatchObject({ ok: false, reason: expect.stringMatching(/needs/) });
        expect(planMove({ ...base, sameVolume: true })).toMatchObject({ ok: true, target: '/srv/other/orbit' });
        expect(planMove({ ...base, sameVolume: false })).toMatchObject({ ok: false });
    });

    it('a rename lists no checking and no trash step, and says it is not copied', () => {
        expect(moveSteps('copy')).toEqual(['draining', 'copying', 'verifying', 'fixing', 'switching', 'restarting', 'trashing']);
        expect(moveSteps(null)).toEqual(moveSteps('copy'));
        expect(moveSteps('rename')).toEqual(['draining', 'copying', 'fixing', 'switching', 'restarting']);
        expect(moveStepWords('copying', 'rename')).toMatch(/same disk/i);
        expect(moveStepWords('copying', 'rename')).toMatch(/not copied/i);
        expect(moveStepWords('copying', 'copy')).toBe(movePhaseWords('copying'));
    });
});

describe('cancel', () => {
    it('a move may be cancelled while it drains, copies or checks; never once it fixes paths or switches', () => {
        expect([...CANCELLABLE_PHASES]).toEqual(['draining', 'copying', 'verifying']);
        expect(movePhaseWords('cancelled')).toBe('Cancelled');
    });
});

describe('Claude Code folder trust', () => {
    const projects = {
        'C:/Work/orbit': { hasTrustDialogAccepted: true, allowedTools: ['Bash'] },
        'C:/Work/orbit/repos/app': { hasTrustDialogAccepted: true },
        'C:/Work/orbit-other': { hasTrustDialogAccepted: true },
        'C:/Work/ledger': { hasTrustDialogAccepted: false },
    };

    it('the workspace’s entry and those inside it are carried to the new path, in the separators Claude wrote them in', () => {
        const added = carryClaudeProjects(projects, 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true);
        expect(added).toEqual([
            { key: 'D:/Projects/orbit', from: 'C:/Work/orbit' },
            { key: 'D:/Projects/orbit/repos/app', from: 'C:/Work/orbit/repos/app' },
        ]);
    });

    it('Windows compares without case; a sibling whose name merely starts the same is not carried', () => {
        expect(carryClaudeProjects(projects, 'c:\\work\\ORBIT', 'D:\\x\\orbit', true).map((a) => a.from)).toEqual(['C:/Work/orbit', 'C:/Work/orbit/repos/app']);
        expect(carryClaudeProjects(projects, 'c:\\work\\ORBIT', 'D:\\x\\orbit', false)).toEqual([]);
    });

    it('an entry already at the new path is never overwritten; Linux keys keep their slashes', () => {
        expect(carryClaudeProjects({ ...projects, 'D:/Projects/orbit': { hasTrustDialogAccepted: false } }, 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true).map((a) => a.key)).toEqual(['D:/Projects/orbit/repos/app']);
        expect(carryClaudeProjects({ '/srv/work/orbit': { hasTrustDialogAccepted: true } }, '/srv/work/orbit', '/mnt/big/orbit')).toEqual([{ key: '/mnt/big/orbit', from: '/srv/work/orbit' }]);
        expect(carryClaudeProjects({}, '/srv/work/orbit', '/mnt/big/orbit')).toEqual([]);
    });
});

describe('terminals reopen where they were, in the new folder', () => {
    const held: HeldTerminal[] = [
        // A person's shell, cd'd into a repo (its last reported folder).
        { id: 't1', cwd: '/srv/work/orbit/repos/app', spec: { cwd: '/srv/work/orbit', personal: true, limited: true } },
        // A shell whose folder was never reported: where it was opened.
        { id: 't2', cwd: null, spec: { cwd: '/srv/work/orbit/sandbox', personal: true, limited: true } },
        // A shell that went outside the workspace: it stays outside.
        { id: 't3', cwd: '/tmp/scratch', spec: { cwd: '/srv/work/orbit', personal: true, limited: true } },
        // An agent's terminal that ran a command: reopened as a shell, its command not run again.
        { id: 't4', cwd: null, spec: { cwd: '/srv/work/orbit', command: 'npm run build', limited: true } },
        // Genie's own (a Take Over of an agent): not reopened; the agent itself starts again.
        { id: 't5', cwd: null, spec: { cwd: '/srv/work/orbit', command: 'claude', personal: true, limited: false } },
        // One taken back after a host restart: what it was opened with is not known; a shell where it was.
        { id: 't6', cwd: '/srv/work/orbit/docs', spec: null },
    ];

    it('each one’s folder is carried to the new path; the kind of shell is kept', () => {
        const plan = reopenTerminalsPlan(held, '/srv/work/orbit', '/mnt/big/orbit');
        expect(plan.reopen).toEqual([
            { from: 't1', cwd: '/mnt/big/orbit/repos/app', personal: true, limited: true },
            { from: 't2', cwd: '/mnt/big/orbit/sandbox', personal: true, limited: true },
            { from: 't3', cwd: '/tmp/scratch', personal: true, limited: true },
            { from: 't4', cwd: '/mnt/big/orbit', personal: false, limited: true },
            { from: 't6', cwd: '/mnt/big/orbit/docs', personal: true, limited: true },
        ]);
        expect(plan.notes.join(' ')).toMatch(/npm run build/);
        expect(plan.notes.join(' ')).toMatch(/not run again/);
        expect(plan.notes.join(' ')).toMatch(/Take Over/);
    });

    it('a move that rolled back reopens them where they were', () => {
        const plan = reopenTerminalsPlan(held, '/srv/work/orbit', '/srv/work/orbit');
        expect(plan.reopen.map((r) => r.cwd)).toEqual(['/srv/work/orbit/repos/app', '/srv/work/orbit/sandbox', '/tmp/scratch', '/srv/work/orbit', '/srv/work/orbit/docs']);
    });

    it('Windows: carried without case, in the new path’s separators', () => {
        const plan = reopenTerminalsPlan([{ id: 'w1', cwd: 'c:\\work\\ORBIT\\src', spec: { cwd: 'C:\\Work\\orbit', personal: true, limited: true } }], 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true);
        expect(plan.reopen).toEqual([{ from: 'w1', cwd: 'D:\\Projects\\orbit\\src', personal: true, limited: true }]);
    });

    it('Windows: a Git Bash shell reports its folder the MSYS way (/c/...); it is read as the drive path it names', () => {
        // fancy-term-host's bash hook reports "$PWD", which Git for Windows writes as /c/Work/orbit/src.
        const plan = reopenTerminalsPlan([
            { id: 'g1', cwd: '/c/Work/orbit/src', spec: { cwd: 'C:\\Work\\orbit', personal: true, limited: true } },
            { id: 'g2', cwd: '/d', spec: { cwd: 'C:\\Work\\orbit', personal: true, limited: true } },
        ], 'C:\\Work\\orbit', 'D:\\Projects\\orbit', true);
        expect(plan.reopen.map((r) => r.cwd)).toEqual(['D:\\Projects\\orbit\\src', 'D:\\']);
        // Not on Linux, where /c is a folder like any other.
        expect(reopenTerminalsPlan([{ id: 'l1', cwd: '/c/x', spec: null }], '/srv/orbit', '/mnt/orbit').reopen[0]!.cwd).toBe('/c/x');
    });

    it('a designed tab that showed a terminal shows the reopened one in the same cell; nothing else in the tabs changes', () => {
        const raw = serializeTabs({ tabs: [
            { id: 'dev', name: 'Dev', layout: 'columns-2', cells: [{ kind: 'terminal', ref: 't1' }, { kind: 'files', ref: 't1' }] },
            { id: 'ops', name: 'Ops', layout: 'rows-2', cells: [{ kind: 'terminal', ref: 'other' }, { kind: 'terminal', ref: 't4' }] },
        ] });
        const next = retargetTerminalTabs(raw, new Map([['t1', 'n1'], ['t4', 'n4']]));
        expect(next).not.toBeNull();
        expect(parseTabs(next!).tabs).toEqual([
            { id: 'dev', name: 'Dev', layout: 'columns-2', cells: [{ kind: 'terminal', ref: 'n1' }, { kind: 'files', ref: 't1' }] },
            { id: 'ops', name: 'Ops', layout: 'rows-2', cells: [{ kind: 'terminal', ref: 'other' }, { kind: 'terminal', ref: 'n4' }] },
        ]);
        expect(retargetTerminalTabs(raw, new Map([['zz', 'n9']]))).toBeNull();
        expect(retargetTerminalTabs('not json', new Map([['t1', 'n1']]))).toBeNull();
    });
});
