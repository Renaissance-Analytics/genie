import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linuxRow, windowsFunction } from './helpers/ci-scripts.js';

/**
 * THE COOKIE FUSE (the host split, P2b). Measured on omarchy-test: stock Electron writes a cookie's value in the clear on Linux,
 * and with EnableCookieEncryption on it doesn't; existing clear cookies stay readable after it goes on; `safeStorage` is
 * unaffected. A launch with no keyring that opens a store destroys it, which is why the guard (browser-store-guard.test.tsx)
 * came first. ONE WAY: turning the fuse off again loses what was written under it. Not a setting to flip back in a release.
 */

const yml = readFileSync('electron-builder.yml', 'utf8');

describe('the build', () => {
    it('turns it on, the Node inspector arguments off, and nothing else', () => {
        const block = /^electronFuses:\r?\n((?: {2}.*\r?\n)+)/m.exec(yml)?.[1] ?? '';
        expect(block.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'))).toEqual(['enableCookieEncryption: true', 'enableNodeCliInspectArguments: false']);
    });

    it('the host still runs as Node: nothing here turns that off', () => {
        expect(yml).not.toMatch(/runAsNode:\s*false/);
    });
});

describe('CI reads it from what was packaged (scripts/ci, both platforms)', () => {
    it('the fuse, as the built binary has it, not as the config asks', () => {
        for (const row of [linuxRow('package-fuse'), windowsFunction('Row-package-fuse')]) {
            expect(row).toMatch(/@electron\/fuses read --app/);
            expect(row).toMatch(/EnableCookieEncryption is Enabled/);
        }
    });

    it('and both fuses that matter in the client people install, read from the program itself', () => {
        expect(linuxRow('packed-tree-client')).toMatch(/&& node scripts\/ci\/check-fuses\.mjs release\/tracks\/trees\/client\/genie-client;/);
        expect(windowsFunction('Row-packed-tree-client')).toMatch(/Run 'check-fuses' \{ node scripts\/ci\/check-fuses\.mjs release\/tracks\/trees\/client\/genie-client\.exe \}/);
    });
});
