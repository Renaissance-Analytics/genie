#!/usr/bin/env node
/**
 * BUILD composer.exe ON WINDOWS (native/composer, Rust; Tynn #1396), as build-win-launcher.mjs builds the launcher: from source,
 * never checked in, packed into resources/bin and signed with the app. Elsewhere it leaves the empty folder electron-builder reads.
 *
 * A Windows machine with no cargo says so and goes on, and that Genie does not offer to install Composer. On CI that is a failure,
 * and a package without the program is refused in any case (packed-tree-check.mjs, track-packages.mjs, verify-windows-signatures.ps1).
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'build', 'win-composer');
const crate = join(root, 'native', 'composer');
mkdirSync(outDir, { recursive: true });

if (process.platform !== 'win32') {
    console.log('[win-composer] not Windows: nothing to build');
    process.exit(0);
}
const fail = (why) => {
    if (process.env.CI === 'true') { console.error(`[win-composer] FAILED on CI: ${why}`); process.exit(1); }
    console.warn(`[win-composer] not built (${why}); this Genie cannot install Composer`);
    process.exit(0);
};
const cargo = [join(homedir(), '.cargo', 'bin'), ...(process.env.PATH ?? '').split(';').filter((dir) => isAbsolute(dir))]
    .map((dir) => join(dir, 'cargo.exe')).find((path) => existsSync(path));
if (!cargo) fail('no cargo (install Rust with rustup; the MSVC Build Tools are its linker)');
try {
    execFileSync(cargo, ['build', '--release', '--locked', '--bin', 'composer', '--manifest-path', join(crate, 'Cargo.toml')], { stdio: 'inherit', cwd: crate });
} catch (error) { fail(`cargo failed: ${error.message}`); }
const built = join(crate, 'target', 'release', 'composer.exe');
if (!existsSync(built) || statSync(built).size === 0) fail('cargo produced no composer.exe');
const out = join(outDir, 'composer.exe');
copyFileSync(built, out);
console.log(`[win-composer] built ${out} from native/composer (${statSync(out).size} bytes)`);
