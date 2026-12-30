import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOST_PACKAGE_JSON, layoutOver } from '../scripts/track-packages.mjs';
import { linuxRow, linuxRows, linuxSh, windowsFunction, windowsPs1, windowsRows } from './helpers/ci-scripts.js';

/** THE DOWNLOADED INSTALLER OVER A GENIE THAT IS THERE (Tynn #1532). What it does is native/launcher's tests/over.rs and the
 *  gate's rows, scripts/installer-over-running-row.mjs; here is what those rest on. */
const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const nsh = read('build/launcher-installer.nsh');
/** A macro's lines, without its comments. */
const macro = (name: string) => (new RegExp(`!macro ${name}\\b([\\s\\S]*?)!macroend`).exec(nsh)?.[1] ?? '').split('\n').filter((l) => !/^\s*;/.test(l)).join('\n');
const casesOf = (text: string) => text.split(/[ ,]+/).filter(Boolean);

describe('the Windows installer', () => {
    it('is an update of a Genie the launcher installed, and never of the single app or for electron-updater', () => {
        const look = macro('genieOverLook');
        expect(macro('customInit')).toContain('!insertmacro genieOverLook');
        expect(look).toMatch(/\$\{ifNot\} \$\{isUpdated\}\n\s+\$\{andIf\} \$\{FileExists\} "\$LOCALAPPDATA\\Genie\\state\.json"/);
        expect(look).toMatch(/over look --from [\s\S]*\$\{if\} \$GenieOverAnswer != 10[\s\S]*SetSilent silent/);
    });
    it('then ends before electron-builder looks for a program that runs, and every other install has that look as it was', () => {
        const check = macro('customCheckAppRunning');
        const order = ['${if} $GenieOver != ""', '!insertmacro genieOverRun', '!insertmacro IS_POWERSHELL_AVAILABLE', '!insertmacro _CHECK_APP_RUNNING'].map((l) => check.indexOf(l));
        expect(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1]!)), JSON.stringify(order)).toBe(true);
        expect(macro('genieOverRun').trim()).toMatch(/SetErrorLevel \$GenieOverAnswer\n\s+Quit$/);
    });
    it('has an uninstaller in the folder at every moment, and leaves Genie.exe to the launcher', () => {
        const folder = macro('genieOverFolder');
        expect(folder).toMatch(/uninstaller\.new" "\$\{UNINSTALLER_OUT_FILE\}"[\s\S]*MoveFileExW/);
        expect(folder).not.toMatch(/Delete "\$INSTDIR\\\$\{UNINSTALL_FILENAME\}"|Genie\.exe/);
    });
});

describe('what it carries for that', () => {
    const made: string[] = [];
    afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
    const folder = (tracks: string[]) => {
        const root = mkdtempSync(join(tmpdir(), 'over-'));
        made.push(root);
        const dir = join(root, 'dir');
        mkdirSync(join(dir, 'packages'), { recursive: true });
        for (const f of ['Genie.exe', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES']) writeFileSync(join(dir, f), f);
        for (const t of tracks) for (const e of ['zip', 'manifest.json', 'manifest.json.sig']) writeFileSync(join(dir, 'packages', `${t}-2026.12.30-1-win32-x64.${e}`), t);
        writeFileSync(join(dir, 'packages', HOST_PACKAGE_JSON), '{}');
        return { dir, out: join(root, 'over') };
    };
    it('is the launcher, the files beside it, every manifest with its signature, and the release, without the packages', async () => {
        const at = folder(['client', 'browser', 'host', 'launcher']);
        await layoutOver(at);
        expect(readdirSync(at.out).sort()).toEqual(['Genie.exe', 'LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES', 'manifests']);
        expect(readdirSync(join(at.out, 'manifests'))).toHaveLength(9);
        expect(existsSync(join(at.out, 'manifests', HOST_PACKAGE_JSON)), 'the release they are of').toBe(true);
        expect(readdirSync(join(at.out, 'manifests')).some((f) => f.endsWith('.zip'))).toBe(false);
    });
    it("is refused without the launcher's own", async () => {
        await expect(layoutOver(folder(['client', 'browser', 'host']))).rejects.toThrow(/per track \(8\)/);
    });
});

describe("the gate's rows", () => {
    const row = read('scripts/installer-over-running-row.mjs');
    const all = casesOf(/const CASES = \[([^\]]+)\]/.exec(row)![1]!.replace(/'/g, ''));
    const windowsOnly = casesOf(/const WINDOWS_ONLY = \[([^\]]+)\]/.exec(row)![1]!.replace(/'/g, ''));
    const rows = ['installer-over', 'installer-over-faults'];
    it('run every case on Windows, and on Linux each it has', () => {
        for (const name of rows) {
            expect(windowsRows).toContain(name);
            expect(linuxRows).toContain(name);
            expect(windowsPs1).toMatch(new RegExp(`\\n\\s*'${name}' \\{ return 3300 \\}`));
        }
        expect(linuxSh).toMatch(/\n\s*installer-over\|installer-over-faults\) echo 3300 ;;/);
        const windows = rows.flatMap((r) => casesOf(/'([a-z,-]+)' '9470'/.exec(windowsFunction(`Row-${r}`))![1]!));
        const linux = rows.flatMap((r) => casesOf(/over_row installer-over(?:-faults)? ([a-z,-]+)/.exec(linuxRow(r))![1]!));
        expect(windows.sort()).toEqual([...all].sort());
        expect(linux.sort()).toEqual(all.filter((c) => !windowsOnly.includes(c)).sort());
    });
    it('have a launcher of before that is built nowhere but in a test', () => {
        expect(existsSync('scripts/ci/standin-launcher.mjs')).toBe(true);
        for (const f of readdirSync('.github/workflows')) expect(read(join('.github/workflows', f)), f).not.toContain('standin-launcher');
    });
});
