import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { realFancyTermPort } from '../src/main/fancy-term-port.js';

/**
 * THE TERMINAL PACKAGES GENIE SHIPS (Tynn #1303): fancy-term-host 0.13.1 and fancy-pty 0.5.1. fancy-term-host takes any fancy-pty
 * from 0.5.0, so the lockfile decides which one Genie has, and this holds it to 0.5.1.
 */
const PUBLISHED = {
    'fancy-term-host': ['0.13.1', 'sha512-OYQG4Ti0OCWRpc+Z08zenFpblGu5vbpjvrI1AuRMkVBVrvBz7s1ZwfyEaM7tiIdFemeFA8bekXAfBuktVJqB0Q=='],
    'fancy-pty': ['0.5.1', 'sha512-hJ3crSZ+BsV1J0E90hczaTkhtHfUeXIgDDTCNIA97kxZvsMk8p3qWlSNf+GueO9tk8Q0ic5RTe2x5mX3kvhyZA=='],
} as const;
interface Locked { readonly version: string; readonly integrity?: string; readonly dependencies?: Record<string, string> }
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, Locked> };

describe('the versions', () => {
    it.each(Object.entries(PUBLISHED))('%s: the lockfile and what is installed are the repaired one, and there is one copy', (name, [version, integrity]) => {
        const at = `node_modules/@particle-academy/${name}`;
        expect(lock.packages[at]).toMatchObject({ version, integrity });
        expect((JSON.parse(readFileSync(`${at}/package.json`, 'utf8')) as Locked).version, 'installed').toBe(version);
        expect(Object.keys(lock.packages).filter((path) => path.endsWith(`/${name}`))).toEqual([at]);
    });

    it('package.json asks for that fancy-term-host exactly', () => {
        expect((JSON.parse(readFileSync('package.json', 'utf8')) as Locked).dependencies?.['@particle-academy/fancy-term-host']).toBe('0.13.1');
    });

    it('node-pty, which nothing uses any more, is neither locked nor installed', () => {
        expect(Object.keys(lock.packages).filter((path) => /(^|\/)node-pty$/.test(path))).toEqual([]);
        expect(existsSync('node_modules/node-pty')).toBe(false);
    });
});

/** Windows has no such mode bits: its temp folder is each user's own. */
describe.skipIf(process.platform === 'win32')('the folder a shell reads its startup files from', () => {
    let own: string, before: string | undefined, umask: number;
    beforeEach(() => {
        before = process.env['TMPDIR'];
        own = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-packages-')));
        process.env['TMPDIR'] = own;
        umask = process.umask(0o022);
    });
    afterEach(() => {
        process.umask(umask);
        if (before === undefined) delete process.env['TMPDIR']; else process.env['TMPDIR'] = before;
        rmSync(own, { recursive: true, force: true });
    });

    /** What a shell of this name is told. The program is a stand-in that says so. */
    async function told(shell: 'fish' | 'zsh', variable: string): Promise<string> {
        const program = join(own, shell);
        writeFileSync(program, `#!/bin/sh\necho "told=[$${variable}]"\n`, { mode: 0o755 });
        const port = realFancyTermPort();
        let said = '';
        const off = port.onData((_id, data) => { said += data; });
        port.open({ cwd: own, command: program, cols: 1000 });
        for (const end = Date.now() + 10_000; Date.now() < end && !said.includes(']');) await new Promise((r) => setTimeout(r, 20));
        off();
        return /told=\[(.*?)\]/s.exec(said)?.[1] ?? `nothing: ${said}`;
    }

    it.each([['fish', 'XDG_DATA_DIRS'], ['zsh', 'ZDOTDIR']] as const)('%s: it is the user\'s own and closed to others', async (shell, variable) => {
        const folder = (await told(shell, variable)).split(':').find((path) => path.startsWith(own));
        expect(folder, 'it has one').toBeDefined();
        const { uid, mode } = statSync(folder!);
        expect({ uid, others: mode & 0o077 }).toEqual({ uid: userInfo().uid, others: 0 });
    });
});
