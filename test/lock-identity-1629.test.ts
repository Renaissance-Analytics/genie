import { readFileSync } from 'node:fs';
import { fileLockIdentityStatus } from '@particle-academy/prism-harness';
import { expect, it } from 'vitest';
import { lockIdentityLine } from '../src/main/lock-identity-line.js';

/**
 * WHEN THIS COMPUTER'S START CANNOT BE READ (Tynn #1629): prism-harness reads it for the locks of the chat files. Where Windows refuses the
 * reading, each write tries again and waits, and the host's log did not say so.
 */
const status = (code: string | null) => ({ code, sampled: code === null, sample_duration_ms: 7_412.6, retry_after_ms: 30_000 }) as unknown as ReturnType<typeof fileLockIdentityStatus>;

it('a reading that failed is one line in the log: what may wait, how long this one took, when it is tried again, and that the reason is not known', () => {
    expect(lockIdentityLine(status('file_lock_identity_unavailable'))).toBe('lock identity not read: this computer refused or did not answer the reading of its start (took 7413 ms, tried again after 30000 ms). Every chat write may wait for it; the reason is not known.');
});
it('with no time for another try the line names none', () => {
    expect(lockIdentityLine({ ...status('file_lock_identity_unavailable'), retry_after_ms: null })).toBe('lock identity not read: this computer refused or did not answer the reading of its start (took 7413 ms). Every chat write may wait for it; the reason is not known.');
});
it('a reading that worked says nothing', () => {
    expect(lockIdentityLine(status(null))).toBeNull();
});
it('CONTROL: the package answers with these fields, and asking starts nothing', () => {
    const now = fileLockIdentityStatus();
    expect(now).toMatchObject({ sample_duration_ms: expect.any(Number) });
    expect('code' in now && 'retry_after_ms' in now).toBe(true);
    expect(fileLockIdentityStatus().sampled).toBe(now.sampled);
});
it('the host says it once, after it has waited for the reading', () => {
    const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(src.match(/await lockIdentity;\s*const identityLine = lockIdentityLine\(fileLockIdentityStatus\(\)\);\s*if \(identityLine !== null\) lifecycleLog\(identityLine\);/g) ?? []).toHaveLength(1);
    expect(src.match(/lockIdentityLine\(/g) ?? []).toHaveLength(1);
});
