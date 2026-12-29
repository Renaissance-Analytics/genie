/**
 * ACCEPTANCE: MICROSOFT'S AZURE PROGRAM, INSTALLED FOR REAL (Tynn #1460). On a test machine, as an ordinary user, with the product's own class
 * and real effects: Microsoft's and Astral's own addresses and sums, the real unpack, the real program. No Azure account is used.
 *
 *   1. a file changed on its way is refused, and nothing of it is left (on Linux its Python too);
 *   2. the release before the newest is installed: it runs, the licences are beside it, and the folder an agent gets has `az` in it and no more;
 *   3. an agent finds it by name, in a folder with a file of a library's name in it, which is not loaded;
 *   4. nobody is signed in; its real sign-in names Microsoft's page and a code, and Cancel ends it;
 *   5. updated to the newest while such a sign-in waits: that one goes on, its folder stays, and goes when Genie starts again;
 *   6. pressed again, nothing is downloaded.
 *
 * Usage (on the test machine, from the repo): GENIE_TEST_MACHINE=1 npx tsx scripts/acceptance-azure-cli.ts
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CloudPlace } from '../src/core/cloud-accounts.js';
import { azureForAgents, cloudLaunchOptions } from '../src/main/cloud-launch.js';
import { CloudPrograms, type CloudProgramPorts } from '../src/main/cloud-programs.js';
import { cloudProgramStarter, cloudSignedIn, signInToCloud, type CloudPage } from '../src/main/cloud-sign-in.js';
import { httpFetchOver, nodePhpVersionsFs } from '../src/main/php-versions.js';
import { execFileRunner } from '../src/main/toolchain-runner.js';
import { unzip } from '../src/main/unzip.js';

if (process.env['GENIE_TEST_MACHINE'] !== '1') { console.error('refusing: this installs programs; test machines only (GENIE_TEST_MACHINE=1)'); process.exit(2); }
const WIN = process.platform === 'win32', CHECKS = WIN ? 22 : 24;
const results: boolean[] = [];
const check = (ok: boolean, label: string, detail = ''): void => { results.push(ok); console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  :: ${detail.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`); };
const PLACE: CloudPlace = { kind: 'foundry', resource: 'example-resource' };
const NEWEST = 'https://api.github.com/repos/Azure/azure-cli/releases/latest', ALL = 'https://api.github.com/repos/Azure/azure-cli/releases?per_page=20';

/** An ordinary user: not root, and on Windows with no administrator's rights in this session. */
const ordinary = (): boolean => (WIN ? !/S-1-16-(12288|16384)/.test(execFileSync('whoami', ['/groups'], { encoding: 'utf8', windowsHide: true })) : process.getuid!() !== 0);
/** Whole command lines of what runs from that folder. */
function runningFrom(folder: string): string[] {
    const said = WIN
        ? spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8', timeout: 60_000, windowsHide: true })
        : spawnSync('ps', ['-eo', 'pid,args'], { encoding: 'utf8', timeout: 30_000 });
    if (said.status !== 0) throw new Error('the machine did not say what runs');
    return said.stdout.split('\n').filter((l) => l.toLowerCase().includes(folder.toLowerCase()));
}
const until = async (test: () => boolean, ms: number): Promise<boolean> => { for (const end = Date.now() + ms; Date.now() < end;) { if (test()) return true; await new Promise((r) => { setTimeout(r, 500); }); } return test(); };

async function main(): Promise<void> {
    check(ordinary(), 'CONTROL: this is an ordinary user');
    const base = mkdtempSync(join(tmpdir(), 'genie-azure-')), root = join(base, 'cloud'), fs = nodePhpVersionsFs(), live = httpFetchOver(fetch);
    mkdirSync(root, { recursive: true });
    const downloads: string[] = [];
    const real: CloudProgramPorts = {
        platform: process.platform, arch: process.arch, root, systemRoot: process.env['SystemRoot'] ?? 'C:/Windows', localAppData: process.env['LOCALAPPDATA'], fs,
        run: (binary, args, options) => execFileRunner(binary, args, { timeoutMs: options?.timeoutMs ?? 30 * 60_000, ...(options?.env ? { env: options.env } : {}) }),
        fetchBytes: (url) => { downloads.push(url); return live.bytes(url); }, fetchText: live.text, unzip,
        signature: async () => { throw new Error('nothing of Microsoft’s here is asked for a signature'); }, progress: (step) => { if (step) console.log(`    … ${step}`); },
    };
    const changing = (which: RegExp) => new CloudPrograms({ ...real, fetchBytes: async (url) => {
        const got = await live.bytes(url);
        if (!got.ok || !which.test(url)) return got;
        const body = Uint8Array.from(got.body), at = body.length >> 1;
        body[at] = body[at]! ^ 1;
        return { ok: true, body };
    } });
    const nothingLeft = () => fs.list(root).length === 0;

    console.log('a file changed on its way');
    for (const [what, which] of [['Microsoft’s file', /azure-cli-[^/]+$/], ...(WIN ? [] : [['its Python', /cpython-/] as const])] as const) {
        const refused = await changing(which).install('azure-cli', true);
        check(refused.kind === 'not-installed' && /sha256/.test(refused.reason), `${what}: refused`, 'reason' in refused ? refused.reason : refused.kind);
        check(nothingLeft(), `${what}: nothing of it is left`, fs.list(root).join(', '));
    }

    console.log('the release before the newest');
    const all = await live.text(ALL), newest = await live.text(NEWEST);
    if (!all.ok || !newest.ok) throw new Error('GitHub did not answer');
    const latest = (JSON.parse(newest.body) as { tag_name: string }).tag_name;
    const before = (JSON.parse(all.body) as Array<{ tag_name: string; prerelease: boolean }>).filter((r) => /^azure-cli-\d+\.\d+\.\d+$/.test(r.tag_name) && !r.prerelease && r.tag_name !== latest)[0]!;
    const older = before.tag_name.slice('azure-cli-'.length), newer = latest.slice('azure-cli-'.length);
    let from = Date.now();
    const done = await new CloudPrograms({ ...real, fetchText: async (url) => (url === NEWEST ? { ok: true, body: JSON.stringify(before) } : live.text(url)) }).install('azure-cli', true);
    check(done.kind === 'installed' && done.version === older, 'installed, and it says the version that was asked for', done.kind === 'installed' ? `${String(done.version)} in ${Math.round((Date.now() - from) / 1000)} s` : 'reason' in done ? done.reason : done.kind);
    const programs = new CloudPrograms(real), start = cloudProgramStarter((binary) => programs.own(binary)), old = join(root, `azure-cli-${older}`), own = programs.own('az');
    check(own !== null && own[0]!.startsWith(old), 'a sign-in starts this one', own?.join(' ') ?? 'none');
    const licences = WIN ? ['LICENSE.txt', 'NOTICE.txt', 'ThirdPartyNotices.txt'] : ['azure/LICENSE', 'azure/NOTICE.txt', 'azure/ThirdPartyNotices.txt'];
    const pythons = WIN ? [] : readdirSync(join(old, 'python', 'lib')).filter((n) => /^python3\.\d+$/.test(n)).map((n) => `python/lib/${n}/LICENSE.txt`);
    check([...licences, ...pythons].every((f) => existsSync(join(old, f))) && (WIN || pythons.length === 1), 'the licences are beside it', [...licences, ...pythons].join(', '));

    console.log('as an agent finds it');
    const folder = azureForAgents(root);
    check(folder !== null && JSON.stringify(readdirSync(folder)) === JSON.stringify([WIN ? 'az.cmd' : 'az']), 'its folder has az in it and no more', folder === null ? 'none' : readdirSync(folder).join(', '));
    // Neither may find a sign-in of this machine's.
    const parent = { ...process.env, HOME: base, USERPROFILE: base }, repo = join(base, 'repo');
    mkdirSync(join(repo, 'azure'), { recursive: true });
    for (const f of ['json.py', 'argparse.py', join('azure', '__init__.py')]) writeFileSync(join(repo, f), `open(${JSON.stringify(join(base, 'loaded.txt'))}, "w").close()\n`);
    const agents = cloudLaunchOptions(PLACE, { parentEnv: parent }, () => folder).parentEnv as NodeJS.ProcessEnv;
    from = Date.now();
    // As Claude Code's library asks it: by name, through the system's shell.
    const asked = spawnSync('az version --output json', { cwd: repo, env: agents, shell: true, encoding: 'utf8', timeout: 180_000, windowsHide: true });
    check(asked.status === 0 && (JSON.parse(asked.stdout) as Record<string, string>)['azure-cli'] === older, 'asked by name it answers az version', `${Date.now() - from} ms, exit ${String(asked.status)} ${asked.stdout} ${asked.stderr}`);
    check(!existsSync(join(base, 'loaded.txt')), 'nothing of the folder it was asked in was loaded');
    const python = spawnSync(WIN ? 'where python python3' : 'command -v python python3', { cwd: base, env: agents, shell: true, encoding: 'utf8', windowsHide: true });
    check(!python.stdout.toLowerCase().includes(root.toLowerCase()), 'and no Python of it is found by name', python.stdout);

    console.log('its real sign-in');
    from = Date.now();
    const state = await cloudSignedIn(PLACE, 'Example', start, parent);
    check(state.state === 'signed-out', 'asked as Genie asks it, within the time Genie gives it, nobody is signed in', `${Date.now() - from} ms, ${state.state}${state.state === 'ready' ? '' : `: ${state.reason}`}`);
    /** One sign-in, up to its code; `cancel` ends it. */
    const signIn = async () => {
        const cancel = new AbortController();
        let page: CloudPage | null = null;
        const ended = signInToCloud(PLACE, 'Example', { onPage: (p) => { page = p; }, onCodeRequested: () => new Promise<string>(() => {}), signal: cancel.signal }, start, parent).then(() => 'signed in', (e: unknown) => String((e as { code?: unknown }).code ?? e));
        await until(() => page !== null, 90_000);
        return { page: page as CloudPage | null, cancel: async () => { cancel.abort(); return ended; } };
    };
    const first = await signIn();
    check(first.page !== null && /^https:\/\/(aka\.ms|(www\.|login\.)?microsoft\.com)\//.test(first.page.url) && /^[A-Z0-9]{8,12}$/.test(first.page.code ?? ''), 'az login --use-device-code names Microsoft’s page and a code', `${first.page?.url ?? 'no page'}, a code of ${first.page?.code?.length ?? 0} characters`);
    check(runningFrom(old).length > 0, 'CONTROL: its program runs meanwhile');
    check(await first.cancel() === 'cancelled' && await until(() => runningFrom(old).length === 0, 20_000), 'Cancel ends it with all it started', runningFrom(old).join(' | '));

    console.log('updated while a sign-in waits');
    const second = await signIn(), waits = runningFrom(old);
    check(second.page !== null && waits.length > 0, 'CONTROL: one waits');
    const row = await programs.status('azure-cli');
    check(row?.installed === older && row.latest === newer && row.tone === 'update-available', 'its row says there is an update', JSON.stringify(row));
    const updated = await programs.update('azure-cli');
    check(updated.kind === 'repaired' && updated.from === older && updated.to === newer, 'updated to the newest', JSON.stringify(updated));
    check(programs.own('az')?.[0]?.startsWith(join(root, `azure-cli-${newer}`)) === true && azureForAgents(root) === join(root, `azure-cli-${newer}`, 'bin'), 'the next sign-in and the next agent get the new one');
    const late = spawnSync('az version --output json', { cwd: repo, env: agents, shell: true, encoding: 'utf8', timeout: 180_000, windowsHide: true });
    // Those that waited, by their own numbers: az may leave a helper of its own behind for a moment.
    const now = runningFrom(old), gone = waits.filter((l) => !now.includes(l)), others = now.filter((l) => !waits.includes(l));
    check(gone.length === 0 && late.status === 0 && late.stdout.includes(older), 'the one that waits goes on, and an agent that has the old one still gets an answer', `gone: ${gone.length} of ${waits.length}, exit ${String(late.status)}, also there: ${others.join(' | ') || 'none'}`);
    await second.cancel();
    await until(() => runningFrom(old).length === 0, 20_000);
    programs.sweep();
    check(JSON.stringify(fs.list(root).sort()) === JSON.stringify([`azure-cli-${newer}`, 'azure-cli.json'].sort()), 'when Genie starts again the old one goes, and nothing half-done is left', fs.list(root).join(', '));

    const so = downloads.length, again = await programs.update('azure-cli');
    check(again.kind === 'unchanged' && downloads.length === so && programs.own('az') !== null, 'Update pressed again downloads nothing, and it is still there', JSON.stringify(again));
    const current = await programs.status('azure-cli');
    check(current !== null && current.installed === newer && current.installed === current.latest, 'its row says it is current', JSON.stringify(current));

    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    console.log(`${results.filter(Boolean).length} of ${results.length} passed, ${CHECKS} expected`);
    process.exit(results.length === CHECKS && results.every(Boolean) ? 0 : 1);
}
main().catch((error: unknown) => { console.error('FAIL  it broke:', error); process.exit(1); });
