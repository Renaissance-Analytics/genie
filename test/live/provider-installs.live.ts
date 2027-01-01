/**
 * CODEX AS npm, pnpm AND VOLTA REALLY INSTALL IT (Tynn #1730): does the sign-in window start the provider's own program, does the check
 * after it answer, and is it read who is signed in? A made-up package named as Codex is comes from a registry this starts, so nobody
 * signs in anywhere. Needs the network (npm, pnpm and Volta themselves). TEST VMs ONLY.
 *
 *     npx tsx test/live/provider-installs.live.ts <empty folder> <folder for what the installs wrote>
 *
 * pnpm's and Volta's own command file leads Genie to `codex.js`. Windows gives such a file to its script host, or asks which app opens
 * it, and the sign-in waited behind that for ever. Two folders each: one with spaces, one with `&` and `%` in its name.
 * Prints `INSTALL <which> PASS|FAIL {…}`; exit 0 only when every one passed.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { configureInProcessBackend, inProcessBackend, resolveDefaultShell } from '@particle-academy/fancy-term-host';
import { resolveProviderProgram } from '../../src/core/provider-program.js';
import { readAccountIdentity } from '../../src/main/account-identity.js';
import { fancyTermPort } from '../../src/main/fancy-term-port.js';
import { LoginHost } from '../../src/main/login-host.js';
import { realProviderHealthPorts } from '../../src/main/provider-health.js';
import { providerBinary, realProgramPorts } from '../../src/main/session-host.js';
import { execInProcess } from '../../src/main/spawn-exec.js';
import { TerminalHost } from '../../src/main/terminal-host.js';

const WINDOWS = process.platform === 'win32', EMAIL = 'mara@example.com';
const [ROOT, OUT] = [process.argv[2]!, process.argv[3]!];
mkdirSync(OUT, { recursive: true }); mkdirSync(ROOT, { recursive: true });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (...words: unknown[]) => console.log('INSTALL', ...words);

const src = join(ROOT, 'pkg'), CALLS = join(ROOT, 'calls.jsonl');
mkdirSync(join(src, 'bin'), { recursive: true });
writeFileSync(join(src, 'package.json'), JSON.stringify({ name: '@openai/codex', version: '9.9.9', type: 'module', bin: { codex: 'bin/codex.js' }, files: ['bin'] }));
writeFileSync(join(src, 'bin', 'codex.js'), `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
const words = process.argv.slice(2).join(' ');
appendFileSync(${JSON.stringify(CALLS)}, words + '\\n');
if (words.startsWith('app-server')) {
    process.stdin.setEncoding('utf8');
    let text = '';
    process.stdin.on('data', (part) => {
        text += part;
        for (let at = text.indexOf('\\n'); at >= 0; at = text.indexOf('\\n')) {
            const frame = JSON.parse(text.slice(0, at)); text = text.slice(at + 1);
            if (frame.id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: frame.method === 'account/read' ? { account: { type: 'chatgpt', email: ${JSON.stringify(EMAIL)}, planType: 'plus' } } : {} }));
        }
    });
} else console.log(words === '--version' ? 'codex-cli 9.9.9' : 'made up');
`);
const node = process.execPath;
const npm = [join(node, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(node, '..', '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find((f) => existsSync(f))!;
execFileSync(node, [npm, 'pack', '--pack-destination', ROOT], { cwd: src, stdio: 'pipe' });
const tgz = readFileSync(join(ROOT, readdirSync(ROOT).find((f) => f.endsWith('.tgz'))!));
const hash = (kind: string, as: 'hex' | 'base64') => createHash(kind).update(tgz).digest(as);
writeFileSync(join(ROOT, 'package.b64'), tgz.toString('base64'));
// In a process of its own: the installs below are waited for without a turn of this one's loop.
writeFileSync(join(ROOT, 'registry.mjs'), `
import { createServer } from 'node:http'; import { readFileSync, writeFileSync } from 'node:fs';
const tgz = Buffer.from(readFileSync(${JSON.stringify(join(ROOT, 'package.b64'))}, 'utf8'), 'base64');
const s = createServer((q, a) => {
    const base = 'http://127.0.0.1:' + s.address().port;
    if (q.url.endsWith('.tgz')) { a.writeHead(200, { 'content-type': 'application/octet-stream' }); a.end(tgz); return; }
    if (!decodeURIComponent(q.url).startsWith('/@openai/codex')) { a.writeHead(302, { location: 'https://registry.npmjs.org' + q.url }); a.end(); return; }
    const v = { name: '@openai/codex', version: '9.9.9', type: 'module', bin: { codex: 'bin/codex.js' }, dist: { tarball: base + '/codex-9.9.9.tgz', shasum: '${hash('sha1', 'hex')}', integrity: 'sha512-${hash('sha512', 'base64')}' } };
    a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify({ name: '@openai/codex', 'dist-tags': { latest: '9.9.9' }, versions: { '9.9.9': v }, time: { '9.9.9': '2020-01-01T00:00:00.000Z' } }));
}).listen(0, '127.0.0.1', () => writeFileSync(${JSON.stringify(join(ROOT, 'port'))}, String(s.address().port)));
`);
const registry = spawn(node, [join(ROOT, 'registry.mjs')], { stdio: 'inherit' });
while (!existsSync(join(ROOT, 'port'))) { if (registry.exitCode !== null) throw new Error('the registry ended'); await pause(100); }
const REG = `http://127.0.0.1:${readFileSync(join(ROOT, 'port'), 'utf8')}/`;

const base: Record<string, string> = {};
let PATH = '';
for (const [name, value] of Object.entries(process.env)) if (name.toLowerCase() === 'path') PATH = value!; else if (!/^(npm_|pnpm|volta|genie2_)/i.test(name)) base[name] = value!;
const run = (what: string, file: string, args: string[], env: Record<string, string>): boolean => {
    const r = spawnSync(file, args, { env, encoding: 'utf8', timeout: 300_000, windowsHide: true });
    if (r.status !== 0) say(what, 'did not install', r.status, String(r.error ?? ''), `${r.stdout ?? ''}${r.stderr ?? ''}`.replace(/\s+/g, ' ').slice(-600));
    return r.status === 0;
};
const list = (dir: string): string[] => { try { return readdirSync(dir).map((f) => join(dir, f)); } catch { return []; } };
const inside = (dir: string): string[] => list(dir).flatMap((f) => (statSync(f).isDirectory() ? inside(f) : [f]));
/** Windows' question which app opens a file, and its script host. */
const ASKS = ['OpenWith.exe', 'wscript.exe', 'cscript.exe'];
const asking = (): string[] => (WINDOWS ? ASKS.filter((name) => spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/NH'], { encoding: 'utf8' }).stdout.toLowerCase().includes(name.toLowerCase())) : []);
const close = (): void => { if (WINDOWS) for (const name of ASKS) spawnSync('taskkill', ['/IM', name, '/F'], { stdio: 'ignore' }); };

const settings = { get: (key: string) => (key === 'track_cwd' || key === 'detached_terminals' ? 'off' : undefined) };
configureInProcessBackend({
    settings,
    snapshots: { writeSnapshot: () => null, readSnapshot: () => null, deleteSnapshot: () => {}, encrypting: () => false },
} as unknown as Parameters<typeof configureInProcessBackend>[0]);
const terminals = new TerminalHost(fancyTermPort(inProcessBackend(), { defaultShell: () => resolveDefaultShell(settings) }));
let output = '';
terminals.onData((_id, data) => { output += data; });

// The tools themselves.
const pnpmTool = join(ROOT, 'pnpm-tool'), voltaTool = join(ROOT, 'volta-tool');
run('pnpm itself', node, [npm, 'install', '--global', '--prefix', pnpmTool, 'pnpm@10'], { ...base, PATH });
const pnpmCli = [join(pnpmTool, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs'), join(pnpmTool, 'lib', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')].find((f) => existsSync(f)) ?? '';
let volta = '';
if (WINDOWS) {
    mkdirSync(voltaTool, { recursive: true });
    const zip = join(ROOT, 'volta.zip');
    run('volta itself', 'powershell.exe', ['-NoProfile', '-Command', `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing https://github.com/volta-cli/volta/releases/download/v2.0.2/volta-2.0.2-windows.zip -OutFile '${zip}'; Expand-Archive '${zip}' '${voltaTool}' -Force`], { ...base, PATH });
    volta = inside(voltaTool).find((f) => /[\\/]volta[.]exe$/i.test(f)) ?? 'volta.exe';
}

let failed = 0;
for (const folder of ['my tools', 'a&b %x% c']) {
    for (const kind of WINDOWS ? ['npm', 'pnpm', 'volta'] : ['npm', 'pnpm']) {
        const label = `${kind} in "${folder}"`, home = join(ROOT, folder, kind), local = join(home, 'AppData', 'Local'), roaming = join(home, 'AppData', 'Roaming');
        mkdirSync(local, { recursive: true }); mkdirSync(roaming, { recursive: true });
        const own: Record<string, string> = { ...base, USERPROFILE: home, HOME: home, APPDATA: roaming, LOCALAPPDATA: local, XDG_DATA_HOME: local, npm_config_registry: REG, x: 'EXPANDED' };
        let front: string, installed: boolean, more: Record<string, string> = {}, before = '';
        if (kind === 'npm') {
            const prefix = join(roaming, 'npm'); mkdirSync(prefix, { recursive: true });
            front = WINDOWS ? prefix : join(prefix, 'bin');
            installed = run(label, node, [npm, 'install', '--global', '--prefix', prefix, '@openai/codex'], { ...own, PATH });
        } else if (kind === 'pnpm') {
            front = join(local, 'pnpm'); mkdirSync(front, { recursive: true }); more = { PNPM_HOME: front };
            installed = run(label, node, [pnpmCli, 'add', '--global', '@openai/codex'], { ...own, ...more, PATH: `${front}${delimiter}${PATH}` });
        } else {
            more = { VOLTA_HOME: join(local, 'Volta') }; front = join(more['VOLTA_HOME']!, 'bin'); mkdirSync(front, { recursive: true }); before = `${join(volta, '..')}${delimiter}`;
            const env = { ...own, ...more, PATH: `${before}${front}${delimiter}${PATH}` };
            installed = run(`${label}, its node`, volta, ['install', 'node@22'], env) && run(label, volta, ['install', '@openai/codex'], env);
        }
        for (const file of list(front).filter((f) => /codex[.](cmd|bat)$/i.test(f))) writeFileSync(join(OUT, `${kind}-${folder === 'my tools' ? 'spaces' : 'signs'}.txt`), readFileSync(file));

        // This process is Genie's host on that computer now.
        const seen: Record<string, string> = { ...own, ...more, PATH: `${before}${front}${delimiter}${PATH}`, ...(WINDOWS ? {} : { GENIE2_CODEX_BINARY: join(front, 'codex') }) };
        for (const name of Object.keys(process.env)) delete process.env[name];
        Object.assign(process.env, seen);
        const found = resolveProviderProgram('codex', realProgramPorts(process.env));
        rmSync(CALLS, { force: true }); close(); output = '';
        const signedIn: string[] = [], scratch = join(home, 'scratch'); mkdirSync(scratch, { recursive: true });
        let checked: string | null = null;
        const logins = new LoginHost({
            terminals, openWindow: () => {}, scratch: () => scratch, onSignedIn: (provider) => signedIn.push(provider),
            binaryFor: (provider) => providerBinary(provider) ?? null,
            runStatus: (command, cwd) => execInProcess(command.file, command.args, { shell: command.shell, cwd, timeoutMs: 12_000 }).then((r) => { checked = `exit ${r.exitCode}`; return r.exitCode; }, (e: unknown) => { checked = String(e); return 1; }),
        });
        const started = logins.start('codex');
        for (let i = 0; i < 80 && checked === null && started.ok; i += 1) await pause(250);
        const afterWindow = asking();
        logins.dispose(); close();
        const identity = await readAccountIdentity({ provider: 'codex' }, realProviderHealthPorts(execInProcess));
        await pause(1500);
        const left = [...afterWindow, ...asking()];
        close();
        const calls = existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n') : [];
        const good = installed && started.ok && calls.includes('login') && calls.includes('login status') && signedIn.length === 1 && identity?.email === EMAIL && left.length === 0;
        if (!good) failed += 1;
        say(label, good ? 'PASS' : 'FAIL', JSON.stringify({ installed, found, window: started.ok ? 'opened' : started.reason, calls, checked, signedIn: signedIn.length, who: identity?.email ?? null, handedToWindows: left }), good ? '' : output.replace(/[^\x20-\x7e]+/g, ' ').slice(0, 400));
    }
}
registry.kill();
say('DONE', failed === 0 ? 'PASS' : `FAIL ${failed}`);
process.exit(failed === 0 ? 0 : 1);
