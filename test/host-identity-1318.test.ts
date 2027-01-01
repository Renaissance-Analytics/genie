import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENGINE_PROTOCOL, hostDecision } from '../src/core/engine-protocol.js';
import { classifyUpdate, hostHashOf } from '../src/core/update-kind.js';
import { hostBuild } from '../src/main/engine-launch.js';
import { runningGenieVersion } from '../src/main/genie-build-version.js';
import { materializeHostRuntime, runtimeFiles, type HostRuntimeInput } from '../src/main/host-runtime.js';
import { feedHostIdentity } from '../scripts/feed-host-identity.mjs';
import { HOST_IDENTITY_FILE, readHostIdentity } from '../scripts/host-identity.mjs';
import { buildSmallGenie, builtText } from './helpers/host-build.js';

/**
 * AN UPDATE REPLACES THE HOST WHENEVER ANYTHING IT RUNS CHANGED (Tynn #1318). The host used to be known by host.js alone, so a
 * build that differed only in what host.js starts (spawn-host.js) was taken for the same host: the update changed the window,
 * and the running host kept its old files. These are real builds of a small Genie (test/helpers/host-build.ts).
 */
let root: string;
let n = 0;
const place = (name = `build-${n += 1}`): string => { const dir = join(root, name); mkdirSync(dir, { recursive: true }); return dir; };
const FEED = 'version: 2.0.0-beta.71\npath: Genie.exe\n';
/** What an install of `running` makes of an update to `offered`: through the feed's text and the running app's own build. */
const update = (running: string, offered: string) => {
    const feed = feedHostIdentity(FEED, { hostScript: offered, protocol: ENGINE_PROTOCOL });
    const hostHash = /^genieHostHash: '([^']*)'$/m.exec(feed)?.[1];
    return classifyUpdate({ hostHash, engineProtocol: ENGINE_PROTOCOL }, { build: hostBuild('2.0.0-beta.70', running), protocol: ENGINE_PROTOCOL });
};

let base: string;
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'host-identity-')); base = buildSmallGenie(place()); }, 60_000);
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe('one source, one host', () => {
    it('built twice, in two folders: the same host, and nothing for the host in an update between them', () => {
        const other = buildSmallGenie(place('another folder, with a longer name'));
        expect(readHostIdentity(other)).toEqual(readHostIdentity(base));
        expect(update(base, other)).toEqual({ kind: 'client-only' });
    }, 60_000);

    it('the feed, the running app and the file say the same hash', () => {
        const { hash } = readHostIdentity(base);
        expect(hash).toMatch(/^[0-9a-f]{12}$/);
        expect(hostHashOf(hostBuild('2.0.0-beta.70', base))).toBe(hash);
        expect(feedHostIdentity(FEED, { hostScript: base, protocol: ENGINE_PROTOCOL })).toContain(`genieHostHash: '${hash}'`);
    });

    it('it names host.js, what host.js starts and what they import, and never the window', () => {
        const { entries, files, packages } = readHostIdentity(base);
        expect(entries).toEqual(['host.js', 'spawn-host.js']);
        expect(Object.keys(files)).toEqual(expect.arrayContaining(['host.js', 'spawn-host.js', expect.stringMatching(/^shared-.*\.js$/)]));
        expect(Object.keys(files)).not.toContain('main.js');
        expect(Object.keys(packages)).toEqual(['node_modules/helper-linux-x64', 'node_modules/helper-win32-x64', 'node_modules/host-dep', 'node_modules/inner']);
    });
});

describe('text built in as it lies (?raw)', () => {
    // Windows checks text out with CRLF, and a published Windows host had its release notes that way: one source, another host.
    it('has the same line endings on every system', () => {
        const pinned = readFileSync('.gitattributes', 'utf8').split(/\r?\n/).flatMap((line) => /^\/?(\S+) text eol=lf$/.exec(line)?.[1] ?? []);
        const raw = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).flatMap((name) => {
            const file = join('src', name), code = readFileSync(file, 'utf8');
            // One file, one pattern, or a list of patterns (part-notes.ts, Tynn #1075).
            const named = [...code.matchAll(/from '([^']+)\?raw'/g), ...code.matchAll(/import\.meta\.glob\((\[[^\]]+\]|'[^']+'), \{[^}]*\?raw/g)].map((m) => (/^[['"]/.test(m[1]!) ? [...m[1]!.matchAll(/'([^']+)'/g)].map((one) => one[1]!) : [m[1]!]));
            expect(named.length, `${file}: every ?raw in it is read here`).toBe((code.match(/\?raw/g) ?? []).length);
            return named.flat().map((path) => relative('.', join(dirname(file), path)).replaceAll('\\', '/'));
        });
        expect(raw).toEqual(expect.arrayContaining(['docs/releases/*.md', 'docs/releases/client-v*.md', 'LICENSE']));
        // A star of .gitattributes stands for any name in that folder, so a narrower pattern there is pinned too.
        const covers = pinned.map((pin) => new RegExp(`^${pin.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`));
        expect(raw.filter((path) => !covers.some((pin) => pin.test(path)))).toEqual([]);
    });
});

describe('what makes another host', () => {
    it('spawn-host.js alone: host.js is the same bytes, and the update is a full one', () => {
        const next = buildSmallGenie(place(), { 'src/main/spawn-host.ts': (t) => t.replace('one', 'two') });
        expect(builtText(next)).toBe(builtText(base));
        expect(update(base, next)).toMatchObject({ kind: 'full', why: expect.stringMatching(/another host/) });
    }, 60_000);

    const edit = (path: string, from: string, to: string) => ({ [path]: (t: string) => t.replace(from, to) });
    it.each([
        ['the host itself', edit('src/main/genie-host.ts', 'host one', 'host two')],
        ['a file both the host and the window use', edit('src/main/shared.ts', 'shared one', 'shared two')],
        ['a package the host uses', edit('package-lock.json', '"node_modules/host-dep":{"version":"1.0.0"', '"node_modules/host-dep":{"version":"1.0.1"')],
        ['a package that package needs', edit('package-lock.json', '"node_modules/inner":{"version":"1.0.0","integrity":"sha512-1.0.0"', '"node_modules/inner":{"version":"1.0.0","integrity":"sha512-other"')],
        ['a helper program for this system', edit('node_modules/host-dep/bin/linux-x64/helper', 'this', 'just this')],
        ['the Electron it runs on', edit('package-lock.json', '"45.0.0"', '"45.0.1"')],
        ['the Caddy it runs', edit('src/main/caddy-runtime.ts', '2.0.0', '2.0.1')],
    ])('%s', (_name, changed) => {
        expect(update(base, buildSmallGenie(place(), changed)).kind).toBe('full');
    }, 60_000);

    it('69.1, whose host was known by host.js alone: a full update, even to a build with that very host.js', () => {
        const old = `2.0.0-beta.69.1+${createHash('sha256').update(builtText(base)).digest('hex').slice(0, 12)}`;
        const { hash } = readHostIdentity(base);
        expect(classifyUpdate({ hostHash: hash, engineProtocol: ENGINE_PROTOCOL }, { build: old, protocol: ENGINE_PROTOCOL }).kind).toBe('full');
        const record = { pid: 7, endpoint: 'pipe', protocol: ENGINE_PROTOCOL, build: old, startedAt: 1 };
        expect(hostDecision(record, () => true, { protocol: ENGINE_PROTOCOL, build: hostBuild('2.0.0-beta.70', base) }).kind).toBe('replace');
    });
});

describe('what does not', () => {
    it.each([
        ['the window', { 'src/main/main.ts': (t: string) => t.replace('window one', 'window two') }],
        ['a package only the window uses', { 'package-lock.json': (t: string) => t.replace('"node_modules/window-dep":{"version":"1.0.0"', '"node_modules/window-dep":{"version":"9.9.9"') }],
        ['Genie’s version', { 'package.json': (t: string) => t.replace('beta.70', 'beta.71'), 'package-lock.json': (t: string) => t.replace('beta.70', 'beta.71') }],
        ['a helper program for another system', { 'node_modules/host-dep/bin/win32-x64/helper.exe': (t: string) => `${t}, changed` }],
    ])('%s: the update changes the window alone', (_name, changed) => {
        expect(update(base, buildSmallGenie(place(), changed))).toEqual({ kind: 'client-only' });
    }, 60_000);

    it('the main build puts no version of Genie into what the host runs: the host reads it where it runs', () => {
        const config = readFileSync('vite.main.config.ts', 'utf8');
        expect(config).not.toMatch(/__GENIE_VERSION__|readFileSync|\.\/package\.json/);
        expect(config).toMatch(/plugins: \[[^\]]*hostIdentity\(\)/);
    });
});

describe('an identity that cannot be read is no identity', () => {
    const good = (): string => readFileSync(join(dirname(base), HOST_IDENTITY_FILE), 'utf8');
    /** A copy of the built host with its identity file, or one of its files, changed. */
    const copyWith = (change: (dir: string) => void): string => {
        const dir = join(place(), 'dist', 'main');
        mkdirSync(dir, { recursive: true });
        for (const name of Object.keys(readHostIdentity(base).files)) writeFileSync(join(dir, name), builtText(base, name));
        writeFileSync(join(dir, HOST_IDENTITY_FILE), good());
        expect(hostHashOf(hostBuild('2.0.0-beta.70', join(dir, 'host.js'))), 'CONTROL: the copy as it was').not.toBeNull();
        change(dir);
        return join(dir, 'host.js');
    };

    it.each([
        ['missing', (dir: string) => rmSync(join(dir, HOST_IDENTITY_FILE))],
        ['half written', (dir: string) => writeFileSync(join(dir, HOST_IDENTITY_FILE), good().slice(0, good().length / 2))],
        ['empty', (dir: string) => writeFileSync(join(dir, HOST_IDENTITY_FILE), '')],
        ['edited', (dir: string) => writeFileSync(join(dir, HOST_IDENTITY_FILE), good().replace('"caddy": "2.0.0"', '"caddy": "2.0.1"'))],
        ['another build’s spawn-host.js', (dir: string) => writeFileSync(join(dir, 'spawn-host.js'), 'console.log("spawn host two");\n')],
        ['a file of the host gone', (dir: string) => rmSync(join(dir, 'spawn-host.js'))],
    ])('%s: the running app has no hash, so the next update is a full one, and no feed is written from it', (_name, change) => {
        const broken = copyWith(change);
        expect(hostBuild('2.0.0-beta.70', broken)).toBe('2.0.0-beta.70');
        expect(classifyUpdate({ hostHash: readHostIdentity(base).hash, engineProtocol: ENGINE_PROTOCOL }, { build: hostBuild('2.0.0-beta.70', broken), protocol: ENGINE_PROTOCOL }).kind).toBe('full');
        expect(() => feedHostIdentity(FEED, { hostScript: broken, protocol: ENGINE_PROTOCOL })).toThrow(/host-identity\.json/);
    });
});

describe('the host’s copy is the whole host', () => {
    const installed = (): HostRuntimeInput => {
        const install = place();
        const app = join(install, 'resources', 'app');
        const put = (file: string, text: string): void => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
        put(join(install, 'genie'), 'binary');
        for (const f of runtimeFiles('linux')) put(join(install, f), f);
        for (const name of [...Object.keys(readHostIdentity(base).files), HOST_IDENTITY_FILE]) put(join(app, 'dist', 'main', name), builtText(base, name));
        put(join(app, 'package.json'), '{"type":"module"}');
        return { packaged: true, platform: 'linux', execPath: join(install, 'genie'), electronVersion: '45.0.0', appRoot: app, unpackedRoot: `${app}.unpacked`, hostHash: readHostIdentity(base).hash, genieHome: join(install, 'home'), log: () => {} };
    };

    it('a copy whose spawn-host.js is not the install’s is made again at the next start, and a good one is left alone', async () => {
        const lines: string[] = [];
        const input = { ...installed(), log: (line: string) => { lines.push(line); } };
        const first = await materializeHostRuntime(input);
        expect(first).toMatchObject({ copied: true, error: null });
        expect((await materializeHostRuntime(input)).copied, 'CONTROL: a good copy').toBe(false);
        writeFileSync(join(dirname(first.hostScript), 'spawn-host.js'), 'console.log("an older one");\n');
        expect((await materializeHostRuntime(input)).copied).toBe(true);
        expect(lines.join('\n')).toMatch(/made again: spawn-host\.js/);
        expect(readHostIdentity(first.hostScript).hash).toBe(input.hostHash);
    });
});

describe('the release plan counts what the identity counts', () => {
    const fingerprints = (dir: string): Record<string, string> => {
        const run = spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('scripts/track-release-plan.ts'), 'fingerprints', '--out', 'fp.json'], { cwd: dir, encoding: 'utf8' });
        expect(run.status, run.stdout + run.stderr).toBe(0);
        return JSON.parse(readFileSync(join(dir, 'fp.json'), 'utf8')) as Record<string, string>;
    };
    const built = (changed: Parameters<typeof buildSmallGenie>[1] = {}): Record<string, string> => {
        const dir = place();
        buildSmallGenie(dir, changed);
        for (const [path, text] of Object.entries({ LICENSE: 'one', NOTICE: 'one', 'build/tray-icon.png': 'png' })) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
        return fingerprints(dir);
    };
    const moved = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((track) => a[track] !== b[track]).sort();

    it('spawn-host.js is the host’s, the window is the client’s, and a file both use is both', () => {
        const before = built();
        expect(moved(before, built()), 'CONTROL: nothing changed').toEqual([]);
        expect(moved(before, built({ 'src/main/spawn-host.ts': (t) => t.replace('one', 'two') }))).toEqual(['host']);
        expect(moved(before, built({ 'src/main/main.ts': (t) => t.replace('one', 'two') }))).toEqual(['client']);
        expect(moved(before, built({ 'src/main/shared.ts': (t) => t.replace('one', 'two') }))).toEqual(['client', 'host']);
    }, 120_000);

    it('a helper program the host brings is the host’s, though no built file changes', () => {
        const helper = (system: string) => built({ [`node_modules/host-dep/bin/${system}`]: (t) => `${t}, changed` });
        expect(moved(built(), helper('linux-x64/helper'))).toEqual(['host']);
        expect(moved(built(), helper('win32-x64/helper.exe')), 'CONTROL: another system’s').toEqual([]);
    }, 120_000);
});

describe('the Genie the host says it is', () => {
    it('is its own, from the folder it runs from, whatever newer app started it', () => {
        const file = join(place(), 'package.json');
        writeFileSync(file, '{"version":"2.0.0-beta.70"}');
        expect(runningGenieVersion(file, '2.0.0-beta.71+0123456789ab')).toBe('2.0.0-beta.70');
        expect(runningGenieVersion(file, '2026.12.25-1')).toBe('2.0.0-beta.70');
    });

    it('with no such file it is what it was started as, and else it says none', () => {
        const file = join(place(), 'package.json');
        expect(runningGenieVersion(file, '2.0.0-beta.71+0123456789ab')).toBe('2.0.0-beta.71');
        writeFileSync(file, '{');
        expect(runningGenieVersion(file, '2026.12.25-1')).toBeNull();
        expect(runningGenieVersion(file, 'dev')).toBeNull();
    });
});
