import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { windowsFunction, windowsRows } from './helpers/ci-scripts.js';
import { asarTopProblems, leftovers, required } from '../scripts/packed-tree-check.mjs';
import { shouldSignFile } from '../scripts/win-sign-plan.mjs';

/*
 * THE WINDOWS INSTALL DIRECTORY HOLDS WHAT THE APP RUNS, AND EVERY BINARY IN IT IS SIGNED (Tynn #437).
 *
 * Measured: v2.0.0-beta.60's installer, listed with 7-Zip and never run (test/fixtures/win-unpacked-beta60-files.json),
 * put 281 files in the install directory, 150 of them node-pty's and fancy-pty's build leftovers: macOS, Linux and
 * Windows-on-Arm binaries, winpty's sources and .bat/.ps1/.py/.sh scripts, node-pty's TypeScript sources and tests.
 * Get-AuthenticodeSignature on the same tree: the four Windows x64 .node files the app loads (PE DLLs) shipped unsigned.
 */
const require = createRequire(import.meta.url);
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const beta60 = (JSON.parse(read('test/fixtures/win-unpacked-beta60-files.json')) as { files: string[] }).files;
/** What beta.60 was built without (Tynn #1202, #1396). */
const LICENCES = ['resources/LICENSE', 'resources/NOTICE', 'resources/THIRD-PARTY-NOTICES', 'resources/bin/THIRD-PARTY-NOTICES', 'resources/runtime/LICENSE.caddy.txt'];
const COMPOSER = 'resources/bin/composer.exe';
const yaml = (file: string) => require('js-yaml').load(read(file)) ?? {};

describe('what the Windows install directory holds', () => {
    it('CONTROL: beta.60\'s tree holds the files the app never uses, of every kind the rule names, node-pty whole among them', () => {
        const found = leftovers(beta60);
        expect(found.filter((f) => f.file.includes('/node-pty/'))).toEqual(beta60.filter((f) => f.includes('/node-pty/')).map((file) => ({ file, why: expect.stringContaining('node-pty') as unknown })));
        const names = found.map((f) => f.file);
        for (const kind of [
            'node-pty/prebuilds/darwin-arm64/pty.node', 'node-pty/prebuilds/win32-arm64/pty.node', 'fancy-pty/bin/linux-x64/fancy-pty-helper',
            'fancy-pty/bin/win32-arm64/fancy-pty-helper.exe', 'winpty/misc/ConinMode.ps1', 'winpty/vcbuild.bat', 'winpty/misc/Spew.py',
            'third_party/conpty/1.23.251008001/win10-x64/OpenConsole.exe', 'node-pty/src/index.ts', 'node-pty/lib/terminal.test.js', 'fancy-pty/native/helper.rs',
        ]) expect(names.some((n) => n.endsWith(kind)), kind).toBe(true);
    });

    it('what is left of beta.60\'s tree is clean, and has everything the app loads', () => {
        const extra = new Set(leftovers(beta60).map((f) => f.file));
        const kept = beta60.filter((f) => !extra.has(f));
        expect(leftovers(kept)).toEqual([]);
        // beta.60's tree predates the prebuilt supervisors (Tynn #575) and the licence files (Tynn #1202); nothing else may be missing from it.
        const have = new Set([...kept, ...LICENCES, COMPOSER, 'resources/app.asar.unpacked/node_modules/@particle-academy/prism-acp/native/win32-x64/prism-acp-supervisor.exe', 'resources/app.asar.unpacked/node_modules/@particle-academy/prism-acp/native/win32-arm64/prism-acp-supervisor.exe']);
        expect(required().filter((f) => !have.has(f))).toEqual([]);
    });

    it('a tree missing a file the app loads is caught', () => {
        // beta.60's tree predates the prebuilt supervisors (Tynn #575), so they are added: this names the one file removed.
        const without = new Set([...beta60.filter((f) => !f.endsWith('bin/win32-x64/fancy-pty-helper.exe')), ...LICENCES, COMPOSER, 'resources/app.asar.unpacked/node_modules/@particle-academy/prism-acp/native/win32-x64/prism-acp-supervisor.exe', 'resources/app.asar.unpacked/node_modules/@particle-academy/prism-acp/native/win32-arm64/prism-acp-supervisor.exe']);
        expect(required().filter((f) => !without.has(f))).toEqual(['resources/app.asar.unpacked/node_modules/@particle-academy/fancy-pty/bin/win32-x64/fancy-pty-helper.exe']);
    });

    it('a tree without Genie\'s licence and notices is caught (Tynn #1202)', () => {
        const have = new Set(beta60);
        expect(required().filter((f) => !have.has(f) && !f.includes('prism-acp-supervisor') && f !== COMPOSER)).toEqual(LICENCES);
        // Electron's own two, which electron-builder unpacks beside the program: beta.60 had them.
        for (const f of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) expect(required(), f).toContain(f);
    });

    it('electron-builder.yml excludes the leftovers from the Windows build', () => {
        const win = (yaml('electron-builder.yml').win?.files ?? []) as string[];
        for (const pattern of [
            '!**/node_modules/@particle-academy/fancy-pty/bin/{darwin-*,linux-*,win32-arm64}/**',
            '!**/node_modules/@particle-academy/fancy-pty/native/**',
        ]) expect(win, pattern).toContain(pattern);
    });

    it('the Windows gate runs the check on the built tree (scripts/ci/windows.ps1: packed-tree after package)', () => {
        expect(windowsFunction('Row-package')).toContain('npx electron-builder --publish never');
        expect(windowsFunction('Row-packed-tree')).toContain('node scripts/packed-tree-check.mjs release/win-unpacked');
        expect(windowsRows.indexOf('packed-tree'), 'after the build').toBeGreaterThan(windowsRows.indexOf('package'));
    });
});

describe('what the app\'s archive holds: the app and its modules, never the repository (Tynn #1058 L3)', () => {
    // Measured (the coordinator, 2026-11-26, on the published v2.0.0-beta.66 installer): its app.asar held src/ (15.6 MiB),
    // test/ (16.6 MiB), scripts/, docs/, contracts/, packages/, native/, the vite and vitest configs, AGENTS.md and README.md
    // beside dist and node_modules. electron-builder 26.15.3 takes a platform's own `files` IN PLACE OF the top-level list
    // for the app's files (the client track's builder-debug.yml, item 1126-191543-b3aa95), so win.files' exclusions alone
    // left `**/*`.
    const beta66Top = ['/dist/main/main.js', '/node_modules/react/index.js', '/package.json', '/src/main/main.ts', '/test/a.test.ts', '/scripts/x.mjs',
        '/docs/a.md', '/contracts/x.json', '/packages/p/index.ts', '/native/launcher/Cargo.toml', '/vite.config.ts', '/vitest.flows.config.mts', '/AGENTS.md', '/README.md'];

    it('CONTROL: beta.66\'s archive is refused, naming everything at its top but the app and its modules', () => {
        expect(asarTopProblems(beta66Top).map((p: { file: string }) => p.file)).toEqual([
            'resources/app.asar:/src', 'resources/app.asar:/test', 'resources/app.asar:/scripts', 'resources/app.asar:/docs', 'resources/app.asar:/contracts',
            'resources/app.asar:/packages', 'resources/app.asar:/native', 'resources/app.asar:/vite.config.ts', 'resources/app.asar:/vitest.flows.config.mts',
            'resources/app.asar:/AGENTS.md', 'resources/app.asar:/README.md',
        ]);
    });

    it('an archive of the app and its modules passes, on either path separator', () => {
        expect(asarTopProblems(['/dist/main/main.js', '/node_modules/react/index.js', '/package.json'])).toEqual([]);
        expect(asarTopProblems(['\\dist\\main\\main.js', '\\package.json'])).toEqual([]);
    });

    it('electron-builder.yml\'s win.files carries the top-level patterns first, so Windows packs the app alone', () => {
        const config = yaml('electron-builder.yml');
        const top = config.files as string[];
        const win = config.win.files as string[];
        expect(win.slice(0, top.length)).toEqual(top);
        expect(top.slice(0, 2)).toEqual(['dist/**', 'package.json']);
    });

    it('the Windows gate checks the built archive (packed-tree reads resources/app.asar)', () => {
        expect(read('scripts/packed-tree-check.mjs')).toContain("join(root, 'resources', 'app.asar')");
    });
});

describe('every executable the Windows install directory holds is signed', () => {
    const signExts = (): string[] | null => yaml('electron-builder.yml').win?.signExts ?? null;

    it('every .node the app loads is signed by the build (a .node is a DLL)', () => {
        const nodes = beta60.filter((f) => f.endsWith('.node') && !leftovers([f]).length);
        expect(nodes.map((f) => f.slice(f.lastIndexOf('/') + 1))).toEqual(['keyring.win32-x64-msvc.node']);
        expect(nodes.filter((f) => !shouldSignFile(f, signExts()))).toEqual([]);
    });

    it('the plan\'s --check and the release verifier count a .node with the .exe and .dll files', () => {
        expect(read('scripts/win-sign-plan.mjs')).toMatch(/const leftUnsigned = rows\.filter\(\(r\) => !r\.wouldSign && r\.kind === 'unsigned' && \/\\\.\(exe\|dll\|node\)\$\/i\.test\(r\.file\)\)/);
        expect(read('scripts/verify-windows-signatures.ps1')).toMatch(/-in @\('\.exe', '\.dll', '\.node'\)/);
    });
});
