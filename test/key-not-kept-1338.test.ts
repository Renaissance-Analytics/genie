import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpServer } from '@particle-academy/prism-acp';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { noTynnWords } from '../src/core/take-over-tynn.js';
import { renewable, tynnKeyNote, tynnKeyWords } from '../src/core/tynn-key-state.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';
import { startWait } from '../src/main/start-wait.js';
import { TynnAccount } from '../src/main/tynn-account.js';

/*
 * GENIE CANNOT READ OR SAVE WHAT IT KEEPS OF AN AGENT'S TYNN KEY (Tynn #1338). The agent starts without its Tynn tools, and its page, its
 * chat, the mount and a Take Over say that, and what to do. The keychain is not blamed: it answered.
 */
const PROJECT = 'project-42';
let dir: string, atlas: AgentRecord, held: Map<string, string>, minted: number, keychain: boolean;
let whenListed: () => void;
/** Something that is not Genie's in that folder: every read and save of the file is refused, on every system. */
const inTheWay = () => join(dir, 'agent-credentials', 'not-genies');
const block = () => writeFileSync(inTheWay(), 'x');

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-not-kept-1338-'));
    mkdirSync(join(dir, 'workspace')); mkdirSync(join(dir, 'agent-credentials'));
    writeFileSync(join(dir, 'workspace', 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
    held = new Map(); minted = 0; keychain = true; whenListed = () => {};
    atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const agents: any[] = [];
beforeEach(() => { agents.length = 0; });
const tynn = {
    status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => 'user-7',
    request: async (path: string, init: { method: string; body?: any }) => {
        const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => JSON.parse(JSON.stringify(body)) as unknown });
        if (path.endsWith('/agents') && init.method === 'GET') { whenListed(); return answer(200, { project_id: PROJECT, agents }); }
        if (path.endsWith('/agents')) { const row = { id: 'remote-1', name: init.body.name, external_id: init.body.external_id, status: 'active', config: init.body.config, tokens: [] as unknown[] }; agents.push(row); return answer(201, { agent: row }); }
        if (path.endsWith('/agent-token')) {
            const publicId = String(++minted).padStart(26, '0');
            agents[0].tokens.push({ id: `key-${minted}`, public_id: publicId, active: true, last_used_at: null });
            return answer(200, { token: `rpk_${publicId}.${'a'.repeat(64)}`, agent: { id: 'remote-1', name: 'atlas' }, mcp_url: 'https://tynn.ai/mcp/tynn' });
        }
        return answer(404, {});
    },
};
const host = () => hostAgentKeys({
    vaultFile: join(dir, 'agent-credentials', 'agents.json'),
    keychain: {
        probe: async () => (keychain ? { ok: true as const } : { ok: false as const, reason: 'locked' }),
        get: async (n: string) => { const v = held.get(n); return v === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value: v }; },
        set: async (n: string, v: string) => { held.set(n, v); return { ok: true as const }; },
        delete: async (n: string) => { held.delete(n); return { ok: true as const }; },
    } as never,
    tynn: () => tynn as never, workspaces: () => [{ id: 'ws', path: join(dir, 'workspace') }], starts: startWait({ ms: 60_000 }),
} as never) as any;
const start = async (keys: any) => { const r = await keys(atlas, join(dir, 'workspace')); return { tools: (r.servers as readonly McpServer[]).some((s) => s.name === 'tynn'), note: r.note as string | null }; };

describe('what Genie keeps of the key cannot be read or saved', () => {
    const says = (text: string | null) => { expect(text).toContain('Restart Genie'); expect(text).not.toMatch(/keychain|keyring|next start/i); };

    it('it cannot be read: the page and the chat say so and what to do, and it is over once it can be', async () => {
        await start(host());
        const keys = host();
        block();
        const without = await start(keys);
        expect(without.tools).toBe(false);
        expect(keys.keyState(atlas.id)).toBe('not-kept');
        says(without.note);
        rmSync(inTheWay());
        expect(await start(keys)).toMatchObject({ tools: true });
        expect(keys.keyState(atlas.id)).toBeNull();
        expect(minted).toBe(1);
    }, 120_000);

    it('it cannot be saved: no key is asked for, and the same is said', async () => {
        const keys = host();
        whenListed = block;
        const without = await start(keys);
        expect(without.tools).toBe(false);
        expect(minted).toBe(0);
        expect(keys.keyState(atlas.id)).toBe('not-kept');
        says(without.note);
        whenListed = () => {}; rmSync(inTheWay());
        expect(await start(keys)).toMatchObject({ tools: true });
        expect(minted).toBe(1);
    }, 120_000);

    it('a click that mounts it hears that, not the keychain and no promise', async () => {
        block();
        says(await host().mount(atlas));
        expect(existsSync(inTheWay())).toBe(true);
    }, 120_000);

    it('a Take Over says it in its window', async () => {
        block();
        const keys = host();
        expect(await keys.takeOver(atlas)).toEqual({ server: null, why: 'not-kept' });
        expect(keys.keyState(atlas.id)).toBe('not-kept');
        says(noTynnWords('not-kept' as never));
    }, 120_000);

    it('CONTROL: a keychain that does not answer is still said as one', async () => {
        keychain = false;
        const keys = host();
        expect((await start(keys)).note).toMatch(/keychain/);
        expect(keys.keyState(atlas.id)).toBeNull();
        expect(await keys.takeOver(atlas)).toEqual({ server: null, why: 'storage' });
    }, 120_000);

    it('a new key is not the answer, so the page offers none', () => {
        expect(renewable('not-kept' as never)).toBe(false);
        says(tynnKeyWords('not-kept' as never)); says(tynnKeyNote('not-kept' as never));
    });
});

describe('a Tynn sign-in that cannot be saved', () => {
    const CODE = 'c'.repeat(64);
    const open = (credentials: unknown) => TynnAccount.open({
        file: join(dir, 'credentials', 'tynn.json'), host: () => 'https://tynn.example', credentials: credentials as never,
        secrets: { probe: async () => ({ ok: true as const }), get: async () => ({ kind: 'missing' as const }), set: async () => ({ ok: true as const }), delete: async () => ({ ok: true as const }) },
        cookies: { set: async () => {}, get: async () => null, clear: async () => {} },
        fetch: async (url) => {
            const body = url.endsWith('/api/v1/me')
                ? { user: { id: 'user-7', name: 'Sam', email: 'sam@example.test' }, pairing_token: `rpk_${'0'.repeat(26)}.${'b'.repeat(64)}`, pairing_scopes: [] } : {};
            return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body } as never;
        },
    });
    it('the store refuses: the sign-in says to restart Genie, not to look at the keychain', async () => {
        let refuse = false;
        const account = await open({ prepare: async () => { if (refuse) throw new Error('no'); }, migrate: async () => {}, write: async () => {} });
        refuse = true;
        const answer = await account.signIn(CODE);
        expect(answer).toMatchObject({ ok: false, reason: expect.stringContaining('Restart Genie') });
        expect(JSON.stringify(answer)).not.toMatch(/keychain/);
    });
});
