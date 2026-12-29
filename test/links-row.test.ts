import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { linuxRow, linuxRows, linuxSh, windowsFunction, windowsPs1, windowsRows } from './helpers/ci-scripts.js';

/** GENIE'S OWN ADDRESSES ON THE REAL PROGRAMS: scripts/launcher-updates-row.mjs --row links, on both systems. */
const row = readFileSync('scripts/launcher-updates-row.mjs', 'utf8').replace(/\r\n/g, '\n');

describe('the links row', () => {
    it('runs on both systems, with a ceiling of its own', () => {
        expect(linuxRows).toContain('links');
        expect(windowsRows).toContain('links');
        expect(linuxRow('links')).toContain('need_build && need_tracks && need_display && on_display timeout 1320');
        expect(linuxRow('links')).toContain('node scripts/launcher-updates-row.mjs --row links');
        expect(windowsFunction('Row-links')).toContain("Invoke-LauncherUpdatesRow 'links'");
        expect(linuxSh).toMatch(/\n\s*links\) echo 1500 ;;/);
        expect(windowsPs1).toMatch(/\n\s*'links' \{ return 1800 \}/);
    });

    it("gives each address to the system's own handler, and its made-up code to no server", () => {
        expect(row).toContain("WIN ? ['powershell', ['-NoProfile', '-Command', `Start-Process '${address}'`]] : ['xdg-open', [address]]");
        expect(row).toMatch(/if \(ROW === 'links'\) \{\n[^}]*process\.env\.HTTPS_PROXY = 'http:\/\/127\.0\.0\.1:9';/);
    });
});
