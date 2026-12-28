import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    COMPOSER_RELEASE_KEY, composerAliases, composerCurrentText, composerDirs, composerForPhp, composerPharUrl, composerScript,
    composerSha256, otherComposers, phpVersionId, readComposerCurrent, withoutComposerAlias,
} from '../src/core/php-composer.js';
import { platformArgv } from '../src/core/toolchain.js';
import { GenieComposer, type ComposerFs, type ComposerPorts } from '../src/main/composer-tool.js';

/**
 * COMPOSER, INSTALLED AND KEPT NEW BY GENIE (Tynn #1396). Fakes that count: nothing is written before both checks have passed, a
 * failed update leaves the installed one answering, and another Composer on the machine is named and never touched.
 */
const VERSIONS = { stable: [{ path: '/download/2.11.4/composer.phar', version: '2.11.4', 'min-php': 70205 }, { path: '/download/2.2.34/composer.phar', version: '2.2.34', 'min-php': 50300, lts: true }], preview: [{ version: '2.12.0-RC1', 'min-php': 70205 }] };
const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const phar = (version: string) => new TextEncoder().encode(`<?php /* composer ${version} */`);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const signed = (b: Uint8Array) => JSON.stringify({ sha384: createSign('sha384').update(b).sign(pair.privateKey).toString('base64') });

interface Net { versions: unknown; phars: Record<string, Uint8Array>; sums: Record<string, string>; sigs: Record<string, string>; down: boolean }
function rig(over: Partial<{ php: string | null; byGenie: boolean; platform: 'win32' | 'linux'; answers: string | null; starter: Uint8Array | null; path: string }> = {}) {
    const platform = over.platform ?? 'linux';
    const p = platform === 'win32' ? win32 : posix;
    const tc = platform === 'win32' ? 'C:\\g\\genie2-toolchain' : '/g/genie2-toolchain';
    const home = platform === 'win32' ? 'C:\\h' : '/h';
    const files = new Map<string, Uint8Array>();
    const writes: string[] = [];
    const runs: string[][] = [];
    const envs: Array<Readonly<Record<string, string>> | undefined> = [];
    const held = new Set<string>();
    const text = (b: Uint8Array) => new TextDecoder().decode(b);
    const under = (dir: string) => [...files.keys()].filter((f) => f.startsWith(dir + p.sep));
    const fs: ComposerFs = {
        exists: (f) => files.has(f) || under(f).length > 0,
        isFile: (f) => files.has(f),
        list: (d) => [...new Set(under(d).map((f) => f.slice(d.length + 1).split(p.sep)[0]!))],
        readText: (f) => { const b = files.get(f); return b ? text(b) : null; },
        readBytes: (f) => files.get(f) ?? null,
        writeBytes: (f, b) => { writes.push(f); files.set(f, b); },
        makeRunnable: () => {},
        mkdirp: () => {},
        rename: (from, to) => {
            if (held.has(to)) throw Object.assign(new Error('held'), { code: 'EPERM' });
            const tree = under(from);
            if (tree.length > 0) {
                if (under(to).length > 0) throw Object.assign(new Error('there'), { code: 'ENOTEMPTY' });
                for (const f of tree) { files.set(to + f.slice(from.length), files.get(f)!); files.delete(f); }
                return;
            }
            const b = files.get(from);
            if (!b) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
            files.set(to, b); files.delete(from);
        },
        replace: (from, to) => fs.rename(from, to),
        copyFile: (from, to) => { files.set(to, files.get(from)!); },
        removeTree: (f) => { if (held.has(f)) throw Object.assign(new Error('held'), { code: 'EBUSY' }); files.delete(f); for (const x of under(f)) files.delete(x); },
    };
    const net: Net = { versions: VERSIONS, down: false,
        phars: { '2.11.4': phar('2.11.4'), '2.2.34': phar('2.2.34'), '2.12.0': phar('2.12.0') },
        sums: Object.fromEntries(['2.11.4', '2.2.34', '2.12.0'].map((v) => [v, `${sha(phar(v))}  composer.phar\n`])),
        sigs: Object.fromEntries(['2.11.4', '2.2.34', '2.12.0'].map((v) => [v, signed(phar(v))])) };
    const state = { php: over.php === undefined ? '8.4.3' : over.php, byGenie: over.byGenie ?? true, answers: over.answers, alien: {} as Record<string, string> };
    let n = 0;
    const asked: string[] = [];
    const versionOf = (url: string) => /download\/([^/]+)\//.exec(url)?.[1] ?? '';
    const ports: ComposerPorts = {
        platform, toolchainDir: tc, home, fs, key: KEY,
        path: () => over.path ?? '',
        id: () => `t${n += 1}`,
        run: async (binary, args, options) => {
            runs.push([binary, ...args]); envs.push(options?.env);
            if (state.php === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
            if (args[0] === '-r') return { stdout: state.php, exitCode: 0 };
            const b = files.get(args[0]!);
            const v = b ? /composer ([\d.]+)/.exec(text(b))?.[1] : undefined;
            if (state.answers === null) return { stdout: 'PHP Fatal error', exitCode: 255 };
            return { stdout: `Composer version ${state.answers ?? v} 2026-11-01`, exitCode: 0 };
        },
        fetchText: async (url) => {
            asked.push(url);
            if (net.down) return { ok: false, error: 'offline' };
            if (url.endsWith('/versions')) return { ok: true, body: JSON.stringify(net.versions) };
            const body = url.endsWith('.sha256sum') ? net.sums[versionOf(url)] : net.sigs[versionOf(url)];
            return body === undefined ? { ok: false, error: 'HTTP 404' } : { ok: true, body };
        },
        fetchBytes: async (url) => {
            asked.push(url);
            const body = net.phars[versionOf(url)];
            return net.down || !body ? { ok: false, error: 'offline' } : { ok: true, body };
        },
        starter: () => (over.starter === undefined ? new Uint8Array([1, 2, 3]) : over.starter),
        phpByGenie: () => state.byGenie,
        changeFile: async (file, change) => { const next = change(fs.readText(file) ?? ''); if (next === null) return false; files.set(file, new TextEncoder().encode(next)); return true; },
    };
    const put = (f: string, t: string) => files.set(f, new TextEncoder().encode(t));
    return { composer: new GenieComposer(ports), ports, files, writes, runs, envs, held, net, state, asked, put, dirs: composerDirs(tc, platform), home, read: (f: string) => fs.readText(f) };
}

describe('which Composer this PHP can run', () => {
    it('the newest stable its PHP can run; an older PHP gets the older line; never a preview', () => {
        expect(phpVersionId('8.4.28')).toBe(80428);
        expect(phpVersionId('7.2.4')).toBe(70204);
        expect(composerForPhp(VERSIONS, '8.4.3')).toBe('2.11.4');
        expect(composerForPhp(VERSIONS, '7.2.5')).toBe('2.11.4');
        expect(composerForPhp(VERSIONS, '7.2.4')).toBe('2.2.34');
        expect(composerForPhp(VERSIONS, '5.2.0')).toBeNull();
        expect(composerForPhp(VERSIONS, null)).toBe('2.11.4');
    });
    it('a list Genie cannot read names none, and a version that is no plain version is never one', () => {
        for (const bad of [null, {}, { stable: 'x' }, { stable: [null, { version: 3 }] }, { stable: [{ version: '../../x', 'min-php': 1 }] }]) expect(composerForPhp(bad, '8.4.3')).toBeNull();
    });
    it('the published checksum is read whole, or not at all', () => {
        expect(composerSha256(`${'a'.repeat(64)}  composer.phar\n`)).toBe('a'.repeat(64));
        for (const bad of ['', 'a'.repeat(63), '<html>not found</html>', `${'a'.repeat(64)}  other.phar`]) expect(composerSha256(bad)).toBeNull();
    });
    it('the key Genie ships is a 4096-bit RSA key', () => {
        expect(COMPOSER_RELEASE_KEY).toMatch(/^-----BEGIN PUBLIC KEY-----\n/);
        expect(COMPOSER_RELEASE_KEY.replace(/-----[^-]+-----|\s/g, '')).toHaveLength(736);
    });
});

describe('installing', () => {
    it('a machine with Genie\'s PHP and no Composer gets it by itself, checked twice, and it answers', async () => {
        const r = rig();
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.11.4' });
        expect(r.composer.version()).toBe('2.11.4');
        expect(r.read(posix.join(r.dirs.versions, '2.11.4', 'composer.phar'))).toContain('composer 2.11.4');
        expect(r.read(r.dirs.script)).toBe(composerScript('linux'));
        expect(readComposerCurrent(r.read(r.dirs.current))).toEqual({ version: '2.11.4', newest: '2.11.4', sha256: sha(phar('2.11.4')) });
        expect(r.asked).toEqual(expect.arrayContaining([`${composerPharUrl('2.11.4')}.sha256sum`, `${composerPharUrl('2.11.4')}.sig`]));
    });
    it('Genie\'s own check runs with a Composer home of its own: the person\'s settings and sign-ins are not opened', async () => {
        const r = rig();
        await r.composer.pass();
        const at = r.runs.findIndex((a) => a.includes('--version'));
        expect(at).toBeGreaterThanOrEqual(0);
        expect(r.envs[at]?.['COMPOSER_HOME']).toMatch(/^\/g\/genie2-toolchain\/composer\//);
        expect(r.envs[at]?.['COMPOSER_CACHE_DIR']).toMatch(/^\/g\/genie2-toolchain\/composer\//);
    });
    it.each([
        ['a wrong checksum', (n: Net) => { n.sums['2.11.4'] = `${'0'.repeat(64)}  composer.phar`; }, /checksum/],
        ['a wrong signature', (n: Net) => { n.sigs['2.11.4'] = signed(phar('something else')); }, /signature/],
        ['a download cut short', (n: Net) => { n.phars['2.11.4'] = phar('2.11.4').slice(0, 9); }, /checksum/],
        ['no checksum to read', (n: Net) => { delete n.sums['2.11.4']; }, /checksum/],
        ['no signature to read', (n: Net) => { delete n.sigs['2.11.4']; }, /signature/],
    ])('%s: nothing is written, and the reason is said', async (_name, spoil, words) => {
        const r = rig();
        spoil(r.net);
        const out = await r.composer.install(true);
        expect(out).toMatchObject({ kind: 'not-installed', reason: expect.stringMatching(words) });
        expect(r.writes).toEqual([]);
        expect(r.composer.version()).toBeNull();
    });
    it('one that does not start with this PHP is taken away again', async () => {
        const r = rig({ answers: null });
        expect(await r.composer.install(true)).toMatchObject({ kind: 'not-installed' });
        expect(r.composer.version()).toBeNull();
        expect([...r.files.keys()]).toEqual([]);
    });
    it('without a yes nothing is asked of the network', async () => {
        const r = rig();
        expect(await r.composer.install(false)).toMatchObject({ kind: 'refused' });
        expect(r.asked).toEqual([]);
    });
    it('their own PHP: not by itself, on a press yes', async () => {
        const r = rig({ byGenie: false });
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: null });
        expect(r.writes).toEqual([]);
        expect(await r.composer.install(true)).toEqual({ kind: 'installed', version: '2.11.4' });
    });
    it('no PHP: says that Composer needs one, and installs nothing', async () => {
        const r = rig({ php: null });
        expect(await r.composer.install(true)).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/needs PHP/) });
        expect(r.writes).toEqual([]);
    });
    it('Windows: the program beside its script; a Genie built without the program says so and writes nothing', async () => {
        const r = rig({ platform: 'win32' });
        expect(await r.composer.install(true)).toMatchObject({ kind: 'installed' });
        expect(r.files.has('C:\\g\\genie2-toolchain\\composer\\bin\\composer.exe')).toBe(true);
        expect(r.files.has('C:\\g\\genie2-toolchain\\composer\\bin\\composer.php')).toBe(true);
        // A .bat would lose ^ from Git Bash: there is none.
        expect([...r.files.keys()].filter((f) => /\.(bat|cmd)$/i.test(f))).toEqual([]);
        const bare = rig({ platform: 'win32', starter: null });
        expect(await bare.composer.install(true)).toMatchObject({ kind: 'refused' });
        expect(bare.writes).toEqual([]);
    });
});

describe('keeping it new', () => {
    const newer = { stable: [{ version: '2.12.0', 'min-php': 70205 }, ...VERSIONS.stable] };
    it('a newer one takes its place by itself; the old one goes at the next look, not under a run that uses it', async () => {
        const r = rig();
        await r.composer.pass();
        r.net.versions = newer;
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.12.0' });
        expect(r.ports.fs.list(r.dirs.versions).sort()).toEqual(['2.11.4', '2.12.0']);
        await r.composer.pass();
        expect(r.ports.fs.list(r.dirs.versions)).toEqual(['2.12.0']);
    });
    it('nothing newer: nothing is downloaded', async () => {
        const r = rig();
        await r.composer.pass();
        const before = r.asked.filter((u) => u.endsWith('composer.phar')).length;
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: '2.11.4' });
        expect(r.asked.filter((u) => u.endsWith('composer.phar'))).toHaveLength(before);
    });
    it('an update that fails leaves the installed one answering, and names what is newest', async () => {
        const r = rig();
        await r.composer.pass();
        r.net.versions = newer;
        r.net.sums['2.12.0'] = `${'0'.repeat(64)}  composer.phar`;
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: '2.11.4', reason: expect.stringMatching(/checksum/) });
        expect(r.composer.version()).toBe('2.11.4');
        expect(readComposerCurrent(r.read(r.dirs.current))).toMatchObject({ version: '2.11.4', newest: '2.12.0' });
    });
    it('offline: the installed one stays, and nothing is called wrong', async () => {
        const r = rig();
        await r.composer.pass();
        r.net.down = true;
        expect(await r.composer.pass()).toEqual({ changed: false, version: '2.11.4' });
        expect((await r.composer.view()).refused).toBeUndefined();
    });
    it('a file that was changed since is put back', async () => {
        const r = rig();
        await r.composer.pass();
        r.put(posix.join(r.dirs.versions, '2.11.4', 'composer.phar'), 'composer 9.9.9 from somewhere');
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.11.4' });
        expect(r.read(posix.join(r.dirs.versions, '2.11.4', 'composer.phar'))).toContain('composer 2.11.4');
    });
    it('the default PHP moved to an older one: Composer follows to the newest that one runs', async () => {
        const r = rig();
        await r.composer.pass();
        r.state.php = '7.1.33';
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.2.34' });
    });
    it('two at the same moment: both end with it, and no half folder is left', async () => {
        const r = rig();
        const other = new GenieComposer({ ...r.ports, id: () => 'other' });
        const both = await Promise.all([r.composer.install(true), other.install(true)]);
        for (const o of both) expect(['installed', 'already-installed']).toContain(o.kind);
        expect(r.ports.fs.list(r.dirs.versions)).toEqual(['2.11.4']);
        expect([...r.files.keys()].filter((f) => f.includes('.staging-') || f.includes('.new-'))).toEqual([]);
    });
    it('two at the same moment, and the other one put it there first: that is the one, and nothing failed', async () => {
        const r = rig(), rename = r.ports.fs.rename, dir = posix.join(r.dirs.versions, '2.11.4');
        let first = 0;
        (r.ports.fs as { rename: ComposerFs['rename'] }).rename = (from, to) => {
            if (to !== dir) return rename(from, to);
            first += 1;
            r.files.set(posix.join(dir, 'composer.phar'), r.files.get(posix.join(from, 'composer.phar'))!);
            throw new Error('EEXIST: file already exists');
        };
        expect(await r.composer.install(true)).toMatchObject({ kind: 'installed', version: '2.11.4' });
        expect(first).toBe(1);
        expect(r.ports.fs.list(r.dirs.versions)).toEqual(['2.11.4']);
    });
    it('Windows, composer.exe running: the new one is put beside it and takes its name', async () => {
        const r = rig({ platform: 'win32' });
        await r.composer.pass();
        const exe = 'C:\\g\\genie2-toolchain\\composer\\bin\\composer.exe';
        r.put(exe, 'an older Genie\'s');
        r.held.add(exe);
        const rename = r.ports.fs.rename;
        (r.ports.fs as { rename: ComposerFs['rename'] }).rename = (from, to) => { if (from === exe) r.held.delete(exe); rename(from, to); };
        await r.composer.pass();
        expect(r.files.get(exe)).toEqual(new Uint8Array([1, 2, 3]));
    });
});

describe('its files went missing, on a machine with their own PHP', () => {
    const pharOf = (r: ReturnType<typeof rig>) => (r.dirs.versions.includes('/') ? posix : win32).join(r.dirs.versions, '2.11.4', 'composer.phar');
    const lost: Array<[string, (r: ReturnType<typeof rig>) => string]> = [['composer.phar', pharOf], ['current.txt', (r) => r.dirs.current]];
    it.each(lost)('%s gone: it was wanted here once, so it is brought back by itself', async (_name, file) => {
        const r = rig({ byGenie: false });
        await r.composer.install(true);
        r.files.delete(file(r));
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.11.4' });
        expect(r.composer.version()).toBe('2.11.4');
    });
    it.each(lost)('%s gone and no network: Genie\'s program steps aside for the person\'s own copy, and comes back with the network', async (_name, file) => {
        const r = rig({ byGenie: false, path: '/usr/bin' });
        r.put('/usr/bin/composer', 'theirs');
        await r.composer.install(true);
        r.files.delete(file(r));
        r.net.down = true;
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: null });
        expect(r.files.has(r.dirs.script)).toBe(false);
        // Looked at again while there is still no network: nothing more to do, and it is still wanted.
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: null });
        r.net.down = false;
        expect(await r.composer.pass()).toMatchObject({ changed: true, version: '2.11.4' });
        expect(r.read(r.dirs.script)).toBe(composerScript('linux'));
        expect(r.ports.fs.list(r.dirs.bin)).toEqual(['composer']);
        expect(r.read('/usr/bin/composer')).toBe('theirs');
    });
    it('Windows: it is composer.exe that steps aside', async () => {
        const r = rig({ platform: 'win32', byGenie: false, path: 'C:\\theirs' });
        r.put('C:\\theirs\\composer.bat', 'theirs');
        await r.composer.install(true);
        r.files.delete(pharOf(r));
        r.net.down = true;
        await r.composer.pass();
        expect(r.files.has(win32.join(r.dirs.bin, 'composer.exe'))).toBe(false);
        r.net.down = false;
        await r.composer.pass();
        expect(r.ports.fs.list(r.dirs.bin).sort()).toEqual(['composer.exe', 'composer.php']);
    });
    it('with no other copy it stays, and says where to install', async () => {
        const r = rig({ byGenie: false });
        await r.composer.install(true);
        r.files.delete(pharOf(r));
        r.net.down = true;
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: null });
        expect(r.files.has(r.dirs.script)).toBe(true);
    });
    it('CONTROL: offline with everything there, nothing steps aside', async () => {
        const r = rig({ byGenie: false, path: '/usr/bin' });
        r.put('/usr/bin/composer', 'theirs');
        await r.composer.install(true);
        r.net.down = true;
        expect(await r.composer.pass()).toEqual({ changed: false, version: '2.11.4' });
        expect(r.files.has(r.dirs.script)).toBe(true);
    });
    it('a press that failed is no sign that it was there: nothing comes by itself', async () => {
        const r = rig({ byGenie: false });
        r.net.down = true;
        await r.composer.install(true);
        r.net.down = false;
        expect(await r.composer.pass()).toMatchObject({ changed: false, version: null });
        expect(r.writes).toEqual([]);
    });
});

describe('the other copies and the old alias', () => {
    it('another Composer on the PATH is named and left alone', async () => {
        const r = rig({ path: '/g/genie2-toolchain/composer/bin:/usr/bin:relative:' });
        r.put('/usr/bin/composer', 'theirs');
        await r.composer.pass();
        expect((await r.composer.view()).others).toEqual(['/usr/bin/composer']);
        expect(r.read('/usr/bin/composer')).toBe('theirs');
    });
    it('on Windows a copy is a .bat, a .cmd or an .exe; Genie\'s own is not another', () => {
        const have = new Set(['C:\\ProgramData\\ComposerSetup\\bin\\composer.bat', 'C:\\g\\composer\\bin\\composer.exe', 'C:\\cwd\\composer.exe']);
        expect(otherComposers('C:\\g\\composer\\bin;.;"C:\\ProgramData\\ComposerSetup\\bin";C:\\programdata\\composersetup\\bin\\', 'win32', 'C:\\g\\composer\\bin', (f) => have.has(f)))
            .toEqual(['C:\\ProgramData\\ComposerSetup\\bin\\composer.bat']);
    });
    it('finds the alias that goes past Genie\'s, and not one that only adds an option', () => {
        const text = ['# alias composer="composer.bat"', 'alias composer="composer.bat"', '  alias composer=\'php /c/x/composer.phar\' # mine', 'alias composer=\'composer --ansi\'', 'alias composer-old=composer.bat', 'alias ll="ls"', 'alias gs=x composer=composer.bat'].join('\r\n');
        expect(composerAliases(text).map((a) => a.line)).toEqual([2, 3, 7]);
        // Taking the only line out of a condition would break the whole file: that one is the person's.
        const inside = 'if [ -n "$X" ]; then\n  alias composer=composer.bat\nfi\nif true; then alias composer=composer.bat; fi\nalias composer=composer.bat\n';
        expect(composerAliases(inside).map((a) => [a.line, a.removable])).toEqual([[2, false], [4, false], [5, true]]);
    });
    it('takes away that one line and no other byte; a line that has changed is left', () => {
        const text = 'a=1\r\nalias composer="composer.bat"\r\nb=2';
        expect(withoutComposerAlias(text, 'alias composer="composer.bat"')).toBe('a=1\r\nb=2');
        expect(withoutComposerAlias(text, 'alias composer="other"')).toBeNull();
        // Only a line that is such an alias, whatever is asked for.
        expect(withoutComposerAlias(text, 'a=1')).toBeNull();
        // One that sets something else too is the person's to split.
        expect(withoutComposerAlias('alias gs=x composer=composer.bat\n', 'alias gs=x composer=composer.bat')).toBeNull();
    });
    it('shows the file, the line and where the copy goes; removes on a yes and keeps the copy', async () => {
        const r = rig({ byGenie: false });
        r.put('/h/.bashrc', 'x\nalias composer="composer.bat"\ny\n');
        const [alias] = (await r.composer.view()).aliases;
        expect(alias).toEqual({ file: '/h/.bashrc', line: 2, text: 'alias composer="composer.bat"', copy: '/h/.bashrc.before-genie', removable: true });
        expect(await r.composer.removeAlias('/h/.bashrc', alias!.text, false)).toMatchObject({ kind: 'refused' });
        expect(r.read('/h/.bashrc')).toContain('alias composer');
        expect(await r.composer.removeAlias('/h/.bashrc', alias!.text, true)).toEqual({ kind: 'removed', copy: '/h/.bashrc.before-genie' });
        expect(r.read('/h/.bashrc')).toBe('x\ny\n');
        expect(r.read('/h/.bashrc.before-genie')).toBe('x\nalias composer="composer.bat"\ny\n');
    });
    it('an earlier copy is never written over, and a file that is no startup file is refused', async () => {
        const r = rig();
        r.put('/h/.bashrc', 'alias composer=composer.bat\n');
        r.put('/h/.bashrc.before-genie', 'the first copy');
        r.put('/h/notes.txt', 'alias composer=composer.bat\n');
        expect(await r.composer.removeAlias('/h/.bashrc', 'alias composer=composer.bat', true)).toEqual({ kind: 'removed', copy: '/h/.bashrc.before-genie-2' });
        expect(r.read('/h/.bashrc.before-genie')).toBe('the first copy');
        expect(await r.composer.removeAlias('/h/notes.txt', 'alias composer=composer.bat', true)).toMatchObject({ kind: 'refused' });
        expect(r.read('/h/notes.txt')).toContain('alias');
    });
});

describe('the record and how Genie starts it', () => {
    it('reads back what it wrote; half a record is none', () => {
        const c = { version: '2.11.4', newest: '2.12.0', sha256: 'b'.repeat(64) };
        expect(readComposerCurrent(composerCurrentText(c))).toEqual(c);
        for (const bad of [null, '', 'version=2.11.4\n', 'version=../x\nnewest=1.0.0\nsha256=' + 'b'.repeat(64)]) expect(readComposerCurrent(bad)).toBeNull();
    });
    it('Windows: Genie asks the first Composer on its PATH, a program directly and a batch file through cmd', () => {
        const env = { PATH: 'C:\\genie\\bin;C:\\ProgramData\\ComposerSetup\\bin', SystemRoot: 'C:\\Windows' };
        const both = new Set(['C:\\genie\\bin\\composer.exe', 'C:\\ProgramData\\ComposerSetup\\bin\\composer.bat']);
        expect(platformArgv('composer', ['--version'], 'win32', { platform: 'win32', env, isFile: (f) => both.has(f) })).toEqual(['C:\\genie\\bin\\composer.exe', ['--version']]);
        expect(platformArgv('composer', ['--version'], 'win32', { platform: 'win32', env, isFile: (f) => f.endsWith('.bat') && both.has(f) }))
            .toEqual(['cmd.exe', ['/d', '/s', '/c', 'call', 'C:\\ProgramData\\ComposerSetup\\bin\\composer.bat', '--version']]);
    });
});
