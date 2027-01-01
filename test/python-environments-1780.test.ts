import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
        expect(await environmentsMadeFrom(python(), shop())).toEqual({ made: ['.venv in shop', 'repos/api/env in shop'], unread: [] });
        expect(await environmentsMadeFrom(join(root, 'py', '3.14.8'), shop())).toEqual({ made: [], unread: [] });
    });

    it('one made through a link to that Python is found', async () => {
        symlinkSync(python(), join(root, 'current'), 'junction');
        env('shop/.venv', join(root, 'current', 'bin'));
        expect(await environmentsMadeFrom(python(), shop())).toEqual({ made: ['.venv in shop'], unread: [] });
    });

    it('a workspace whose folder is away is said: its environments may come back with it', async () => {
        mkdirSync(join(root, 'shop'));
        expect(await environmentsMadeFrom(python(), [{ name: 'away', path: join(root, 'away') }, ...shop()])).toEqual({ made: [], unread: ['away'] });
    });

    it('each workspace has its own measure; one that is too large is named, and the others are looked through', async () => {
        for (let i = 0; i < 20; i += 1) { put(join(root, 'shop', `f${i}`), ''); put(join(root, 'docs', `f${i}`), ''); }
        env('api/.venv', python());
        const all = [...shop(), { name: 'docs', path: join(root, 'docs') }, { name: 'api', path: join(root, 'api') }];
        expect(await environmentsMadeFrom(python(), all, process.platform, 30)).toEqual({ made: ['.venv in api'], unread: [] });
        expect(await environmentsMadeFrom(python(), all, process.platform, 10)).toEqual({ made: ['.venv in api'], unread: ['shop', 'docs'] });
    });

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder Genie may not read is named, and the rest is looked through', async () => {
        const db = join(root, 'shop', 'storage', 'db');
        mkdirSync(db, { recursive: true }); chmodSync(db, 0o000); env('shop/.venv', python());
        try { expect(await environmentsMadeFrom(python(), shop())).toEqual({ made: ['.venv in shop'], unread: ['storage/db in shop'] }); } finally { chmodSync(db, 0o755); }
    });
});
