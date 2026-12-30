#!/usr/bin/env node
/**
 * BUILD THE PACKAGES PER TRACK, AND THE LAUNCHER'S INSTALLER (Tynn #1058 L3). In the test VMs and the release job only,
 * never on a desktop. What each package holds is scripts/track-packages.mjs's; this runs it on a real build:
 *
 *   node scripts/build-track-packages.mjs packages --build <track build> --channel stable|dev --launcher <launcher program>
 *        [--out release/tracks/packages] [--signed]
 *     1. electron-builder builds the client as an unpacked app named genie-client, with no host bundle
 *        (release/tracks/client-app/<os>-unpacked); unsigned unless --signed (the release's Azure Trusted Signing)
 *     2. its app.asar is extracted, and the client, browser, host and launcher trees are laid out (release/tracks/trees)
 *     3. each is packed with its unsigned manifest (scripts/pack-track.mjs): the host's names the client of this build
 *   Then scripts/sign-manifest.mjs signs the manifests (the protected release job; a throwaway key in a test VM).
 *
 *   node scripts/build-track-packages.mjs bridge --version <app semver> --launcher <Genie.exe|genie> [--from <packages>]
 *        [--host-script <host.js>] [--feed http://127.0.0.1:<port>/] [--signed]
 *     THE BRIDGE (L9), built the old way for the outgoing Genie's electron-updater, in release/tracks/bridge: on Windows
 *     the launcher's installer under today's name (Genie-<version>-setup.exe, its .blockmap and latest.yml), on Linux an
 *     AppImage of the launcher and this OS's four packages (Genie-<version>.AppImage and latest-linux.yml). The feed file
 *     then names the host the bridge brings (scripts/feed-host-identity.mjs: the one beside dist/main/host.js, or --host-script).
 *
 *   node scripts/build-track-packages.mjs installer --build <track build> --launcher <Genie.exe> [--from <packages>]
 *     Windows: the NSIS installer from a folder of Genie.exe and packages\ (this OS's client, browser, host and launcher packages,
 *     manifests and signatures), electron-builder --prepackaged: release/tracks/installer/Genie-<semver>-launcher-setup.exe
 *
 * The dist/ of `npm run build` and build/runtime's Caddy (scripts/fetch-caddy.ts) must be there first.
 */
import { createRequire } from 'node:module';
import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineProtocolIn, feedHostIdentity } from './feed-host-identity.mjs';
import { readHostIdentity } from './host-identity.mjs';
import { packTrack } from './pack-track.mjs';
import { leftOut } from './program-parts.mjs';
import { APP_NOTICES, LAUNCHER_NOTICES, refuse, unlisted, writeLauncherNotices } from './third-party-notices.mjs';
import { bridgeConfig, clientBuilderConfig, copyLicences, hostPackageJson, INSTALLER_TRACKS, launcherInstallerConfig, launcherNotices, layoutBrowser, layoutHost, layoutLauncher, layoutOver, layoutWindowApp, programName, treeOf, trackTreeProblems } from './track-packages.mjs';

const require = createRequire(import.meta.url);
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const platform = process.platform === 'win32' ? 'win32' : 'linux';
const arch = process.arch === 'arm64' ? 'arm64' : 'x64';

function args(argv) {
    const out = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const m = /^--([a-z-]+)$/.exec(argv[i]);
        if (!m) { out._.push(argv[i]); continue; }
        if (m[1] === 'signed') { out.signed = true; continue; }
        if (i + 1 >= argv.length) throw new Error(`--${m[1]} needs a value`);
        out[m[1]] = argv[++i];
    }
    return out;
}

function semverOf(build) {
    const m = /^(\d{4})\.(\d{2})\.(\d{2})-(\d+)(?:\.(\d+))?$/.exec(build);
    if (!m) throw new Error(`not a track build: ${build}`);
    return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}-${m[4]}${m[5] ? `.${m[5]}` : ''}`;
}

function baseConfig() {
    const yaml = require('js-yaml');
    return yaml.load(require('node:fs').readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n'));
}

async function exists(p) { return stat(p).then(() => true, () => false); }

/**
 * The biggest files of a tree, and of its app.asar by top folder: what a package's size is made of, said at each build.
 * A REPORT ONLY: it never fails the build. An entry it cannot stat (the Windows run, item 1126-110558-adb0a2: asar's
 * statFile on a listed path threw) is counted and skipped.
 */
async function biggest(name, root) {
    try { await biggestOf(name, root); } catch (e) { console.log(`[tracks] ${name}: no size report (${e instanceof Error ? e.message : e})`); }
}

async function biggestOf(name, root) {
    const sizes = [];
    for (const f of await treeOf(root)) sizes.push([f, (await stat(join(root, f))).size]);
    sizes.sort((x, y) => y[1] - x[1]);
    const total = sizes.reduce((n, [, s]) => n + s, 0);
    console.log(`[tracks] ${name}: ${(total / 1048576).toFixed(1)} MiB in ${sizes.length} files; the biggest:`);
    for (const [f, s] of sizes.slice(0, 15)) console.log(`[tracks]   ${(s / 1048576).toFixed(1).padStart(7)} MiB  ${f}`);
    const asarPath = join(root, 'resources', 'app.asar');
    if (!(await exists(asarPath))) return;
    // The asar's own header: every entry with its size, read once (no per-file stat, which threw on Windows).
    const asar = require('@electron/asar');
    const { header } = asar.getRawHeader(asarPath);
    const by = new Map();
    const tops = new Map();
    const walk = (node, parts) => {
        for (const [n, child] of Object.entries(node.files ?? {})) {
            const here = [...parts, n];
            if (child.files) { walk(child, here); continue; }
            const size = Number(child.size ?? 0);
            const key = here[0] === 'node_modules' ? `node_modules/${here[1]?.startsWith('@') ? `${here[1]}/${here[2]}` : here[1]}` : here.slice(0, 2).join('/');
            by.set(key, (by.get(key) ?? 0) + size);
            tops.set(here[0], (tops.get(here[0]) ?? 0) + size);
        }
    };
    walk(header, []);
    console.log(`[tracks] ${name}'s app.asar at its top: ${[...tops].sort((x, y) => y[1] - x[1]).map(([k, s]) => `${k} ${(s / 1048576).toFixed(1)} MiB`).join(', ')}`);
    console.log(`[tracks] ${name}'s app.asar by folder:`);
    for (const [k, s] of [...by].sort((x, y) => y[1] - x[1]).slice(0, 20)) console.log(`[tracks]   ${(s / 1048576).toFixed(1).padStart(7)} MiB  ${k}`);
}

/**
 * The configuration as a file of its own, passed by path: an object passed to electron-builder is merged over
 * electron-builder.yml, and its arrays are joined (builder-util-runtime deepAssign), which would put back what is left out.
 */
async function configFile(name, config) {
    const dir = join(ROOT, 'release', 'tracks');
    await mkdir(dir, { recursive: true });
    const file = join(dir, `electron-builder.${name}.json`);
    await writeFile(file, JSON.stringify(config, null, 2));
    return file;
}

async function buildClient({ signed }) {
    const { build, Platform, Arch } = require('electron-builder');
    const config = clientBuilderConfig(baseConfig());
    if (!signed && platform === 'win32') config.win = { ...config.win, signExecutable: false };
    const target = (platform === 'win32' ? Platform.WINDOWS : Platform.LINUX).createTarget('dir', Arch[arch]);
    console.log(`[tracks] electron-builder: the client as an unpacked app named genie-client (${signed ? 'signed' : 'unsigned'})`);
    // The host bundle is left out by the `files` patterns (dist/main/host.js), which reach Windows' list too since the
    // platform lists carry the top-level patterns (track-packages.mjs clientBuilderConfig); the asar listing below holds it.
    await build({ projectDir: ROOT, config: await configFile('client', config), targets: target, publish: 'never' });
    const out = join(ROOT, 'release', 'tracks', 'client-app', platform === 'win32' ? 'win-unpacked' : 'linux-unpacked');
    if (!(await exists(join(out, programName('client', platform))))) throw new Error(`electron-builder made no ${programName('client', platform)} in ${out}`);
    return out;
}

async function packages(a) {
    for (const k of ['build', 'channel', 'launcher']) if (!a[k]) throw new Error(`--${k} is required`);
    const out = resolve(a.out ?? join(ROOT, 'release', 'tracks', 'packages'));
    if (!(await exists(join(ROOT, 'dist', 'main', 'host.js')))) throw new Error('dist/main/host.js is not built: npm run build first');
    // Before the long part: a crate whose licence nobody has allowed stops here.
    refuse(writeLauncherNotices(ROOT));
    const unpackedApp = await buildClient({ signed: Boolean(a.signed) });
    const trees = join(ROOT, 'release', 'tracks', 'trees');
    await rm(trees, { recursive: true, force: true });
    const asarDir = join(trees, '.asar');
    const asar = require('@electron/asar');
    asar.extractAll(join(unpackedApp, 'resources', 'app.asar'), asarDir);
    const asarFiles = asar.listPackage(join(unpackedApp, 'resources', 'app.asar'), { isPack: false }).map((f) => f.replace(/\\/g, '/'));
    if (asarFiles.includes('/dist/main/host.js')) throw new Error('the client\'s app.asar holds dist/main/host.js: the host bundle must not be in the client');

    const made = {};
    made.client = join(trees, 'client');
    console.log(`[tracks] client: ${(await layoutWindowApp({ from: unpackedApp, out: made.client, track: 'client', platform })).files} files`);
    await biggest('client', made.client);
    // The browser: no second copy of the app (browser.json; its manifest names the client it runs on).
    made.browser = join(trees, 'browser');
    await layoutBrowser({ out: made.browser, root: ROOT });
    made.host = join(trees, 'host');
    const h = await layoutHost({ unpackedApp, asarDir, dist: join(ROOT, 'dist'), runtimeDir: join(unpackedApp, 'resources', 'runtime'), root: ROOT, out: made.host, platform, arch });
    await biggest('host', made.host);
    // The packed host is the one its build named, file by file (Tynn #1318).
    const named = readHostIdentity(join(made.host, 'app', 'dist', 'main', 'host.js'));
    console.log(`[tracks] host: ${named.hash}, ${Object.keys(named.files).length} built files, started on ${named.entries.join(', ')}`);
    // What electron-builder really packed, held to the list the build made (the client's modules are the same ones).
    refuse(unlisted(join(made.host, 'app', 'node_modules'), await readFile(join(ROOT, APP_NOTICES), 'utf8')).map((p) => `npm:${p}: packed, and not in ${APP_NOTICES}`));
    // And the two programs that are not npm's, by what each says it was made from (Tynn #1224).
    const caddy = await readFile(join(made.host, 'resources', 'runtime', platform === 'win32' ? 'caddy.exe' : 'caddy'));
    refuse(leftOut({ notices: await readFile(join(ROOT, APP_NOTICES), 'utf8'), caddy }).map((p) => `${p}: packed, and not in ${APP_NOTICES}`));
    refuse(leftOut({ notices: await readFile(join(ROOT, LAUNCHER_NOTICES), 'utf8'), launcher: await readFile(resolve(a.launcher)) }).map((p) => `${p}: packed, and not in ${LAUNCHER_NOTICES}`));
    console.log(`[tracks] host: ${h.files} files; ${h.leftOut.length} left out by Tynn #437's rule${h.leftOut.length ? ` (${h.leftOut.slice(0, 8).map((l) => l.file).join(', ')}${h.leftOut.length > 8 ? ', ...' : ''})` : ''}`);
    // electron-builder's record of the file patterns it applied (builder-debug.yml beside its output), said before that
    // output goes: what packed-tree-client reads when the client's asar holds more than the app and its modules.
    const debugYml = join(ROOT, 'release', 'tracks', 'client-app', 'builder-debug.yml');
    if (await exists(debugYml)) {
        const text = await (await import('node:fs/promises')).readFile(debugYml, 'utf8');
        const lines = text.split(/\r?\n/).slice(0, 80).map((l) => `[tracks]   ${l}`);
        console.log(["[tracks] electron-builder's file patterns (builder-debug.yml):", ...lines].join('\n'));
    } else console.log('[tracks] electron-builder wrote no builder-debug.yml');
    // What the trees were made from is not kept: a test VM's disk holds the trees and the packages, not three copies.
    await rm(asarDir, { recursive: true, force: true });
    await rm(join(ROOT, 'release', 'tracks', 'client-app'), { recursive: true, force: true });
    made.launcher = join(trees, 'launcher');
    await layoutLauncher({ program: resolve(a.launcher), out: made.launcher, platform, root: ROOT });

    // What each package holds is checked before it is packed: a tree with a problem is never packed.
    let bad = 0;
    for (const track of ['client', 'browser', 'host', 'launcher']) {
        const problems = trackTreeProblems({ track, platform, arch, files: await treeOf(made[track]), asarFiles: track === 'client' ? asarFiles : [] });
        for (const p of problems) console.log(`### ${track} ${p.why === 'missing' ? 'MISSING  ' : 'NOT HERE '} ${p.file}${p.why === 'missing' ? '' : `  (${p.why})`}`);
        bad += problems.length;
    }
    if (bad) throw new Error(`${bad} problem(s) in the package trees (above)`);

    await mkdir(out, { recursive: true });
    const meta = { build: a.build, channel: a.channel, platform, arch, minLauncher: null, notes: `Genie ${a.build}` };
    for (const track of ['client', 'browser', 'host', 'launcher']) {
        const r = await packTrack({ ...meta, track, from: made[track], out, ...(track === 'host' || track === 'browser' ? { withClient: a.build } : {}) });
        console.log(`[tracks] packed ${r.archive} (${r.value.files.length} files, ${(await stat(r.archive)).size} bytes)`);
    }
    await writeFile(join(out, 'asar-files.json'), JSON.stringify(asarFiles));
}

async function installer(a) {
    if (platform !== 'win32') throw new Error('the NSIS installer is built on Windows');
    for (const k of ['build', 'launcher']) if (!a[k]) throw new Error(`--${k} is required`);
    const from = resolve(a.from ?? join(ROOT, 'release', 'tracks', 'packages'));
    const dir = join(ROOT, 'release', 'tracks', 'installer-dir');
    await rm(dir, { recursive: true, force: true });
    await mkdir(join(dir, 'packages'), { recursive: true });
    await copyFile(resolve(a.launcher), join(dir, 'Genie.exe'));
    await copyLicences(ROOT, dir);
    await launcherNotices({ from, to: dir, platform, arch });
    await hostPackageJson({ from, to: join(dir, 'packages'), platform, arch });
    let n = 0;
    for (const name of await readdir(from)) {
        // This OS's packages. The launcher is the folder's Genie.exe, and its package is for a Genie that is there already.
        if (!/^(client|browser|host|launcher)-.*-win32-x64\.(zip|manifest\.json|manifest\.json\.sig)$/.test(name)) continue;
        await copyFile(join(from, name), join(dir, 'packages', name));
        n++;
    }
    if (n !== INSTALLER_TRACKS.length * 3) throw new Error(`the installer carries a package, a manifest and a signature per track (${INSTALLER_TRACKS.length * 3} files); ${from} gave ${n}`);
    await layoutOver({ dir, out: join(ROOT, 'release', 'tracks', 'over') });
    const { build, Platform, Arch } = require('electron-builder');
    const config = launcherInstallerConfig(baseConfig(), { version: semverOf(a.build) });
    if (!a.signed) config.win = { ...config.win, signExecutable: false };
    console.log(`[tracks] electron-builder --prepackaged: the launcher's installer, ${config.extraMetadata.version}`);
    const outputs = await build({ projectDir: ROOT, config: await configFile('installer', config), prepackaged: dir, targets: Platform.WINDOWS.createTarget('nsis', Arch.x64), publish: 'never' });
    for (const o of outputs) console.log(`[tracks] installer: ${o}`);
}

async function bridge(a) {
    for (const k of ['version', 'launcher']) if (!a[k]) throw new Error(`--${k} is required`);
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(a.version)) throw new Error(`the bridge's version is the app's semver (2.0.0), not ${a.version}`);
    const os = platform === 'win32' ? 'win' : 'linux';
    const from = resolve(a.from ?? join(ROOT, 'release', 'tracks', 'packages'));
    const dir = join(ROOT, 'release', 'tracks', 'bridge-dir');
    await rm(dir, { recursive: true, force: true });
    await rm(join(ROOT, 'release', 'tracks', 'bridge'), { recursive: true, force: true });
    await mkdir(join(dir, 'packages'), { recursive: true });
    // The launcher's own package too: on Linux `install --from` puts it in its track's folder; on Windows, where the installer
    // puts the launcher at Genie.exe, it is what a Genie that is there already updates its launcher from (Tynn #1532).
    const tracks = INSTALLER_TRACKS;
    const ext = os === 'win' ? 'zip' : 'tar\\.zst';
    const wanted = new RegExp(`^(${tracks.join('|')})-.*-${platform}-${arch}\\.(${ext}|manifest\\.json|manifest\\.json\\.sig)$`);
    let n = 0;
    for (const name of await readdir(from)) {
        if (!wanted.test(name)) continue;
        await copyFile(join(from, name), join(dir, 'packages', name));
        n++;
    }
    if (n !== tracks.length * 3) throw new Error(`the bridge carries a package, a manifest and a signature per track (${tracks.length * 3} files); ${from} gave ${n}`);
    const program = join(dir, os === 'win' ? 'Genie.exe' : 'genie');
    await copyFile(resolve(a.launcher), program);
    if (os === 'linux') await chmod(program, 0o755);
    await copyLicences(ROOT, dir);
    await launcherNotices({ from, to: dir, platform, arch });
    await hostPackageJson({ from, to: join(dir, 'packages'), platform, arch });
    if (os === 'win') await layoutOver({ dir, out: join(ROOT, 'release', 'tracks', 'over') });
    const { build, Platform, Arch } = require('electron-builder');
    const config = bridgeConfig(baseConfig(), { version: a.version, os, ...(a.feed ? { feed: a.feed } : {}) });
    if (os === 'win' && !a.signed) config.win = { ...config.win, signExecutable: false };
    const targets = os === 'win' ? Platform.WINDOWS.createTarget('nsis', Arch.x64) : Platform.LINUX.createTarget('AppImage', arch === 'arm64' ? Arch.arm64 : Arch.x64);
    console.log(`[tracks] electron-builder --prepackaged: the bridge ${a.version} (${os})`);
    const outputs = await build({ projectDir: ROOT, config: await configFile('bridge', config), prepackaged: dir, targets, publish: 'never' });
    for (const o of outputs) console.log(`[tracks] bridge: ${o}`);
    const feed = join(ROOT, 'release', 'tracks', 'bridge', os === 'win' ? 'latest.yml' : 'latest-linux.yml');
    if (!(await exists(feed))) throw new Error(`electron-builder wrote no ${feed}`);
    const hostScript = resolve(a['host-script'] ?? join(ROOT, 'dist', 'main', 'host.js'));
    const protocol = engineProtocolIn(await readFile(join(ROOT, 'src', 'core', 'engine-protocol.ts'), 'utf8'));
    await writeFile(feed, feedHostIdentity(await readFile(feed, 'utf8'), { hostScript, protocol }));
    console.log(`[tracks] bridge: ${feed} names the host ${hostScript} (engine protocol ${protocol})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        const a = args(process.argv.slice(2));
        const cmd = a._[0];
        if (cmd === 'packages') await packages(a);
        else if (cmd === 'installer') await installer(a);
        else if (cmd === 'bridge') await bridge(a);
        else throw new Error('usage: build-track-packages.mjs packages|installer|bridge ...');
    } catch (e) {
        console.error(`build-track-packages: ${e instanceof Error ? e.stack ?? e.message : e}`);
        process.exit(1);
    }
}

