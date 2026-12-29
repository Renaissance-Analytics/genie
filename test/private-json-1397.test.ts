import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepDoctorEndpoint } from '../src/main/doctor-mcp.js';
import { GithubAccount, githubSealedSources } from '../src/main/github-account.js';
import { isOwnerOnlyFile } from '../src/main/private-credentials.js';
import { PRIVATE_FILE, writeJsonAtomic } from '../src/main/store.js';
import { workstationKeyStore, workstationSealedSources } from '../src/main/workstation-identity.js';
import { fakeKeychain } from './helpers/tynn-storage.js';

/**
 * GENIE'S OWN PRIVATE FILES BELONG TO THE PERSON WHO RUNS IT FROM THEIR START (Tynn #1397): the file a text goes into is the
 * person's only while it is still empty, and has its name only once it is whole.
 */
const TEXT = 'text-0123456789abcdef';
const seen = vi.hoisted(() => ({ watched: false, writes: [] as Array<{ path: string; own: boolean }>, noPermissions: false, full: false }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const look = async (path: unknown, text: unknown): Promise<void> => {
        if (!seen.watched || typeof path !== 'string' || !String(text).includes(TEXT)) return;
        const { isOwnerOnlyFile: own } = await import('../src/main/private-credentials.js');
        seen.writes.push({ path, own: await own(path) });
    };
    return {
        ...real,
        writeFile: async (...args: Parameters<typeof real.writeFile>) => { await look(args[0], args[1]); await real.writeFile(...args); },
        open: async (...args: Parameters<typeof real.open>) => {
            const handle = await real.open(...args);
            const write = handle.writeFile.bind(handle);
            return Object.assign(handle, { writeFile: async (...given: Parameters<typeof write>) => { await look(args[0], given[0]); if (seen.full) throw new Error('no space left'); await write(...given); } });
        },
    };
});
vi.mock('../src/main/private-credentials.js', async (original) => {
    const real = await original<typeof import('../src/main/private-credentials.js')>();
    const refusing = <T extends (path: string) => Promise<void>>(work: T) => async (path: string): Promise<void> => { if (seen.noPermissions) throw new Error('no permissions here'); await work(path); };
    return { ...real, createPrivateFile: refusing(real.createPrivateFile), restrictPrivateFile: refusing(real.restrictPrivateFile) };
});
const watching = async (run: () => Promise<unknown>): Promise<boolean[]> => {
    seen.writes = []; seen.watched = true;
    try { await run(); } finally { seen.watched = false; }
    return seen.writes.map((w) => w.own);
};

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-private-json-')); seen.noPermissions = false; seen.full = false; });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); });

describe('a private JSON file', () => {
    it.each([['new', false], ['there before', true]])('is the person’s only when its text goes in, and after: %s', async (_what, before) => {
        const file = join(dir, 'services.json');
        if (before) { await writeFile(file, '{}'); if (process.platform !== 'win32') await chmod(file, 0o644); }
        expect(await watching(() => writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE))).toEqual([true]);
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ text: TEXT });
        expect(await isOwnerOnlyFile(file)).toBe(true);
        expect(await readdir(dir)).toEqual(['services.json']);
    }, 60_000);

    it('CONTROL: one that is not private is as open as its folder makes it, and the look sees that', async () => {
        const file = join(dir, 'open.json');
        expect(await watching(() => writeJsonAtomic(file, { text: TEXT }))).toEqual([false]);
        expect(await isOwnerOnlyFile(file)).toBe(false);
    }, 60_000);

    it('never goes into a file that was there beside it', async () => {
        const file = join(dir, 'services.json');
        const beside = Array.from({ length: 40 }, (_, n) => `services.json.${process.pid}.${n + 1}.tmp`);
        for (const name of beside) await writeFile(join(dir, name), 'older');
        await writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE);
        expect((await readdir(dir)).sort()).toEqual([...beside, 'services.json'].sort());
        for (const name of beside) expect(await readFile(join(dir, name), 'utf8'), name).toBe('older');
    }, 60_000);

    it('is not written where it cannot be made private: the old one stays, and nothing is left beside it', async () => {
        const file = join(dir, 'services.json');
        await writeFile(file, '{"old":true}');
        seen.noPermissions = true;
        const writes = await watching(() => expect(writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE)).rejects.toThrow('no permissions here'));
        expect(writes, 'the text was written nowhere').toEqual([]);
        expect(await readFile(file, 'utf8')).toBe('{"old":true}');
        expect(await readdir(dir)).toEqual(['services.json']);
        seen.noPermissions = false;
        await writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE);
        expect(JSON.parse(await readFile(file, 'utf8')), 'CONTROL: the next write goes through').toEqual({ text: TEXT });
    }, 60_000);

    it('leaves nothing beside it when the write itself fails, and the old one stays', async () => {
        const file = join(dir, 'services.json');
        await writeFile(file, '{"old":true}');
        seen.full = true;
        await expect(writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE)).rejects.toThrow('no space left');
        expect(await readFile(file, 'utf8')).toBe('{"old":true}');
        expect(await readdir(dir)).toEqual(['services.json']);
    }, 60_000);

    // Windows' own programs read a path of up to 259 characters, and the name a file is written under is longer than its own.
    it('is written in a folder with a long path too', async () => {
        const folder = join(dir, 'f'.repeat(224 - dir.length)), file = join(folder, 'services.json');
        expect(file.length).toBe(239);
        await mkdir(folder);
        await writeJsonAtomic(file, { text: TEXT }, PRIVATE_FILE);
        expect(await isOwnerOnlyFile(file)).toBe(true);
        expect(await readdir(folder)).toEqual(['services.json']);
    }, 60_000);

    it('written by many at once holds the last, and is the person’s only', async () => {
        const file = join(dir, 'services.json');
        await Promise.all(Array.from({ length: 8 }, (_, n) => writeJsonAtomic(file, { n }, PRIVATE_FILE)));
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ n: 7 });
        expect(await isOwnerOnlyFile(file)).toBe(true);
        expect(await readdir(dir)).toEqual(['services.json']);
    }, 60_000);
});

describe('the file doctor mode leaves for Claude Code', () => {
    const endpoint = { url: 'http://127.0.0.1:4100/mcp', token: TEXT };

    it('is the person’s only when its text goes in, and after', async () => {
        const file = join(dir, 'doctor-mcp.json');
        await writeFile(file, '{}');
        expect(await watching(() => keepDoctorEndpoint(dir, endpoint, 'connect like this', () => {}))).toEqual([true]);
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ ...endpoint, connect: 'connect like this' });
        expect(await isOwnerOnlyFile(file)).toBe(true);
        expect(await readdir(dir)).toEqual(['doctor-mcp.json']);
    }, 60_000);

    it('that cannot be written is said, without a word of what is in it, and doctor goes on', async () => {
        const said: string[] = [];
        await writeFile(join(dir, 'a-file'), '');
        await keepDoctorEndpoint(join(dir, 'a-file'), endpoint, `connect ${TEXT}`, (line) => { said.push(line); });
        expect(said).toHaveLength(1);
        expect(said[0]).toContain('doctor-mcp.json');
        expect(said[0]).not.toContain(TEXT);
    });

    // CI: WINDOWS ONLY. Elsewhere a folder nothing private can be made in takes no other file either.
    it.runIf(process.platform === 'win32')('is there on a drive that keeps no permissions too', async () => {
        const said: string[] = [];
        seen.noPermissions = true;
        await keepDoctorEndpoint(dir, endpoint, 'connect like this', (line) => { said.push(line); });
        expect(said).toEqual([]);
        expect(JSON.parse(await readFile(join(dir, 'doctor-mcp.json'), 'utf8'))).toEqual({ ...endpoint, connect: 'connect like this' });
    });

    it('is written that way by doctor itself', () => {
        const doctor = readFileSync('src/main/doctor.ts', 'utf8');
        expect(doctor).toContain('keepDoctorEndpoint(doctorDir, endpoint, connect,');
        expect(doctor).not.toContain('doctor-mcp.json\')');
    });
});

describe('who is signed in to GitHub, and which workstation this is', () => {
    const cipher = { decrypt: (bytes: Buffer): string => bytes.toString() };
    const sealed = Buffer.from('sealed').toString('base64');
    /** Each write of the two files, as Genie does it, with TEXT in what is written; what it starts from is there before. */
    const ways: Array<[string, string, object, (file: string) => Promise<unknown>]> = [
        ['github.json, its record', 'github.json', { version: 1, state: 'signed-in', login: 'ada', name: null, source: 'genie-1' }, async (file) => {
            const account = await GithubAccount.open({ file, secrets: fakeKeychain({ 'github/access': 'a-token' }), fetch: (async (url: string) => ({ ok: true, status: 200, text: async () => JSON.stringify(url.endsWith('/user') ? { login: TEXT, name: null } : { installations: [] }) })) as never });
            await account.refresh();
        }],
        ['github.json, an older Genie’s field taken out', 'github.json', { version: 1, state: 'signed-in', login: TEXT, name: null, source: 'genie-1', tokenEnc: sealed }, async (file) => {
            const [source] = await githubSealedSources({ file, cipher });
            await source!.old.remove();
        }],
        ['workstation.json, its record', 'workstation.json', {}, async (file) => { await workstationKeyStore(file, fakeKeychain()).write('https://tynn.example.com', { workstationId: TEXT, privateKeyPem: 'a-key' }); }],
        ['workstation.json, an older Genie’s field taken out', 'workstation.json', { 'https://tynn.example.com': { workstationId: TEXT, keyEnc: sealed } }, async (file) => {
            const [source] = await workstationSealedSources({ file, cipher });
            await source!.old.remove();
        }],
    ];

    it.each(ways)('%s: the person’s only when it is written, and after', async (_what, name, before, write) => {
        const file = join(dir, name);
        await writeFile(file, JSON.stringify(before));
        await writeFile(`${file}.tmp`, 'older');
        expect(await watching(() => write(file))).toEqual([true]);
        const text = await readFile(file, 'utf8');
        expect(text).toContain(TEXT);
        expect(text).not.toContain('Enc');
        expect(await isOwnerOnlyFile(file)).toBe(true);
        expect((await readdir(dir)).sort()).toEqual([name, `${name}.tmp`]);
        expect(await readFile(`${file}.tmp`, 'utf8'), 'what lay beside it is left').toBe('older');
    }, 60_000);

    // CI: WINDOWS ONLY. Elsewhere a folder nothing private can be made in takes no other file either.
    it.runIf(process.platform === 'win32').each(ways)('%s: on a drive that keeps no permissions too', async (_what, name, before, write) => {
        const file = join(dir, name);
        await writeFile(file, JSON.stringify(before));
        seen.noPermissions = true;
        await write(file);
        expect(await readFile(file, 'utf8')).toContain(TEXT);
        expect(await readdir(dir)).toEqual([name]);
    }, 60_000);
});
