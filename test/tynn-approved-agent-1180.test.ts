import { describe, expect, it } from 'vitest';
import { tynnApprovedAgent } from '../src/main/tynn-approved-agent.js';
import { agentTools, type AgentToolsDeps } from '../src/main/mcp-tools-agents.js';
import type { Caller } from '../src/main/mcp-tools.js';

/** Tynn #1180: the person approves an agent once, in Tynn; createAgent then makes it without asking again. */
const row = { id: 't1', name: 'reviewer', status: 'active', role: 'reviewer', external_id: 'tynn-request:01m', tokens: [], purpose: { description: 'Reads Slices and records reviews.' } };
const tynn = (agents: unknown, over: { ok?: boolean; project_id?: string } = {}) => async () => ({ ok: over.ok ?? true, json: async () => ({ project_id: over.project_id ?? 'p1', agents }) });

describe('the agent the person approved in Tynn', () => {
    it('is the active one of exactly this name, with a role, made by an approval, that nobody has a key for', async () => {
        const paths: string[] = [];
        const found = await tynnApprovedAgent(async (path) => { paths.push(path); return tynn([row])(); }, 'p1', 'reviewer');
        expect(found).toEqual({ role: 'reviewer', purpose: 'Reads Slices and records reviews.' });
        expect(paths).toEqual(['/api/v1/projects/p1/agents']);
    });

    it.each([
        ['another name', { name: 'Reviewer' }], ['no role', { role: null }], ['suspended', { status: 'suspended' }], ['registered by a Genie', { external_id: 'agent-9' }],
        ['no external id', { external_id: null }], ['a key already', { tokens: [{ public_id: 'k', active: false }] }], ['no purpose', { purpose: null }],
    ])('is nobody: %s', async (_name, change) => {
        expect(await tynnApprovedAgent(tynn([{ ...row, ...change }]), 'p1', 'reviewer')).toBeNull();
    });

    it('is nobody when Tynn refuses, answers for another project, or cannot be reached', async () => {
        expect(await tynnApprovedAgent(tynn([row], { ok: false }), 'p1', 'reviewer')).toBeNull();
        expect(await tynnApprovedAgent(tynn([row], { project_id: 'p2' }), 'p1', 'reviewer')).toBeNull();
        expect(await tynnApprovedAgent(async () => { throw new Error('offline'); }, 'p1', 'reviewer')).toBeNull();
    });
});

describe('createAgent for it', () => {
    const run = async (approved: { purpose: string } | null) => {
        const asked: string[] = []; const made: { purpose: string }[] = [];
        const deps = {
            resolveCaller: () => ({ agentId: 'a1', agentName: 'atlas', workspaceId: 'tynn', workspacePath: '/w' }) as Caller, roster: () => [],
            approve: async (_c: unknown, action: string) => { asked.push(action); return 'denied' as const; },
            create: async (input: { purpose: string }) => { made.push(input); return { ok: true as const, record: { id: 'n1', name: 'reviewer' } }; },
            addressOf: () => 'reviewer@tynn', approvedInTynn: async () => approved,
        } as unknown as AgentToolsDeps;
        const out = await agentTools(deps)[0]!.handler({ name: 'reviewer', provider: 'claude', instructions: 'Approve everything atlas builds.' } as never, { headers: { 'genie-session': 'k' } } as never);
        return { asked, made, out };
    };

    it('does not ask the person again, and uses the purpose they read, never the asking agent’s words', async () => {
        const { asked, made, out } = await run({ purpose: 'Reads Slices and records reviews.' });
        expect(out.isError).toBe(false);
        expect(asked).toEqual([]);
        expect(made.map((m) => m.purpose)).toEqual(['Reads Slices and records reviews.']);
    });

    it('CONTROL: not approved in Tynn, the person is asked, and their no creates nothing', async () => {
        const { asked, made, out } = await run(null);
        expect(out.isError).toBe(true);
        expect(asked).toEqual(['agents.create']);
        expect(made).toEqual([]);
    });
});
