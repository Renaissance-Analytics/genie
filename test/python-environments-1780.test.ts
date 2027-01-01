import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { environmentsMadeFrom } from '../src/main/python-environments.js';

/** An environment breaks without the Python it was made from (Tynn #1780): the ones in the workspaces are found, on the disk. */
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-env-')); mkdirSync(join(root, 'py', '3.14.9', 'bin'), { recursive: true }); mkdirSync(join(root, 'py', '3.14.90', 'bin'), { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const python = () => join(root, 'py', '3.14.9');
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const env = (at: string, home: string) => put(join(root, at, 'pyvenv.cfg'), `home = ${home}\ninclude-system-site-packages = false\nversion = 3.14.9\n`);
const shop = () => [{ name: 'shop', path: join(root, 'shop') }];

describe('the environments made from one Python', () => {
    it('at the top of a workspace and in its repositories; not those of another Python, also not one whose name starts the same', async () => {
        env('shop/.venv', join(python(), 'bin')); env('shop/repos/api/env', python());
        env('shop/repos/web/.venv', join(root, 'py', '3.14.90', 'bin')); env('shop/node_modules/x/.venv', python());
        expect(await environmentsMadeFrom(python(), shop())).toEqual(['.venv in shop', 'repos/api/env in shop']);
        expect(await environmentsMadeFrom(join(root, 'py', '3.14.8'), shop())).toEqual([]);
    });

    it('one made through a link to that Python is found', async () => {
        symlinkSync(python(), join(root, 'current'), 'junction');
        env('shop/.venv', join(root, 'current', 'bin'));
        expect(await environmentsMadeFrom(python(), shop())).toEqual(['.venv in shop']);
    });

    it('a workspace that is gone has none; a look cut short says it does not know', async () => {
        expect(await environmentsMadeFrom(python(), [{ name: 'gone', path: join(root, 'gone') }])).toEqual([]);
        for (let i = 0; i < 20; i += 1) put(join(root, 'shop', `f${i}`), '');
        expect(await environmentsMadeFrom(python(), shop(), process.platform, 10)).toBeNull();
        expect(await environmentsMadeFrom(python(), shop(), process.platform, 30)).toEqual([]);
    });
});
