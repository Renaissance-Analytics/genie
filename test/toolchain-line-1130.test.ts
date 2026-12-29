import './helpers/language-lists.js';
import { vendorWeb } from './helpers/vendor-lists.js';
import { setLanguageList } from '../src/core/language-releases.js';
import { LanguageReleaseFeed } from '../src/main/language-release-feed.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bakedPhpCatalog, phpNetLineJson, setPhpCatalog, type PhpCatalog } from '../src/core/php-releases.js';
import type { ToolStatus } from '../src/core/toolchain.js';
import { launcherRows } from '../src/main/launcher-toolchain.js';
import { latestIndex, probeTools, runUpdate, type CommandRunner, type LanguageUpdatePorts } from '../src/main/toolchain-prober.js';

/**
 * TOOL UPDATES STAY ON THE INSTALLED LINE (Tynn #1130). The launcher's Updates window offered "PHP 8.4.28 → 8.6.0" with
 * "Update anyway". A PHP line (major.minor) is its own product: 8.4 gets 8.4.x patches and nothing else, and moving sites
 * and workers to 8.6 silently breaks them. The same holds for Node (its LTS major) and Python (major.minor).
 *
 * A newer line is never an "update": it is offered only beside the row, as an Install of its own.
 */

const banners: Record<string, (v: string) => string> = {
    php: (v) => `PHP ${v} (cli) (built: Dec 1 2026) (NTS Visual C++ 2022 x64)\nCopyright (c) The PHP Group`,
    node: (v) => `v${v}\n`,
    python: (v) => `Python ${v}\n`,
};

/** A machine whose tools answer these versions; anything else is not installed. */
const machine = (versions: Record<string, string>): CommandRunner => async (binary) => {
    const v = versions[binary];
    if (!v || !banners[binary]) throw Object.assign(new Error(`spawn ${binary} ENOENT`), { code: 'ENOENT' });
    return { stdout: banners[binary]!(v), exitCode: 0 };
};

/** php.net's newest PHP overall is 8.6.0: what the old "latest" read named for every installed line. */
const newestOverall = async (tool: string) => (tool === 'php' ? { version: '8.6.0', source: 'php.net releases' } : null);

/** php.net's live catalog on the day: 8.6's first release, and 8.4's newest patch 8.4.29. */
const live: PhpCatalog = {
    source: 'live', at: 1_765_000_000_000,
    lines: [{ line: '8.6', newest: '8.6.0', securityFloor: null }, { line: '8.4', newest: '8.4.29', securityFloor: null }],
};

beforeEach(() => { setPhpCatalog(live); });
afterEach(() => { setPhpCatalog(bakedPhpCatalog()); });

const phpRow = async (installed: string): Promise<ToolStatus> =>
    (await probeTools(machine({ php: installed }), newestOverall, 'win32')).find((s) => s.tool === 'php')!;

describe('#1130 — PHP updates stay on the installed line', () => {
    it('8.4.28 installed, 8.4.29 and 8.6.0 upstream: offers 8.4.29 only', async () => {
        const php = await phpRow('8.4.28');
        expect(php).toMatchObject({ tool: 'php', installed: '8.4.28', tone: 'update-available', patch: '8.4.29' });
        // What the row calls "latest" is never another line.
        expect(php.latest === null || php.latest.startsWith('8.4.')).toBe(true);
        const { rows } = launcherRows({ tools: [php], checkedAt: 1 });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ tool: 'php', label: 'PHP', installed: '8.4.28', to: '8.4.29', tone: 'update-available' });
        expect(JSON.stringify(rows)).not.toContain('8.6');
    });

    it('8.4.29 installed, 8.6.0 upstream: up to date — no update row; 8.6.0 is only a separate offer', async () => {
        const php = await phpRow('8.4.29');
        expect(php.tone).not.toBe('update-available');
        expect(php.tone).not.toBe('security-update');
        expect(php.patch).toBeUndefined();
        // Kept, as its own Install offer beside the row, never as the row's update.
        expect(php.upgrade).toBe('8.6.0');
        expect(launcherRows({ tools: [php], checkedAt: 1 }).rows).toEqual([]);
    });

    it('a row that names another line (an older scan: no patch, latest 8.6.0, "update available") is never offered as an update', () => {
        const stale: ToolStatus = { tool: 'php', installed: '8.4.28', latest: '8.6.0', tone: 'update-available', source: 'php.net releases', upgrade: '8.6.0' };
        expect(launcherRows({ tools: [stale], checkedAt: 1 }).rows).toEqual([]);
    });

    it('a tool with no lines (an agent CLI) still updates to its newest', () => {
        const cli: ToolStatus = { tool: 'claude-code', installed: '2.1.3', latest: '3.0.0', tone: 'update-available', source: 'npm registry' };
        expect(launcherRows({ tools: [cli], checkedAt: 1 }).rows).toMatchObject([{ tool: 'claude-code', to: '3.0.0' }]);
    });
});

/** A language update's ports that count what was installed and which default was set. */
function counting(tool: 'php' | 'node' | 'python', from: string) {
    let current = from;
    const installs: string[] = [];
    const defaults: string[] = [];
    const run: CommandRunner = async (binary) => (binary === tool ? { stdout: banners[tool]!(current), exitCode: 0 } : { stdout: '', exitCode: 1 });
    const languages: LanguageUpdatePorts = {
        install: async (_t, v) => { installs.push(v); return { kind: 'installed' }; },
        setDefault: (_t, v) => { defaults.push(v); current = v; return { kind: 'set' }; },
    };
    return { run, languages, installs, defaults };
}

describe('#1130 — the update itself never moves a line', () => {
    it('PHP 8.4.29 with only 8.6.0 newer: Update (no version) is refused — nothing installed, the default untouched', async () => {
        const m = counting('php', '8.4.29');
        const r = await runUpdate('php', { platform: 'win32', packageManager: 'winget' }, m.run, null, m.languages);
        expect(r).toMatchObject({ kind: 'refused' });
        expect(m.installs).toEqual([]);
        expect(m.defaults).toEqual([]);
    });

    it('PHP 8.4.28 asked to "update" to 8.6.0: refused, naming the line — another line is an Install of its own', async () => {
        const m = counting('php', '8.4.28');
        const r = await runUpdate('php', { platform: 'win32', packageManager: 'winget' }, m.run, '8.6.0', m.languages);
        expect(r).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/8\.4/) });
        expect(m.installs).toEqual([]);
        expect(m.defaults).toEqual([]);
    });

    it('PHP 8.4.28 with no version asked: the patch, 8.4.29', async () => {
        const m = counting('php', '8.4.28');
        const r = await runUpdate('php', { platform: 'linux', packageManager: 'apt' }, m.run, null, m.languages);
        expect(r).toEqual({ kind: 'repaired', from: '8.4.28', to: '8.4.29' });
        expect(m.installs).toEqual(['8.4.29']);
    });

    it('Python 3.13 asked to "update" to 3.15.1: refused, nothing installed', async () => {
        const m = counting('python', '3.13.15');
        const r = await runUpdate('python', { platform: 'linux', packageManager: 'apt' }, m.run, '3.15.1', m.languages);
        expect(r).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/3\.13/) });
        expect(m.installs).toEqual([]);
    });
});

describe('#1130 — "latest" is read for the installed line', () => {
    const fetching = (bodies: Record<string, unknown>) => {
        const asked: string[] = [];
        const fetchJson = async (url: string) => {
            asked.push(url);
            if (!(url in bodies)) throw new Error(`no body for ${url}`);
            return bodies[url];
        };
        return { asked, fetchJson };
    };
    const noRun: CommandRunner = async () => ({ stdout: '', exitCode: 1 });

    it('PHP 8.4.28: php.net is asked for the 8.4 line, and answers 8.4.29 (not 8.6.0)', async () => {
        const f = fetching({
            [phpNetLineJson('8.4')]: { '8.4.29': { tags: [] }, '8.4.28': { tags: ['security'] } },
            'https://www.php.net/releases/index.php?json': { 8: { version: '8.6.0' } },
        });
        const latest = await latestIndex({ run: noRun, fetchJson: f.fetchJson, fetchText: async () => '', platform: 'win32', packageManager: async () => null, languages: async () => undefined })('php', '8.4.28');
        expect(latest).toEqual({ version: '8.4.29', source: 'php.net releases' });
        expect(f.asked).toEqual([phpNetLineJson('8.4')]);
    });

    it('Node 22: the newest 22.x, not 24 or 26', async () => {
        setLanguageList('node', null);
        const feed = new LanguageReleaseFeed({ platform: 'linux', arch: 'x64', now: () => Date.UTC(2026, 11, 28), fetch: (_lang, url) => vendorWeb().download(url) });
        const latest = await latestIndex({ run: noRun, fetchJson: fetching({}).fetchJson, fetchText: async () => '', platform: 'linux', packageManager: async () => null, languages: (lang, installed) => feed.latest(lang, installed) })('node', '22.20.0');
        expect(latest).toEqual({ version: '22.24.0', source: 'nodejs.org' });
    });

    it('a source that only knows another line (brew’s python is 3.14 while 3.13 is installed) is no update', async () => {
        const run = machine({ python: '3.13.5' });
        const index = async (tool: string) => (tool === 'python' ? { version: '3.14.2', source: 'brew outdated' } : null);
        const python = (await probeTools(run, index, 'darwin')).find((s) => s.tool === 'python')!;
        expect(python.tone).not.toBe('update-available');
        expect(python.latest).toBeNull();
    });
});
