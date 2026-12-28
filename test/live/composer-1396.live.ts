/**
 * Tynn #1396: GENIE'S COMPOSER, FOR REAL, ON A TEST MACHINE (never on a person's own).
 *
 *   npx tsx test/live/composer-1396.live.ts      (Windows: after `node scripts/build-win-composer.mjs`; Linux: with a php on the PATH)
 *
 * The real getcomposer.org with its real key, a real PHP, the real composer.exe, and the shells people and agents use. Lines that begin
 * with TOLD are measurements nobody asserts on; CONTROL is the way it was, to show that the check can fail.
 * Exits 1 on any FAIL.
 */
import { spawn as start, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composerCurrentText, composerDirs, composerScript } from '../../src/core/php-composer.js';
import { catalogVersions } from '../../src/core/php-releases.js';
import { PhpReleaseFeed } from '../../src/main/php-release-feed.js';
import { HOST_TOOLS } from '../../src/core/toolchain.js';
import { GenieComposer, nodeComposerPorts } from '../../src/main/composer-tool.js';
import { realFancyTermPort } from '../../src/main/fancy-term-port.js';
import { restoreHostEnvironment } from '../../src/main/feature-native-toolchain.js';
import { supervisedCommand } from '../../src/main/flow-runner.js';
import { ProcessBook } from '../../src/main/process-book.js';
import { ProcessSupervisor } from '../../src/main/process-supervisor.js';
import { httpFetchOver, installPhpVersion, managedPhp, nodePhpVersionsFs, phpVersionsRoot } from '../../src/main/php-versions.js';
import { nodeLinkFs, setDefault } from '../../src/main/toolchain-defaults.js';
import { probeInstalled } from '../../src/main/toolchain-prober.js';
import { execFileRunner } from '../../src/main/toolchain-runner.js';
import { toolchainTrash } from '../../src/main/tree-trash.js';

const WINDOWS = process.platform === 'win32';
const platform = process.platform as 'win32' | 'linux';
const net = httpFetchOver(fetch);
let failed = 0;
const check = (ok: boolean, label: string, detail = ''): void => { if (!ok) failed += 1; console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };
const told = (what: string): void => console.log(`  TOLD  ${what}`);
const short = (s: string, n = 260): string => s.replace(/\s+/g, ' ').trim().slice(0, n);
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');

const composerAt = (toolchainDir: string, home: string, online = true): GenieComposer => new GenieComposer({
    platform, toolchainDir, home, ...nodeComposerPorts(home), path: () => process.env['PATH'] ?? '',
    run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 60_000, ...(options?.env ? { env: options.env } : {}) }),
    fetchText: online ? net.text : async () => ({ ok: false, error: 'offline' }), fetchBytes: online ? net.bytes : async () => ({ ok: false, error: 'offline' }),
    phpByGenie: () => true, log: (line) => console.log(`    log: ${line}`),
});

// One of two at the same moment: its own process, as two Genies are.
if (process.argv[2] === '--one') {
    const out = await composerAt(process.argv[3]!, process.argv[4]!).install(true);
    // A Genie runs on, and what it set aside goes behind it.
    await toolchainTrash.idle();
    console.log(`ONE ${JSON.stringify(out)}`);
    process.exit(out.kind === 'installed' || out.kind === 'already-installed' ? 0 : 1);
}

const root = realpathSync(mkdtempSync(join(tmpdir(), 'composer 1396 ')));
const home = join(root, 'home'), genieHome = join(root, 'tool chain'), toolchain = join(genieHome, 'genie2-toolchain'), project = join(root, 'pro ject');
for (const d of [home, toolchain, project]) mkdirSync(d, { recursive: true });
// The person's own Composer home, with a made-up sign-in in it.
const theirs = join(home, 'their-composer');
mkdirSync(theirs);
writeFileSync(join(theirs, 'auth.json'), '{"http-basic":{"example.test":{"username":"made-up","password":"made-up"}}}');
const before = sha(join(theirs, 'auth.json'));

const machinePath = process.env['PATH'] ?? '';
if (WINDOWS) {
    // As Genie reads them at its start: the list it was built with is out of date the day php.net brings a newer one.
    const version = catalogVersions(await new PhpReleaseFeed({ platform, fetchText: net.text, now: Date.now, timeoutMs: 60_000 }).refresh()).find((v) => v.startsWith('8.4.'))!;
    const php = await installPhpVersion(version, true, { platform, root: phpVersionsRoot(toolchain), fs: nodePhpVersionsFs(), run: execFileRunner, fetchBytes: net.bytes, fetchText: net.text, cpus: availableParallelism() });
    if (php.kind !== 'installed') { console.log(`no PHP to test with: ${JSON.stringify(php)}`); process.exit(1); }
    process.env['PATH'] = `${php.dir}${delimiter}${process.env['PATH'] ?? ''}`;
}
const dirs = composerDirs(toolchain, platform);
process.env['PATH'] = `${dirs.bin}${delimiter}${process.env['PATH'] ?? ''}`;
Object.assign(process.env, { COMPOSER_HOME: theirs, COMPOSER_NO_INTERACTION: '1', HOME: home });

console.log('1. a machine without Composer');
const composer = composerAt(toolchain, home);
const found = await probeInstalled(HOST_TOOLS.find((t) => t.name === 'composer')!, execFileRunner);
told(`Composer before: ${found ?? 'none'}; others on the PATH: ${JSON.stringify((await composer.view()).others)}`);
const pass = await composer.pass();
check(pass.changed && pass.version !== null, 'it comes by itself, its checksum and signature checked against the real key', JSON.stringify(pass));
if (pass.version === null) process.exit(1);
const version = pass.version;
const phar = join(dirs.versions, version, 'composer.phar');
const sum = sha(phar);
check(await probeInstalled(HOST_TOOLS.find((t) => t.name === 'composer')!, execFileRunner) === version, 'the Toolchain\'s own check finds that version');
check(sha(join(theirs, 'auth.json')) === before && readdirSync(theirs).join() === 'auth.json', 'the person\'s Composer home is as it was');

// Every shell gets one line to run, in a file where the shell has files.
interface Shell { readonly name: string; run(line: string, path?: string, cwd?: string): { code: number | null; out: string } }
const spawnIn = (command: string, args: string[], path = process.env['PATH']!, cwd = project, more: NodeJS.ProcessEnv = {}): { code: number | null; out: string } => {
    const r = spawnSync(command, args, { cwd, env: { ...process.env, ...more, PATH: path }, encoding: 'utf8', timeout: 120_000, windowsHide: true });
    return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? ` ${r.error.message}` : ''}` };
};
/** Where a program is on this machine's PATH, as a shell looks for it. */
const onPath = (name: string): string => process.env['PATH']!.split(delimiter).map((d) => join(d, name)).find((file) => existsSync(file))!;
let n = 0;
const script = (ext: string, text: string): string => { const file = join(root, `line-${n += 1}.${ext}`); writeFileSync(file, text); return file; };
// Where its installer puts it, or beside the git that is on the PATH.
const GIT = ['C:\\Program Files\\Git', ...process.env['PATH']!.split(delimiter).map((d) => dirname(d))].find((d) => existsSync(join(d, 'bin', 'bash.exe')) && existsSync(join(d, 'cmd', 'git.exe'))) ?? 'C:\\Program Files\\Git';
const BASH = WINDOWS ? join(GIT, 'bin', 'bash.exe') : onPath('bash');
const git = WINDOWS ? join(GIT, 'cmd', 'git.exe') : 'git';
const bash: Shell = { name: WINDOWS ? 'Git Bash' : 'bash', run: (line, path, cwd) => spawnIn(BASH, [script('sh', `${line}\n`).replaceAll('\\', '/')], path, cwd) };
const hook: Shell = { name: 'a script run by a git hook', run: (line, path, cwd = project) => {
    const repo = join(root, `repo-${n += 1}`);
    mkdirSync(repo);
    spawnIn(git, ['init', '-q'], path, repo);
    const file = join(repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(file, `#!/bin/sh\ncd "${cwd.replaceAll('\\', '/')}"\n${line}\n`);
    chmodSync(file, 0o755);
    return spawnIn(git, ['-c', 'user.name=x', '-c', 'user.email=x@example.test', 'commit', '-q', '--allow-empty', '-m', 'x'], path, repo);
} };
const SYSTEM = process.env['SystemRoot'] ?? 'C:\\Windows';
const ps5: Shell = { name: 'Windows PowerShell', run: (line, path, cwd) => spawnIn(join(SYSTEM, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script('ps1', `${line}\r\nexit $LASTEXITCODE\r\n`)], path, cwd) };
const PWSH = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const ps7: Shell = { ...ps5, name: 'PowerShell 7', run: (line, path, cwd) => spawnIn(PWSH, ['-NoProfile', '-File', script('ps1', `${line}\r\nexit $LASTEXITCODE\r\n`)], path, cwd) };
// Its file is named in the environment: the command stays the same whatever the folder is called.
const cmd: Shell = { name: 'cmd', run: (line, path, cwd) => spawnIn(join(SYSTEM, 'System32', 'cmd.exe'), ['/d', '/c', '%GENIE_LINE%'], path, cwd, { GENIE_LINE: `"${script('cmd', `@${line}\r\n`)}"` }) };
if (WINDOWS) told(`PowerShell 7 is ${existsSync(PWSH) ? 'here' : 'not on this machine'}`);
const shells = WINDOWS ? [bash, hook, ps5, ...(existsSync(PWSH) ? [ps7] : []), cmd] : [bash, hook];

console.log('2. composer require "x/y:^4.0"');
// One repository with all of them: of two that have a package, Composer looks into the first alone.
const PACKAGES = { type: 'package', package: ['3.0.0', '4.0.0', '4.2.0', '5.0.0'].map((v) => ({ name: 'x/y', version: v, type: 'metapackage' })) };
// Without the lock the shell before wrote: with it, Composer keeps what it has and names nothing.
const fresh = (): void => {
    for (const left of ['composer.lock', 'vendor']) rmSync(join(project, left), { recursive: true, force: true });
    writeFileSync(join(project, 'composer.json'), JSON.stringify({ name: 'a/b', repositories: [PACKAGES, { 'packagist.org': false }], require: {} }));
};
const asked = (): string => (JSON.parse(readFileSync(join(project, 'composer.json'), 'utf8')) as { require?: Record<string, string> }).require?.['x/y'] ?? 'nothing';
for (const shell of shells) {
    fresh();
    const r = shell.run('composer require "x/y:^4.0"');
    check(r.code === 0 && asked() === '^4.0' && /x\/y \(4\.2\.0\)/.test(r.out), `${shell.name}: ^4.0 is asked for and 4.2.0 comes`, `asked for ${asked()}, exit ${r.code}${r.code === 0 ? '' : ` ${short(r.out, 1200)}`}`);
}

console.log('3. every argument, as it was typed');
// The same program and script, and in Composer's place a file that says what it was given.
const echo = join(root, 'echo'), echoDirs = composerDirs(echo, platform);
cpSync(dirs.bin, echoDirs.bin, { recursive: true });
mkdirSync(join(echoDirs.versions, '9.9.9'), { recursive: true });
writeFileSync(join(echoDirs.versions, '9.9.9', 'composer.phar'), '<?php echo "GOT" . json_encode(array_slice($_SERVER["argv"], 1)) . "\\n"; exit(7);');
writeFileSync(echoDirs.current, composerCurrentText({ version: '9.9.9', newest: '9.9.9', sha256: '0'.repeat(64) }));
check(readFileSync(echoDirs.script, 'utf8') === composerScript(platform), 'what runs is the script Genie ships');
const echoPath = `${echoDirs.bin}${delimiter}${process.env['PATH']!}`;
const got = (out: string): string[] => { try { return JSON.parse(/GOT(\[.*\])/.exec(out)?.[1] ?? '') as string[]; } catch { return [`NOTHING: ${short(out)}`]; } };
const single = (args: string[]): string => args.map((a) => `'${a}'`).join(' ');
const double = (args: string[]): string => args.map((a) => `"${a}"`).join(' ');
const ALL = ['require', 'x/y:^4.0', 'a b', 'say "hi"', '%PATH%', 'wow!', 'a&b|c>d<e', '', '^^'];
const PLAIN = ['require', 'x/y:^4.0', 'a b', '%PATH%', 'wow!', 'a&b|c>d<e', '^^'];
// PowerShell 5 drops an empty argument and quotes inside one, for every program; cmd reads %PATH% itself.
const LINES = new Map<Shell, readonly [string[], (args: string[]) => string]>([[bash, [ALL, single]], [hook, [ALL, single]], [ps5, [PLAIN, single]], [ps7, [ALL, single]], [cmd, [PLAIN.filter((a) => a !== '%PATH%'), double]]]);
for (const shell of shells) {
    const [args, quoted] = LINES.get(shell)!;
    const r = shell.run(`composer ${quoted(args)}`, echoPath);
    check(JSON.stringify(got(r.out)) === JSON.stringify(args), `${shell.name}: ${args.length} arguments arrive unchanged`, JSON.stringify(got(r.out)));
    if (shell !== hook) check(r.code === 7, `${shell.name}: the exit code is Composer's`, String(r.code));
}
if (WINDOWS) {
    const old = join(root, 'as it was');
    mkdirSync(old);
    writeFileSync(join(old, 'composer.bat'), `@php "${echoDirs.script}" %*\r\n`);
    const r = bash.run('composer.bat require "x/y:^4.0"', `${old}${delimiter}${echoPath}`);
    check(got(r.out)[1] !== 'x/y:^4.0', 'CONTROL: through a .bat from Git Bash the ^ does not arrive', JSON.stringify(got(r.out)));
}

console.log('4. npm and npx');
const pkg = join(root, 'package');
mkdirSync(pkg);
for (const shell of shells) {
    writeFileSync(join(pkg, 'package.json'), '{"name":"p","version":"1.0.0"}');
    writeFileSync(join(pkg, 'got.js'), 'console.log("GOT" + JSON.stringify(process.argv.slice(2)))');
    const npm = shell.run('npm pkg set "wanted=^4.0"', undefined, pkg);
    const npx = shell.run('npx --no -- node got.js "x/y:^4.0" "a b"', undefined, pkg);
    told(`${shell.name}: npm hands on ${JSON.stringify((JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')) as { wanted?: string }).wanted ?? short(npm.out))}, npx ${JSON.stringify(got(npx.out))}`);
}

console.log('5. composer self-update');
const self = (args: string): { code: number | null; out: string } => bash.run(`composer ${args}`);
for (const args of ['self-update', 'selfupdate', 'self-up', 'global self-update', 'self-update --stable', `self-update ${version}`]) {
    const r = self(args);
    check(r.code === 0 && /Genie keeps it new/.test(r.out), `composer ${args}: 0, in words`, `${r.code} ${short(r.out)}`);
}
for (const args of ['self-update --rollback', 'self-update -r', 'self-update 2.2.0', 'self-update --preview']) {
    const r = self(args);
    check(r.code === 1 && /Genie/.test(r.out), `composer ${args}: 1, in words`, `${r.code} ${short(r.out)}`);
}
check(/Usage:/.test(self('self-update --help').out), 'composer self-update --help is Composer\'s');
const current = readFileSync(dirs.current, 'utf8');
writeFileSync(dirs.current, current.replace(/^newest=.*$/m, 'newest=99.0.0'));
const newer = self('self-update');
check(newer.code === 1 && /99\.0\.0 is out/.test(newer.out), 'a newer one is out: said, with where to press', `${newer.code} ${short(newer.out)}`);
writeFileSync(dirs.current, current);
check(sha(phar) === sum, 'and Composer\'s file is the one that was checked');
// What Composer itself does, on a copy: as a .phar, and as a packaged copy is (no .phar).
const copy = join(root, 'copy');
mkdirSync(copy);
cpSync(phar, join(copy, 'composer.phar'));
const own = spawnIn('php', [join(copy, 'composer.phar'), 'self-update', '--no-ansi']);
told(`Composer's own self-update as a .phar: exit ${own.code}, ${short(own.out)}`);
writeFileSync(join(copy, 'out.php'), '<?php (new Phar($argv[1]))->extractTo($argv[2]);');
spawnIn('php', [join(copy, 'out.php'), join(copy, 'composer.phar'), join(copy, 'files')]);
const packaged = spawnIn('php', [join(copy, 'files', 'bin', 'composer'), 'self-update', '--no-ansi']);
told(`Composer's own self-update when it is no .phar: exit ${packaged.code}, ${short(packaged.out)}`);

console.log('6. a terminal, and what is planted');
check(self('--ansi --version').out.includes('\u001b['), 'colours come through');
if (WINDOWS) {
    cpSync(join(SYSTEM, 'System32', 'hostname.exe'), join(project, 'php.exe'));
    for (const shell of shells.filter((s) => s !== hook)) {
        const r = shell.run('composer --version', `.${delimiter}${process.env['PATH']!}`);
        check(r.code === 0 && r.out.includes(`Composer version ${version}`), `${shell.name}: a php.exe in the current folder is not started`, short(r.out, 120));
    }
    // Ctrl+C, in a real console: PHP answers it, and its code is the one that comes back.
    writeFileSync(join(echoDirs.versions, '9.9.9', 'composer.phar'), '<?php sapi_windows_set_ctrl_handler(function () { echo "PHP HEARD IT\\n"; exit(5); }); echo "WAITING\\n"; for ($i = 0; $i < 300; $i++) { usleep(100000); }');
    const pty = realFancyTermPort();
    const said = await new Promise<{ code: number; out: string }>((done) => {
        let out = '', sent = false;
        const late = setTimeout(() => done({ code: -1, out: `${out} (nothing after 25 s)` }), 25_000);
        pty.onData((id, d) => { out += d; if (!sent && out.includes('WAITING')) { sent = true; setTimeout(() => pty.write(id, '\u0003'), 500); } });
        pty.onExit((_id, code) => { clearTimeout(late); done({ code, out }); });
        pty.open({ cwd: root, command: `"${join(echoDirs.bin, 'composer.exe')}" install`, cols: 120, rows: 30, env: { PATH: process.env['PATH']! } });
    });
    check(said.code === 5 && said.out.includes('PHP HEARD IT'), 'Ctrl+C is PHP\'s to answer', `${said.code} ${short(said.out)}`);
} else {
    const r = bash.run('php "$(command -v composer)" --version');
    check(r.code === 0 && r.out.includes(`Composer version ${version}`), 'php "$(command -v composer)" works', short(r.out, 120));
}

console.log('7. no network, and two at the same moment');
const offline = await composerAt(toolchain, home, false).pass();
check(offline.version === version && offline.reason === undefined && self('--version').out.includes(version), 'offline: the installed one stays and answers', JSON.stringify(offline));
const both = join(root, 'two at once'), me = fileURLToPath(import.meta.url), tsx = join(dirname(me), '..', '..', 'node_modules', 'tsx', 'dist', 'cli.mjs');
const ones = await Promise.all([1, 2].map(() => new Promise<{ code: number | null; out: string }>((done) => {
    const child = start(process.execPath, [tsx, me, '--one', both, home], { env: process.env, windowsHide: true });
    let out = '';
    child.stdout.on('data', (d: Buffer) => { out += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { out += d.toString(); });
    child.on('close', (code) => done({ code, out }));
})));
check(ones.every((o) => o.code === 0), 'two processes install at the same moment: both end with it', ones.map((o) => short(o.out, 160)).join(' / '));
check(readdirSync(composerDirs(both, platform).versions).join() === version && !readdirSync(composerDirs(both, platform).bin).some((f) => /\.(?:new|old)-/.test(f)), 'and there is one whole folder and nothing beside it', readdirSync(composerDirs(both, platform).versions).join());
check(sha(join(theirs, 'auth.json')) === before, 'the person\'s sign-in file is as it was');

console.log('8. a flow\'s command and a background process (Tynn #1077)');
if (!WINDOWS) {
    // Genie builds its PHP from source here: this machine's program stands in for that build, in the folder where Genie keeps one.
    const v = spawnIn('php', ['-r', 'echo PHP_VERSION;']).out.trim(), dir = join(phpVersionsRoot(toolchain), v);
    mkdirSync(dir, { recursive: true });
    copyFileSync(realpathSync(onPath('php')), join(dir, 'php'));
    chmodSync(join(dir, 'php'), 0o755);
    writeFileSync(join(dir, 'php-cgi'), '');
}
const phps = managedPhp({ platform, root: phpVersionsRoot(toolchain), fs: nodePhpVersionsFs() });
const chosen = setDefault('php', phps[0]?.version ?? 'none', { platform, toolchainDir: toolchain, fs: nodeLinkFs(platform), managed: () => phps.map((x) => x.version) });
check(chosen.kind === 'set', 'CONTROL: Genie has a PHP, and it is the default', JSON.stringify(chosen));
// The PATH as genie-host makes it at its start, from the machine's own: nothing this test put there.
process.env['PATH'] = machinePath;
restoreHostEnvironment(genieHome, process.env);
const supervisor = new ProcessSupervisor(realFancyTermPort());
const ws = { id: 'ws-1077', path: project };
const book = await ProcessBook.open(home, { supervisor, envFor: () => ({}), asleep: () => false });
const flow = supervisedCommand({ supervisor, workspacePath: (id) => (id === ws.id ? ws.path : null), envFor: () => ({}) }, { processId: 'flow-run:1077', name: 'flow: 1077' });
const kept = (name: string, command: string): Promise<{ exitCode: number | null; output: string }> => new Promise((done) => {
    // Listened for before it is made: a quick one can end inside create.
    const off = supervisor.onChange((s) => {
        if (s.name !== name || (s.state !== 'exited' && s.state !== 'failed')) return;
        clearTimeout(late); off();
        setTimeout(() => done({ exitCode: s.exitCode ?? null, output: supervisor.readLog(s.id)?.text ?? '' }), 200);
    });
    const late = setTimeout(() => { off(); done({ exitCode: null, output: 'it did not end within 90 s' }); }, 90_000);
    void book.create({ workspaceId: ws.id, workspacePath: ws.path, name, command, restart: 'never' }).catch((error: unknown) => { clearTimeout(late); off(); done({ exitCode: null, output: String(error) }); });
});
/** Genie's Composer says which PHP runs it, by its whole path; a terminal may break a long line anywhere. */
const genies = (out: string): boolean => {
    const flat = out.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\s+/g, '').replaceAll('\\', '/').toLowerCase();
    const folder = (p: string): string => p.replace(/\s+/g, '').replaceAll('\\', '/').toLowerCase();
    return flat.includes(`composerversion${version}`) && [phps[0]!.dir, join(toolchain, 'current', 'php')].some((d) => flat.includes(folder(d)));
};
const COMMANDS: ReadonlyArray<readonly [string, string]> = [
    ['as it is typed', 'composer --version'], [WINDOWS ? 'Git Bash' : 'bash', 'bash -c "composer --version"'], ...(WINDOWS ? [['cmd', 'cmd /d /c composer --version'] as const] : []),
];
for (const [name, command] of COMMANDS) {
    const step = await flow(ws.id, command, undefined).catch((error: unknown) => ({ exitCode: null, output: String(error) }));
    check(step.exitCode === 0 && genies(step.output), `a flow's terminal_run, ${name}: Genie's Composer on Genie's PHP`, `exit ${step.exitCode} ${short(step.output)}`);
    const process1077 = await kept(`composer ${name}`, command);
    check(process1077.exitCode === 0 && genies(process1077.output), `a background process, ${name}: Genie's Composer on Genie's PHP`, `exit ${process1077.exitCode} ${short(process1077.output)}`);
}

console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
