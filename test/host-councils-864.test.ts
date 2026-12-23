import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyDataPath } from '../src/main/data-root.js';
import { HostCouncils, councilOwner } from '../src/main/host-councils.js';
import { HostRegistry } from '../src/main/host-registry.js';

/* genie-host's hold on its councils (Tynn #864): opened when they are first needed, and told when a member's proof may have lapsed. */

const dirs: string[] = [];
const held: HostCouncils[] = [];
afterEach(() => {
    for (const h of held.splice(0)) h.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const kept = new Map<string, string>();
const keychain = {
    get: async (name: string) => (kept.has(name) ? { kind: 'value' as const, value: kept.get(name)! } : { kind: 'missing' as const }),
    set: async (name: string, value: string) => { kept.set(name, value); return { ok: true as const }; },
    delete: async (name: string) => { kept.delete(name); return { ok: true as const }; },
};
const RULES = {
    owners: ['p1'], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_votes: false,
    owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners',
} as const;

describe('HostCouncils', () => {
    it('makes no file until a council is made, and suspends members when it is told to look', async () => {
        const home = mkdtempSync(join(tmpdir(), 'genie-host-councils-'));
        dirs.push(home);
        const agents = new Set(['a1']);
        const said: string[] = [];
        const start = () => { const h = new HostCouncils({ home, keychain, registered: (id) => agents.has(id), owner: () => ({ kind: 'person', id: 'p1' }), log: (line) => said.push(line), env: async () => [] }); held.push(h); return h; };
        const councils = start();
        const file = join(home, 'runtime', 'councils.db');
        await councils.recheck();
        expect(existsSync(file)).toBe(false);
        const { id } = await councils.store().createCouncil({ name: 'x', domain: 'y', subjects: [], charter: RULES });
        await councils.store().admit(id, { agent: 'a1' });
        expect(existsSync(file)).toBe(true);
        councils.close();
        // The next start, with the agent gone: the file is there, so it is looked at.
        agents.clear();
        const next = start();
        await next.recheck();
        expect(next.store().members(id)[0]!.state).toBe('suspended');
        expect(said).toEqual([]);
    });

    it('its file is state of this machine: the key that signed it stays in this keychain', () => {
        for (const p of ['runtime/councils.db', 'runtime/councils.db-wal']) expect(classifyDataPath(p), p).toMatchObject({ kind: 'state', travels: false });
    });

    it('who is signed in: a person Tynn has confirmed; nobody; or not known yet', () => {
        expect(councilOwner(null)).toEqual({ kind: 'unknown' });
        expect(councilOwner({ userId: () => 'p1', savedUserId: () => 'p1' })).toEqual({ kind: 'person', id: 'p1' });
        expect(councilOwner({ userId: () => null, savedUserId: () => 'p1' })).toEqual({ kind: 'unknown' });
        expect(councilOwner({ userId: () => null, savedUserId: () => null })).toEqual({ kind: 'none' });
    });

    it('an agent asleep in a hibernated workspace is still registered; a removed one is not', async () => {
        const registry = new HostRegistry({
            readWorkspaces: async () => [{ id: 'w1', path: '/w1', asleep: true }] as never,
            readAgents: async () => [{ id: 'a1', workspaceId: 'w1', name: 'a' }] as never,
        });
        await registry.refresh();
        expect(registry.listAgents()).toEqual([]);
        expect(registry.registered('a1')).toBe(true);
        expect(registry.registered('a2')).toBe(false);
    });

    it('genie-host looks again when the Tynn account or the registry changes, and closes it', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/new HostCouncils\(\{[^}]*registered: \(id\) => hostRegistry\.registered\(id\)/s);
        expect(host).toMatch(/tynnOpening\.then\(\(account\) => \{ account\.onChange\(\(\) => \{ void councils\.recheck\(\); \}\); void councils\.recheck\(\); \}/);
        expect(host).toMatch(/workspacesListeners\.add\(\(\) => \{ void councils\.recheck\(\); \}\)/);
        expect(host).toMatch(/councils\.close\(\)/);
    });
});
