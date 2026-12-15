import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import type { Headroom } from '../src/core/headroom.js';
import { UsageProbes, type UsageProbePorts } from '../src/core/usage-probe.js';
import { readClaudeUsage } from '../src/main/claude-usage-read.js';

/**
 * WHY A USAGE READ FAILED TRAVELS AS A CODE, NOT ONLY AS TEXT (Tynn #789). The owner's Accounts popover showed
 * `Could not read usage: Claude Code reported no usage for this account (the turn failed {"reason":"oauth_org_not_allowed",...`
 * — raw JSON, no plain words, no next step. The panel can only say something a person can act on if it knows WHICH failure
 * it was, so the read carries a code: the provider's own reason verbatim (prism-acp's TurnFailure.reason), or Genie's own
 * for a failure the provider never saw (a time-out, a CLI that ended, an account that cannot be read here).
 *
 * Driven end to end with prism-acp's REAL ClaudeDriver and the stand-in CLI (scripts/usage-on-switch-stub-claude.mjs), whose
 * `fail` makes a probe end as Claude Code ends a turn it may not run.
 */
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* the runner cleans up */ } } });
function folder(name: string): string { const d = mkdtempSync(join(tmpdir(), `genie-789-${name}-`)); dirs.push(d); return d; }
function standIn(status: Record<string, Record<string, unknown>>) {
    const dir = folder('stub');
    const script = join(dir, 'claude.mjs');
    copyFileSync(join(__dirname, '..', 'scripts', 'usage-on-switch-stub-claude.mjs'), script);
    writeFileSync(join(dir, 'status.json'), JSON.stringify(Object.fromEntries(Object.entries(status).map(([k, v]) => [k, { loggedIn: true, delayMs: 0, ...v }]))));
    return script;
}

describe('readClaudeUsage says which failure it was', () => {
    it("a turn Claude Code ends with oauth_org_not_allowed rejects with that reason as its code", async () => {
        const acct = folder('acct');
        const script = standIn({ [acct]: { fail: 'oauth_org_not_allowed' } });
        const read = readClaudeUsage({ configDir: acct, cwd: folder('cwd'), binary: process.execPath, binaryArgs: [script], timeoutMs: 20_000 });
        await expect(read).rejects.toMatchObject({ code: 'oauth_org_not_allowed' });
        // The raw detail is still there, for the "details" disclosure.
        await expect(read).rejects.toThrow(/oauth_org_not_allowed/);
    }, 30_000);

    it('a turn that reports no limit, and no failure, is "no-reading"', async () => {
        const acct = folder('acct');
        const script = standIn({ [acct]: { limit: null } });
        await expect(readClaudeUsage({ configDir: acct, cwd: folder('cwd'), binary: process.execPath, binaryArgs: [script], timeoutMs: 20_000 }))
            .rejects.toMatchObject({ code: 'no-reading' });
    }, 30_000);

    it('a CLI that never answers is "timeout"', async () => {
        const hang = join(folder('hang'), 'hang.cjs');
        writeFileSync(hang, 'setInterval(() => {}, 1000);');
        await expect(readClaudeUsage({ configDir: folder('acct'), cwd: folder('cwd'), binary: process.execPath, binaryArgs: [hang], timeoutMs: 1_500 }))
            .rejects.toMatchObject({ code: 'timeout' });
    }, 20_000);
});

const T0 = Date.UTC(2026, 11, 15, 9);
const account = (id: string): AccountRecord => ({
    id, provider: 'claude', label: id, labelEdited: false, home: '', legacy: false, createdAt: '2026-11-01T00:00:00Z',
    identity: { name: null, email: `${id}@example.test`, plan: 'max' }, configDir: `/accounts/${id}`,
});
function probes(over: Partial<UsageProbePorts>): UsageProbes {
    return new UsageProbes({
        read: async () => ({ plan: 'max', window: '7d', leftPct: 50, resetsAtMs: T0 + 3_600_000, over: false, windows: [] }) as Headroom,
        canRead: () => null, lastReadingAt: () => null, offer: () => {}, changed: () => {}, now: () => T0, ...over,
    });
}

describe('the probe keeps the failure\'s code beside its words', () => {
    it("a read rejected with a code: the state carries it, and the raw text as the detail", async () => {
        const p = probes({ read: async () => { throw Object.assign(new Error('Claude Code reported no usage (the turn failed: {"reason":"oauth_org_not_allowed"})'), { code: 'oauth_org_not_allowed' }); } });
        expect(await p.request(account('a'), { manual: true })).toBe('failed');
        expect(p.state('a')).toMatchObject({ state: 'failed', code: 'oauth_org_not_allowed', reason: expect.stringContaining('oauth_org_not_allowed') });
    });

    it('a read rejected with no code is "unknown", never a guess', async () => {
        const p = probes({ read: async () => { throw new Error('something nobody named'); } });
        await p.request(account('a'), { manual: true });
        expect(p.state('a')).toMatchObject({ state: 'failed', code: 'unknown', reason: 'something nobody named' });
    });

    it("an account that cannot be read here says which refusal it was", async () => {
        const p = probes({ canRead: () => ({ code: 'signed-out', detail: 'Claude Code says this account is not signed in' }) });
        await p.request(account('a'), { manual: true });
        expect(p.state('a')).toMatchObject({ state: 'failed', code: 'signed-out', reason: 'Claude Code says this account is not signed in' });
    });
});
