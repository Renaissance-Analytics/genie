import { describe, expect, it } from 'vitest';
import { probeToolNamed } from '../src/main/toolchain-prober.js';
import { findBatchFile, findProgram, PROGRAM_LOOKUP_FRESH_MS, ProgramLookupCache, programLookupCache, resolveProgram } from '../src/core/program-lookup.js';

/**
 * THE PATH WALK IS NOT PAID PER CALL (Tynn #790). genie-host resolved `git` with a synchronous statSync walk of PATH on
 * every git call, on its own thread; in the Windows ui-lag row that walk was 71 ms of a 224 ms stall. A found answer is
 * kept for a short while, keyed on the PATH it was found on, and a call inside that while does no disk I/O at all. The
 * walk's rules (absolute entries only, never the working folder, .com/.exe only) are the same walk, so the security
 * property is untouched.
 */
describe('program lookup, cached per PATH', () => {
    const machine = (files: string[], path: string, cache: ProgramLookupCache) => {
        let stats = 0;
        const env: NodeJS.ProcessEnv = { PATH: path, SystemRoot: 'C:\\Windows' };
        return {
            env,
            stats: () => stats,
            reset: () => { stats = 0; },
            ports: { platform: 'win32' as const, env, cache, isFile: (p: string) => { stats += 1; return files.includes(p.toLowerCase()); } },
        };
    };
    const longPath = Array.from({ length: 40 }, (_, i) => `C:\\tools\\t${i}`).concat('C:\\Git\\cmd').join(';');

    it('the second call does not touch the disk: PATH is not walked again', () => {
        const m = machine(['c:\\git\\cmd\\git.exe'], longPath, new ProgramLookupCache());
        expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
        expect(m.stats()).toBe(82); // 41 entries x (git.com, git.exe)
        m.reset();
        for (let i = 0; i < 50; i += 1) expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
        expect(m.stats()).toBe(0);
    });

    it('a new PATH is a new walk: the program first on the new PATH wins', () => {
        const m = machine(['c:\\git\\cmd\\git.exe', 'c:\\genie\\git\\git.exe'], 'C:\\Git\\cmd', new ProgramLookupCache());
        expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
        m.env['PATH'] = 'C:\\genie\\git;C:\\Git\\cmd';
        expect(resolveProgram('git', m.ports)).toBe('C:\\genie\\git\\git.exe');
    });

    it('Path, as Windows spells it in a copied environment, is the key too', () => {
        const cache = new ProgramLookupCache();
        const m = machine(['c:\\a\\git.exe', 'c:\\b\\git.exe'], 'C:\\a', cache);
        expect(resolveProgram('git', m.ports)).toBe('C:\\a\\git.exe');
        const env: NodeJS.ProcessEnv = { Path: 'C:\\b', SystemRoot: 'C:\\Windows' };
        expect(resolveProgram('git', { ...m.ports, env })).toBe('C:\\b\\git.exe');
    });

    it(`a found file that has gone is walked for again once the answer is ${PROGRAM_LOOKUP_FRESH_MS} ms old`, () => {
        let now = 1_000;
        const files = ['c:\\a\\git.exe', 'c:\\b\\git.exe'];
        const m = machine(files, 'C:\\a;C:\\b', new ProgramLookupCache(() => now));
        expect(resolveProgram('git', m.ports)).toBe('C:\\a\\git.exe');
        files.splice(0, 1);
        now += PROGRAM_LOOKUP_FRESH_MS;
        expect(resolveProgram('git', m.ports)).toBe('C:\\b\\git.exe');
    });

    it(`an answer is kept for ${PROGRAM_LOOKUP_FRESH_MS} ms at most: a program put earlier on the same PATH is found after that`, () => {
        let now = 1_000;
        const files = ['c:\\b\\git.exe'];
        const m = machine(files, 'C:\\a;C:\\b', new ProgramLookupCache(() => now));
        expect(resolveProgram('git', m.ports)).toBe('C:\\b\\git.exe');
        files.push('c:\\a\\git.exe');
        now += PROGRAM_LOOKUP_FRESH_MS - 1;
        expect(resolveProgram('git', m.ports)).toBe('C:\\b\\git.exe');
        now += 2;
        expect(resolveProgram('git', m.ports)).toBe('C:\\a\\git.exe');
    });

    it('not found is never kept: a program installed after is found on the next call', () => {
        const files: string[] = [];
        const m = machine(files, 'C:\\a', new ProgramLookupCache());
        expect(findProgram('git', m.ports)).toBeNull();
        files.push('c:\\a\\git.exe');
        expect(findProgram('git', m.ports)).toBe('C:\\a\\git.exe');
    });

    it('a program and a batch file by the same name are kept apart', () => {
        const m = machine(['c:\\a\\npm.cmd', 'c:\\a\\npm.exe'], 'C:\\a', new ProgramLookupCache());
        expect(findProgram('npm', m.ports)).toBe('C:\\a\\npm.exe');
        expect(findBatchFile('npm', m.ports)).toBe('C:\\a\\npm.cmd');
        expect(findProgram('npm', m.ports)).toBe('C:\\a\\npm.exe');
    });

    it('SECURITY: a warm cache never yields a planted git.exe in the working folder or a relative PATH entry', () => {
        const cache = new ProgramLookupCache();
        const planted = ['.\\git.exe', 'git.exe', 'repo\\git.exe', 'c:\\git\\cmd\\git.exe'];
        const m = machine(planted, 'C:\\Git\\cmd', cache);
        expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
        // The same lookups from a PATH that now names the folder relatively: a new key, the same walk, the same answer.
        for (const path of ['.;C:\\Git\\cmd', 'repo;.;;C:\\Git\\cmd', '.\\;C:\\Git\\cmd']) {
            m.env['PATH'] = path;
            expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
            expect(resolveProgram('git', m.ports)).toBe('C:\\Git\\cmd\\git.exe');
        }
        // And with nothing absolute on PATH: not found, a whole path that does not exist; never the folder's.
        m.env['PATH'] = '.;repo';
        expect(findProgram('git', m.ports)).toBeNull();
        expect(resolveProgram('git', m.ports)).toBe('C:\\Windows\\System32\\git.exe');
    });

    it('a caller with its own isFile and no cache is not cached (each fake machine is its own)', () => {
        const a = { platform: 'win32' as const, env: { PATH: 'C:\\a' }, isFile: (p: string) => p === 'C:\\a\\git.exe' };
        const b = { platform: 'win32' as const, env: { PATH: 'C:\\a' }, isFile: () => false };
        expect(findProgram('git', a)).toBe('C:\\a\\git.exe');
        expect(findProgram('git', b)).toBeNull();
    });

    it('the real lookup (no isFile given) uses the one shared cache', () => {
        expect(programLookupCache).toBeInstanceOf(ProgramLookupCache);
        const before = programLookupCache.walks;
        // Off Windows a name is the OS's to find: nothing is walked or kept.
        if (process.platform !== 'win32') { expect(resolveProgram('git')).toBe('git'); expect(programLookupCache.walks).toBe(before); return; }
        resolveProgram('git');
        const after = programLookupCache.walks;
        for (let i = 0; i < 20; i += 1) resolveProgram('git');
        expect(programLookupCache.walks).toBe(after);
    });
});

describe('a tool asked for its version', () => {
    // Genie's Composer was put before the person's own copy on the same PATH: the page showed theirs until the next look (Tynn #1396).
    it('is the program that is there now, not the one that was found a moment ago', async () => {
        const theirs = String.raw`C:\theirs\composer.cmd`, path = process.env['PATH'] ?? process.env['Path'] ?? '';
        for (const files of ['composer.com|composer.exe|composer.bat|composer.cmd', 'composer.cmd|composer.bat']) programLookupCache.find(`${files}\0${path}`, () => theirs);
        expect(findBatchFile('composer', { platform: 'win32', env: process.env })).toBe(theirs);
        const asked: string[] = [];
        await probeToolNamed('composer', async (binary, args) => { asked.push([binary, ...args].join(' ')); return { stdout: 'Composer version 2.11.4', exitCode: 0 }; }, async () => null, 'win32');
        expect(asked).toHaveLength(1);
        expect(asked[0]).not.toContain(theirs);
    });
});
