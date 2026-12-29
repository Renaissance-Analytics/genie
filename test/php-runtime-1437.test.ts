import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { bakedPhpCatalog, currentPhpCatalog, setPhpCatalog } from '../src/core/php-releases.js';
import * as core from '../src/core/php-versions.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { patchFailuresFile } from '../src/main/patch-replace.js';
import { applyDuePhpUpdates, PhpPatchNotices, type PhpPatchPorts } from '../src/main/php-patch-keeper.js';
import * as versions from '../src/main/php-versions.js';
import type { PhpVersionsFs, PhpVersionsPorts } from '../src/main/php-versions.js';
import { ensureVcRuntimeAtLeast } from '../src/main/vc-runtime.js';
import { plainRefusal } from '../src/renderer/toolchain-view.js';

/**
 * A PHP that needs a newer Visual C++ runtime than its toolset's first (Tynn #1437). Genie asked for 14.50 for every vs18
 * build, and PHP 8.6.1 is linked with 14.52: with 14.51 it was downloaded, did not start and was removed, and the card had
 * no way on. PHP says itself which version it needs; that is what Genie asks for from then on.
 *
 * The machine here is a stand-in: its php-cgi starts only when the runtime is as new as the build was linked with, and says
 * otherwise what a real one said on a fresh Windows machine (Tynn #1066).
 */
const ROOT = join('/data', 'genie2-toolchain', 'php-versions');
const ZIP = new TextEncoder().encode('a php zip');
const SHA = createHash('sha256').update(ZIP).digest('hex');
const MODULES = ['[PHP Modules]', ...core.PHP_INI_EXTENSIONS, ''].join('\n');
const SIGNED = 'Valid|CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US\r\n';
const BUTTON = 'Install it (asks for administrator)';
const olderThan = (a: string, b: string): boolean => {
    const [x, y] = [a, b].map((v) => v.split('.').map(Number));
    return x![0]! < y![0]! || (x![0] === y![0] && x![1]! < y![1]!);
};

interface Build { readonly version: string; readonly vs: 'vs17' | 'vs18'; readonly linked: string; readonly file?: string }

afterEach(() => { setPhpCatalog(bakedPhpCatalog()); });

function machine(build: Build, at: { runtime: string; redist?: string; approve?: boolean; managed?: string[] }) {
    const line = build.version.split('.').slice(0, 2).join('.');
    setPhpCatalog({ source: 'live', at: 1, lines: [{ line, newest: build.version, securityFloor: build.version, toolset: build.vs }] });
    const redist = at.redist ?? '14.52.37029.0';
    const state = { runtime: at.runtime, downloads: 0, prompts: 0 };
    const files = new Set((at.managed ?? []).map((v) => join(ROOT, v, 'php-cgi.exe')));
    const under = (p: string) => [...files].filter((f) => f === p || f.startsWith(`${p}/`) || f.startsWith(`${p}\\`));
    const fs: PhpVersionsFs = {
        exists: (p) => under(p).length > 0,
        list: (d) => [...new Set(under(d).filter((f) => f !== d).map((f) => f.slice(d.length + 1).split(/[\\/]/)[0]!))],
        mkdirp: () => {},
        writeText: (p) => { files.add(p); },
        writeBytes: (p) => { files.add(p); },
        rename: (a, b) => { for (const f of under(a)) { files.delete(f); files.add(b + f.slice(a.length)); } },
        removeTree: (p) => { for (const f of under(p)) files.delete(f); },
    };
    const out = (stdout: string, exitCode = 0) => ({ stdout, exitCode });
    const run: PhpVersionsPorts['run'] = async (binary, args) => {
        const asked = args.join(' ');
        if (asked.includes('Expand-Archive')) { for (const f of ['php-cgi.exe', 'php.exe']) files.add(join(ROOT, `.staging-${build.version}`, f)); return out(''); }
        if (asked.includes('Get-AuthenticodeSignature')) return out(SIGNED);
        if (asked.includes('ProductVersion')) return out(`${redist}\r\n`);
        if (asked.includes('VersionInfo')) return out(`${state.runtime}\r\n`);
        if (asked.includes('Start-Process')) {
            state.prompts += 1;
            if (at.approve === false) return out('', 1223);
            state.runtime = redist;
            return out('');
        }
        if (binary === join(ROOT, build.version, 'php-cgi.exe')) {
            if (!olderThan(state.runtime, build.linked)) return out(`PHP ${build.version} (cgi-fcgi) (built: Dec 10 2026) (NTS Visual C++ x64)`);
            const has = state.runtime.split('.').slice(0, 2).join('.');
            return out(`PHP Warning:  'C:\\Windows\\SYSTEM32\\VCRUNTIME140.dll' ${has} is not compatible with this PHP build linked with ${build.linked} in Unknown on line 0\r\n`, 1);
        }
        if (binary === join(ROOT, build.version, 'php.exe')) return out(MODULES);
        throw new Error('ENOENT');
    };
    const vc = { run, systemRoot: 'C:/Windows', tempDir: 'C:/genie/tmp', download: async () => ({ ok: true as const, body: new Uint8Array([1]) }), writeFile: () => {} };
    let kept: Record<string, string> = {};
    const zip = { path: build.file ?? `php-${build.version}-nts-Win32-${build.vs}-x64.zip`, sha256: SHA };
    const ports: PhpVersionsPorts = {
        platform: 'win32', root: ROOT, fs, run,
        fetchText: async () => ({ ok: true, body: JSON.stringify({ [line]: { version: build.version, [`nts-${build.vs}-x64`]: { zip } } }) }),
        fetchBytes: async () => { state.downloads += 1; return { ok: true, body: ZIP }; },
        ensureVcRuntime: async (min) => (min ? ensureVcRuntimeAtLeast(min, vc, { install: false }) : { ok: true }),
        vcRuntimeVersion: async () => state.runtime,
        runtimeNeeds: { read: () => ({ ...kept }), write: (all) => { kept = { ...all }; } },
    };
    return {
        state, ports,
        kept: () => kept,
        here: () => versions.managedPhp(ports).map((m) => m.version),
        install: (version = build.version) => versions.installPhpVersion(version, true, ports),
        /** The button: the real installer of the runtime, for what the real function says this PHP needs. */
        button: (version = build.version) => versions.installPhpRuntime(version, ports, (min) => ensureVcRuntimeAtLeast(min, vc, { install: true })),
    };
}
const reasonOf = (r: { readonly kind: string; readonly reason?: string }): string => r.reason ?? '';

const CASES: ReadonlyArray<readonly [string, Build, string]> = [
    ['14.51 and a vs18 build linked with 14.52', { version: '8.6.1', vs: 'vs18', linked: '14.52' }, '14.51.36231.0'],
    ['14.40 and a vs17 build linked with 14.44', { version: '8.4.29', vs: 'vs17', linked: '14.44' }, '14.40.33810.0'],
];
describe.each(CASES)('%s', (_name, build, runtime) => {
    const line = build.version.split('.').slice(0, 2).join('.');

    it('the refusal names the version PHP asked for, and the card offers the button', async () => {
        const m = machine(build, { runtime });
        const r = await m.install();
        expect(r.kind).toBe('not-installed');
        expect(m.state.downloads).toBe(1);
        expect(plainRefusal(reasonOf(r))).toMatchObject({ text: `PHP ${line} needs a newer Microsoft Visual C++ runtime.`, vcRuntime: true });
        expect(reasonOf(r)).toContain(`${build.linked} or newer`);
        expect(m.here()).toEqual([]);
    });

    it('asked for again it is not downloaded only to fail: the same words and button', async () => {
        const m = machine(build, { runtime });
        await m.install();
        const again = await m.install();
        expect(m.state.downloads).toBe(1);
        expect(plainRefusal(reasonOf(again)).vcRuntime).toBe(true);
        expect(reasonOf(again)).toContain(`${build.linked} or newer`);
    });

    it('the button installs the runtime, and then the same PHP installs and starts', async () => {
        const m = machine(build, { runtime });
        await m.install();
        expect(await m.button()).toEqual({ ok: true });
        expect(m.state.prompts).toBe(1);
        expect(await m.install()).toMatchObject({ kind: 'installed', version: build.version });
        expect(m.here()).toEqual([build.version]);
    });

    it('the list offers it after what runs here, once that is known', async () => {
        const m = machine(build, { runtime });
        const other = line === '8.6' ? '8.5' : '8.3';
        const now = currentPhpCatalog();
        setPhpCatalog({ ...now, lines: [...now.lines, { line: other, newest: `${other}.40`, securityFloor: null, toolset: 'vs16' }] });
        const offered = async () => (await versions.listPhpVersions(m.ports)).available.map((a) => a.version);
        expect(await offered()).toEqual([build.version, `${other}.40`]);
        await m.install();
        expect(await offered()).toEqual([`${other}.40`, build.version]);
    });
});

describe('what is remembered', () => {
    const B: Build = { version: '8.6.1', vs: 'vs18', linked: '14.52' };
    const FILE = 'php-8.6.1-nts-Win32-vs18-x64.zip';

    it('CONTROL: with a runtime that is new enough nothing is asked and nothing is remembered', async () => {
        const m = machine(B, { runtime: '14.52.37029.0' });
        expect(await m.install()).toMatchObject({ kind: 'installed' });
        expect([m.state.prompts, m.kept()]).toEqual([0, {}]);
    });

    it('CONTROL: a PHP that does not start for another reason is no runtime refusal, and nothing is remembered', async () => {
        const m = machine(B, { runtime: '14.52.37029.0' });
        const run: PhpVersionsPorts['run'] = async (binary, args) => (binary.endsWith('php-cgi.exe') ? { stdout: 'a file is missing', exitCode: 1 } : m.ports.run(binary, args));
        const r = await versions.installPhpVersion('8.6.1', true, { ...m.ports, run });
        expect(plainRefusal(reasonOf(r)).vcRuntime).toBeUndefined();
        expect(reasonOf(r)).toContain('a file is missing');
        expect(m.kept()).toEqual({});
    });

    it('it is that build’s own: a re-issue of the same PHP is tried with its own need', async () => {
        const m = machine(B, { runtime: '14.51.36231.0' });
        await m.install();
        expect(m.kept()).toEqual({ [FILE]: '14.52' });
        const again = machine({ ...B, linked: '14.51', file: 'php-8.6.1-1-nts-Win32-vs18-x64.zip' }, { runtime: '14.51.36231.0' });
        again.ports.runtimeNeeds!.write(m.kept());
        expect(await again.install()).toMatchObject({ kind: 'installed' });
    });

    it('the button of a card for an older patch asks for what the newest of its line needs, which is what is installed', async () => {
        const m = machine(B, { runtime: '14.51.36231.0' });
        await m.install('8.6.0');
        expect(await m.button('8.6.0')).toEqual({ ok: true });
        expect(m.state.prompts).toBe(1);
    });

    it('one that cannot be written down is still said, with its button', async () => {
        const m = machine(B, { runtime: '14.51.36231.0' });
        const r = await versions.installPhpVersion('8.6.1', true, { ...m.ports, runtimeNeeds: { read: () => ({}), write: () => { throw new Error('disk full'); } } });
        expect(plainRefusal(reasonOf(r)).vcRuntime).toBe(true);
    });

    it('a kept value that is no version counts for nothing, and none lowers what the toolset needs', () => {
        for (const kept of ['nonsense', '15', '99.x', '14.60 or newer']) expect(core.vcRuntimeForBuild(FILE, { [FILE]: kept }), kept).toBe('14.50');
        expect(core.vcRuntimeForBuild(FILE, { [FILE]: '14.10' })).toBe('14.50');
        expect(core.vcRuntimeForBuild(FILE, { [FILE]: '14.52' })).toBe('14.52');
        // 8.6.1 is not 8.6.10.
        expect(core.vcRuntimeForVersion('8.6.1', 'vs18', { 'php-8.6.10-nts-Win32-vs18-x64.zip': '14.60' })).toBe('14.50');
    });

    it('it is in a file of Genie’s, so the next start knows it', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1437-'));
        try {
            const m = machine(B, { runtime: '14.51.36231.0' });
            const start = () => versions.installPhpVersion('8.6.1', true, { ...m.ports, runtimeNeeds: patchFailuresFile(join(dir, 'php-runtime-needs.json')) });
            await start();
            await start();
            expect(m.state.downloads).toBe(1);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('this Genie’s own ports carry that file, for the install, the list and the button alike', () => {
        const native = readFileSync('src/main/feature-native-toolchain.ts', 'utf8');
        expect(native).toMatch(/const phpVersionsBase = .*runtimeNeeds: patchFailuresFile\(join\(toolchainDataDir\(\), 'php-runtime-needs\.json'\)\)/);
        expect(native).toContain('installPhpRuntime(version, phpVersionsBase(), ');
    });
});

describe('the newest runtime Microsoft offers is still too old', () => {
    const B: Build = { version: '8.6.1', vs: 'vs18', linked: '14.60' };
    const SAID = 'PHP 8.6.1 cannot run here yet: it needs the Microsoft Visual C++ runtime 14.60 or newer, and the newest from Microsoft is 14.52.';

    it('the button says so without asking for the administrator, and is not offered again', async () => {
        const m = machine(B, { runtime: '14.51.36231.0' });
        await m.install();
        const r = await m.button();
        expect(r).toMatchObject({ ok: false, outcome: 'none-newer' });
        expect(m.state.prompts).toBe(0);
        const said = core.vcRuntimeOutcomeText('8.6.1', r as { ok: false; outcome: string; reason: string });
        expect(said).toBe(SAID);
        expect(plainRefusal(said)).toEqual({ text: SAID });
    });

    it('Install again says the same, with no button and no download', async () => {
        const m = machine(B, { runtime: '14.51.36231.0' });
        await m.install();
        expect(plainRefusal(reasonOf(await m.install()))).toEqual({ text: SAID });
        expect(m.state.downloads).toBe(1);
    });

    it('CONTROL: once Microsoft offers a new enough one, the button is back and works', async () => {
        const m = machine(B, { runtime: '14.51.36231.0', redist: '14.60.40000.0' });
        await m.install();
        expect(plainRefusal(reasonOf(await m.install())).vcRuntime).toBe(true);
        expect(await m.button()).toEqual({ ok: true });
        expect(await m.install()).toMatchObject({ kind: 'installed' });
    });
});

describe('a security release Genie installs by itself', () => {
    const B: Build = { version: '8.4.29', vs: 'vs17', linked: '14.44' };
    const ID = 'genie:php-patch:8.4';
    function keeper(approve = true, redist = '14.44.35211.0') {
        const m = machine(B, { runtime: '14.40.33810.0', redist, managed: ['8.4.28'], approve });
        const notices = new PhpPatchNotices(() => 5_000);
        const swapped: string[] = [];
        const ports: PhpPatchPorts = {
            refresh: async () => currentPhpCatalog(),
            managed: () => versions.managedPhp(m.ports),
            install: (version) => m.install(version),
            defaultVersion: () => '8.4.28',
            replaceOlder: async (u) => { swapped.push(`${u.replaces} > ${u.installed}`); return []; },
            failedBefore: () => null,
            sites: () => [],
            notices,
            tellAgents: async () => {},
        };
        const pass = () => applyDuePhpUpdates(ports, () => {});
        return { m, notices, swapped, pass, press: () => notices.installRuntime(ID, { runtime: (version) => m.button(version), pass }), item: (): DeckItem => notices.items()[0]! };
    }
    const optionsOf = (item: DeckItem) => (item.answer.kind === 'inline' ? item.answer.options : []);
    const labels = (item: DeckItem) => optionsOf(item).map((o) => o.label);

    it('says so with the same button, and the PHP in use stays', async () => {
        const k = keeper();
        expect((await k.pass()).updated).toEqual([]);
        expect(k.item()).toMatchObject({ notice: 'action', title: 'Genie could not install PHP 8.4.29, a security release' });
        expect(labels(k.item())).toEqual([BUTTON, 'Dismiss']);
        expect(k.item().detail).toContain('PHP 8.4.29 needs a newer Microsoft Visual C++ runtime. PHP 8.4.28 stays in use until it is installed.');
        expect([k.m.here(), k.swapped]).toEqual([['8.4.28'], []]);
    });

    it('the next checks do not download it again', async () => {
        const k = keeper();
        await k.pass();
        await k.pass();
        await k.pass();
        expect(k.m.state.downloads).toBe(1);
        expect(labels(k.item())).toContain(BUTTON);
    });

    it('CONTROL: one that failed for another reason has no such button', () => {
        const notices = new PhpPatchNotices(() => 1);
        notices.put({ version: '8.4.29', line: '8.4', replaced: '8.4.28', why: 'PHP 8.4.28 is not safe', failed: 'releases.json could not be read', sitesOnLine: [] });
        expect(labels(notices.items()[0]!)).toEqual(['Dismiss']);
        expect(notices.items()[0]!.detail).toContain('releases.json could not be read');
    });

    it('pressed: the runtime comes, the PHP takes the older one’s place, and the item says so', async () => {
        const k = keeper();
        await k.pass();
        expect(await k.press()).toBe(true);
        expect([k.m.state.prompts, k.swapped]).toEqual([1, ['8.4.28 > 8.4.29']]);
        expect(k.item()).toMatchObject({ notice: 'info', title: 'PHP 8.4.29 installed: a security release' });
    });

    it('declined: the item says it and keeps the button', async () => {
        const k = keeper(false);
        await k.pass();
        expect(await k.press()).toBe(true);
        expect(k.item().detail).toContain('administrator approval was declined');
        expect(labels(k.item())).toContain(BUTTON);
        expect(k.m.here()).toEqual(['8.4.28']);
    });

    it('Windows must restart first: said, and there is nothing more to press', async () => {
        const k = keeper();
        await k.pass();
        await k.notices.installRuntime(ID, { runtime: async () => ({ ok: false, outcome: 'restart', reason: 'x' }), pass: k.pass });
        expect(k.item().detail).toContain('Restart Windows');
        expect(labels(k.item())).toEqual(['Dismiss']);
        // A check before that restart changes nothing about it.
        await k.pass();
        expect(k.item().detail).toContain('Restart Windows');
    });

    it('Microsoft has none new enough: said after the press and at every check, with nothing to press', async () => {
        const k = keeper(true, '14.42.34433.0');
        await k.pass();
        await k.press();
        for (const check of [async () => {}, k.pass]) {
            await check();
            expect(k.item().detail).toContain('the newest from Microsoft is 14.42. PHP 8.4.28 stays in use. Genie looks again at its next check.');
            expect(labels(k.item())).toEqual(['Dismiss']);
        }
        expect([k.m.state.prompts, k.m.state.downloads]).toEqual([0, 1]);
    });

    it('pressed twice at once it asks for the administrator once', async () => {
        const k = keeper();
        await k.pass();
        await Promise.all([k.press(), k.press()]);
        expect(k.m.state.prompts).toBe(1);
    });

    it('dismissed while it asks, it does not come back', async () => {
        const k = keeper();
        await k.pass();
        await k.notices.installRuntime(ID, { runtime: async () => { k.notices.dismiss(ID); return { ok: false, outcome: 'declined', reason: 'x' }; }, pass: k.pass });
        expect(k.notices.items()).toEqual([]);
    });

    it('an item without the button, or none at all, is not answered with it', async () => {
        const k = keeper();
        expect(await k.press()).toBe(false);
        k.notices.put({ version: '8.4.29', line: '8.4', replaced: '8.4.28', why: 'w', failed: 'no network', sitesOnLine: [] });
        expect(await k.press()).toBe(false);
        expect(k.m.state.prompts).toBe(0);
    });

    it('installed from the Toolchain instead: the item that says it could not goes at the next check', async () => {
        const k = keeper();
        await k.pass();
        await k.m.button();
        await k.m.install();
        await k.pass();
        expect(k.notices.items()).toEqual([]);
    });

    it('the button is a command of its own, and reaches the host', async () => {
        const k = keeper();
        await k.pass();
        const item = k.item(), did: string[] = [], button = optionsOf(item).find((o) => o.label === BUTTON)!;
        expect(resolveDeckAnswer(item, button.id)).toEqual({ kind: 'php-patch-runtime', id: ID });
        expect(resolveDeckAnswer(item, 'dismiss')).toEqual({ kind: 'dismiss-php-patch', id: ID });
        const ports = {
            deckItems: () => [item],
            attention: { answer: async () => true, pending: () => [], lists: { done: () => true } }, approvals: { resolve: () => true }, inbox: { unread: () => [], receive: () => {} },
            phpPatchNotices: { dismiss: (id: string) => { did.push(`dismiss ${id}`); return true; }, installRuntime: async (id: string) => { did.push(`runtime ${id}`); return true; } },
        } as unknown as DeckAnswerPorts;
        await answerDeck({ kind: 'deck.answer', item, optionId: button.id } as never, ports);
        expect(did).toEqual([`runtime ${ID}`]);
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('installRuntime: (id) => phpPatchNotices.installRuntime(id, { runtime: (version) => featureNative.php!.installVcRuntime!(version), pass: phpPatchPass })');
    });
});
