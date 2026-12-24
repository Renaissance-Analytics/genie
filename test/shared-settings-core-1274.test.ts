import { describe, expect, it } from 'vitest';
import { acceptedWider, onlyMaintainerIn, splitShared, stillShared, widerLine } from '../src/core/shared-agent-settings.js';

/** The settings of a shared agent, as a machine that mounts it takes them (Tynn #1274). */
const fresh = { provider: 'claude', accessScope: 'self' } as const;

describe('which shared settings apply by themselves', () => {
    it('working without asking, and messages from every workspace, are the person’s to accept; the rest applies', () => {
        expect(splitShared({ permissions: 'edits', mode: 'automated', autoApprove: true, accessScope: 'all', model: 'opus' }, fresh)).toEqual({
            plain: { permissions: 'edits', mode: 'automated', model: 'opus' }, wider: { autoApprove: true, accessScope: 'all' },
        });
    });

    it('the same or narrower applies: nothing to accept', () => {
        expect(splitShared({ permissions: 'all', mode: 'manual', autoApprove: false, accessScope: 'self' }, fresh)).toEqual({ plain: { permissions: 'all', mode: 'manual', autoApprove: false, accessScope: 'self' }, wider: {} });
        expect(splitShared({ permissions: 'ask', accessScope: 'none' }, fresh).wider).toEqual({});
        expect(splitShared({ accessScope: 'specific' }, fresh).wider).toEqual({});
    });

    it('what the agent already has here is not wider', () => {
        expect(splitShared({ autoApprove: true, accessScope: 'all' }, { ...fresh, autoApprove: true, accessScope: 'all' }).wider).toEqual({});
    });

    it('it is measured against what THIS agent has: more tools, or more reach, than that', () => {
        const narrow = { provider: 'claude', permissions: 'edits', accessScope: 'none' } as const;
        expect(splitShared({ permissions: 'ask', accessScope: 'self' }, narrow).wider).toEqual({ permissions: 'ask', accessScope: 'self' });
        expect(splitShared({ permissions: 'all', accessScope: 'specific' }, narrow).wider).toEqual({ permissions: 'all', accessScope: 'specific' });
        // The tool setting is Claude's alone.
        expect(splitShared({ permissions: 'all' }, { ...narrow, provider: 'codex' }).wider).toEqual({});
    });
});

describe('the line on the mount step', () => {
    it('names every setting in plain words', () => {
        expect(widerLine({ autoApprove: true })).toBe('Shared in Tynn: works without asking you first.');
        expect(widerLine({ autoApprove: true, accessScope: 'all' })).toBe('Shared in Tynn: works without asking you first and takes messages from agents in every workspace.');
        expect(widerLine({ autoApprove: true, permissions: 'all', accessScope: 'self' })).toBe('Shared in Tynn: works without asking you first, may use every tool and takes messages from agents in this workspace.');
    });

    it('what was accepted counts only for the settings that were named, at the value that was shown', () => {
        expect(stillShared({ autoApprove: true, accessScope: 'all' }, { autoApprove: true, accessScope: 'all' })).toEqual({ autoApprove: true, accessScope: 'all' });
        expect(stillShared({ autoApprove: true }, { autoApprove: true, accessScope: 'all' })).toEqual({ autoApprove: true });
        expect(stillShared({ accessScope: 'self' }, { accessScope: 'all' })).toEqual({});
    });

    it('an accept is read as given, and nothing else is one', () => {
        expect(acceptedWider({ autoApprove: true, accessScope: 'all', mode: 'automated' })).toEqual({ autoApprove: true, accessScope: 'all' });
        for (const raw of [undefined, null, true, 'all', [], {}, { autoApprove: 'yes' }, { accessScope: 'none' }, { permissions: 'edits' }]) expect(acceptedWider(raw)).toBeNull();
    });
});

describe('is this person the only one who can change the project’s agents', () => {
    const answer = (members: unknown, owner = 'User') => ({ project_id: 'p1', details: { identity: { owner_type: owner }, members } });
    const me = { id: 'u1', role: 'owner' };

    it('yes for the owner of a personal project, alone or with members who cannot change agents', () => {
        expect(onlyMaintainerIn(answer([me]), 'p1', 'u1')).toBe(true);
        expect(onlyMaintainerIn(answer([me, { id: 'u2', role: 'contributor' }, { id: 'u3', role: 'viewer' }, { id: 'u4', role: 'client' }]), 'p1', 'u1')).toBe(true);
    });

    it('no when someone else can, or may', () => {
        for (const other of [{ id: 'u2', role: 'maintainer' }, { id: 'u2', role: 'member' }, { id: 'u2' }, null]) expect(onlyMaintainerIn(answer([me, other]), 'p1', 'u1')).toBe(false);
        expect(onlyMaintainerIn(answer([{ id: 'u2', role: 'owner' }]), 'p1', 'u1')).toBe(false);
    });

    it('no for an organization’s or a team’s project: the answer does not list everyone who can', () => {
        expect(onlyMaintainerIn(answer([me], 'Organization'), 'p1', 'u1')).toBe(false);
        expect(onlyMaintainerIn(answer([me], 'Team'), 'p1', 'u1')).toBe(false);
    });

    it('no when the answer is not this project’s, or not an answer', () => {
        expect(onlyMaintainerIn(answer([me]), 'p2', 'u1')).toBe(false);
        for (const raw of [null, {}, { project_id: 'p1' }, { project_id: 'p1', details: null }, answer(null), answer([])]) expect(onlyMaintainerIn(raw, 'p1', 'u1')).toBe(false);
    });
});
