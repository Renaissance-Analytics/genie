import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPrivateFile, isOwnerOnlyFile, newPrivateFile, useAclHelper } from '../src/main/private-credentials.js';
import { PRIVATE_FILE, writeJsonAtomic, writeTextPrivate } from '../src/main/store.js';
import { WindowsHelper } from '../src/main/windows-helper.js';
import { ACL_FAILURE } from './helpers/acl-guard.js';

/**
 * A NEW PRIVATE FILE (Tynn #1397): made with its permissions. Where a folder gives it others than it was asked for, it is made
 * private while it is empty, and only that outcome goes this way.
 */
describe('what comes of making a new private file', () => {
    const went = async (create: () => Promise<string>, restrict: () => Promise<void> = async () => {}) => {
        const did: string[] = [];
        const end = await newPrivateFile({ create, restrict: async () => { did.push('restricted'); await restrict(); }, said: () => { did.push('said'); } }).then(() => 'made', () => 'refused');
        return [end, ...did];
    };
    it('one that has its permissions is left as it is', async () => {
        expect(await went(async () => 'OWNER_ONLY\r\n')).toEqual(['made']);
    });
    it('one that was made without them is restricted after, and that is said', async () => {
        expect(await went(async () => 'NOT_OWNER_ONLY\r\n')).toEqual(['made', 'restricted', 'said']);
    });
    it('one that cannot be restricted then is refused', async () => {
        expect(await went(async () => 'NOT_OWNER_ONLY\n', async () => { throw new Error('no permissions here'); })).toEqual(['refused', 'restricted']);
    });
    it('one that was not made, or of which nothing is known, is refused at once', async () => {
        expect(await went(async () => { throw new Error('it is there'); })).toEqual(['refused']);
        for (const said of ['', 'something else', 'OWNER_ONLY OWNER_ONLY']) expect(await went(async () => said), said).toEqual(['refused']);
    });
});

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-new-file-')); });
afterEach(async () => { useAclHelper(undefined); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

it('a name that is there is refused, and what is there stays', async () => {
    const file = join(dir, 'there');
    await writeFile(file, 'theirs');
    // Windows' own program was refused, and that is said once: here on purpose, so this test takes the line (helpers/acl-guard.ts).
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        await expect(createPrivateFile(file)).rejects.toThrow();
        expect(warned.mock.calls.map(([name]) => name)).toEqual(process.platform === 'win32' ? [ACL_FAILURE] : []);
    } finally { warned.mockRestore(); }
    expect(await readFile(file, 'utf8')).toBe('theirs');
}, 60_000);

// Windows' own programs read a path of up to 259 characters, and the name a file is written under is longer than its own.
it('a text of Genie’s own is written in a folder with a long path too', async () => {
    const folder = join(dir, 'f'.repeat(224 - dir.length)), file = join(folder, 'host.json.txt');
    expect(file.length).toBe(239);
    await mkdir(folder);
    await writeTextPrivate(file, 'a text');
    expect([await readFile(file, 'utf8'), await isOwnerOnlyFile(file), await readdir(folder)]).toEqual(['a text', true, ['host.json.txt']]);
}, 60_000);

// CI: WINDOWS ONLY (the helper's own scripts).
describe.runIf(process.platform === 'win32')('on Windows', () => {
    /** The real helper, and what it is asked. `plain`: a new file is made without the permissions it is asked to have. */
    class Watched extends WindowsHelper {
        readonly asked: string[] = [];
        constructor(readonly plain: boolean) { super({ spawn: (file, args, env) => spawn(file, [...args], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] }) }); }
        override run(body: string): ReturnType<WindowsHelper['run']> {
            const makes = body.includes('[IO.FileMode]::CreateNew');
            this.asked.push(makes ? 'made' : body.includes('SetAccessControl($path,$acl)') ? 'restricted' : 'read');
            const without = body.replace('[IO.FileOptions]::None,$acl)', '[IO.FileOptions]::None)');
            if (this.plain && makes && without === body) throw new Error('CONTROL: the script no longer says how the file is made');
            return super.run(this.plain ? without : body);
        }
    }
    it('a folder on a drive of this machine never needs the second step', async () => {
        const helper = new Watched(false); useAclHelper(helper);
        await writeJsonAtomic(join(dir, 'a.json'), { a: 1 }, PRIVATE_FILE);
        await writeTextPrivate(join(dir, 'b.txt'), 'b');
        expect(helper.asked).toEqual(['made', 'made']);
        helper.stop();
    }, 60_000);
    it('where a new file is made without its permissions, it is written all the same, and is the person’s only', async () => {
        const helper = new Watched(true); useAclHelper(helper);
        await writeJsonAtomic(join(dir, 'a.json'), { a: 1 }, PRIVATE_FILE);
        expect(helper.asked).toEqual(['made', 'restricted']);
        expect(JSON.parse(await readFile(join(dir, 'a.json'), 'utf8'))).toEqual({ a: 1 });
        expect(await isOwnerOnlyFile(join(dir, 'a.json'))).toBe(true);
        expect(await readdir(dir)).toEqual(['a.json']);
        helper.stop();
    }, 60_000);
});
