import { fork, execFileSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { link, mkdir, mkdtemp, open, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * GENIE ENDED DURING A SAVE (Tynn #1338). What that save had staged stays beside the file, and on Windows it stopped every later save
 * of it. It is cleared now, and only when its write is known to be over: a copy a living process may be writing is left alone,
 * and is never read or taken for the file.
 */
const fault = vi.hoisted(() => ({ rename: false, remove: false, read: '' }));
vi.mock('../src/core/atomic-rename.js', async (original) => {
    const real = await original<typeof import('../src/core/atomic-rename.js')>();
    return { ...real, renameOver: async (...args: Parameters<typeof real.renameOver>) => { if (fault.rename) throw new Error('no rename'); return real.renameOver(...args); } };
});
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    return { ...real, readFile: async (...args: Parameters<typeof real.readFile>) => { if (fault.read !== '' && String(args[0]) === fault.read) throw Object.assign(new Error('held'), { code: 'EBUSY' }); return real.readFile(...args); }, rm: async (...args: Parameters<typeof real.rm>) => { if (fault.remove && String(args[0]).endsWith('.tmp')) throw new Error('held'); return real.rm(...args); } };
});
const { preparePrivateCredential, stagedCopyOf, writePrivateCredential, writesEnded } = await import('../src/main/private-credentials.js');
const { noteEndedWrites, writerLives } = await import('../src/main/ended-writes.js');

const windows = process.platform === 'win32';
const REFUSED = 'Private Tynn credential permissions could not be secured.';
let home: string, dir: string, file: string;
const children: ChildProcess[] = [];
/** A copy the machine itself says no to is a line the guard looks for (setup-acl-guard.ts): expected only in the tests that say so. */
const aclFailures: unknown[][] = [];
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie-ended-writes-'));
    dir = join(home, 'kept'); file = join(dir, 'list.json');
    warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { if (args[0] === 'PRIVATE_CREDENTIAL_ACL_FAILURE') aclFailures.push(args); });
});
afterEach(async () => {
    Object.assign(fault, { rename: false, remove: false, read: '' });
    for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) { const gone = once(child, 'exit'); child.kill('SIGKILL'); await gone; }
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    warn.mockRestore();
    const failures = aclFailures.splice(0);
    if (!/the machine refuses/.test(expect.getState().currentTestName ?? '')) expect(failures, 'a failed ACL this test did not provoke').toEqual([]);
});

let n = 0;
/** What a Genie that was ended leaves: its staged copy beside the file. */
const leave = async (of = file, text = 'half of it'): Promise<string> => {
    const path = `${of}.${String(++n).padStart(8, '0')}-0000-4000-8000-000000000000.tmp`;
    await writeFile(path, text, { mode: 0o600 });
    return path;
};
const names = async (of = dir): Promise<string[]> => (await readdir(of)).sort();
const none = async () => false;
/** A host's start: nobody of before lives, unless said. */
const hostStarts = (more: Partial<Parameters<typeof noteEndedWrites>[0]> = {}) => noteEndedWrites({ home, attached: 'same', hosts: [null], window: null, lives: none, ...more });

describe('after Genie was ended during a save', () => {
    beforeEach(async () => { await writePrivateCredential(file, 'first'); });

    it('the next save works, and nothing is left beside the file', async () => {
        await leave();
        await hostStarts();
        await writePrivateCredential(file, 'second');
        expect(await readFile(file, 'utf8')).toBe('second');
        expect(await names()).toEqual(['list.json']);
        await writePrivateCredential(file, 'third');
        expect(await readFile(file, 'utf8')).toBe('third');
    }, 120_000);

    it('the first read after the start clears it too, and the file is as it was', async () => {
        await leave();
        await hostStarts();
        await preparePrivateCredential(file);
        expect(await names()).toEqual(['list.json']);
        expect(await readFile(file, 'utf8')).toBe('first');
    }, 120_000);

    it('several left over: all go at once', async () => {
        await leave(); await leave(); await leave(file, '');
        expect(await hostStarts()).toEqual({ ended: 3, left: 0 });
        await writePrivateCredential(file, 'second');
        expect(await names()).toEqual(['list.json']);
    }, 120_000);

    it('several, and one of them is not known to be over: none is touched', async () => {
        const over = await leave();
        await hostStarts();
        const other = await leave(file, 'somebody writes this');
        if (windows) await expect(writePrivateCredential(file, 'second')).rejects.toThrow(REFUSED);
        else await writePrivateCredential(file, 'second');
        expect(await readFile(over, 'utf8')).toBe('half of it');
        expect(await readFile(other, 'utf8')).toBe('somebody writes this');
        expect(await readFile(file, 'utf8')).toBe(windows ? 'first' : 'second');
    }, 120_000);

    it('it is never taken for the file: with no file there is none after it either', async () => {
        await rm(file);
        await leave(file, 'would do as a file');
        await hostStarts();
        await preparePrivateCredential(file);
        expect(await names()).toEqual([]);
    }, 120_000);

    it.each(['link', 'folder'] as const)('a %s of such a name is refused and stays, also when it was taken for a left-over', async (kind) => {
        const path = `${file}.0000000a-0000-4000-8000-000000000000.tmp`, there = join(home, 'elsewhere');
        await mkdir(there); await writeFile(join(there, 'precious'), 'keep');
        if (kind === 'folder') await mkdir(path); else await symlink(there, path, 'junction');
        writesEnded([path]);
        await expect(writePrivateCredential(file, 'second')).rejects.toThrow('unrelated entries');
        expect(await names()).toHaveLength(2);
        expect(await readFile(join(there, 'precious'), 'utf8')).toBe('keep');
        expect(await readFile(file, 'utf8')).toBe('first');
    }, 120_000);

    it('a name that is not exactly one of this writer’s is not a left-over', async () => {
        for (const name of ['list.json.tmp', 'list.json.old', 'list.json.00000000-0000-1000-8000-000000000000.tmp', 'list.json.00000000-0000-4000-8000-000000000000.tmp.x', '.00000000-0000-4000-8000-000000000000.tmp']) expect(stagedCopyOf(name), name).toBeNull();
        expect(stagedCopyOf('list.json.00000000-0000-4000-8000-000000000000.tmp')).toBe('list.json');
        await writeFile(join(dir, 'list.json.tmp'), 'not ours');
        expect(await hostStarts()).toEqual({ ended: 0, left: 0 });
        await expect(writePrivateCredential(file, 'second')).rejects.toThrow('unrelated entries');
        expect(await readFile(join(dir, 'list.json.tmp'), 'utf8')).toBe('not ours');
    }, 120_000);

    it('a save of this Genie that could not take its own copy away does not stop the next one', async () => {
        Object.assign(fault, { rename: true, remove: true });
        await expect(writePrivateCredential(file, 'second')).rejects.toThrow('no rename');
        expect(await names()).toHaveLength(2);
        Object.assign(fault, { rename: false, remove: false });
        await writePrivateCredential(file, 'third');
        expect(await readFile(file, 'utf8')).toBe('third');
        expect(await names()).toEqual(['list.json']);
    }, 120_000);

    it.skipIf(windows)('one with a second name somewhere is left alone, and stops nothing', async () => {
        const path = await leave();
        await link(path, join(home, 'second-name'));
        await hostStarts();
        await writePrivateCredential(file, 'second');
        expect(await names()).toHaveLength(2);
        expect(await readFile(file, 'utf8')).toBe('second');
    });

    // CI: WINDOWS ONLY (Windows file sharing and owners)
    it.skipIf(!windows)('the machine refuses while a process still has it open to write: all stay, and it goes once that one has closed it', async () => {
        const first = await leave(), second = await leave();
        await hostStarts();
        const writing = await open(second, 'r+');
        try {
            await expect(writePrivateCredential(file, 'second')).rejects.toThrow(REFUSED);
            expect(await readFile(first, 'utf8')).toBe('half of it');
            expect(await readFile(second, 'utf8')).toBe('half of it');
            expect(await readFile(file, 'utf8')).toBe('first');
        } finally { await writing.close(); }
        await writePrivateCredential(file, 'second');
        expect(await names()).toEqual(['list.json']);
    }, 120_000);

    // CI: WINDOWS ONLY (Windows file sharing and owners)
    it.skipIf(!windows)('the machine refuses one that belongs to another account: all stay', async () => {
        const mine = await leave(), other = await leave();
        execFileSync('icacls.exe', [other, '/setowner', '*S-1-5-18'], { windowsHide: true, stdio: 'ignore' });
        await hostStarts();
        await expect(writePrivateCredential(file, 'second')).rejects.toThrow(REFUSED);
        expect((await stat(mine)).isFile()).toBe(true);
        expect((await stat(other)).isFile()).toBe(true);
        expect(await readFile(file, 'utf8')).toBe('first');
    }, 120_000);
});

describe('whose write is over, when a host starts', () => {
    const sealed = JSON.stringify({ version: 1, tokenEnc: 'c2VhbGVk' });
    beforeEach(async () => { await writePrivateCredential(file, 'first'); });

    it('a host before it that still lives: none', async () => {
        await leave();
        expect(await hostStarts({ hosts: [null, { pid: 4242, at: 1 }], lives: async (r) => r.pid === 4242 })).toEqual({ ended: 0, left: 1 });
        expect(await names()).toHaveLength(2);
        if (windows) await expect(writePrivateCredential(file, 'second')).rejects.toThrow(REFUSED);
        else { await writePrivateCredential(file, 'second'); expect(await names()).toHaveLength(2); }
    }, 120_000);

    it('a folder that was another machine’s until now: none', async () => {
        await leave();
        expect(await hostStarts({ attached: 'another-machine' })).toEqual({ ended: 0, left: 1 });
    }, 120_000);

    it('a living window, which writes only a file that still holds what it takes out: that file’s copies stay, the others go', async () => {
        const moving = join(home, 'moving', 'sign-in.json');
        await mkdir(join(home, 'moving')); await writeFile(moving, sealed);
        const its = await leave(moving), hosts = await leave();
        const window = { pid: 77, at: 1 };
        expect(await hostStarts({ window, lives: async (r) => r.pid === 77 })).toEqual({ ended: 1, left: 1 });
        await writePrivateCredential(file, 'second');
        await expect(stat(hosts)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await readFile(its, 'utf8')).toBe('half of it');
        // The window is gone at the next start: nobody writes it any more.
        expect(await hostStarts({ window })).toEqual({ ended: 1, left: 0 });
        await preparePrivateCredential(moving);
        expect(await names(join(home, 'moving'))).toEqual(['sign-in.json']);
        expect(await readFile(moving, 'utf8')).toBe(sealed);
    }, 120_000);

    it('a living window and a file another process holds: not said to be over. No file at all: a window writes none, so it is', async () => {
        const window = { window: { pid: 77, at: 1 }, lives: async () => true };
        await leave();
        fault.read = file;
        expect(await hostStarts(window)).toEqual({ ended: 0, left: 1 });
        fault.read = '';
        await rm(file);
        expect(await hostStarts(window)).toEqual({ ended: 1, left: 0 });
        await preparePrivateCredential(file);
        expect(await names()).toEqual([]);
    }, 120_000);

    it('a living window and something that is no file in its place: it is not said to be over', async () => {
        await mkdir(join(home, 'odd', 'x.json'), { recursive: true });
        await leave(join(home, 'odd', 'x.json'));
        expect(await hostStarts({ window: { pid: 77, at: 1 }, lives: async () => true })).toEqual({ ended: 0, left: 1 });
    });

    it('nothing left over: nobody is asked whether anyone lives', async () => {
        const asked: number[] = [];
        expect(await hostStarts({ hosts: [{ pid: 1, at: 1 }], window: { pid: 2, at: 1 }, lives: async (r) => { asked.push(r.pid); return true; } })).toEqual({ ended: 0, left: 0 });
        expect(asked).toEqual([]);
    });

    it('a pid is that Genie’s only while its process began before the record was written; not known is alive', async () => {
        const table = (started: number) => async () => [{ pid: 9, started }];
        const record = { pid: 9, at: 100_000 };
        expect(await writerLives(record, () => false, table(1))).toBe(false);
        expect(await writerLives(record, () => true, table(99_000))).toBe(true);
        expect(await writerLives(record, () => true, table(500_000))).toBe(false);
        expect(await writerLives(record, () => true, table(0))).toBe(true);
        expect(await writerLives(record, () => true, async () => null)).toBe(true);
        expect(await writerLives(record, () => true, async () => { throw new Error('unread'); })).toBe(true);
        expect(await writerLives({ pid: 9, at: null }, () => true, table(500_000))).toBe(true);
        // Not in the table although it answers: nothing says it is another one.
        expect(await writerLives(record, () => true, async () => [])).toBe(true);
        expect(await writerLives({ pid: process.pid, at: Date.now() })).toBe(true);
    }, 60_000);
});

describe('a second real process in the middle of a save', () => {
    /** Another Genie process whose staged copy is there and whose save goes on when it is told to. */
    async function midWrite(text: string): Promise<{ child: ChildProcess; finish: () => Promise<string> }> {
        const helper = join(home, 'writer');
        await mkdir(helper, { recursive: true });
        await build({ entryPoints: [fileURLToPath(new URL('../src/main/private-credentials.ts', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile: join(helper, 'store.cjs'), logLevel: 'silent' });
        await writeFile(join(helper, 'run.cjs'), `
const fs = require('node:fs/promises');
const open = fs.open;
let go; const told = new Promise((done) => { go = done; });
process.on('message', () => go());
fs.open = async (...args) => {
    const handle = await open(...args);
    if (String(args[0]).endsWith('.tmp')) { const close = handle.close.bind(handle); handle.close = async () => { process.send('staged'); await told; await close(); }; }
    return handle;
};
const store = require('./store.cjs');
store.useAclHelper(null);
store.writePrivateCredential(process.argv[2], process.argv[3]).then(() => process.send('saved', () => process.exit(0)), (e) => process.send('refused: ' + e.message, () => process.exit(1)));
`);
        const child = fork(join(helper, 'run.cjs'), [file, text], { execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        children.push(child);
        expect((await once(child, 'message'))[0]).toBe('staged');
        return { child, finish: async () => { const said = once(child, 'message'); child.send('go'); return String((await said)[0]); } };
    }

    it('it lives: its copy is left alone, also when it is there at a host’s start, and its save still ends well', async () => {
        await writePrivateCredential(file, 'first');
        const other = await midWrite('by the other');
        expect(await hostStarts({ hosts: [{ pid: other.child.pid!, at: Date.now() }], lives: writerLives })).toEqual({ ended: 0, left: 1 });
        if (windows) await expect(writePrivateCredential(file, 'mine')).rejects.toThrow(REFUSED);
        else await writePrivateCredential(file, 'mine');
        expect(await names()).toHaveLength(2);
        expect(await other.finish()).toBe('saved');
        expect(await readFile(file, 'utf8')).toBe('by the other');
        await writePrivateCredential(file, 'mine');
        expect(await readFile(file, 'utf8')).toBe('mine');
        expect(await names()).toEqual(['list.json']);
    }, 180_000);

    it('it is ended there: the next start’s first save works', async () => {
        await writePrivateCredential(file, 'first');
        const other = await midWrite('by the other');
        const record = { pid: other.child.pid!, at: Date.now() };
        const gone = once(other.child, 'exit');
        other.child.kill('SIGKILL'); await gone;
        expect(await names()).toHaveLength(2);
        expect(await hostStarts({ hosts: [record], lives: writerLives })).toEqual({ ended: 1, left: 0 });
        await writePrivateCredential(file, 'mine');
        expect(await readFile(file, 'utf8')).toBe('mine');
        expect(await names()).toEqual(['list.json']);
    }, 180_000);
});
