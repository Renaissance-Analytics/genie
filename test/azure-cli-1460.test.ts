import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { cloudInstall, type CloudPlace } from '../src/core/cloud-accounts.js';
import { azureForAgents, cloudLaunchOptions } from '../src/main/cloud-launch.js';
import { CloudPrograms, withCloudPrograms, type CloudProgramPorts } from '../src/main/cloud-programs.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import type { TerminalOptions } from '../src/main/terminal-host.js';

/**
 * Tynn #1460: Microsoft's program for signing in to Azure, installed by Genie for this person alone. On Windows it is Microsoft's ZIP; on Linux
 * Microsoft's archive with a Python of its own beside it, which nothing else ever finds. Everything served here is made up.
 */
const dirs: string[] = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'azure-cli-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const clean = (p: string) => p.replaceAll('\\', '/');
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const NEWEST = 'https://api.github.com/repos/Azure/azure-cli/releases/latest', AT = 'https://github.com/Azure/azure-cli/releases/download';
const PYTHONS = 'https://github.com/astral-sh/python-build-standalone/releases';
const AZURE: CloudPlace = { kind: 'foundry', resource: 'example-resource' };
const reasonOf = (r: unknown) => (r as { reason: string }).reason;

/** A machine: its files by path, what is served to it, and what was started on it. */
function machine(over: Partial<CloudProgramPorts> = {}, libc = 'glibc 2.39') {
    const files = new Map<string, string>(), calls: string[] = [], checks: string[] = [], fetched: string[] = [], written: string[] = [], served = new Map<string, Uint8Array | string>();
    const says = { azure: '', python: '3.14', answers: null as string | null };
    const under = (p: string) => [...files.keys()].filter((f) => f === clean(p) || f.startsWith(`${clean(p)}/`));
    const get = (url: string) => { fetched.push(url); return served.get(url) ?? null; };
    const ports: CloudProgramPorts = {
        platform: 'linux', arch: 'x64', root: '/g/cloud', systemRoot: 'C:/Windows', localAppData: 'C:/Users/example/AppData/Local',
        fs: {
            exists: (p) => under(p).length > 0,
            list: (d) => [...new Set(under(d).map((f) => f.slice(clean(d).length + 1).split('/')[0]!))],
            mkdirp: () => {}, writeText: (p, c) => { files.set(clean(p), c); }, writeBytes: (p) => { written.push(clean(p).split('/').at(-1)!); files.set(clean(p), 'bytes'); },
            rename: (a, b) => { for (const f of under(a)) { files.set(clean(b) + f.slice(clean(a).length), files.get(f)!); files.delete(f); } },
            removeTree: (p) => { for (const f of under(p)) files.delete(f); }, readText: (p) => files.get(clean(p)) ?? null,
        },
        run: async (binary, args, options) => {
            if (args.includes('version')) checks.push(clean(options?.env?.['AZURE_CONFIG_DIR'] ?? 'the person’s own'));
            const line = [clean(binary), ...args.map(clean)].join(' ');
            calls.push(line);
            if (binary === 'getconf') { if (libc === '') throw new Error('getconf: Unrecognized variable'); return { stdout: `${libc}\n`, exitCode: 0 }; }
            if (args.includes('version')) {
                const dir = clean(binary).replace(/[/](bin[/]az|python[.]exe)$/, '');
                if (under(binary).length === 0) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
                return { stdout: JSON.stringify({ 'azure-cli': says.answers ?? files.get(`${dir}/LICENSE`) ?? files.get(`${dir}/azure/LICENSE`), 'azure-cli-core': '9.9.9' }), exitCode: 0 };
            }
            if (args.includes('-xzf')) {
                const into = clean(args.at(-1)!);
                if (line.includes('cpython-')) for (const f of [`python/bin/python${says.python}`, 'python/bin/python3', `python/lib/python${says.python}/LICENSE.txt`]) files.set(`${into}/${f}`, 'x');
                else for (const f of ['libexec/bin/az', `libexec/lib/python${says.python}/site-packages/azure/cli/__main__.py`, 'bin/az', 'NOTICE.txt', 'LICENSE']) files.set(`${into}/${f}`, says.azure);
            }
            return { stdout: '', exitCode: 0 };
        },
        fetchBytes: async (url) => { const b = get(url); return b === null ? { ok: false, error: 'HTTP 404' } : { ok: true, body: Buffer.from(b as Uint8Array) }; },
        fetchText: async (url) => { const b = get(url); return b === null ? { ok: false, error: 'HTTP 404' } : { ok: true, body: String(b) }; },
        unzip: async (_archive, into) => { for (const f of ['python.exe', 'bin/az.cmd', 'Lib/site-packages/azure/cli/__main__.py', 'NOTICE.txt', 'LICENSE']) files.set(`${clean(into)}/${f}`, says.azure); },
        signature: async () => { throw new Error('nothing here is asked for a signature'); },
        ...over,
    };
    /** Microsoft's newest release: its files, the list of sums in its words, and GitHub's own sum of each. */
    const release = (version: string, change: { tag?: string; body?: (list: string) => string; digest?: (file: string, sum: string) => string | undefined; without?: string } = {}) => {
        says.azure = version;
        const names = ['linux-x86_64.tar.gz', 'linux-arm64.tar.gz', 'x64.zip', 'x64.msi'].map((n) => `azure-cli-${change.tag?.slice('azure-cli-'.length) ?? version}-${n}`).filter((n) => change.without === undefined || !n.endsWith(change.without));
        for (const n of names) served.set(`${AT}/azure-cli-${version}/${n}`, Buffer.from(n));
        const list = names.map((n) => `${sha(n)}  ${n}`).join('\n');
        served.set(NEWEST, JSON.stringify({
            tag_name: change.tag ?? `azure-cli-${version}`, body: (change.body ?? ((l) => `### SHA256 hashes of the release artifacts\n\n\`\`\`\n${l}\n\`\`\`\n`))(list),
            assets: names.map((name) => ({ name, digest: change.digest ? change.digest(name, sha(name)) : `sha256:${sha(name)}` })),
        }));
    };
    const pythons = (versions: readonly string[], tag = '20261215') => {
        const names = versions.flatMap((v) => ['x86_64', 'x86_64_v3', 'aarch64', 'riscv64'].flatMap((a) => ['install_only', 'install_only_stripped'].map((kind) => `cpython-${v}+${tag}-${a}-unknown-linux-gnu-${kind}.tar.gz`)));
        served.set(`${PYTHONS}/latest/download/SHA256SUMS`, names.map((n) => `${sha(n)}  ${n}`).join('\n'));
        for (const n of names) served.set(`${PYTHONS}/download/${tag}/${n.replaceAll('+', '%2B')}`, Buffer.from(n));
    };
    return { ports, programs: new CloudPrograms(ports), calls, checks, fetched, written, served, files, says, under, release, pythons, downloads: () => fetched.filter((u) => /[.](zip|gz|msi)$/.test(u)).map((u) => u.split('/').at(-1)) };
}
const windows = { platform: 'win32' as const, root: 'C:/g/cloud' };

describe('asking it for its version (Tynn #888)', () => {
    it.each([['Windows', windows, 'C:/g/cloud'], ['Linux', {}, '/g/cloud']])('%s: has a folder of its own in Genie’s, so the person’s settings of the same program are left alone', async (_name, over, root) => {
        const m = machine(over); m.release('2.94.1'); m.pythons(['3.14.11']);
        await m.programs.install('azure-cli', true);
        await m.programs.status('azure-cli');
        await m.programs.update('azure-cli');
        expect(m.checks.length).toBeGreaterThanOrEqual(3);
        expect([...new Set(m.checks)]).toEqual([`${root}/.check-azure-cli`]);
        m.programs.sweep();
        expect(m.programs.own('az')).not.toBeNull();
    });
});

describe('on Windows (Tynn #1460)', () => {
    it('it is Microsoft’s ZIP, checked and unpacked for this person: no installer, no administrator, no batch file', async () => {
        const m = machine(windows); m.release('2.94.1');
        expect(await m.programs.install('azure-cli', true)).toEqual({ kind: 'installed', version: '2.94.1' });
        expect(m.downloads()).toEqual(['azure-cli-2.94.1-x64.zip']);
        expect(m.programs.own('az')!.map(clean)).toEqual(['C:/g/cloud/azure-cli-2.94.1/python.exe', '-IBm', 'azure.cli']);
        expect(m.calls.every((c) => c.startsWith('C:/g/cloud/azure-cli-2.94.1/python.exe -IBm azure.cli version'))).toBe(true);
        expect(m.under('C:/g/cloud').filter((f) => f.includes('.new-'))).toEqual([]);
    });
    it('on Windows for ARM it is the same one', async () => {
        const m = machine({ ...windows, arch: 'arm64' }); m.release('2.94.1');
        expect(await m.programs.install('azure-cli', true)).toMatchObject({ kind: 'installed' });
    });
    it('one whose Python is gone is not started', async () => {
        const m = machine(windows); m.release('2.94.1');
        await m.programs.install('azure-cli', true);
        m.files.delete('C:/g/cloud/azure-cli-2.94.1/python.exe');
        expect(m.programs.own('az')).toBeNull();
    });
});

describe('on Linux (Tynn #1460)', () => {
    it.each([['x64', 'x86_64', 'x86_64'], ['arm64', 'arm64', 'aarch64']])('%s: Microsoft’s archive, and the newest Python of the line it was made for', async (arch, theirs, astral) => {
        const m = machine({ arch }); m.release('2.94.1'); m.pythons(['3.13.12', '3.14.9', '3.14.11', '3.15.1']);
        expect(await m.programs.install('azure-cli', true)).toEqual({ kind: 'installed', version: '2.94.1' });
        expect(m.downloads()).toEqual([`azure-cli-2.94.1-linux-${theirs}.tar.gz`, `cpython-3.14.11%2B20261215-${astral}-unknown-linux-gnu-install_only_stripped.tar.gz`]);
        expect(m.programs.own('az')!.map(clean)).toEqual(['/g/cloud/azure-cli-2.94.1/bin/az']);
        expect(m.calls.join('\n')).not.toMatch(/sudo|pkexec/);
        // The words of both licences stay beside what they are about.
        for (const f of ['azure/LICENSE', 'azure/NOTICE.txt', 'python/lib/python3.14/LICENSE.txt']) expect(m.under(`/g/cloud/azure-cli-2.94.1/${f}`)).toHaveLength(1);
    });
    it('the folder an agent finds it in has no Python in it, and no other program', async () => {
        const m = machine(); m.release('2.94.1'); m.pythons(['3.14.11']);
        await m.programs.install('azure-cli', true);
        expect(m.ports.fs.list('/g/cloud/azure-cli-2.94.1/bin')).toEqual(['az']);
        expect(m.calls).toContainEqual(expect.stringMatching(/^chmod 755 .*[/]bin[/]az$/));
    });
    it.skipIf(process.platform === 'win32')('what is started there gives Microsoft’s own starter that Python, and nothing of the folder it is called in is loaded', async () => {
        const m = machine(); m.release('2.94.1'); m.pythons(['3.14.11']);
        await m.programs.install('azure-cli', true);
        const dir = join(temp(), 'a folder'), az = join(dir, 'bin', 'az'), theirs = join(dir, 'azure', 'libexec', 'bin', 'az');
        for (const f of [az, theirs]) mkdirSync(join(f, '..'), { recursive: true });
        writeFileSync(az, m.files.get('/g/cloud/azure-cli-2.94.1/bin/az')!);
        writeFileSync(theirs, '#!/bin/sh\nprintf "%s|" "$AZ_PYTHON" "$PYTHONSAFEPATH" "${PYTHONHOME-none}" "$@"\n');
        for (const f of [az, theirs]) chmodSync(f, 0o755);
        const said = spawnSync(az, ['login', 'two words'], { encoding: 'utf8', env: { PATH: process.env['PATH'], PYTHONHOME: '/somewhere' } });
        expect(said.stdout).toBe(`${join(dir, 'python', 'bin', 'python3.14')}|1|none|login|two words|`);
    });
    it('an archive made for a Python there is none of is refused in words, and none is tried', async () => {
        const m = machine(); m.release('2.95.0'); m.says.python = '3.15'; m.pythons(['3.13.12', '3.14.11']);
        const r = await m.programs.install('azure-cli', true);
        expect(r).toMatchObject({ kind: 'not-installed' });
        expect(reasonOf(r)).toContain('Python 3.15');
        expect(m.downloads()).toHaveLength(1);
        expect(m.calls.some((c) => c.includes(' version'))).toBe(false);
        expect(m.under('/g/cloud')).toEqual([]);
    });
    it('an archive that does not say which Python it was made for is refused too', async () => {
        const m = machine(); m.release('2.94.1'); m.pythons(['3.14.11']); m.says.python = '4';
        expect(reasonOf(await m.programs.install('azure-cli', true))).toMatch(/which Python/);
        expect(m.under('/g/cloud')).toEqual([]);
    });
});

describe('nothing is opened that is not what its maker published (Tynn #1460)', () => {
    const both = [['Windows', windows], ['Linux', {}]] as const;
    it.each(both)('%s: another file than Microsoft’s sum names is never written', async (_name, over) => {
        const m = machine(over); m.release('2.94.1'); m.pythons(['3.14.11']);
        for (const url of [...m.served.keys()].filter((u) => u.startsWith(AT))) m.served.set(url, Buffer.from('something else'));
        const r = await m.programs.install('azure-cli', true);
        expect(r).toMatchObject({ kind: 'not-installed' });
        expect(reasonOf(r)).toContain('sha256');
        expect([m.written, m.programs.own('az')]).toEqual([[], null]);
    });
    it('Linux: another Python than its sum names is never written, and nothing of the rest is left', async () => {
        const m = machine(); m.release('2.94.1'); m.pythons(['3.14.11']);
        for (const url of [...m.served.keys()].filter((u) => u.includes('cpython-'))) m.served.set(url, Buffer.from('something else'));
        expect(reasonOf(await m.programs.install('azure-cli', true))).toMatch(/cpython.*sha256/);
        expect(m.written).toEqual(['azure-cli-2.94.1-linux-x86_64.tar.gz']);
        expect(m.under('/g/cloud')).toEqual([]);
    });
    it.each([
        ['Microsoft names no sum, and GitHub none either', { body: () => 'No list.', digest: () => undefined }],
        ['Microsoft’s sum and GitHub’s are not the same', { digest: (_f: string, sum: string) => `sha256:${sum.split('').reverse().join('')}` }],
        ['the newest has no file for this system', { without: 'x64.zip' }],
        ['its name is no version', { tag: 'azure-cli-2.94.1/../../x' }],
        ['it is of something else', { tag: 'example-2.94.1' }],
    ])('%s: nothing is downloaded', async (_name, change) => {
        const m = machine(windows); m.release('2.94.1', change);
        expect(await m.programs.install('azure-cli', true)).toMatchObject({ kind: 'not-installed' });
        expect(m.downloads()).toEqual([]);
    });
    it('CONTROL: either sum alone is enough', async () => {
        for (const change of [{ body: () => 'No list.' }, { digest: () => undefined }]) {
            const m = machine(windows); m.release('2.94.1', change);
            expect(await m.programs.install('azure-cli', true)).toMatchObject({ kind: 'installed' });
        }
    });
});

describe('where it cannot be Genie’s to install (Tynn #1460)', () => {
    it.each([
        ['an older glibc', 'glibc 2.31', 'x64', /2[.]34.*2[.]31/], ['an older one that sorts after it as text', 'glibc 2.4', 'x64', /2[.]34.*2[.]4/],
        ['another C library', '', 'x64', /glibc 2[.]34/], ['another processor', 'glibc 2.39', 'riscv64', /processor/],
    ])('Linux with %s: said with the reason, before anything is fetched', async (_name, libc, arch, why) => {
        const m = machine({ arch }, libc); m.release('2.94.1'); m.pythons(['3.14.11']);
        expect(await m.programs.notHere('azure-cli')).toMatch(why);
        const r = await m.programs.install('azure-cli', true);
        expect(r).toMatchObject({ kind: 'refused' });
        expect(reasonOf(r)).toMatch(why);
        expect(m.fetched).toEqual([]);
    });
    it('CONTROL: the oldest glibc it runs on, and the other two programs on an older one', async () => {
        expect(await machine({}, 'glibc 2.34').programs.notHere('azure-cli')).toBeNull();
        expect(await machine(windows).programs.notHere('azure-cli')).toBeNull();
        for (const tool of ['aws-cli', 'gcloud'] as const) expect(await machine({}, 'glibc 2.31').programs.notHere(tool)).toBeNull();
    });
    it('the account offers Genie’s install, or Microsoft’s page with the reason', () => {
        for (const platform of ['linux', 'win32']) expect(cloudInstall('foundry', platform)).toEqual({ name: 'Azure CLI', by: 'Microsoft', tool: 'azure-cli' });
        expect(cloudInstall('foundry', 'linux', 'It needs more.')).toEqual({ name: 'Azure CLI', by: 'Microsoft', page: 'https://learn.microsoft.com/cli/azure/install-azure-cli', why: 'It needs more.' });
        expect(cloudInstall('foundry', 'darwin')).toHaveProperty('page');
        expect(cloudInstall('foundry', 'darwin')).not.toHaveProperty('why');
    });
});

describe('Update (Tynn #1460)', () => {
    const installed = async (over: Partial<CloudProgramPorts> = {}) => {
        const m = machine(over); m.release('2.94.1'); m.pythons(['3.14.11']);
        await m.programs.install('azure-cli', true);
        return m;
    };
    const OLD = '/g/cloud/azure-cli-2.94.1', NEW = '/g/cloud/azure-cli-2.95.0';
    it('the new one is asked first, and only then used; the old one stays for whoever still uses it, until Genie starts again', async () => {
        const m = await installed(), old = m.programs.own('az');
        m.release('2.95.0');
        const asked = m.programs.update('azure-cli');
        expect(m.programs.own('az')).toEqual(old);
        expect(await asked).toEqual({ kind: 'repaired', from: '2.94.1', to: '2.95.0' });
        expect(m.programs.own('az')!.map(clean)).toEqual([`${NEW}/bin/az`]);
        expect(m.under(`${OLD}/bin/az`)).toHaveLength(1);
        m.programs.sweep();
        expect([m.under(OLD), m.under(`${NEW}/bin/az`).length]).toEqual([[], 1]);
    });
    it.each([['does not answer', ''], ['says another version', '2.1.0']])('a new one that %s is taken away, and the old one is used as before', async (_name, answer) => {
        const m = await installed(), old = m.programs.own('az');
        m.release('2.95.0');
        const run = m.ports.run;
        (m.ports as { run: typeof run }).run = async (binary, args, options) => {
            if (!args.includes('version') || !clean(binary).startsWith(NEW)) return run(binary, args, options);
            if (answer === '') throw new Error('it broke');
            return { stdout: JSON.stringify({ 'azure-cli': answer }), exitCode: 0 };
        };
        expect(await m.programs.update('azure-cli')).toMatchObject({ kind: 'unchanged', installed: '2.94.1' });
        expect([m.programs.own('az'), m.under(NEW)]).toEqual([old, []]);
    });
    it('pressed with the newest one there, nothing is downloaded and its folder is not touched', async () => {
        const m = await installed(), before = m.fetched.filter((u) => u.endsWith('.gz')).length;
        m.files.set(`${OLD}/in-use`, 'x');
        expect(await m.programs.update('azure-cli')).toMatchObject({ kind: 'unchanged', installed: '2.94.1' });
        expect(m.fetched.filter((u) => u.endsWith('.gz'))).toHaveLength(before);
        expect(m.under(`${OLD}/in-use`)).toHaveLength(1);
    });
    it('one that no longer runs is put there again', async () => {
        const m = await installed();
        m.files.delete(`${OLD}/bin/az`);
        expect(await m.programs.install('azure-cli', true)).toMatchObject({ kind: 'installed', version: '2.94.1' });
        expect(m.programs.own('az')).not.toBeNull();
    });
    it('what is taken away at the start is only what was replaced or cut off: never a program in use, nor one Genie cannot name', async () => {
        const m = await installed();
        m.files.set('/g/cloud/.new-0000dead/half', 'x'); m.files.set('/g/cloud/gcloud-596.0.2/bin/gcloud', 'x'); m.files.set('/g/cloud/other/x', 'x');
        m.programs.sweep();
        expect(m.ports.fs.list('/g/cloud').sort()).toEqual(['azure-cli-2.94.1', 'azure-cli.json', 'gcloud-596.0.2', 'other']);
    });
    it('Genie does that at its start, and only there', () => {
        const source = readFileSync(join(__dirname, '../src/main/genie-host.ts'), 'utf8');
        expect(source.match(/cloudPrograms\.sweep\(\)/g)).toHaveLength(1);
        expect(source.indexOf('cloudPrograms.sweep()')).toBeLessThan(source.indexOf('const startCloud = cloudProgramStarter('));
        expect(source).toContain('programNotHere: (tool) => cloudPrograms.notHere(tool)');
    });
    it('it has its row in the Toolchain once it is there, and says first that no administrator is needed', async () => {
        const rest = { probe: vi.fn(async () => []), update: vi.fn(), preview: vi.fn() } as unknown as Parameters<typeof withCloudPrograms>[0];
        const m = await installed(), tc = withCloudPrograms(rest, m.programs);
        m.release('2.95.0');
        expect(await tc.probe()).toMatchObject([{ tool: 'azure-cli', installed: '2.94.1', latest: '2.95.0', tone: 'update-available' }]);
        expect(await tc.preview!('azure-cli')).toEqual({ label: 'Microsoft\'s own, only for you', elevated: false });
    });
});

describe('an agent on such an account finds it (Tynn #1460)', () => {
    /** Genie's folder of it, as an install leaves it. */
    const kept = (platform: NodeJS.Platform = process.platform, version = '2.94.1') => {
        const root = temp(), bin = join(root, `azure-cli-${version}`, 'bin');
        mkdirSync(bin, { recursive: true });
        writeFileSync(join(bin, platform === 'win32' ? 'az.cmd' : 'az'), 'x');
        writeFileSync(join(root, 'azure-cli.json'), JSON.stringify({ version }));
        return { root, bin };
    };
    it('where the one is that Genie installed last; none without it, or with a note that names another place', () => {
        const { root, bin } = kept();
        expect(azureForAgents(root)).toBe(bin);
        writeFileSync(join(root, 'azure-cli.json'), JSON.stringify({ version: '2.95.0' }));
        expect(azureForAgents(root)).toBeNull();
        writeFileSync(join(root, 'azure-cli.json'), JSON.stringify({ version: '/../azure-cli-2.94.1' }));
        // THE CONTROL: that name does lead to the one that is there.
        expect(existsSync(join(root, 'azure-cli-/../azure-cli-2.94.1', 'bin'))).toBe(true);
        expect(azureForAgents(root)).toBeNull();
        expect(azureForAgents(temp())).toBeNull();
    });
    it('its folder is the first on that agent’s PATH, by the name the PATH has here; every other agent’s stays', () => {
        const parentEnv = { Path: `one${delimiter}two` };
        expect(cloudLaunchOptions(AZURE, { parentEnv }, () => 'az-folder').parentEnv).toMatchObject({ Path: ['az-folder', 'one', 'two'].join(delimiter) });
        expect(Object.keys(cloudLaunchOptions(AZURE, { parentEnv }, () => 'az-folder').parentEnv!)).not.toContain('PATH');
        expect(cloudLaunchOptions(AZURE, { parentEnv }, () => null).parentEnv).toMatchObject(parentEnv);
        const asked = vi.fn(() => 'az-folder');
        expect(cloudLaunchOptions({ kind: 'bedrock', profile: 'example-work', region: 'us-west-2' }, { parentEnv }, asked).parentEnv).toMatchObject(parentEnv);
        expect(cloudLaunchOptions(undefined, { parentEnv }, asked)).toEqual({ parentEnv });
        expect(asked).not.toHaveBeenCalled();
    });
    it('and so does a Take Over of it; another account’s has its PATH as it was', () => {
        const opened: TerminalOptions[] = [];
        let cloud: CloudPlace | undefined = AZURE;
        const host = () => new TakeOverHost({
            accountFor: () => ({ provider: 'claude', home: '/h', legacy: false, configDir: '/g/own', ...(cloud ? { cloud } : {}) }), azure: () => 'az-folder', openWindow: () => {},
            terminals: { open: ((o: TerminalOptions) => { opened.push(o); return { id: `term_${opened.length}` }; }) as never, close: (() => true) as never, onData: () => () => {}, onExit: (() => () => {}) as never },
        });
        const agent = agentRecord({ id: mintAgentId(), workspaceId: 'fixture', provider: 'claude', name: 'fixture' });
        host().start(agent, '/work', 'claude');
        cloud = undefined;
        host().start(agent, '/work', 'claude');
        const path = (o: TerminalOptions) => Object.entries(o.env ?? {}).filter(([name]) => name.toUpperCase() === 'PATH').map(([, value]) => value);
        expect(path(opened[0]!)).toHaveLength(1);
        expect(path(opened[0]!)[0]!.split(delimiter)[0]).toBe('az-folder');
        expect(path(opened[0]!)[0]!.split(delimiter).length).toBeGreaterThan(1);
        expect(path(opened[1]!)).toEqual([]);
    });
});
