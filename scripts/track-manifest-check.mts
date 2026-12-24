#!/usr/bin/env -S npx tsx
/**
 * THE TRACK-MANIFEST ROW (Tynn #1058 L3; was update-metadata): every package this run made verifies as the launcher would
 * take it, by src/core/track-manifest.ts itself. For each `<track>-<build>-<platform>-<arch>`:
 *   - its manifest's signature by the run's key, its shape, and that it is the track, platform and architecture it says;
 *   - every file in its archive is one the manifest lists, at its size and SHA-256, none missing and none unlisted;
 *   - the host names the client of this build (withClient), and only the host names one;
 *   - CONTROLS, in the same run: one flipped byte in the manifest refuses (signature), and one flipped byte in a file is
 *     caught (its SHA-256).
 *
 *   npx tsx scripts/track-manifest-check.mts <packages dir> <public key file>
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readArchive } from './pack-track.mjs';
import { leftOut } from './program-parts.mjs';
import { APP_NOTICES, BROWSER_NOTICES, LAUNCHER_NOTICES } from './third-party-notices.mjs';
import { licencePaths, programName } from './track-packages.mjs';
import { LICENSOR } from '../src/core/licensor.js';
import { clientOf, verifyManifest, type PackageTrack } from '../src/core/track-manifest.js';

const [dir, keyFile] = process.argv.slice(2);
if (!dir || !keyFile) { console.error('usage: track-manifest-check.mts <packages dir> <public key file>'); process.exit(2); }
const key = readFileSync(keyFile, 'utf8').trim();
const platform = process.platform === 'win32' ? 'win32' : 'linux';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
/** The added permission, in the words the person approved. */
const FREE_USE = 'Added permission: free use for everyone Anyone, companies included, may install and use Genie for free, also at work and for paid work. This does not allow selling Genie, or offering it or a changed copy as a paid product or service.';
const lazyVal = (JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version: string }> }).packages['node_modules/lazy-val']!.version;
let failed = 0;
const say = (ok: boolean, line: string) => { console.log(`### ${ok ? 'OK  ' : 'FAIL'} ${line}`); if (!ok) failed++; };

const stems = readdirSync(dir).filter((n) => n.endsWith('.manifest.json')).map((n) => n.slice(0, -'.manifest.json'.length)).sort();
const tracks = stems.map((s) => s.split('-')[0]);
say(['browser', 'client', 'host', 'launcher'].every((t) => tracks.includes(t)), `a package per track: ${stems.join(', ')}`);
const builds = new Map<string, string>();

for (const stem of stems) {
    const m = /^([a-z]+)-(.+)-(win32|linux)-(x64|arm64)$/.exec(stem);
    if (!m) { say(false, `${stem}: not <track>-<build>-<platform>-<arch>`); continue; }
    const [, track, build, p, a] = m as unknown as [string, PackageTrack, string, string, string];
    const bytes = readFileSync(join(dir, `${stem}.manifest.json`));
    const sig = readFileSync(join(dir, `${stem}.manifest.json.sig`), 'utf8');
    const expect = { track, platform: p as 'win32' | 'linux', arch: a as 'x64' | 'arm64', channel: 'dev' as const, current: null, launcher: null };
    const v = verifyManifest(bytes, sig, [key], expect);
    say(v.ok, `${stem}: the manifest verifies${v.ok ? '' : ` (${v.reason})`}`);
    if (!v.ok) continue;
    say(p === platform && a === arch, `${stem}: for this machine`);
    builds.set(track, build);
    const archive = join(dir, `${stem}${p === 'win32' ? '.zip' : '.tar.zst'}`);
    const entries = await readArchive(archive);
    const listed = new Map(v.manifest.files.map((f) => [f.path, f]));
    let bad = 0;
    for (const e of entries) {
        const f = listed.get(e.path);
        if (!f || f.size !== e.data.length || f.sha256 !== sha(e.data)) { bad++; if (bad <= 5) console.log(`###      ${e.path}: ${f ? 'not the file its manifest names' : 'not in the manifest'}`); }
        listed.delete(e.path);
    }
    say(bad === 0 && listed.size === 0, `${stem}: ${entries.length} files, each its manifest's (${bad} wrong, ${listed.size} missing)`);
    // The licence and the notices, read out of the package itself (Tynn #1202).
    const packed = (path: string) => entries.find((e) => e.path === path)?.data.toString('utf8') ?? '';
    const [licence, notice, others] = licencePaths(track) as [string, string, string];
    say(packed(licence).includes('# PolyForm Noncommercial License 1.0.0') && packed(licence).includes('Added conditions: no rebranding'), `${stem}: carries Genie's licence (${licence})`);
    say(packed(licence).replace(/\s+/g, ' ').includes(FREE_USE), `${stem}: its licence lets everyone use Genie for free`);
    say(packed(licence) === readFileSync('LICENSE', 'utf8') && packed(notice) === readFileSync('NOTICE', 'utf8'), `${stem}: its licence and notices are the repository's`);
    say(packed(licence).includes(`\nCopyright (c) 2026 ${LICENSOR}\n`) && !/wish ?born/i.test(packed(licence) + packed(notice)), `${stem}: its licence names ${LICENSOR}`);
    say(packed(notice).includes('MIT License') && packed(notice).includes('SIL OPEN FONT LICENSE') && packed(notice).includes('Creative Commons Zero'), `${stem}: carries the notices of the parts others made (${notice})`);
    // What others made (Tynn #1202): the list this build made, whole, and in it what this package is known to hold.
    const list = packed(others);
    const made = track === 'browser' ? BROWSER_NOTICES : readFileSync(track === 'launcher' ? LAUNCHER_NOTICES : APP_NOTICES, 'utf8');
    const known = track === 'launcher' ? ['ed25519-dalek', 'wry', 'ureq'] : track === 'browser' ? [] : ['react-dom', 'tailwindcss', '@particle-academy/fancy-pty', 'electron-updater', 'lazy-val', '@napi-rs/keyring-win32-x64-msvc', '@napi-rs/keyring-linux-x64-gnu'];
    say(list.length > 0 && list === made && known.every((k) => list.includes(`\n${k} `)), `${stem}: carries the third-party notices this build made (${others}, ${Math.round(Buffer.byteLength(list) / 1024)} KB, sha256 ${sha(Buffer.from(list)).slice(0, 16)})`);
    // Held to what is in the package itself (Tynn #1224): every packed module by its package.json, Caddy's Go modules and the
    // launcher's Rust by what the programs say they were made from.
    const file = (path: string) => entries.find((e) => e.path === path)?.data;
    const caddyAt = `resources/runtime/${p === 'win32' ? 'caddy.exe' : 'caddy'}`, launcherAt = programName('launcher', platform);
    const nameOf = (e: { data: Buffer }) => { const j = JSON.parse(e.data.toString('utf8')) as { name?: string; version?: string }; return j.name && j.version ? [`${j.name} ${j.version}`] : []; };
    // The client's are in its app.asar, and are the host's: lazy-val, whose publisher gives no text, stands for them there.
    const modules = track === 'host' ? entries.filter((e) => /^app[/]node_modules[/](?:.*[/]node_modules[/])?(?:@[^/]+[/])?[^/]+[/]package[.]json$/.test(e.path)).flatMap(nameOf)
        : track === 'client' ? [`lazy-val ${lazyVal}`] : [];
    const held = { modules, caddy: track === 'host' ? file(caddyAt) : undefined, launcher: track === 'launcher' ? file(launcherAt) : undefined };
    if (track === 'host') say(held.caddy !== undefined && modules.includes(`lazy-val ${lazyVal}`), `${stem}: holds ${caddyAt} and lazy-val ${lazyVal} (${modules.length} modules)`);
    if (track === 'launcher') say(held.launcher !== undefined, `${stem}: holds ${launcherAt}`);
    if (track !== 'browser') {
        const missing = leftOut({ notices: list, ...held });
        say(missing.length === 0, `${stem}: its notices have the licence of all it holds (${missing.length === 0 ? 'none left out' : missing.slice(0, 5).join('; ')})`);
        // CONTROL: the same list without one of them is refused, for each kind.
        const without = (name: RegExp) => leftOut({ notices: list.split('\n').filter((l) => !name.test(l)).join('\n'), ...held });
        const kinds: Array<[string, RegExp]> = track === 'launcher' ? [['Rust', /^Rust standard library /]] : [['lazy-val', /^lazy-val /], ...(track === 'host' ? [['a Go module', /^go[.]uber[.]org[/]zap /], ['Go', /^Go /]] as Array<[string, RegExp]> : [])];
        for (const [kind, name] of kinds) say(without(name).length === 1, `${stem}: CONTROL without ${kind} its notices are refused (${without(name).join('; ') || 'they were not'})`);
    }
    if (track === 'client' || track === 'host') {
        // Electron's own two, as the installed electron package has them.
        for (const [here, there] of [['LICENSE.electron.txt', 'LICENSE'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']] as const) {
            const from = join('node_modules', 'electron', 'dist', there);
            const have = entries.find((e) => e.path === here)?.data;
            say(have !== undefined && existsSync(from) && sha(have) === sha(readFileSync(from)), `${stem}: carries Electron's ${here}, the installed Electron's (${Math.round((have?.length ?? 0) / 1024)} KB)`);
        }
    }
    if (track === 'host') {
        const caddy = packed('resources/runtime/LICENSE.caddy.txt');
        say(caddy.includes('Apache License') && caddy.includes('END OF TERMS AND CONDITIONS'), `${stem}: carries Caddy's licence, whole (${Math.round(caddy.length / 1024)} KB)`);
    }
    if (track === 'host' || track === 'browser') say(clientOf(v.manifest) !== null, `${stem}: names the client it ${track === 'host' ? 'ships with' : 'runs on'} (${v.manifest.withClient})`);
    else say(clientOf(v.manifest) === null && v.manifest.withClient === undefined, `${stem}: names no client`);

    // The controls: a gauge that refuses nothing proves nothing.
    const flipped = Buffer.from(bytes);
    const at = flipped.indexOf('"notes"') + 2;
    flipped[at] = flipped[at]! ^ 0x01;
    const refused = verifyManifest(flipped, sig, [key], expect);
    say(!refused.ok && refused.code === 'signature', `${stem}: CONTROL one flipped byte in the manifest refuses (${refused.ok ? 'it did not' : refused.code})`);
    const first = entries.find((e) => e.data.length > 0);
    if (first) {
        const data = Buffer.from(first.data);
        data[0] = data[0]! ^ 0x01;
        const f = v.manifest.files.find((x) => x.path === first.path)!;
        say(sha(data) !== f.sha256, `${stem}: CONTROL one flipped byte in ${first.path} is caught by its SHA-256`);
    }
}
for (const t of ['host', 'browser']) {
    const stem = stems.find((s) => s.startsWith(`${t}-`));
    if (!stem) continue;
    const m = JSON.parse(readFileSync(join(dir, `${stem}.manifest.json`), 'utf8')) as { withClient?: string; files?: Array<{ path: string }> };
    say(m.withClient === builds.get('client'), `the ${t} names the client packed beside it (${m.withClient} = ${builds.get('client')})`);
    if (t === 'browser') say(JSON.stringify(m.files?.map((f) => f.path)) === '["LICENSE","NOTICE","THIRD-PARTY-NOTICES","browser.json"]', 'the browser carries no second copy of the app (browser.json and the licence files alone)');
}
console.log(`### track-manifest=${failed === 0 ? 'PASS' : 'FAIL'} (${failed} failed)`);
process.exit(failed === 0 ? 0 : 1);
