/**
 * Tynn #1396: WHAT GENIE'S `composer` PRINTS IS WHAT getcomposer.org's FILE PRINTS, byte for byte, on a test machine only.
 *
 *   npx tsx test/live/composer-stdout-1396.live.ts
 *
 * Programs read Composer's output as JSON, and Genie's few lines include a .phar whose first line is `#!/usr/bin/env php`. Each command
 * is run twice with the same PHP, in the same folder: `php composer.phar ...` and `php <Genie's script> ...`.
 * PHPs: the oldest and the newest line Genie installs, and 7.4, which Genie does not install and a person can still have. Windows: Genie's
 * own installer and php.net's archive; Linux: the machine's PHP and Docker's official images.
 * Exits 1 on any FAIL. TOLD is a measurement nobody asserts on.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { composerDirs } from '../../src/core/php-composer.js';
import { catalogVersions } from '../../src/core/php-releases.js';
import { GenieComposer, nodeComposerPorts } from '../../src/main/composer-tool.js';
import { PhpReleaseFeed } from '../../src/main/php-release-feed.js';
import { httpFetchOver, installPhpVersion, nodePhpVersionsFs, phpVersionsRoot } from '../../src/main/php-versions.js';
import { execFileRunner } from '../../src/main/toolchain-runner.js';

const WINDOWS = process.platform === 'win32';
const platform = process.platform as 'win32' | 'linux';
const net = httpFetchOver(fetch);
let failed = 0;
const check = (ok: boolean, label: string, detail = ''): void => { if (!ok) failed += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };
const told = (what: string): void => console.log(`  TOLD  ${what}`);

const root = realpathSync(mkdtempSync(join(tmpdir(), 'composer-out-')));
const home = join(root, 'home'), toolchain = join(root, 'toolchain'), project = join(root, 'project');
for (const d of [home, toolchain, project]) mkdirSync(d, { recursive: true });
interface Out { readonly code: number | null; readonly stdout: string; readonly stderr: string }
interface Php { readonly name: string; run(args: string[], env?: Record<string, string>): Out }
const env = { COMPOSER_HOME: join(home, 'composer'), COMPOSER_NO_INTERACTION: '1', COMPOSER_ALLOW_SUPERUSER: '1', HOME: home };
const sh = (command: string, args: string[], more: Record<string, string> = {}): Out => {
    const r = spawnSync(command, args, { cwd: project, env: { ...process.env, ...env, ...more }, timeout: 300_000, windowsHide: true, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout ?? '', stderr: `${r.stderr ?? ''}${r.error?.message ?? ''}` };
};
const at = (name: string, program: string): Php => ({ name, run: (args, more) => sh(program, args, more) });

const phps: Php[] = [];
if (WINDOWS) {
    // The oldest and the newest line php.net supports today, as Genie reads them at its start; one that needs a newer runtime of
    // Microsoft's than this machine has is told, and the next one is taken.
    const lines = catalogVersions(await new PhpReleaseFeed({ platform, fetchText: net.text, now: Date.now, timeoutMs: 60_000 }).refresh()).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const install = async (from: readonly string[]): Promise<string | null> => {
        for (const version of from) {
            const php = await installPhpVersion(version, true, { platform, root: phpVersionsRoot(toolchain), fs: nodePhpVersionsFs(), run: execFileRunner, fetchBytes: net.bytes, fetchText: net.text, cpus: availableParallelism() });
            if (php.kind === 'installed') { phps.push(at(`PHP ${php.version}`, join(php.dir, 'php.exe'))); return php.version; }
            told(`PHP ${version} was not tested: ${JSON.stringify(php).slice(0, 300)}`);
        }
        return null;
    };
    const oldest = await install(lines), newest = await install(lines.filter((v) => v !== oldest).reverse());
    check(oldest !== null && newest !== null, `an old and a new PHP to test with, of ${lines.join(', ')}`, `${oldest} and ${newest}`);
    const zip = await net.bytes('https://windows.php.net/downloads/releases/archives/php-7.4.33-nts-Win32-vc15-x64.zip');
    const dir = join(root, 'php74');
    mkdirSync(dir);
    if (zip.ok) { writeFileSync(join(root, 'php74.zip'), zip.body); sh(join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', join(root, 'php74.zip'), '-C', dir]); }
    // The zip has no php.ini, so no openssl either, and Composer needs it.
    if (existsSync(join(dir, 'php.exe'))) writeFileSync(join(dir, 'php.ini'), `extension_dir = "${join(dir, 'ext')}"\nextension=openssl\nextension=mbstring\n`);
    if (existsSync(join(dir, 'php.exe'))) phps.push(at('PHP 7.4.33', join(dir, 'php.exe')));
    else told(`PHP 7.4 on Windows was not tested: ${zip.ok ? 'it could not be unpacked' : zip.error}`);
} else {
    if (sh('php', ['--version']).code === 0) phps.push(at('the machine\'s PHP', 'php'));
    sh('sudo', ['-n', 'systemctl', 'start', 'docker']);
    for (const image of ['php:7.4-cli', 'php:8.2-cli', 'php:8.5-cli']) {
        const base = ['-n', 'docker', 'run', '--rm', '-v', `${root}:${root}`, '-w', project, ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), image, 'php'];
        const first = sh('sudo', [...base, '-r', 'echo PHP_VERSION;']);
        if (first.code === 0) phps.push({ name: `PHP ${first.stdout} (${image})`, run: (args) => sh('sudo', [...base, ...args]) });
        else told(`${image} was not tested: ${first.stderr.trim().slice(-200)}`);
    }
}
if (phps.length === 0) { console.log('no PHP to test with'); process.exit(1); }

const composer = new GenieComposer({
    platform, toolchainDir: toolchain, home, ...nodeComposerPorts(home), path: () => '',
    run: async (_binary, args, options) => { const r = phps[0]!.run([...args], { ...(options?.env ?? {}) }); return { stdout: r.stdout, exitCode: r.code ?? 1 }; },
    fetchText: net.text, fetchBytes: net.bytes, phpByGenie: () => true, log: (line) => console.log(`    log: ${line}`),
});
const made = await composer.install(true);
if (made.kind !== 'installed' || made.version === null) { console.log(`no Composer to test with: ${JSON.stringify(made)}`); process.exit(1); }
const dirs = composerDirs(toolchain, platform);
const phar = join(dirs.versions, made.version, 'composer.phar');
writeFileSync(join(project, 'composer.json'), JSON.stringify({
    name: 'a/b', repositories: [{ type: 'package', package: { name: 'x/y', version: '4.2.0', type: 'metapackage' } }, { 'packagist.org': false }], require: { 'x/y': '^4.0' },
    scripts: { nested: '@composer --version --no-ansi', selfie: '@composer self-update' },
}));

/**
 * The two outputs read side by side. The only thing passed over is a place where Composer names the script it was started with: its own
 * file in the one, Genie's script in the other, by the whole path (as it is, or as JSON writes it) or by the file name. Each is counted;
 * the first other difference ends it.
 */
const sameButItsName = (own: string, ours: string): { same: boolean; paths: number; names: number; at: string } => {
    const json = (path: string) => JSON.stringify(path).slice(1, -1).replaceAll('/', '\\/');
    const named = [['paths', json(phar), json(dirs.script)], ['paths', phar, dirs.script], ['names', basename(phar), basename(dirs.script)]] as const;
    const count = { paths: 0, names: 0 };
    let i = 0, j = 0;
    while (i < own.length || j < ours.length) {
        const name = named.find(([, a, b]) => own.startsWith(a, i) && ours.startsWith(b, j) && !ours.startsWith(a, j));
        if (name) { count[name[0]] += 1; i += name[1].length; j += name[2].length; }
        else if (own[i] === ours[j]) { i += 1; j += 1; }
        else return { same: false, ...count, at: `Composer's ${JSON.stringify(own.slice(Math.max(0, i - 80), i + 80))}, Genie's ${JSON.stringify(ours.slice(Math.max(0, j - 80), j + 80))}` };
    }
    return { same: true, ...count, at: '' };
};

for (const php of phps) {
    console.log(php.name);
    php.run([phar, 'update', '--no-ansi']);
    for (const args of [['--version'], ['--version', '--no-ansi'], ['show', '--format=json'], ['config', '--list'], ['validate', '--no-check-publish'], ['no-such-command'], ['list', '--format=json'], ['help', 'update'], ['show', 'nobody/nothing']]) {
        const own = php.run([phar, ...args]), ours = php.run([dirs.script, ...args]);
        // Composer writes the script it was started with into its usage lines, and that is Genie's here: the one thing that may differ.
        const read = sameButItsName(own.stdout, ours.stdout);
        const same = read.same && own.stderr === ours.stderr && own.code === ours.code;
        if (own.stdout !== ours.stdout) told(`${args.join(' ')}: ${Buffer.byteLength(own.stdout)} and ${Buffer.byteLength(ours.stdout)} bytes; its own name differs ${read.paths} times as the whole path and ${read.names} times as the file name; ${read.same ? 'nothing else does' : `then ${read.at}`}`);
        check(same, `composer ${args.join(' ')}: ${own.stdout === ours.stdout ? 'the same' : 'the same but for its own name,'} ${Buffer.byteLength(own.stdout)} bytes, ${Buffer.byteLength(own.stderr)} on stderr, and exit ${own.code}`, same ? '' : `begins ${JSON.stringify(ours.stdout.slice(0, 120))}, exit ${ours.code}; Composer's begins ${JSON.stringify(own.stdout.slice(0, 80))}; stderr ${JSON.stringify(ours.stderr.slice(0, 200))}, Composer's ${JSON.stringify(own.stderr.slice(0, 200))}`);
    }
    // The two the comparison above is for: one that prints a lot, and one that only complains and fails.
    const long = php.run([dirs.script, 'list', '--format=json']), fails = php.run([dirs.script, 'show', 'nobody/nothing']);
    check(Buffer.byteLength(long.stdout) > 50_000 && fails.stderr !== '' && fails.code !== 0, 'one of them printed a lot, one wrote to stderr and failed', `${Buffer.byteLength(long.stdout)} bytes; ${Buffer.byteLength(fails.stderr)} on stderr, exit ${fails.code}`);
    let read: unknown = null;
    try { read = JSON.parse(php.run([dirs.script, 'show', '--format=json']).stdout); } catch { /* said below */ }
    check(read !== null, 'and its JSON is read as JSON');
    const nested = php.run([dirs.script, 'nested']);
    check(nested.code === 0 && nested.stdout.startsWith(`Composer version ${made.version}`), '@composer in a project\'s scripts', `${nested.code} ${JSON.stringify(nested.stdout.slice(0, 160))}`);
    const selfie = php.run([dirs.script, 'selfie']);
    check(selfie.code === 0 && /^Composer .* is the newest one your PHP can run\. Genie keeps it new/.test(selfie.stdout), '@composer self-update comes through Genie\'s script too', `${selfie.code} ${JSON.stringify((selfie.stdout + selfie.stderr).slice(0, 200))}`);
}

// With Xdebug loaded, Composer starts itself again without it.
const ini = join(root, 'ini');
mkdirSync(ini);
writeFileSync(join(ini, 'xdebug.ini'), 'zend_extension=xdebug\nxdebug.mode=debug\nxdebug.log_level=0\n');
const loaded = { PHP_INI_SCAN_DIR: `:${ini}` };
if (!WINDOWS && sh('php', ['-r', 'exit(extension_loaded("xdebug") ? 0 : 1);'], loaded).code === 0) {
    const own = sh('php', [phar, '--version', '--no-ansi'], loaded), ours = sh('php', [dirs.script, '--version', '--no-ansi'], { ...loaded, XDEBUG_HANDLER_DEBUG: '1' });
    check(ours.stdout === own.stdout && ours.code === 0, 'with Xdebug loaded: the same bytes');
    check(/restart/i.test(ours.stderr), 'and Composer did start itself again', ours.stderr.replace(/\s+/g, ' ').slice(0, 300));
} else told('the restart with Xdebug was not tested here');

console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
