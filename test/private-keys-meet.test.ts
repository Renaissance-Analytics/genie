import { existsSync, linkSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GenCa, prepareKeys } from '../src/main/gen-ca.js';
import { isOwnerOnlyFile, useAclHelper, windowsHelper } from '../src/main/private-credentials.js';
import type { WindowsHelper } from '../src/main/windows-helper.js';
import { onceIssuer } from './support/once-issuer.js';

/**
 * TWO KEYS WRITTEN ONE RIGHT AFTER THE OTHER (Tynn #1397): two sites added at once make two certificates, and the second key takes the first one's place while the first one's permissions are
 * still being set. Each key's permissions go to that key's own file, so neither is taken for one that could not be made private, and the one that stays is the person's only.
 */
const seen = vi.hoisted(() => ({ held: null as Promise<void> | null, refuse: false, passes: [] as { was: string; is: string }[], begun: 0 }));
vi.mock('../src/main/store.js', async (original) => {
    const real = await original<typeof import('../src/main/store.js')>();
    const file = (path: string): string => { try { return `${statSync(path, { bigint: true }).ino} ${readFileSync(path, 'utf8').length > 0}`; } catch { return 'none'; } };
    return { ...real, makePrivate: async (...args: Parameters<typeof real.makePrivate>) => {
        const was = file(args[0]);
        seen.begun += 1;
        await seen.held;
        seen.passes.push({ was, is: file(args[0]) });
        await real.makePrivate(...args);
    } };
});
vi.mock('../src/main/private-credentials.js', async (original) => {
    const real = await original<typeof import('../src/main/private-credentials.js')>();
    return { ...real, restrictPrivateFile: async (path: string): Promise<void> => { if (seen.refuse) throw new Error('no permissions here'); await real.restrictPrivateFile(path); } };
});

let root: string, own: string, said: string[];
const log = (line: string): void => { said.push(line); };
const start = async (): Promise<GenCa> => {
    const ca = GenCa.open({ dir: own, v1Dirs: [], now: () => Date.now(), issuer: onceIssuer, keyFolder: await prepareKeys(own, log), log });
    await ca.settled(60_000);
    seen.passes = []; seen.begun = 0;
    return ca;
};
const leafKey = (): string => readFileSync(join(own, 'leaf.key'), 'utf8');
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'genie-keys-')); own = join(root, 'gen-ca'); said = []; seen.held = null; seen.refuse = false; });
afterEach(async () => { useAclHelper(undefined); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

describe('a key written while the one before gets its permissions', () => {
    it('leaves that one its own file to the end, and is the one that stays', async () => {
        const ca = await start();
        let go = (): void => {};
        seen.held = new Promise<void>((r) => { go = r; });
        ca.leafFor(['docs.gen']);
        const first = leafKey();
        ca.leafFor(['docs.gen', 'tynn.gen']);
        const second = leafKey();
        expect(second).not.toBe(first);
        expect(seen.begun, 'CONTROL: both are under way at once').toBe(2);
        go();
        await ca.settled(60_000);
        expect(seen.passes).toHaveLength(2);
        for (const pass of seen.passes) { expect(pass.was).toMatch(/ true$/); expect(pass.is).toBe(pass.was); }
        expect(leafKey()).toBe(second);
        expect(await isOwnerOnlyFile(join(own, 'leaf.key'))).toBe(true);
        expect(readdirSync(join(own, 'new'))).toEqual([]);
    }, 90_000);

    // Windows' own program for it, stopped at each of its steps until the next key has been written.
    it.runIf(process.platform === 'win32').each([
        ['before it looks at the file', '$attributes=[IO.File]::GetAttributes($path)'],
        ['before it sets them', '[IO.File]::SetAccessControl($path,$acl)'],
        ['before it reads them back', '$actual=[IO.File]::GetAccessControl($path)'],
    ])('on Windows, %s: neither fails, and the key is the person’s only', async (_when, step) => {
        const ca = await start();
        const real = windowsHelper(), at = join(root, 'at'), on = join(root, 'on');
        let stops = 0;
        const stopping = { run: (body: string, given: readonly string[] = []) => {
            if (stops > 0 || !body.includes(step)) return real.run(body, given);
            stops += 1;
            return real.run(body.replace(step, `[IO.File]::WriteAllText('${at}','x'); while(-not [IO.File]::Exists('${on}')) { Start-Sleep -Milliseconds 20 }; ${step}`), given);
        } };
        useAclHelper(stopping as unknown as WindowsHelper);
        const warned = vi.spyOn(console, 'warn'), errors = vi.spyOn(console, 'error');
        try {
            ca.leafFor(['docs.gen']);
            await vi.waitFor(() => { expect(existsSync(at)).toBe(true); }, { timeout: 60_000, interval: 20 });
            ca.leafFor(['docs.gen', 'tynn.gen']);
            const last = leafKey();
            writeFileSync(on, 'x');
            await ca.settled(60_000);
            expect(stops, 'CONTROL: it was stopped once').toBe(1);
            expect([...warned.mock.calls, ...errors.mock.calls].map((c) => String(c[0]))).toEqual([]);
            expect(leafKey()).toBe(last);
            expect(await isOwnerOnlyFile(join(own, 'leaf.key'))).toBe(true);
        } finally { warned.mockRestore(); errors.mockRestore(); }
    }, 180_000);
});

describe('what is still said, and what is left', () => {
    it.runIf(process.platform === 'win32')('a key that really cannot get its permissions is said, once for each, and works', async () => {
        const ca = await start();
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            seen.refuse = true;
            ca.leafFor(['docs.gen']);
            ca.leafFor(['docs.gen', 'tynn.gen']);
            await ca.settled(60_000);
            expect(errors.mock.calls.filter(([line]) => /could not make .*leaf[.]key.* private: no permissions here/.test(String(line)))).toHaveLength(2);
            expect(leafKey()).toContain('PRIVATE KEY');
            expect(readdirSync(join(own, 'new'))).toEqual([]);
        } finally { errors.mockRestore(); }
    }, 90_000);

    it('a second name a Genie that was ended left goes at the next start, and nothing else', async () => {
        const ca = await start();
        ca.leafFor(['docs.gen']);
        await ca.settled(60_000);
        linkSync(join(own, 'leaf.key'), join(own, 'new', 'leaf.key.7'));
        writeFileSync(join(own, 'new', 'other.txt'), 'x');
        const before = leafKey();
        await start();
        expect(readdirSync(join(own, 'new'))).toEqual(['other.txt']);
        expect(leafKey()).toBe(before);
    }, 90_000);
});
