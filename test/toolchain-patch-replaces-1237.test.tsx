// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crowdedLines, patchLine, patchWords, type PatchOutcome } from '../src/core/patch-line.js';
import { validateSiteForm } from '../src/core/forms.js';
import { pickPinned } from '../src/core/php-versions.js';
import { langManagedOn, type DefaultLang } from '../src/core/toolchain-defaults.js';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { withSharedToolchain } from '../src/main/features-host.js';
import { PatchReplacer, addedPackages, keptProcessesUnder, patchFailuresFile, patchMarksFile, programsUnder, type MoveOutcome, type PatchMarks, type PatchReplacePorts, type PatchSite } from '../src/main/patch-replace.js';
import { phpWorkerAnswers } from '../src/main/port-probe.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import { probeToolNamed } from '../src/main/toolchain-prober.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { SiteManager } from '../src/main/site-manager.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { toolchainTrash } from '../src/main/tree-trash.js';
import { AddSiteForm } from '../src/renderer/components/AddForms.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { groupThreeFixture, type GroupThreeFixture } from './helpers/features-host-group3.js';
import { LAYOUTS, putVersion } from './helpers/toolchain-layouts.js';

/**
 * A NEW PATCH TAKES THE OLDER ONE'S PLACE (Tynn #1237; the owner, 2026-12-23: "Updating should remove the previous versions").
 * 8.4.28 to 8.4.29 leaves 8.4.29 alone, with the sites, the processes and the default on it. The older one goes last, once the
 * new one serves; if it does not serve, the older one stays in use and Genie says why. One rule for all eight languages.
 */
const NEXT: Readonly<Record<DefaultLang, { newer: string; other: string }>> = {
    php: { newer: '8.4.29', other: '8.5.13' }, node: { newer: '24.23.0', other: '22.23.2' }, python: { newer: '3.14.10', other: '3.13.1' }, go: { newer: '1.27.4', other: '1.26.9' },
    rust: { newer: '1.99.2', other: '1.98.0' }, ruby: { newer: '4.0.10', other: '3.4.9' }, java: { newer: '25.0.6+7', other: '21.0.9+1' }, dotnet: { newer: '10.0.403', other: '10.0.305' },
};

describe('a line of each language', () => {
    it.each(LAYOUTS)('$name: the newer patch is of its line, the other line is not', ({ lang, version }) => {
        const { newer, other } = NEXT[lang];
        expect(patchLine(lang, newer)).toBe(patchLine(lang, version));
        expect(patchLine(lang, other)).not.toBe(patchLine(lang, version));
        expect(crowdedLines(lang, [version, other, newer])).toEqual([{ line: patchLine(lang, version), newest: newer, older: [version] }]);
        expect(crowdedLines(lang, [version, other])).toEqual([]);
    });
    it('a pin follows its line; "=" holds one patch and nothing else', () => {
        const have = ['8.5.13', '8.4.29', '8.4.28'].map((version) => ({ version, dir: version }));
        expect(pickPinned(have, '8.4.28')?.version).toBe('8.4.29');
        expect(pickPinned(have, '=8.4.28')?.version).toBe('8.4.28');
        expect(pickPinned(have, '=8.4.27')).toBeNull();
    });
    it('the site form takes "=8.4.28", and not "=8.4"', () => {
        const form = { name: 'shop', mode: 'php' as const, devServer: null, hostPort: null, root: 'public', spa: false };
        expect(validateSiteForm({ ...form, phpVersion: '=8.4.28' }, [])).toEqual([]);
        expect(validateSiteForm({ ...form, phpVersion: '=8.4' }, []).map((p) => p.field)).toEqual(['phpVersion']);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// The replacing, over ports that write down what was done, in order.

interface World { managed: string[]; def: string | null; did: string[]; failures: Record<string, string>; marks: PatchMarks; removeRefuses?: string }
function world(over: { managed: string[]; def?: string | null; sites?: PatchSite[] | null; move?: (id: string, to: string) => MoveOutcome; inUse?: (dir: string) => string[] | null; added?: string[]; restart?: string[]; removeRefuses?: string; own?: string[]; replaced?: string[] }) {
    const w: World = { managed: [...over.managed], def: over.def ?? null, did: [], failures: {}, marks: { own: over.own ?? [], replaced: over.replaced ?? [] }, ...(over.removeRefuses ? { removeRefuses: over.removeRefuses } : {}) };
    const ports: PatchReplacePorts = {
        managed: () => w.managed.map((version) => ({ version, dir: `/t/${version}` })),
        remove: (_lang, version) => {
            w.did.push(`remove ${version}`);
            if (w.removeRefuses) return { kind: 'refused', reason: w.removeRefuses };
            w.managed = w.managed.filter((v) => v !== version);
            return { kind: 'removed', version };
        },
        defaultVersion: () => w.def,
        setDefault: (_lang, version) => { w.did.push(`default ${version}`); w.def = version; return { kind: 'set' }; },
        sites: () => (over.sites === undefined ? [] : over.sites),
        moveSite: async (id, to) => { w.did.push(`move ${id} ${to}`); return over.move?.(id, to) ?? { ok: true }; },
        restartUsers: async (dirs) => { w.did.push(`restart ${dirs.join(',')}`); return over.restart ?? []; },
        inUse: async (dir) => (over.inUse ? over.inUse(dir) : []),
        added: () => over.added ?? [],
        failures: { read: () => ({ ...w.failures }), write: (all) => { w.failures = all; } },
        marks: { read: () => w.marks, write: (all) => { w.marks = all; } },
        pause: async () => { w.did.push('pause'); },
    };
    return { w, replacer: new PatchReplacer(ports) };
}
const site = (id: string, pin: string | null, running = true): PatchSite => ({ id, host: `${id}.gen`, pin, running });

describe('after an update of a line, only the new patch is left', () => {
    it('sites first, then the default, then what else runs, then the removal: the older one goes last', async () => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28', '8.5.13'], def: '8.4.28', sites: [site('shop', '8.4'), site('blog', null), site('api', '8.5'), site('idle', '8.4', false)], restart: ['queue'] });
        const [o] = await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(w.did).toEqual(['move shop 8.4.29', 'move blog 8.4.29', 'default 8.4.29', 'restart /t/8.4.28', 'remove 8.4.28']);
        expect(o).toEqual({ lang: 'php', line: '8.4', version: '8.4.29', removed: ['8.4.28'], kept: [], moved: ['shop.gen', 'blog.gen', 'queue'] });
        expect(w.managed).toEqual(['8.4.29', '8.5.13']);
        expect(patchWords('PHP', [o!])).toBe('shop.gen, blog.gen and queue run on 8.4.29. PHP 8.4.28 was removed.');
    });

    it('several older patches left by earlier updates all go; a default on another line is not touched', async () => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28', '8.4.27', '8.5.13'], def: '8.5.13', replaced: ['php:8.4.28', 'php:8.4.27'] });
        expect((await replacer.replace('php'))[0]!.removed).toEqual(['8.4.28', '8.4.27']);
        expect(w.def).toBe('8.5.13');
    });

    it('a check in the background restarts nothing the person runs: what is in use stays, and says so', async () => {
        const { w, replacer } = world({ managed: ['24.23.0', '24.22.1'], def: '24.22.1', inUse: () => ['node'], replaced: ['node:24.22.1'] });
        const [o] = await replacer.replace('node');
        expect(o!.kept).toEqual([{ version: '24.22.1', why: 'node still runs from it' }]);
        expect(w.did).toEqual(['default 24.23.0']);
        expect(replacer.why('node', '24.22.1')).toBe('node still runs from it');
        expect(patchWords('Node', [o!])).toBe('Node 24.22.1 is still here: node still runs from it.');
    });

    it('a program that is ending gets the time to end; then the folder goes', async () => {
        let looks = 0;
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'], inUse: () => (++looks < 3 ? ['php-cgi'] : []) });
        expect((await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' }))[0]!.removed).toEqual(['8.4.28']);
        expect(w.did.filter((d) => d === 'pause')).toHaveLength(2);
    });

    it('a site held to exactly the older patch keeps it, by name, and is not moved', async () => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'], def: '8.4.28', sites: [site('shop', '=8.4.28'), site('blog', '8.4.28')] });
        const [o] = await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(o!.kept).toEqual([{ version: '8.4.28', why: 'shop.gen is set to exactly this version' }]);
        expect(w.did).toEqual(['move blog 8.4.29', 'default 8.4.29', 'restart ']);
    });

    it('packages the person put in it keep it, and keep it the default', async () => {
        const { w, replacer } = world({ managed: ['3.14.10', '3.14.9'], def: '3.14.9', added: ['black', 'httpx', 'ruff', 'uv', 'yt-dlp'] });
        const [o] = await replacer.replace('python', { installed: '3.14.10', replaces: '3.14.9' });
        expect(o!.kept[0]).toEqual({ version: '3.14.9', why: 'black, httpx, ruff and 2 more are installed in it, and not in 3.14.10 beside it', use: '3.14.10' });
        expect(w.def).toBe('3.14.9');
        expect(w.managed).toContain('3.14.9');
        // The card's Update moves the default before this; it goes back.
        w.def = '3.14.10';
        await replacer.replace('python', { installed: '3.14.10', replaces: '3.14.9' });
        expect(w.def).toBe('3.14.9');
    });

    const keeps: Array<[string, Partial<Parameters<typeof world>[0]>, PatchOutcome['kept']]> = [
        ['the sites are not known yet', { sites: null }, []],
        ['a look that failed', { inUse: () => null }, [{ version: '8.4.28', why: 'Genie could not see whether something still runs from it' }]],
        ['a site that is busy', { sites: [site('shop', '8.4')], move: () => ({ ok: false, fault: 'site', reason: 'it is busy with a request' }) }, [{ version: '8.4.28', why: 'shop.gen: it is busy with a request' }]],
    ];
    it.each(keeps)('%s: nothing is removed', async (_what, over, kept) => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'], ...over });
        const [o] = await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(o!.kept).toEqual(kept);
        expect(w.managed).toEqual(['8.4.29', '8.4.28']);
        expect(o!.failed).toBeUndefined();
    });

    it('a removal the system refuses is said, not hidden', async () => {
        const { replacer } = world({ managed: ['8.4.29', '8.4.28'], removeRefuses: 'something still uses its files', replaced: ['php:8.4.28'] });
        expect((await replacer.replace('php'))[0]!.kept).toEqual([{ version: '8.4.28', why: 'something still uses its files' }]);
    });
});

const OWN = 'you installed it yourself, so Genie leaves it to you';
const UNKNOWN = 'Genie cannot tell whether you installed it yourself, so it leaves it to you';
const VENV = 'projects may have their own environment made from it, so Genie leaves it to you';

describe('Genie removes only what an update replaced', () => {
    it('an idle older Python with no added packages stays: a project\'s environment points at its folder; the default moves', async () => {
        const { w, replacer } = world({ managed: ['3.14.10', '3.14.9'], def: '3.14.9' });
        const [o] = await replacer.replace('python', { installed: '3.14.10', replaces: '3.14.9' });
        expect(o!.kept).toEqual([{ version: '3.14.9', why: VENV }]);
        expect(patchWords('Python', [o!])).toBe(`Python 3.14.9 is still here: ${VENV}.`);
        expect(w.did).toEqual(['default 3.14.10']);
        // Nor does a check, whatever an older Genie wrote down.
        w.marks = { own: [], replaced: ['python:3.14.9'] };
        expect((await replacer.replace('python'))[0]!.removed).toEqual([]);
        expect(w.managed).toEqual(['3.14.10', '3.14.9']);
        expect(replacer.why('python', '3.14.9')?.why).toBe(VENV);
    });

    const leaves: Array<[string, string[], string]> = [['the person installed', ['php:8.4.28'], OWN], ['whose origin is not known', [], UNKNOWN]];
    it.each(leaves)('a check does nothing to a version %s, its sites or the default; its row says why, the page does not', async (_what, own, why) => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'], def: '8.4.28', own, sites: [site('shop', '8.4'), site('blog', null)], inUse: () => ['php-cgi'] });
        const outcomes = await replacer.replace('php');
        expect(w.did).toEqual([]);
        expect(w.managed).toEqual(['8.4.29', '8.4.28']);
        expect(replacer.why('php', '8.4.28')?.why).toBe(why);
        expect(patchWords('PHP', outcomes)).toBe('');
    });

    it('an update takes the version it was clicked on, and no other of the line', async () => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28', '8.4.27'], def: '8.4.27', own: ['php:8.4.28', 'php:8.4.27'], sites: [site('blog', null)] });
        const [o] = await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(o!.removed).toEqual(['8.4.28']);
        expect(w.def).toBe('8.4.27');
        expect(w.did).not.toContain('move blog 8.4.29');
        expect(replacer.why('php', '8.4.27')?.why).toBe(OWN);
    });

    it('one that was in use at the update goes at a later check', async () => {
        let users = ['node'];
        const { w, replacer } = world({ managed: ['24.23.0', '24.22.1'], own: ['node:24.22.1'], inUse: () => users });
        await replacer.replace('node', { installed: '24.23.0', replaces: '24.22.1' });
        expect(w.marks).toEqual({ own: [], replaced: ['node:24.22.1'] });
        users = [];
        expect((await replacer.replace('node'))[0]!.removed).toEqual(['24.22.1']);
        expect(w.marks).toEqual({ own: [], replaced: [] });
    });

    it('one the person chooses again is theirs again; one an update left with "Update only" is not', async () => {
        const { w, replacer } = world({ managed: ['24.23.0', '24.22.1'], replaced: ['node:24.22.1'] });
        await replacer.chose('node', '24.22.1');
        expect((await replacer.replace('node'))[0]!.removed).toEqual([]);
        await replacer.left('node', '24.22.1');
        expect((await replacer.replace('node'))[0]!.removed).toEqual(['24.22.1']);
        expect(w.managed).toEqual(['24.23.0']);
    });

    it('a mark does not outlive what it was about: the one put back after a failed patch is nobody\'s leftover', async () => {
        const { w, replacer } = world({ managed: ['8.4.30', '8.4.29'], replaced: ['php:8.4.29'], inUse: () => ['php-cgi'], sites: [site('shop', '8.4')], move: (_id, to) => (to === '8.4.30' ? { ok: false, fault: 'version', reason: 'no' } : { ok: true }) });
        expect((await replacer.replace('php'))[0]!.failed?.version).toBe('8.4.30');
        expect(w.managed).toEqual(['8.4.29']);
        w.managed = ['8.4.31', '8.4.29'];
        await replacer.chose('php', '8.4.31');
        expect((await replacer.replace('php'))[0]!.removed).toEqual([]);
    });

    it('is written down, and a file that cannot be read says nothing', () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1237-'));
        try {
            const path = join(dir, 'deep', 'patch-marks.json');
            expect(patchMarksFile(path).read()).toEqual({ own: [], replaced: [] });
            patchMarksFile(path).write({ own: ['go:1.27.3'], replaced: ['php:8.4.28'] });
            expect(patchMarksFile(path).read()).toEqual({ own: ['go:1.27.3'], replaced: ['php:8.4.28'] });
            writeFileSync(path, '{"replaced":"php:8.4.28","own":[3]}');
            expect(patchMarksFile(path).read()).toEqual({ own: [], replaced: [] });
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe('a new patch that does not serve', () => {
    it('the sites already moved go back, the default too, the NEW one goes, and Genie says why', async () => {
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'], def: '8.4.29', sites: [site('blog', '8.4'), site('shop', '8.4')], move: (id, to) => (id === 'shop' && to === '8.4.29' ? { ok: false, fault: 'version', reason: 'its PHP 8.4.29 did not answer' } : { ok: true }) });
        const [o] = await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(w.did).toEqual(['move blog 8.4.29', 'move shop 8.4.29', 'move blog 8.4.28', 'default 8.4.28', 'remove 8.4.29']);
        expect(o).toMatchObject({ version: '8.4.28', removed: [], failed: { version: '8.4.29', reason: 'shop.gen did not work on it (its PHP 8.4.29 did not answer)' } });
        expect(patchWords('PHP', [o!])).toBe('PHP 8.4.29 was taken away again: shop.gen did not work on it (its PHP 8.4.29 did not answer). PHP 8.4.28 stays in use.');
        expect(replacer.failure('php', '8.4.29')).toContain('did not answer');
    });

    it('is remembered on disk, and forgotten once it serves', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1237-'));
        try {
            const file = patchFailuresFile(join(dir, 'deep', 'patch-failures.json'));
            expect(file.read()).toEqual({});
            file.write({ 'php:8.4.29': 'no' });
            expect(patchFailuresFile(join(dir, 'deep', 'patch-failures.json')).read()).toEqual({ 'php:8.4.29': 'no' });
            writeFileSync(join(dir, 'deep', 'patch-failures.json'), '{');
            expect(file.read()).toEqual({});
        } finally { rmSync(dir, { recursive: true, force: true }); }
        const { w, replacer } = world({ managed: ['8.4.29', '8.4.28'] });
        w.failures = { 'php:8.4.29': 'no' };
        await replacer.replace('php', { installed: '8.4.29', replaces: '8.4.28' });
        expect(w.failures).toEqual({});
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// What runs from a folder.

describe('what runs from a version', () => {
    const p = (pid: number, executable: string, parentPid: number | null = null) => ({ pid, executable, parentPid });
    it('its own programs, not those of the version whose name starts the same', () => {
        const all = [p(1, '/t/php/8.4.2/bin/php-cgi'), p(2, '/t/php/8.4.28/bin/php-cgi'), p(3, '/t/php/8.4.28/bin/php (deleted)')];
        expect(programsUnder('/t/php/8.4.2', all, 'linux')).toEqual(['php-cgi']);
        expect(programsUnder('/t/php/8.4.28', all, 'linux')).toEqual(['php-cgi', 'php']);
        expect(programsUnder('/t/php/8.4.27', all, 'linux')).toEqual([]);
    });
    it('on Windows in any case and either slash; an empty listing is a look that failed', () => {
        expect(programsUnder('C:/T/php/8.4.28', [p(1, String.raw`c:\t\PHP\8.4.28\php-cgi.exe`)], 'win32')).toEqual(['php-cgi']);
        expect(programsUnder('/t', [], 'linux')).toBeNull();
    });
    it('the process Genie keeps is found through its children, once', () => {
        const all = [p(10, '/bin/sh'), p(11, '/t/node/24.22.1/bin/node', 10), p(12, '/t/node/24.22.1/bin/node', 11), p(20, '/t/node/24.23.0/bin/node')];
        expect(keptProcessesUnder(['/t/node/24.22.1'], all, [{ id: 'queue', pid: 10 }, { id: 'web', pid: 20 }, { id: 'off', pid: null }], 'linux')).toEqual(['queue']);
    });
    it('packages: only those the newer one does not have', () => {
        const dir = mkdtempSync(join(tmpdir(), 'genie-1237-'));
        try {
            const put = (...parts: string[]) => mkdirSync(join(dir, ...parts), { recursive: true });
            for (const name of ['npm', 'corepack', 'typescript', '@scope/tool']) put('old', 'lib', 'node_modules', name);
            for (const name of ['npm', 'corepack']) put('new', 'lib', 'node_modules', name);
            expect(addedPackages('node', join(dir, 'old'), join(dir, 'new'))).toEqual(['@scope/tool', 'typescript']);
            put('py-old', 'Lib', 'site-packages', 'pip-26.1.dist-info'); put('py-old', 'Lib', 'site-packages', 'Black-26.2.dist-info'); put('py-new', 'Lib', 'site-packages', 'pip-26.3.dist-info');
            expect(addedPackages('python', join(dir, 'py-old'), join(dir, 'py-new'))).toEqual(['black']);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// Every language's real installer folders, default link and removal.

describe('on the disk, for every language', () => {
    let home: string; let env: NodeJS.ProcessEnv;
    beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1237-')); env = { ...process.env }; });
    afterEach(async () => {
        await toolchainTrash.idle();
        // Making a default writes PATH, DOTNET_ROOT and JAVA_HOME into this process.
        for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
        Object.assign(process.env, env);
        rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const native = (sites: readonly PatchSite[] | null) => nativeFeatureToolchain({ home, providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }), busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }), download: async () => { throw new Error('nothing is fetched here'); },
        ...(sites === null ? {} : { patches: { sites: () => sites, moveSite: async () => ({ ok: true as const }), inUse: async () => [] } }) });

    it.each(LAYOUTS)('$name: an update takes the older patch off the disk, the default is on the new one, the other line stays', async (layout) => {
        const dir = join(home, 'genie2-toolchain'); const { newer, other } = NEXT[layout.lang];
        const old = putVersion(layout, dir); const fresh = putVersion({ ...layout, version: newer }, dir); const beside = putVersion({ ...layout, version: other }, dir);
        const tc = native([]);
        const hasDefault = langManagedOn(layout.lang, process.platform === 'win32' ? 'win32' : 'linux');
        if (hasDefault) expect(tc.defaults!.set(layout.lang, layout.version).kind).toBe('set');
        // Python stays: a project's own environment is made from its folder.
        const stays = layout.lang === 'python';
        // A check alone takes nothing: nobody said an update left it.
        await tc.older!.tidy();
        expect([existsSync(old), existsSync(fresh), existsSync(beside)]).toEqual([true, true, true]);
        const outcomes = await tc.older!.replace(layout.lang, newer, layout.version);
        expect(outcomes.map((o) => ({ removed: o.removed, kept: o.kept.map((k) => k.version) }))).toEqual([stays ? { removed: [], kept: [layout.version] } : { removed: [layout.version], kept: [] }]);
        expect([existsSync(old), existsSync(fresh), existsSync(beside)]).toEqual([stays, true, true]);
        if (hasDefault) expect(tc.defaults!.list()[layout.lang]).toBe(newer);
    });

    it('at host start, before the sites are known, no PHP is removed', async () => {
        const php = LAYOUTS.find((l) => l.lang === 'php')!; const dir = join(home, 'genie2-toolchain');
        const old = putVersion(php, dir); putVersion({ ...php, version: '8.4.29' }, dir);
        writeFileSync(join(dir, 'patch-marks.json'), JSON.stringify({ own: [], replaced: ['php:8.4.27'] }));
        await native(null).older!.tidy();
        expect(existsSync(old)).toBe(true);
    });

    it('the row gets the reason', async () => {
        const php = LAYOUTS.find((l) => l.lang === 'php')!; const dir = join(home, 'genie2-toolchain');
        putVersion(php, dir); putVersion({ ...php, version: '8.4.29' }, dir);
        const tc = native([site('shop', '=8.4.27')]);
        await tc.older!.tidy();
        expect(tc.older!.kept()).toEqual({ 'php:8.4.27': { why: 'shop.gen is set to exactly this version' } });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// A site's workers, one at a time.

describe('a running site moves to the new patch while it serves', () => {
    function hosted(answers: (command: string) => boolean = () => true) {
        const live = new Map<string, string>(); const opened: string[] = []; const fewest: number[] = []; let n = 0; let clock = 0;
        const port: PtyPort = {
            open: (o) => { const id = `t${++n}`; live.set(id, o.command ?? ''); opened.push(o.command ?? ''); return { id, pid: n, shell: '', scrollback: '' }; },
            write: () => true, resize: () => true, kill: (id) => { live.delete(id); fewest.push([...live.values()].filter((c) => c.includes('php-cgi')).length); return true; },
            scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
        };
        const supervisor = new ProcessSupervisor(port, { now: () => clock, schedule: () => () => {} });
        let next = 4100;
        const sites = new SiteManager({
            supervisor, allocatePort: () => ++next, caddyBin: '/caddy', configDir: '/data/sites', writeConfig: () => {}, phpWorkers: 4,
            resolvePhpCgi: (pin) => ({ ok: true, command: `/t/${(pin ?? '').replace('=', '')}/php-cgi` }),
            phpWorkerAnswers: async (at) => { const c = [...live.values()].find((v) => v.endsWith(`:${at}`)); return c !== undefined && answers(c); },
            sleep: async (ms) => { clock += ms; }, now: () => clock,
        });
        const made = sites.create({ name: 'shop', workspaceId: 'w', repoPath: '/r', serve: { mode: 'php', root: 'public', version: '8.4.28' } });
        const workers = () => [...live.values()].filter((c) => c.includes('php-cgi')).sort((a, b) => a.slice(-4).localeCompare(b.slice(-4)));
        opened.length = 0;
        return { sites, id: made.id, port: made.port, workers, opened, fewest };
    }
    const on = (version: string) => [4102, 4103, 4104, 4105].map((at) => `/t/${version}/php-cgi -b 127.0.0.1:${at}`);

    it('each worker on its own port, three of four always there, and the front of the site is not restarted', async () => {
        const h = hosted();
        expect(h.workers()).toEqual(on('8.4.28'));
        expect(await h.sites.movePhp(h.id, '8.4.29', '8.4.28')).toEqual({ ok: true });
        expect(h.workers()).toEqual(on('8.4.29'));
        expect(h.fewest).toEqual([3, 3, 3, 3]);
        expect(h.opened).toHaveLength(4);
        expect(h.sites.get(h.id)).toMatchObject({ port: h.port, state: 'running' });
    });

    it('the new one does not answer: all four are the old one again, and the version is at fault', async () => {
        const h = hosted((command) => !command.includes('8.4.29'));
        expect(await h.sites.movePhp(h.id, '8.4.29', '8.4.28')).toEqual({ ok: false, fault: 'version', reason: 'its PHP 8.4.29 did not answer' });
        expect(h.workers()).toEqual(on('8.4.28'));
        expect(Math.min(...h.fewest)).toBe(3);
    });

    it('a worker busy with a request is left alone: the site is not moved, and it is not the version\'s fault', async () => {
        const h = hosted(() => false);
        expect(await h.sites.movePhp(h.id, '8.4.29', '8.4.28')).toEqual({ ok: false, fault: 'site', reason: 'it is busy with a request' });
        expect(h.opened).toEqual([]);
    });

    it('a stopped site has nothing to move', async () => {
        const h = hosted(); h.sites.stop(h.id);
        expect(await h.sites.movePhp(h.id, '8.4.29', '8.4.28')).toEqual({ ok: true });
        expect(h.opened).toEqual([]);
    });
});

describe('whether a php-cgi answers', () => {
    let server: Server;
    afterEach(() => new Promise<void>((r) => { server.close(() => r()); }));
    const listen = (reply: (asked: Buffer) => Uint8Array | null) => new Promise<number>((r) => {
        server = createServer((socket) => { socket.on('error', () => {}); socket.once('data', (asked) => { const back = reply(typeof asked === 'string' ? Buffer.from(asked) : asked); if (back) socket.write(back); else socket.end(); }); });
        server.listen(0, '127.0.0.1', () => { const at = server.address(); r(typeof at === 'object' && at ? at.port : 0); });
    });
    it('asks the server itself, in whole FastCGI records, and takes its answer', async () => {
        let asked: Buffer = Buffer.alloc(0);
        const at = await listen((b) => { asked = b; return Uint8Array.from([1, 10, 0, 0, 0, 0, 0, 0]); });
        expect(await phpWorkerAnswers(at)).toBe(true);
        expect([asked[0], asked[1]]).toEqual([1, 9]);
        expect(asked.length).toBe(8 + asked.readUInt16BE(4) + asked[6]!);
        expect(asked.length % 8).toBe(0);
    });
    it('something else on the port is not a php-cgi', async () => {
        expect(await phpWorkerAnswers(await listen(() => Uint8Array.from(Buffer.from('HTTP/1.1 400 Bad Request\r\n\r\n'))))).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// The person's actions, through the host, and what every window shows after.

describe('the action takes the older one away and says so', () => {
    let f: GroupThreeFixture; let have: string[]; let asked: string[]; let ran: string | null; let outcome: PatchOutcome;
    const view = () => ({ managed: have.map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] });
    beforeEach(async () => {
        f = await groupThreeFixture(); have = ['24.22.1']; asked = []; ran = '24.22.1';
        outcome = { lang: 'node', line: '24', version: '24.23.0', removed: ['24.22.1'], kept: [], moved: ['queue'] };
        const settle = () => { have = have.filter((v) => !outcome.removed.includes(v) && v !== outcome.failed?.version); return [outcome]; };
        Object.assign(f.toolchain, {
            probeTool: async (name: string) => (await probeToolNamed(name, f.run, async () => null, 'linux'))!,
            node: { list: async () => view(), install: async (version: string) => { have = [version, ...have]; return { kind: 'installed', version, dir: `/t/${version}` }; }, remove: () => ({ kind: 'refused', reason: 'not here' }) },
            update: async () => { have = ['24.23.0', ...have]; return { kind: 'repaired', from: '24.22.1', to: '24.23.0' }; },
            older: { replace: async (lang: DefaultLang, version: string, replaces: string) => { asked.push(`${lang} ${version} for ${replaces}`); return settle(); }, chose: async (lang: DefaultLang, version: string) => { asked.push(`own ${lang} ${version}`); }, left: async (lang: DefaultLang, version: string) => { asked.push(`left ${lang} ${version}`); }, runs: () => ran, tidy: async () => { asked.push('tidy'); return settle(); }, kept: () => Object.fromEntries(outcome.kept.filter((k) => have.includes(k.version)).map((k) => [`node:${k.version}`, { why: k.why }])) },
            defaults: { list: () => ({ node: null, go: null, php: null, python: null, dotnet: null, rust: null, ruby: null, java: null }), set: (lang: DefaultLang, version: string | null) => (version === null ? { kind: 'cleared', lang } : { kind: 'set', lang, version }) },
        });
        // A scan first, as the Toolchain does on its first look.
        await run({ kind: 'toolchain.check', force: true });
    });
    afterEach(async () => { await f?.close(); });
    const run = async (action?: FeatureAction): Promise<NonNullable<FeatureData['toolchain']>> => {
        const result = action ? await f.outcome('features.act', [action]) : await f.outcome('features.snapshot');
        if (!result.ok) throw new Error(result.reason);
        return (result.value as FeatureData).toolchain!;
    };
    const install: FeatureAction = { kind: 'toolchain.installNode', version: '24.23.0', consent: true, replaces: '24.22.1' };

    it('a version the person installs beside the others, or makes the default, is theirs: nothing is replaced', async () => {
        const tc = await run({ kind: 'toolchain.installNode', version: '24.23.0', consent: true });
        expect(asked).toEqual(['own node 24.23.0']);
        expect(tc.node!.managed.map((m) => m.version)).toEqual(['24.23.0', '24.22.1']);
        await run({ kind: 'toolchain.setDefault', lang: 'node', version: '24.22.1' });
        await run({ kind: 'toolchain.setDefault', lang: 'node', version: null });
        expect(asked).toEqual(['own node 24.23.0', 'own node 24.22.1']);
    });

    it('an update to a newer patch: the list has the new one alone, in this window and the next', async () => {
        const tc = await run(install);
        expect(asked).toEqual(['node 24.23.0 for 24.22.1']);
        expect(tc.node!.managed.map((m) => m.version)).toEqual(['24.23.0']);
        expect(tc.result).toContain('queue runs on 24.23.0. Node 24.22.1 was removed.');
        expect((await run()).node!.managed.map((m) => m.version)).toEqual(['24.23.0']);
    });

    it('the card\'s Update replaces Genie\'s own version that ran; "Update only" leaves it for later; the system\'s copy is not Genie\'s', async () => {
        const tc = await run({ kind: 'toolchain.update', tool: 'node', confirmed: true });
        expect(asked).toEqual(['node 24.23.0 for 24.22.1']);
        expect(tc.result).toContain('Node 24.22.1 was removed.');
        await run({ kind: 'toolchain.update', tool: 'node', confirmed: true, restart: false });
        ran = null;
        await run({ kind: 'toolchain.update', tool: 'node', confirmed: true });
        expect(asked).toEqual(['node 24.23.0 for 24.22.1', 'left node 24.22.1']);
    });

    it('the card\'s Update of a version that holds packages does not say it is on the new one', async () => {
        outcome = { ...outcome, removed: [], moved: [], kept: [{ version: '24.22.1', why: 'typescript is installed in it, and not in 24.23.0 beside it', use: '24.23.0' }] };
        const tc = await run({ kind: 'toolchain.update', tool: 'node', confirmed: true });
        expect(tc.result).toBe('Node 24.23.0 is installed. Node 24.22.1 is still here: typescript is installed in it, and not in 24.23.0 beside it.');
        expect(tc.updated).toBeUndefined();
    });

    it('it did not serve: said on the row of that version, and nothing says it is installed', async () => {
        outcome = { ...outcome, version: '24.22.1', removed: [], moved: [], failed: { version: '24.23.0', reason: 'it did not start' } };
        const tc = await run(install);
        expect(tc.refusals).toEqual([{ tool: 'node', version: '24.23.0', reason: 'Node 24.23.0 was taken away again: it did not start. Node 24.22.1 stays in use.', replaces: '24.22.1' }]);
        expect(tc.result ?? null).toBeNull();
        expect(tc.node!.managed.map((m) => m.version)).toEqual(['24.22.1']);
    });

    it('"Check for updates" takes away what earlier updates left, and says it', async () => {
        have = ['24.23.0', '24.22.1'];
        const tc = await run({ kind: 'toolchain.checkUpdates' });
        expect(asked).toEqual(['tidy']);
        expect(tc.node!.managed.map((m) => m.version)).toEqual(['24.23.0']);
        expect(tc.result).toContain('Node 24.22.1 was removed.');
    });

    it('a background pass reaches a window that did nothing', async () => {
        outcome = { ...outcome, removed: [], kept: [{ version: '24.22.1', why: 'node still runs from it' }] };
        await f.service.refreshToolchain(['node']);
        expect((await run()).kept).toEqual({ 'node:24.22.1': { why: 'node still runs from it' } });
        have = ['24.23.0'];
        await f.service.refreshToolchain(['node']);
        const tc = await run();
        expect(tc.node!.managed.map((m) => m.version)).toEqual(['24.23.0']);
        expect(tc.kept).toBeUndefined();
    });

    it('the host\'s newest lists stand in for a window\'s older ones, and for no other', () => {
        const mine = { toolchainNode: view(), toolchainGo: view() }; const fresh = view();
        const seen = withSharedToolchain(mine, { toolchainNode: fresh });
        expect(seen.toolchainNode).toBe(fresh);
        expect(seen.toolchainGo).toBe(mine.toolchainGo);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// What the person sees and clicks.

describe('the row and the form', () => {
    let root: Root; let box: HTMLElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

    it('the button says it updates, and sends the install of that patch', async () => {
        const sent: FeatureAction[] = [];
        const php = { managed: [{ version: '8.4.28', dir: '/t/8.4.28', usedBy: [] }], system: null, available: [{ version: '8.4.29', installed: false }] };
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: 1, php } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="php" />); });
        const button = box.querySelector<HTMLButtonElement>('[data-patch-update="php:8.4.28"]')!;
        expect(button.textContent).toBe('Update to 8.4.29');
        expect(button.title).toBe('PHP 8.4.29 takes the place of 8.4.28');
        await act(async () => { button.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.installPhp', version: '8.4.29', consent: true, replaces: '8.4.28' }]);
    });

    it('an older patch that stays says why, on its own row only', async () => {
        const php = { managed: ['8.4.29', '8.4.28'].map((version) => ({ version, dir: `/t/${version}`, usedBy: [] })), system: null, available: [] };
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: 1, php, kept: { 'php:8.4.28': { why: 'shop.gen is set to exactly this version' } } } }} onAction={() => {}} onNavigate={() => {}} selected="php" />); });
        expect(box.querySelector('[data-patch-kept="php:8.4.28"]')!.textContent).toBe('Still here: shop.gen is set to exactly this version.');
        expect(box.querySelectorAll('[data-patch-kept]')).toHaveLength(1);
    });

    it('a retry after a refusal still replaces the version the update was clicked on; a plain install replaces none', async () => {
        const sent: FeatureAction[] = [];
        const php = { managed: [{ version: '8.4.28', dir: '/t/8.4.28', usedBy: [] }], system: null, available: [{ version: '8.4.29', installed: false }] };
        const refusal = { tool: 'php', version: '8.4.29', reason: "PHP 8.4.29 needs a newer Microsoft Visual C++ runtime (14.44 or newer; this machine has 14.29); nothing was installed" };
        const show = (replaces?: string) => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: 1, php, refusals: [{ ...refusal, ...(replaces ? { replaces } : {}) }] } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="php" />); });
        const press = (selector: string) => act(async () => { box.querySelector<HTMLButtonElement>(selector)!.click(); });
        await show('8.4.28'); await press('[data-refusal-vcruntime]');
        await show(); await press('[data-refusal-vcruntime]'); await press('[data-php-install="8.4.29"]');
        expect(sent).toEqual([
            { kind: 'toolchain.installVcRuntime', version: '8.4.29', replaces: '8.4.28' },
            { kind: 'toolchain.installVcRuntime', version: '8.4.29' },
            { kind: 'toolchain.installPhp', version: '8.4.29', consent: true },
        ]);
    });

    it('packages keep the older one the default: one button moves to the new patch, and is gone once it did', async () => {
        const sent: FeatureAction[] = [];
        const python = { managed: ['3.14.10', '3.14.9'].map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] };
        const kept = { 'python:3.14.9': { why: 'black is installed in it, and not in 3.14.10 beside it', use: '3.14.10' } };
        const show = (now: string) => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: 1, python, kept, defaults: { node: null, go: null, php: null, python: now, dotnet: null, rust: null, ruby: null, java: null } } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="python" />); });
        await show('3.14.9');
        const button = box.querySelector<HTMLButtonElement>('[data-patch-use="python:3.14.10"]')!;
        expect(button.textContent).toBe('Use 3.14.10');
        await act(async () => { button.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.setDefault', lang: 'python', version: '3.14.10' }]);
        await show('3.14.10');
        expect(box.querySelector('[data-patch-kept="python:3.14.9"]')).not.toBeNull();
        expect(box.querySelector('[data-patch-use]')).toBeNull();
    });

    it('the site form offers one patch for good, opens on it, and says what an older pin runs', async () => {
        const form = (phpVersion: string) => act(async () => { root.render(<AddSiteForm key={phpVersion} defaults={{ name: 'shop', mode: 'php', devServer: null, hostPort: null, root: 'public', spa: false, hint: '', phpVersion }} existingHosts={[]} problems={[]} phpVersions={['8.4.29', '8.4.28']} onSubmit={() => {}} onCancel={() => {}} />); });
        const chosen = () => { const s = box.querySelector<HTMLSelectElement>('[data-php-version-select]')!; return [s.value, s.selectedOptions[0]!.textContent]; };
        await form('=8.4.28');
        expect(chosen()).toEqual(['=8.4.28', 'PHP 8.4.28 — exactly this patch, never updated']);
        await form('8.4.26');
        expect(chosen()).toEqual(['8.4.26', 'PHP 8.4.26 — runs 8.4.29']);
        await form('=8.4.20');
        expect(chosen()).toEqual(['=8.4.20', 'PHP exactly 8.4.20 — not installed']);
        expect(box.querySelector('[data-php-version-help]')!.textContent).toBe('A version moves to the newer patches of its line when Genie updates it. “Exactly this patch” stays on that one, gets no security fixes, and Genie keeps it for this site.');
    });
});

describe('the host is wired to it', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'main', 'genie-host.ts'), 'utf8');
    it('moves sites through the site manager, looks at the machine\'s processes, and tidies every language on its own pass', () => {
        expect(source).toMatch(/moveSite: \(id: string, to: string, back: string\) => hostingStack[.]sites[.]movePhp\(id, to, back\)/);
        expect(source).toMatch(/inUse: async \(dir: string\) => programsUnder\(dir, await listProcessesAsync\(\)\)/);
        expect(source).toMatch(/refreshToolchain\(langsOf\(await featureNative[.]older[?][.]tidy\(\) [?][?] \[\]\)\)/);
        expect(readFileSync(join(process.cwd(), 'src', 'main', 'hosting-compose.ts'), 'utf8')).toContain('phpWorkerAnswers');
    });
});
