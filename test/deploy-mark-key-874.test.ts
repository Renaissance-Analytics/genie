import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { deployHost } from '../src/main/deploy-host.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';

/**
 * THE KEY FOR THE MARKS OUTLIVES A START (Tynn #874). A mark stands for a value in a plan that waits, and in the state it was made against: with
 * another key each value would seem to have changed. The keychain here is a stand-in.
 */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function machine() {
    const home = mkdtempSync(join(tmpdir(), 'deploy-marks-')), held = new Map<string, string>(), log: string[] = [], state = { answers: true, keeps: true };
    dirs.push(home);
    const keychain = {
        get: async (n: SecretName): Promise<KeychainRead> => (!state.answers ? { kind: 'unavailable', reason: 'it is locked' } : held.has(n) ? { kind: 'value', value: held.get(n)! } : { kind: 'missing' }),
        set: async (n: SecretName, v: string): Promise<KeychainResult> => { if (!state.keeps) return { ok: false, reason: 'it is full' }; held.set(n, v); return { ok: true }; },
        delete: async (n: SecretName): Promise<KeychainResult> => { held.delete(n); return { ok: true }; },
    };
    const start = async () => {
        const host = deployHost({ home, adapters: [], fetch: async () => { throw new Error('nothing is asked here'); }, repos: async () => ({ ok: true, repos: [] }), agentId: () => null, tell: async () => undefined, log: (line) => { log.push(line); }, keychain });
        await host.sessions.ready();
        const mark = host.sessions.mark('acc-1', 'PORT', '80');
        host.stop();
        return mark;
    };
    return { start, held, log, state };
}

describe('the marks of this machine', () => {
    it('two starts give a value the same mark; another machine gives another', async () => {
        const one = machine(), first = await one.start();
        expect(await one.start()).toBe(first);
        expect(await machine().start()).not.toBe(first);
    });

    it('a keychain that does not answer: its key is not written over, and the next start has it again', async () => {
        const m = machine(), first = await m.start(), kept = [...m.held];
        m.state.answers = false;
        expect(await m.start()).not.toBe(first);
        expect([[...m.held], m.log.join()]).toEqual([kept, expect.stringContaining('it is locked')]);
        m.state.answers = true;
        expect(await m.start()).toBe(first);
    });

    it('one that keeps nothing: it works for this start, says so, and the log has no key', async () => {
        const m = machine();
        m.state.keeps = false;
        const mark = await m.start();
        expect([mark.length, m.log]).toEqual([64, [expect.stringContaining('it is full')]]);
        expect(m.log.join()).not.toMatch(/[0-9a-f]{64}/);
    });
});
