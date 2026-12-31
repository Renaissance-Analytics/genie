import { describe, expect, it } from 'vitest';
import { configSync, type SyncTarget } from '../src/core/integrations.js';

/**
 * TYNN, GITHUB, CONFIG SYNC (§6.9) — the pure half.
 *
 * - GitHub is no longer two steps the person ticks (beta.33 item 25; the owner, 2026-10-20: "functional not some dumb
 *   list"): its real status, read from GitHub, is pinned in test/github-core.test.ts and test/github-account.test.ts.
 * - Config sync writes to FOUR independent targets; each reports its own result, and one failing
 *   never blocks or hides the others.
 */

describe('config sync — four independent targets', () => {
    const targets: SyncTarget[] = [
        { id: 'claude', label: 'Claude Code', write: async () => {} },
        { id: 'codex', label: 'Codex', write: async () => { throw new Error('config.toml is read-only'); } },
        { id: 'cursor', label: 'Cursor', write: async () => {} },
        { id: 'zed', label: 'Zed', write: async () => {} },
    ];

    it('writes every target and reports each result on its own; one failure neither blocks nor hides the others', async () => {
        const r = await configSync(targets, { GENIE_MCP_URL: 'http://127.0.0.1:4242' });
        expect(r.map((x) => [x.id, x.ok])).toEqual([['claude', true], ['codex', false], ['cursor', true], ['zed', true]]);
        expect(r.find((x) => x.id === 'codex')!.error).toBe('config.toml is read-only');
    });

    it('every target receives the same payload', async () => {
        const seen: unknown[] = [];
        const t: SyncTarget[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, write: async (payload) => { seen.push(payload); } }));
        await configSync(t, { k: 'v' });
        expect(seen).toEqual([{ k: 'v' }, { k: 'v' }, { k: 'v' }, { k: 'v' }]);
    });

    it('fewer or more than four targets is refused — the contract is four independent targets, not "some"', async () => {
        await expect(configSync(targets.slice(0, 3), {})).rejects.toThrow(/four/);
    });
});
