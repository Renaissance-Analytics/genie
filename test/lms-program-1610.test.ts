import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lmsHere, lmsProgram } from '../src/main/lms-program.js';

/* Tynn #1610: LM Studio's own program. It is where its installer puts it, by a whole path, and is never looked for on PATH. */

let home: string;
const put = (...parts: string[]): string => { const at = join(home, ...parts); mkdirSync(join(at, '..'), { recursive: true }); writeFileSync(at, 'x'); return at; };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'lms-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
interface Asked { binary: string; args: readonly string[]; timeoutMs: number | undefined; shell: boolean | undefined }
const running = (answer: () => Promise<{ exitCode: number; streams: { stdout: string; stderr: string } }>): { asked: Asked[]; lms: ReturnType<typeof lmsHere> } => {
    const asked: Asked[] = [];
    return { asked, lms: lmsHere({ home, platform: 'linux', run: (binary, args, o) => { asked.push({ binary, args, timeoutMs: o?.timeoutMs, shell: o?.shell }); return answer(); } }) };
};
const says = (exitCode: number, stdout = '', stderr = '') => () => Promise.resolve({ exitCode, streams: { stdout, stderr } });

describe('where it is', () => {
    it('in the person’s own folder of LM Studio, on each system under its own name', () => {
        expect(lmsProgram({ home, platform: 'linux' })).toBeNull();
        const plain = put('.lmstudio', 'bin', 'lms');
        expect(lmsProgram({ home, platform: 'linux' })).toBe(plain);
        expect(lmsProgram({ home, platform: 'win32' })).toBeNull();
        const exe = put('.lmstudio', 'bin', 'lms.exe');
        expect(lmsProgram({ home, platform: 'win32' })).toBe(exe);
    });

    it('where LM Studio wrote that it moved to; a note that names no whole path is not followed', () => {
        const usual = put('.lmstudio', 'bin', 'lms'), moved = put('elsewhere', 'bin', 'lms');
        writeFileSync(join(home, '.lmstudio-home-pointer'), `${join(home, 'elsewhere')}\n`);
        expect(lmsProgram({ home, platform: 'linux' })).toBe(moved);
        writeFileSync(join(home, '.lmstudio-home-pointer'), 'elsewhere');
        expect(lmsProgram({ home, platform: 'linux' })).toBe(usual);
    });
});

describe('running it', () => {
    it('by its whole path, with no shell, each word as it is, and both streams come back', async () => {
        const at = put('.lmstudio', 'bin', 'lms'), { asked, lms } = running(says(0, 'one\n', 'two\n'));
        expect(await lms(['load', 'a model; $(x)', '--yes'])).toEqual({ code: 0, out: 'one\ntwo\n' });
        expect(asked).toEqual([{ binary: at, args: ['load', 'a model; $(x)', '--yes'], timeoutMs: expect.any(Number), shell: undefined }]);
    });

    it('a load may take long, a question may not', async () => {
        put('.lmstudio', 'bin', 'lms');
        const { asked, lms } = running(says(0));
        await lms(['load', 'm', '--yes']); await lms(['load', 'm', '--estimate-only']); await lms(['unload', 'm']);
        const [load, estimate, unload] = asked.map((a) => a.timeoutMs!);
        expect(load).toBeGreaterThanOrEqual(10 * 60_000);
        expect(estimate).toBeLessThanOrEqual(2 * 60_000);
        expect(unload).toBeLessThanOrEqual(2 * 60_000);
    });

    it('not there is told from cut off, and from an answer with an error', async () => {
        const none = running(says(0));
        expect(await none.lms(['load', 'm'])).toEqual({ code: null, out: '', missing: true });
        expect(none.asked).toEqual([]);
        put('.lmstudio', 'bin', 'lms');
        expect(await running(says(1, '', 'Error')).lms(['load', 'm'])).toEqual({ code: 1, out: 'Error' });
        const fails = (code: string) => running(() => Promise.reject(Object.assign(new Error(code), { code }))).lms(['load', 'm']);
        expect(await fails('ETIMEDOUT')).toEqual({ code: null, out: '' });
        expect(await fails('ENOENT')).toEqual({ code: null, out: '', missing: true });
    });
});
