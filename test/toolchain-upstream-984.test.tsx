// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEED_LANGS, availableFrom, listWords, mainOffer, offeredVersions, parseStoredLists, setLanguageList, type FeedLang } from '../src/core/language-releases.js';
import { newestFirst } from '../src/core/patch-line.js';
import { bakedPhpCatalog, currentPhpCatalog, setPhpCatalog } from '../src/core/php-releases.js';
import { installableVersions, updateChoices } from '../src/core/toolchain-update.js';
import type { FeatureState } from '../src/main/feature-ipc.js';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { applyToolchainCoreFeatureAction, rescanToolchain } from '../src/main/feature-toolchain.js';
import { LanguageReleaseFeed, type LanguageFeedPorts } from '../src/main/language-release-feed.js';
import { withPacmanLatest } from '../src/main/pacman.js';
import { listPlaywrightBrowsers } from '../src/main/playwright-browsers.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type ToolchainSection } from '../src/renderer/features.js';
import { toolchainCards } from '../src/renderer/toolchain-view.js';
import { VENDOR_LISTS, vendorWeb } from './helpers/vendor-lists.js';

/**
 * Tynn #984: which versions of a language there are is its vendor's to say. No version below is in this repository's code: each
 * came out after the tables that used to be here were last edited.
 */
let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-984-')); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const toolchain = (web: ReturnType<typeof vendorWeb>) => nativeFeatureToolchain({
    home, download: web.download, busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }),
    providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }),
});
const windows = process.platform === 'win32';

describe.skipIf(process.arch !== 'x64' || process.platform === 'darwin')('a version that came out after this Genie is offered (Tynn #984)', () => {
    it.each([
        ['node', ['26.15.1', '24.24.0']],
        ['python', windows ? ['3.15.3', '3.14.11'] : ['3.15.3', '3.14.11', '3.13.18']],
        ['go', ['1.27.5', '1.26.12']],
        ['ruby', ['4.1.0', '4.0.10', '3.4.13']],
        ['java', windows ? ['25.0.5.1+2'] : ['25.0.5.1+2', '21.0.13.1+2', '17.0.21.1+2']],
        ['dotnet', ['11.0.101', '10.0.405']],
        ['rust', ['1.101.0']],
    ] as const)('%s', async (lang, versions) => {
        const view = await toolchain(vendorWeb())[lang]!.list();
        expect(view.available.map((a) => a.version).slice(0, versions.length)).toEqual(versions);
    });
});

const LINUX = { platform: 'linux', arch: 'x64' } as const;
const WINDOWS = { platform: 'win32', arch: 'x64' } as const;
const DAY = 86_400_000;
const READ_AT = Date.UTC(2026, 11, 28, 6);

/** A feed over a web and a clock the test moves, with a store it can look into. */
function feedOn(machine: typeof LINUX | typeof WINDOWS, web = vendorWeb(), over: Partial<LanguageFeedPorts> & { stored?: string } = {}) {
    let now = READ_AT, text: string | null = over.stored ?? null;
    const changed: string[] = [];
    const make = () => new LanguageReleaseFeed({ ...machine, now: () => now, fetch: (_lang, url) => web.download(url), changed: (lang) => { changed.push(lang); }, store: { read: () => text, write: (t) => { text = t; } }, ...over });
    return { feed: make(), again: make, web, changed, later: (ms: number) => { now += ms; }, stored: () => text };
}
const versions = (lang: FeedLang) => offeredVersions(lang).map((o) => o.version);
const URL_OF: Readonly<Record<FeedLang, string>> = {
    node: 'https://nodejs.org/dist/index.json', python: 'https://www.python.org/api/v2/downloads/release/?version=3&is_published=true&pre_release=false', go: 'https://go.dev/dl/?mode=json',
    ruby: 'https://cache.ruby-lang.org/pub/ruby/index.txt', java: 'https://api.adoptium.net/v3/info/available_releases',
    dotnet: 'https://builds.dotnet.microsoft.com/dotnet/release-metadata/releases-index.json', rust: 'https://static.rust-lang.org/dist/channel-rust-stable.toml',
};
beforeEach(() => { for (const lang of FEED_LANGS) setLanguageList(lang, null); });

describe('what a vendor’s own answer says (Tynn #984)', () => {
    it('lines that ended in the last two years stay, last, each with its note; one that ended before is offered only where it is installed', async () => {
        await feedOn(LINUX).feed.read();
        expect(availableFrom('dotnet', new Set())).toEqual([
            { version: '11.0.101', installed: false }, { version: '10.0.405', installed: false },
            { version: '9.0.321', installed: false, note: 'Ended on 10 November 2026. Gets no more fixes.' }, { version: '8.0.428', installed: false, note: 'Ended on 10 November 2026. Gets no more fixes.' },
        ]);
        expect(versions('node')).toEqual(['26.15.1', '24.24.0', '22.24.0', '20.20.2', '18.20.8']);
        const seven = availableFrom('dotnet', new Set(['7.0.100'])).at(-1)!;
        expect(seven.version).toMatch(/^7[.]0[.]/);
        expect(seven.note).toMatch(/^Ended on .* May 2024[.] Gets no more fixes[.]$/);
    });

    it('a line whose newest has no build for Windows is offered at the last that has, and says so', async () => {
        await feedOn(WINDOWS).feed.read(['python']);
        const python = availableFrom('python', new Set());
        expect(python.map((o) => o.version).slice(0, 4)).toEqual(['3.15.3', '3.14.11', '3.13.17', '3.12.10']);
        expect(python[2]!.note).toBe('python.org makes no Windows build of 3.13.18. This is 3.13.17.');
        expect(python[0]!.note).toBeUndefined();
    });

    it('on Linux each Python keeps python.org’s number of it, which its checksum is asked by', async () => {
        await feedOn(LINUX).feed.read(['python']);
        for (const o of offeredVersions('python')) expect(o.release, o.version).toBeGreaterThan(1000);
    });

    it('the main button: the newest line that is still fixed, not one that came out the other day (.0), never one with a note', async () => {
        await feedOn(LINUX).feed.read();
        const main = (lang: FeedLang) => mainOffer(lang, availableFrom(lang, new Set()))!.version;
        expect(Object.fromEntries(FEED_LANGS.map((lang) => [lang, main(lang)]))).toEqual({ node: '26.15.1', python: '3.15.3', go: '1.27.5', ruby: '4.0.10', java: '25.0.5.1+2', dotnet: '11.0.101', rust: '1.101.0' });
        expect(mainOffer('dotnet', [{ version: '11.0.101', note: 'Ended.' }, { version: '10.0.405' }])!.version).toBe('10.0.405');
    });

    it('an update never moves to a line with a note; the patch of an installed line that ended is still one', async () => {
        await feedOn(WINDOWS).feed.read(['node', 'python']);
        expect(installableVersions('python', true)).not.toContain('3.13.17');
        expect(updateChoices('node', '20.10.0', installableVersions('node'), installableVersions('node', true))).toEqual({ patch: '20.20.2', upgrade: '26.15.1' });
        expect(updateChoices('node', '18.20.8', installableVersions('node'), installableVersions('node', true)).patch).toBeNull();
    });

    it('a file at another address than the one Genie builds is no version (Java, whose answer names it)', async () => {
        const url = Object.keys(VENDOR_LISTS).find((u) => u.includes('/latest/25/') && u.includes('os=linux'))!;
        const web = vendorWeb({ [url]: VENDOR_LISTS[url]!.replaceAll('https://github.com/adoptium/', 'https://example.org/adoptium/') });
        await feedOn(LINUX, web).feed.read(['java']);
        expect(versions('java')).toEqual(['21.0.13.1+2', '17.0.21.1+2']);
    });

    it('a respin of a Java is newer than the build it takes the place of', () => {
        expect(['25.0.5+8', '25.0.5.1+2', '25.0.5+9', '25.0.4.1+1'].sort(newestFirst)).toEqual(['25.0.5.1+2', '25.0.5+9', '25.0.5+8', '25.0.4.1+1']);
    });
});

describe('an answer that cannot be used takes nothing away (Tynn #984)', () => {
    it.each(FEED_LANGS.flatMap((lang) => ([['no answer', null, 'unread'], ['a page of words', '<html>Sorry</html>', 'odd'], ['an empty list', lang === 'java' || lang === 'dotnet' ? '{}' : '[]', 'odd']] as const).map(([what, body, why]) => [lang, what, body, why] as const)))('%s: %s', async (lang, _what, body, why) => {
        const f = feedOn(LINUX);
        await f.feed.read([lang]);
        const before = versions(lang);
        expect(before.length).toBeGreaterThan(0);
        f.later(3 * DAY);
        f.web.set(URL_OF[lang], body);
        await f.feed.read([lang]);
        expect(versions(lang)).toEqual(before);
        const state = f.feed.state(lang)!;
        expect(state).toMatchObject({ at: READ_AT, problem: { why } });
        expect(listWords(state, READ_AT + 3 * DAY)).toMatch(/This list is 3 days old[.]$/);
    });

    it('older versions than before: kept, until the same is said again hours later', async () => {
        const f = feedOn(LINUX);
        await f.feed.read(['go']);
        f.web.set(URL_OF.go, VENDOR_LISTS[URL_OF.go]!.replaceAll('1.27.5', '1.27.4'));
        f.later(DAY);
        await f.feed.read(['go']);
        expect(versions('go')).toEqual(['1.27.5', '1.26.12']);
        expect(listWords(f.feed.state('go')!, READ_AT + DAY)).toBe('go.dev names older versions than before. Genie keeps its list until that is certain. This list is 1 day old.');
        f.later(3_600_000);
        await f.feed.read(['go']);
        expect(versions('go')).toEqual(['1.27.5', '1.26.12']);
        f.later(6 * 3_600_000);
        await f.feed.read(['go']);
        expect(versions('go')).toEqual(['1.27.4', '1.26.12']);
        expect(f.feed.state('go')!.problem).toBeUndefined();
    });

    it('a stored list is read as any answer: a wrong part of it was never read', async () => {
        const f = feedOn(LINUX);
        await f.feed.read(['go', 'node']);
        const good = JSON.parse(f.stored()!) as Record<string, { at: number; offers: Array<Record<string, unknown>> }>;
        const wrong: ReadonlyArray<readonly [string, unknown]> = [['version', '1.27.5/../../x'], ['version', 'latest'], ['line', '1.26'], ['ended', 'soon'], ['ahead', 'https://example.org'], ['release', -1]];
        for (const [key, value] of wrong) {
            const bad = structuredClone(good); bad['go']!.offers[0]![key] = value;
            const read = parseStoredLists(JSON.stringify(bad));
            expect([key, read.go, read.node?.offers.length]).toEqual([key, undefined, good['node']!.offers.length]);
        }
        for (const text of ['', '{', '[]', 'null', '{"go":{"at":"now","offers":[]}}']) expect(parseStoredLists(text)).toEqual({});
        expect(parseStoredLists(JSON.stringify(good)).go!.offers.map((o) => o.version)).toEqual(['1.27.5', '1.26.12']);
    });
});

describe('when a vendor is asked (Tynn #984)', () => {
    it('nothing is read until versions are looked at, and once is enough for hours', async () => {
        const f = feedOn(LINUX);
        await new Promise((r) => setTimeout(r, 20));
        expect(f.web.asked).toEqual([]);
        await f.feed.ready('go');
        const once = f.web.asked.length;
        await f.feed.read(['go', 'node', 'python', 'ruby', 'java', 'dotnet', 'rust']);
        const all = f.web.asked.length;
        expect(once).toBeGreaterThan(0);
        f.later(5 * 3_600_000);
        await f.feed.ready('go');
        expect(f.web.asked).toHaveLength(all);
    });

    it('with a list from before the page does not wait: the old one is shown, the new one is told when it is there', async () => {
        const old = feedOn(LINUX);
        await old.feed.read(['go']);
        const stored = old.stored()!.replaceAll('1.27.5', '1.27.2');
        setLanguageList('go', null);
        let answer!: () => void;
        const held = new Promise<void>((resolve) => { answer = resolve; });
        const web = vendorWeb();
        const f = feedOn(LINUX, web, { stored, fetch: async (_lang, url) => { await held; return web.download(url); }, now: () => READ_AT + DAY });
        await f.feed.ready('go');
        expect(versions('go')).toEqual(['1.27.2', '1.26.12']);
        expect(f.changed).toEqual([]);
        answer();
        await vi.waitFor(() => { expect(f.changed).toEqual(['go']); });
        expect(versions('go')).toEqual(['1.27.5', '1.26.12']);
    });

    it('with none, all languages wait together and not for ever; what comes later is told', async () => {
        let answer!: () => void;
        const held = new Promise<void>((resolve) => { answer = resolve; });
        const web = vendorWeb();
        const f = feedOn(LINUX, web, { waitMs: 60, now: Date.now, fetch: async (_lang, url) => { await held; return web.download(url); } });
        const began = Date.now();
        for (const lang of FEED_LANGS) await f.feed.ready(lang);
        expect(Date.now() - began).toBeLessThan(60 * FEED_LANGS.length - 60);
        expect(f.changed).toEqual([]);
        answer();
        await vi.waitFor(() => { expect([...f.changed].sort()).toEqual([...FEED_LANGS].sort()); });
    });
});

describe('a dead line (Tynn #984)', () => {
    it.each(['npm', 'composer'])('%s: what is newest is given up on, so the page opens', async (tool) => {
        const unbounded: string[] = [];
        const tc = nativeFeatureToolchain({
            home, busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }), providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }),
            download: (url, limit) => new Promise((_, reject) => { if (limit?.timeoutMs !== undefined && limit.timeoutMs <= 10_000) setTimeout(() => reject(new Error('No answer in time.')), 5); else unbounded.push(url); }),
        });
        const row = await Promise.race([tc.probeTool!(tool), new Promise<'held'>((r) => setTimeout(() => r('held'), 60_000))]);
        expect(unbounded).toEqual([]);
        expect(row).toMatchObject({ tool, latest: null });
    }, 90_000);

    it('which Playwright is newest is given up on, as npm does not by itself', async () => {
        const fs = { exists: () => false, readText: () => null, list: () => [], size: () => 0 } as unknown as Parameters<typeof listPlaywrightBrowsers>[0]['fs'];
        const limits: Array<number | undefined> = [];
        const view = await listPlaywrightBrowsers({ platform: 'linux', toolchainDir: home, fs, run: async (_binary, _args, options) => {
            limits.push(options?.timeoutMs);
            throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
        } });
        expect(limits).toEqual([10_000]);
        expect(view.latest).toBeNull();
    });

    /** Every question goes out and nobody answers: each is given up on only after 45 seconds. */
    const deadLine = () => {
        const line = { asked: 0, gaveUp: 0 };
        const tc = nativeFeatureToolchain({
            home, busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }), providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }),
            download: () => { line.asked += 1; return new Promise((_, reject) => { setTimeout(() => { line.gaveUp += 1; reject(new Error('No answer in time.')); }, 45_000).unref(); }); },
        });
        return { tc, line };
    };

    it('the whole look at the tools is over before one question is given up on', async () => {
        const { tc, line } = deadLine();
        const rows = await tc.probe();
        expect(rows.length).toBeGreaterThan(10);
        expect(line.asked).toBeGreaterThan(0);
        expect(line.gaveUp).toBe(0);
    }, 90_000);

    it('PHP’s versions from before are shown at once, while php.net does not answer', async () => {
        const before = currentPhpCatalog();
        try {
            setPhpCatalog({ ...bakedPhpCatalog(), source: 'live' });
            const { tc } = deadLine();
            let shown = false;
            vi.useFakeTimers();
            void tc.php!.list([]).then(() => { shown = true; });
            await vi.advanceTimersByTimeAsync(100);
            vi.useRealTimers();
            await vi.waitFor(() => { expect(shown).toBe(true); }, 20_000);
        } finally { vi.useRealTimers(); setPhpCatalog(before); }
    }, 40_000);

    it('Playwright is asked beside the rows, not before them', async () => {
        const order: string[] = [];
        let answer: (v: unknown) => void = () => {};
        const next = { knowledgeQuery: '', toolStatuses: null } as unknown as FeatureState;
        const looked = rescanToolchain(next, {
            now: () => 1, probe: async () => { order.push('rows'); answer({ sets: [] }); return []; },
            playwright: { list: () => { order.push('playwright'); return new Promise((resolve) => { answer = resolve; }); } },
        } as never);
        await vi.waitFor(() => { expect(order).toEqual(['playwright', 'rows']); });
        await looked;
        expect(next.toolchainPlaywright).toEqual({ sets: [] });
    });

    it('Arch’s package lists are waited for 20 seconds, then the row asks elsewhere', async () => {
        vi.useFakeTimers();
        try {
            const sync = { info: () => new Promise<never>(() => {}) } as unknown as Parameters<typeof withPacmanLatest>[1]['sync'];
            let row: unknown = 'held';
            void withPacmanLatest(async () => null, { packageManager: async () => 'pacman', sync })('git').then((r) => { row = r; });
            await vi.advanceTimersByTimeAsync(19_000);
            expect(row).toBe('held');
            await vi.advanceTimersByTimeAsync(1_001);
            expect(row).toBeNull();
        } finally { vi.useRealTimers(); }
    });
});

describe.skipIf(process.arch !== 'x64' || process.platform === 'darwin')('installing what the page shows (Tynn #984)', () => {
    const suffix = windows ? 'windows-amd64.zip' : 'linux-amd64.tar.gz';
    const INDEX = 'https://go.dev/dl/?mode=json&include=all';
    const archive = (v: string) => `https://go.dev/dl/go${v}.${suffix}`;
    const index = (...found: ReadonlyArray<readonly [string, string]>) => JSON.stringify(found.map(([v, sha256]) => ({ version: `go${v}`, stable: true, files: [{ filename: `go${v}.${suffix}`, kind: 'archive', sha256 }] })));

    it('a file whose checksum is another is not installed', async () => {
        const tc = toolchain(vendorWeb({ [archive('1.27.5')]: 'not the Go that was published', [INDEX]: index(['1.27.5', 'a'.repeat(64)]) }));
        await tc.go!.list();
        const outcome = await tc.go!.install('1.27.5', true);
        expect(outcome).toMatchObject({ kind: 'not-installed', reason: expect.stringMatching(/sha256|checksum/i) });
        expect((await tc.go!.list()).managed).toEqual([]);
        expect(existsSync(join(home, 'genie2-toolchain', 'go-versions', '1.27.5'))).toBe(false);
    });

    it('the list moved on between the look and the press: the version of the button is asked for, and what its vendor has now is said', async () => {
        const web = vendorWeb();
        const tc = toolchain(web);
        expect((await tc.go!.list()).available[0]!.version).toBe('1.27.5');
        web.set(URL_OF.go, VENDOR_LISTS[URL_OF.go]!.replaceAll('1.27.5', '1.27.6'));
        await tc.languages!.read(['go']);
        expect((await tc.go!.list()).available[0]!.version).toBe('1.27.6');
        web.asked.length = 0;
        const outcome = await tc.go!.install('1.27.5', true) as { kind: string; reason: string };
        expect(web.asked).toContain(archive('1.27.5'));
        expect(web.asked).not.toContain(archive('1.27.6'));
        expect(outcome).toMatchObject({ kind: 'not-installed', reason: expect.stringMatching(/^Go 1[.]27[.]5 is no longer offered by go[.]dev, which has 1[.]27[.]6 now; /) });
    });

    it('a version in no list is not installed, and nothing is fetched for it', async () => {
        const web = vendorWeb();
        const tc = toolchain(web);
        await tc.go!.list();
        web.asked.length = 0;
        expect(await tc.go!.install('1.20.1', true)).toMatchObject({ kind: 'refused', reason: 'Genie has no installer for Go 1.20.1; go.dev offers 1.27.5, 1.26.12' });
        expect(web.asked).toEqual([]);
    });

    it('each language is asked and fetched from its own vendor’s hosts alone', async () => {
        const web = vendorWeb(), limits: Array<readonly [string, readonly string[] | undefined]> = [];
        const tc = nativeFeatureToolchain({
            home, busy: () => {}, activity: async () => ({ sessions: [], processes: [], engines: [] }), providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }),
            download: (url, limit) => { limits.push([url, limit?.hosts]); return web.download(url); },
        });
        await tc.languages!.read();
        await tc.go!.install('1.27.5', true);
        expect(limits.length).toBeGreaterThan(12);
        for (const [url, hosts] of limits) expect(hosts, url).toContain(new URL(url).hostname);
        expect(limits.find(([url]) => url === archive('1.27.5'))![1]).toEqual(['go.dev', 'dl.google.com']);
    });

    it('Genie’s own Rust as the default: Update installs its newest, and no rustup is run for it', async () => {
        const dir = join(home, 'genie2-toolchain');
        const bin = join(dir, 'rust-versions', '1.99.1', 'bin');
        mkdirSync(bin, { recursive: true });
        for (const name of ['rustc', 'cargo']) writeFileSync(join(bin, windows ? `${name}.exe` : name), '');
        const web = vendorWeb(), env = { ...process.env };
        try {
            const tc = toolchain(web);
            expect(tc.defaults!.set('rust', '1.99.1').kind).toBe('set');
            const outcome = await tc.update('rustc');
            expect(web.asked.some((url) => url.startsWith('https://static.rust-lang.org/rustup/'))).toBe(true);
            expect(outcome).toMatchObject({ kind: 'unchanged', reason: expect.stringMatching(/rustup-init/) });
        } finally {
            for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
            Object.assign(process.env, env);
        }
    });
});

describe('what the card and the panel show (Tynn #984)', () => {
    const view = (over: Record<string, unknown> = {}) => ({ managed: [], system: null, available: [], ...over });
    const section = (langs: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ tools: [], checkedAt: 1, ...langs, ...more }) as unknown as ToolchainSection;
    const cardOf = (tc: ToolchainSection, key: string) => toolchainCards(tc).flatMap((g) => g.cards).find((c) => c.key === key)!;
    const NOTE = 'Ended on 10 November 2026. Gets no more fixes.';

    it('Ruby and .NET have an update of their own; another band of the .NET SDK is an install beside it', () => {
        const dotnet = (installed: string) => cardOf(section({ dotnet: view({ managed: [{ version: installed, dir: '/d' }], available: [{ version: '10.0.405', installed: false }, { version: '9.0.321', installed: false, note: NOTE }] }) }), 'dotnet');
        expect(dotnet('10.0.402').primary).toEqual({ kind: 'patch', from: '10.0.402', version: '10.0.405' });
        expect(dotnet('10.0.305').primary).toEqual({ kind: 'install', version: '10.0.405', label: 'Install 10.0.405' });
        expect(cardOf(section({ ruby: view({ managed: [{ version: '3.4.12', dir: '/d' }], available: [{ version: '4.0.10', installed: false }, { version: '3.4.13', installed: false }] }) }), 'ruby').primary).toEqual({ kind: 'patch', from: '3.4.12', version: '3.4.13' });
    });

    it('a machine with none is never given a line that ended', () => {
        const card = cardOf(section({ dotnet: view({ available: [{ version: '9.0.321', installed: false, note: NOTE }, { version: '10.0.405', installed: false }] }) }), 'dotnet');
        expect(card.primary).toMatchObject({ kind: 'install', version: '10.0.405' });
    });

    it('no list was ever read: the card asks again, and is not empty', () => {
        const card = cardOf(section({ dotnet: view({ list: { from: 'Microsoft', at: null, problem: { why: 'unread', host: 'builds.dotnet.microsoft.com' } } }) }), 'dotnet');
        expect(card).toMatchObject({ unread: true, state: 'missing' });
        expect(card.primary).toBeUndefined();
    });

    it('Go is Genie’s own to install where the system has a package too, which is offered beside it', async () => {
        const row = { tool: 'go', installed: null, latest: null, tone: 'not-installed', source: null };
        const sent: FeatureAction[] = [];
        const box = document.createElement('div'); document.body.append(box);
        const root = createRoot(box);
        const tc = section({ go: view({ available: [{ version: '1.27.5', installed: false }] }) }, { tools: [row], installs: { go: { label: 'pacman -S go (as administrator)', elevated: true } } });
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc }} onAction={(a) => { sent.push(a); return Promise.resolve(); }} onNavigate={() => {}} />); });
        const go = box.querySelector('[data-tool-card="go"]')!;
        const own = go.querySelector<HTMLElement>('[data-card-primary="install"]')!;
        expect(own.textContent).toBe("Install Genie's 1.27.5");
        expect(go.querySelector('[data-install-system="go"]')!.textContent).toBe('Install system Go');
        expect(go.querySelectorAll('[data-install-note="go"]')).toHaveLength(1);
        sent.length = 0;
        await act(async () => { own.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.installGo', version: '1.27.5', consent: true }]);
        await act(async () => { root.unmount(); }); box.remove();
    });

    it('the words of each state', () => {
        const at = READ_AT;
        expect(listWords({ from: 'go.dev', at }, at + 9 * DAY)).toBeNull();
        expect(listWords({ from: 'go.dev', at, problem: { why: 'unread', host: 'go.dev' } }, at + 5 * 60_000)).toBe('go.dev could not be read. This list is less than an hour old.');
        expect(listWords({ from: 'go.dev', at, problem: { why: 'odd', host: 'go.dev' } }, at + 2 * 3_600_000)).toBe('go.dev answered with something Genie cannot use. This list is 2 hours old.');
        expect(listWords({ from: 'go.dev', at: null, problem: { why: 'unread', host: 'go.dev' } }, at)).toBe('go.dev could not be read. Genie does not know which versions there are.');
    });

    it('Try again asks for that language and works from the press; the note of the picked version stands under it', async () => {
        const tc = section({ dotnet: view({ managed: [{ version: '10.0.405', dir: '/d' }], available: [{ version: '10.0.405', installed: true }, { version: '9.0.321', installed: false, note: NOTE }], list: { from: 'Microsoft', at: Date.now() - 3 * DAY, problem: { why: 'unread', host: 'builds.dotnet.microsoft.com' } } }) });
        const sent: FeatureAction[] = [];
        const box = document.createElement('div'); document.body.append(box);
        const root = createRoot(box);
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc }} onAction={(a) => { sent.push(a); return new Promise(() => {}); }} onNavigate={() => {}} />); });
        await act(async () => { box.querySelector<HTMLElement>('[data-select-tool="dotnet"]')!.click(); });
        expect(box.querySelector('[data-list-stands="dotnet"]')!.textContent).toContain('builds.dotnet.microsoft.com could not be read. This list is 3 days old.');
        expect(box.querySelector('[data-version-note="9.0.321"]')!.textContent).toBe(NOTE);
        const button = box.querySelector<HTMLElement>('[data-read-versions="dotnet"]')!;
        // The page has asked for its own look by now.
        sent.length = 0;
        await act(async () => { button.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.readVersions', lang: 'dotnet' }]);
        expect(box.querySelector('[data-read-versions="dotnet"]')!.getAttribute('aria-busy')).toBe('true');
        await act(async () => { root.unmount(); }); box.remove();
    });

    it.each(['constructor', '__proto__', 'nothing'])('a language nobody knows (%s) reads nothing and leaves nothing behind', async (lang) => {
        const state = { knowledgeQuery: '', toolStatuses: [{ tool: 'go', installed: '1.26.10', latest: null, tone: 'unknown', source: null }] } as FeatureState, next = { ...state };
        const probed: string[] = [];
        await applyToolchainCoreFeatureAction({ sites: { list: () => [] } } as never, { kind: 'toolchain.readVersions', lang } as never, state, next, { toolchain: {
            now: () => 1, languages: { read: async () => {} }, probeTool: async (tool: string) => { probed.push(tool); return state.toolStatuses![0]; },
        } } as never);
        expect(probed).toEqual([]);
        expect(Object.keys(next).filter((k) => next[k as keyof FeatureState] !== undefined)).toEqual(Object.keys(state));
    });

    it('Check for updates reads the lists again before it compares, those of a language with no row too', async () => {
        const order: string[] = [];
        const state = { knowledgeQuery: '', toolStatuses: [{ tool: 'go', installed: '1.26.10', latest: null, tone: 'unknown', source: null }] } as FeatureState, next = { ...state };
        await applyToolchainCoreFeatureAction({ sites: { list: () => [] } } as never, { kind: 'toolchain.checkUpdates' }, state, next, { toolchain: {
            now: () => 1, languages: { read: async (langs: readonly string[]) => { order.push(`read ${langs.join(' ')}`); } }, ruby: { list: async () => { order.push('ruby'); return view(); } },
            probeTool: async (tool: string) => { order.push(`probe ${tool}`); return { tool, installed: '1.26.10', latest: '1.27.5', tone: 'update-available', source: 'go.dev' }; },
        } } as never);
        expect(order[0]).toMatch(/^read (?=.*\bruby\b)(?=.*\bjava\b)(?=.*\bdotnet\b)/);
        expect(order.indexOf('ruby')).toBeGreaterThan(0);
        expect(order.indexOf('probe go')).toBeGreaterThan(order.indexOf('ruby'));
        expect(next.toolchainRuby).toBeDefined();
    });
});
