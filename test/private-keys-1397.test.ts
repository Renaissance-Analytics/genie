import { chmodSync, closeSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CA_VALIDITY_MS, RENEW_MARGIN_MS } from '../src/core/gen-ca.js';
import { GenCa, prepareKeys, V1_CA_FILES, x509Issuer } from '../src/main/gen-ca.js';
import { isOwnerOnlyFile } from '../src/main/private-credentials.js';

/**
 * THE KEYS OF GENIE'S CERTIFICATE AUTHORITY BELONG TO THE PERSON WHO RUNS IT (Tynn #1397): each new one is written in a folder that
 * is theirs only and moved to its place, and one an earlier Genie left is made theirs at start, with the same certificate. Local
 * sites work also where that cannot be done.
 */
const seen = vi.hoisted(() => ({ keys: [] as string[], noPermissions: false, held: null as Promise<void> | null, restricted: 0 }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    return { ...real, writeFileSync: (...args: Parameters<typeof real.writeFileSync>) => { if (String(args[1]).includes('PRIVATE KEY')) seen.keys.push(String(args[0])); real.writeFileSync(...args); } };
});
vi.mock('../src/main/private-credentials.js', async (original) => {
    const real = await original<typeof import('../src/main/private-credentials.js')>();
    const refusing = <A>(work: (given: A) => Promise<void>) => async (given: A): Promise<void> => { if (seen.noPermissions) throw new Error('no permissions here'); await work(given); };
    return { ...real, restrictPrivateFile: refusing(real.restrictPrivateFile), restrictPrivateDirectories: refusing(real.restrictPrivateDirectories) };
});
vi.mock('../src/main/store.js', async (original) => {
    const real = await original<typeof import('../src/main/store.js')>();
    return { ...real, makePrivate: async (...args: Parameters<typeof real.makePrivate>) => { await seen.held; await real.makePrivate(...args); seen.restricted += 1; } };
});

let root: string, opened: GenCa[] = [], own: string, clock: number, said: string[];
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'genie-keys-')); own = join(root, 'gen-ca'); clock = Date.now(); said = []; seen.keys = []; seen.noPermissions = false; seen.held = null; opened = []; });
afterEach(async () => { for (const ca of opened) await ca.settled(); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
const log = (line: string): void => { said.push(line); };
const start = async (v1Dirs: string[] = []): Promise<GenCa> => { const keyFolder = await prepareKeys(own, log); const ca = GenCa.open({ dir: own, v1Dirs, now: () => clock, keyFolder, log }); opened.push(ca); return ca; };
/** As an earlier Genie made them: with no folder for the keys. */
const earlier = (dir = own): GenCa => { const ca = GenCa.open({ dir, v1Dirs: [], now: () => clock }); ca.leafFor(['docs.gen']); for (const key of ['ca.key', 'leaf.key']) if (process.platform !== 'win32') chmodSync(join(dir, key), 0o644); seen.keys = []; return ca; };
const both = async (): Promise<boolean[]> => [await isOwnerOnlyFile(join(own, 'ca.key')), await isOwnerOnlyFile(join(own, 'leaf.key'))];
const inTheirs = (): string[] => seen.keys.map((path) => (dirname(path) === join(own, 'new') ? basename(path) : path));
const bytes = (name: string): string => readFileSync(join(own, name), 'utf8');

describe('a new key', () => {
    it('is written in the person’s own folder and moved from there: a new authority, a new leaf, and one for other sites', async () => {
        const ca = await start();
        expect(ca.source).toBe('created');
        ca.leafFor(['docs.gen']);
        expect(ca.leafFor(['docs.gen', 'tynn.gen']).issued).toBe('hosts-changed');
        expect(inTheirs()).toEqual(['ca.key', 'leaf.key', 'leaf.key']);
        await ca.settled(30_000);
        expect(readdirSync(join(own, 'new'))).toEqual([]);
        await vi.waitFor(async () => { expect(await both()).toEqual([true, true]); }, { timeout: 30_000, interval: 200 });
        if (process.platform !== 'win32') expect(statSync(join(own, 'new')).mode & 0o777).toBe(0o700);
        expect(said.filter((line) => !line.includes('created a new CA'))).toEqual([]);
    }, 60_000);

    it('taken over from Genie 1, or renewed, the same', async () => {
        const v1 = join(root, 'host-gen'); await mkdir(v1);
        const made = x509Issuer.ca(clock);
        writeFileSync(join(v1, V1_CA_FILES.cert), made.certPem); writeFileSync(join(v1, V1_CA_FILES.key), made.keyPem);
        seen.keys = [];
        const adopted = await start([v1]);
        expect(adopted.source).toBe('adopted-v1');
        expect(bytes('ca.key')).toBe(made.keyPem);
        expect(inTheirs()).toEqual(['ca.key']);
        clock += CA_VALIDITY_MS - RENEW_MARGIN_MS + 86_400_000;
        const renewed = await start();
        expect(renewed.thumbprint).not.toBe(adopted.thumbprint);
        expect(inTheirs()).toEqual(['ca.key', 'ca.key']);
        await vi.waitFor(async () => { expect(await isOwnerOnlyFile(join(own, 'ca.key'))).toBe(true); }, { timeout: 30_000, interval: 200 });
    }, 60_000);

    it('never goes into a file that was in that folder before', async () => {
        await mkdir(join(own, 'new'), { recursive: true });
        writeFileSync(join(own, 'new', 'ca.key'), 'older');
        const held = openSync(join(own, 'new', 'ca.key'), 'r');
        try {
            await start();
            expect(bytes('ca.key')).toContain('PRIVATE KEY');
            const there = Buffer.alloc(100);
            expect(there.toString('utf8', 0, readSync(held, there, 0, 100, 0))).toBe('older');
        } finally { closeSync(held); }
    }, 60_000);
});

describe('a key whose own permissions are still on their way', () => {
    /** A start with every permission held back, until `go`. */
    const held = async (): Promise<{ ca: GenCa; go: () => void }> => {
        const ca = await start(); await ca.settled();
        let go = (): void => {};
        seen.held = new Promise<void>((r) => { go = r; });
        return { ca, go };
    };
    it('is waited for: the last one written too', async () => {
        const { ca, go } = await held();
        const before = seen.restricted;
        ca.leafFor(['docs.gen']);
        let settled = false;
        const all = ca.settled(60_000).then(() => { settled = true; });
        // The second one has a wait of its own, which outlasts the first's.
        let last = (): void => {};
        seen.held = new Promise<void>((r) => { last = r; });
        ca.leafFor(['docs.gen', 'tynn.gen']);
        go();
        await vi.waitFor(() => { expect(seen.restricted).toBe(before + 1); }, { timeout: 30_000, interval: 20 });
        await new Promise((r) => { setTimeout(r, 50); });
        expect(settled).toBe(false);
        last(); await all;
        expect(seen.restricted).toBe(before + 2);
        expect(await both()).toEqual([true, true]);
    }, 60_000);

    it('is not waited for without end', async () => {
        const { ca, go } = await held();
        ca.leafFor(['docs.gen']);
        await ca.settled(20);
        expect(bytes('leaf.key')).toContain('PRIVATE KEY');
        go();
    }, 60_000);

    it('is waited for when hosting shuts down', () => {
        expect(readFileSync('src/main/hosting-compose.ts', 'utf8')).toContain('const settled = async () => { await Promise.all([portAllocator?.settled(), genCaOpened?.ca?.settled()]); };');
    });
});

describe('the keys an earlier Genie left', () => {
    it('are the person’s only after the start, with the same certificates and nothing new issued', async () => {
        const was = earlier(), files = ['ca.crt', 'ca.key', 'leaf.crt', 'leaf.key'], texts = files.map(bytes);
        expect(await both(), 'CONTROL: they were not').toEqual([false, false]);
        const ca = await start();
        expect(await both()).toEqual([true, true]);
        expect([ca.source, ca.thumbprint, ca.leafFor(['docs.gen']).issued]).toEqual(['own', was.thumbprint, null]);
        expect(files.map(bytes)).toEqual(texts);
        expect(seen.keys).toEqual([]);
        expect(await isOwnerOnlyFile(join(own, 'ca.crt')), 'the certificate is no secret: whoever installs it reads it').toBe(false);
    }, 60_000);
});

describe('local sites go on', () => {
    it('where nothing can be made private: it is said, and the keys are written as before', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const was = earlier();
            seen.noPermissions = true;
            const ca = await start();
            expect(ca.thumbprint).toBe(was.thumbprint);
            expect(ca.leafFor(['docs.gen', 'tynn.gen']).issued).toBe('hosts-changed');
            expect(bytes('leaf.key')).toContain('PRIVATE KEY');
            // Elsewhere than on Windows a file is made private by its mode, and only the folder is refused here.
            expect(said.filter((line) => line.includes('no permissions here'))).toHaveLength(1);
            await vi.waitFor(() => { expect(errors.mock.calls.filter(([line]) => String(line).includes('could not make')).length).toBe(process.platform === 'win32' ? 3 : 0); });
        } finally { errors.mockRestore(); }
    }, 60_000);

    it('when that folder went away under a running Genie', async () => {
        const ca = await start();
        ca.leafFor(['docs.gen']);
        rmSync(join(own, 'new'), { recursive: true });
        expect(ca.leafFor(['docs.gen', 'tynn.gen']).issued).toBe('hosts-changed');
        expect(bytes('leaf.key')).toContain('PRIVATE KEY');
        expect(said.join('\n')).toContain('leaf.key');
        expect(said.join('\n')).not.toContain('PRIVATE KEY');
        await vi.waitFor(async () => { expect(await isOwnerOnlyFile(join(own, 'leaf.key'))).toBe(true); }, { timeout: 30_000, interval: 200 });
    }, 60_000);

    it('and hosting prepares the keys before it opens the authority', () => {
        const compose = readFileSync('src/main/hosting-compose.ts', 'utf8');
        const prepared = compose.indexOf('const keyFolder = await prepareKeys(caDir,'), opened = compose.indexOf('openGenCa({ caDir, keyFolder,');
        expect(prepared).toBeGreaterThan(0);
        expect(opened).toBeGreaterThan(prepared);
    });
});
