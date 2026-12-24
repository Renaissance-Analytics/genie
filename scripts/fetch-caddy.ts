// Run with: npx tsx scripts/fetch-caddy.ts
// Fetch the PINNED Caddy release for this platform into build/runtime/ before packaging.
//
// Pinned by version and the sha512 Caddy publishes (src/main/caddy-runtime.ts). A mismatch aborts the
// build — a binary that does not match its published sum is not the binary we meant to ship. Zero
// dependencies: node's fetch, crypto, and the platform's tar / PowerShell Expand-Archive.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync, renameSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { retry } from '../src/core/retry.js';
import { CADDY_VERSION, caddyDownload } from '../src/main/caddy-runtime.js';
import { caddyProblems, readCaddyModules } from './program-parts.mjs';
import { hasCaddyLicence, keepCaddyLicence } from './caddy-licence.js';

const platform = process.platform as 'win32' | 'darwin' | 'linux';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const d = caddyDownload(platform, arch);
const outDir = join(process.cwd(), 'build', 'runtime');
const outBin = join(outDir, d.binaryInArchive);
mkdirSync(outDir, { recursive: true });

/** The third-party notices list this Caddy's Go modules, or it is not packed (Tynn #1224). */
function holdModules(): void {
    const problems = caddyProblems(readFileSync(outBin), readCaddyModules(process.cwd()));
    if (problems.length === 0) return;
    for (const p of problems) console.error(`### THIRD PARTY ${p}`);
    console.error("the third-party notices are not this Caddy's: npm run write:caddy-modules");
    process.exit(1);
}

if (existsSync(outBin) && hasCaddyLicence(outDir)) {
    const v = execFileSync(outBin, ['version'], { encoding: 'utf8' });
    if (v.includes(`v${CADDY_VERSION}`)) { holdModules(); console.log(`caddy ${CADDY_VERSION} already in build/runtime`); process.exit(0); }
}

console.log(`fetching ${d.url}`);
// A network reset in CI failed a packaging job once (PR #52: `fetch failed … read ECONNRESET`).
// Four attempts, 2s/4s/8s apart, each retry said in the log; the last error surfaces unchanged.
const bytes = await retry(
    async () => {
        const res = await fetch(d.url);
        if (!res.ok) throw new Error(`GET ${d.url} → HTTP ${res.status}`);
        return Buffer.from(await res.arrayBuffer());
    },
    { attempts: 4, delayMs: 2000, onRetry: (error, attempt) => console.warn(`fetch attempt ${attempt} failed (${error instanceof Error ? error.message : String(error)}); retrying`) },
);
const sum = createHash('sha512').update(bytes).digest('hex');
if (sum !== d.sha512) {
    console.error(`sha512 mismatch for ${d.url}\n  expected ${d.sha512}\n  got      ${sum}`);
    process.exit(1);
}
const archive = join(outDir, `caddy.${d.archive}`);
writeFileSync(archive, bytes);
// The whole archive, in a folder of its own: the program and its licence are taken out of it, and the rest goes.
const unpacked = join(outDir, '.unpacked');
rmSync(unpacked, { recursive: true, force: true });
mkdirSync(unpacked);
if (d.archive === 'zip') {
    // Windows' own bsdtar reads zip, by its full path: never PATH (Git's GNU tar cannot read zip). Not PowerShell's
    // Expand-Archive: launched from a pwsh 7 step, Windows PowerShell inherits pwsh's PSModulePath and loads pwsh 7's
    // Archive module, which fails ("Cannot find an overload for ExtractToDirectory"), release run 45729527045.
    const systemTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    execFileSync(systemTar, ['-xf', archive, '-C', unpacked]);
} else {
    execFileSync('tar', ['-xzf', archive, '-C', unpacked]);
    chmodSync(join(unpacked, d.binaryInArchive), 0o755);
}
keepCaddyLicence(unpacked, outDir);
rmSync(outBin, { force: true });
renameSync(join(unpacked, d.binaryInArchive), outBin);
rmSync(archive);
rmSync(unpacked, { recursive: true, force: true });
const v = execFileSync(outBin, ['version'], { encoding: 'utf8' });
if (!v.includes(`v${CADDY_VERSION}`)) { console.error(`extracted caddy reports ${v.trim()}, not v${CADDY_VERSION}`); process.exit(1); }
holdModules();
console.log(`caddy ${v.trim()} → ${outBin} (${bytes.length} bytes, sha512 verified)`);
