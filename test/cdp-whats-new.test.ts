// @vitest-environment happy-dom
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appVersion, closeWhatsNew, seedSettings, seedWhatsNewSeen, WHATS_NEW_SEEN } from '../scripts/cdp-whats-new.mjs';
import { whatsNewFor } from '../src/core/whats-new.js';

/*
 * WHAT'S NEW NEVER COVERS A ROW'S CLICK (Tynn #1009). Gate 1121-054848-5be253 lost windows/sound-picker at PR #2125's head:
 * the row's fresh home had no `whats_new_seen_version`, the dialog opened late over Settings, and the mouse at the
 * Notifications nav reached its backdrop. The seed records the running version as seen; the close helper takes one off
 * the page by its Close button if it is there anyway.
 */
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'genie-whats-new-1009-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); document.body.innerHTML = ''; });

describe('the seed', () => {
    it('records package.json\'s version as seen, so the host decides there is nothing to show', () => {
        const genie = tmp();
        const file = seedWhatsNewSeen(genie);
        expect(file).toBe(join(genie, 'runtime', 'settings.json'));
        const seen = JSON.parse(readFileSync(file, 'utf8'))[WHATS_NEW_SEEN];
        const version = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')).version;
        expect(seen).toBe(version);
        expect(appVersion()).toBe(version);
        // The host's own rule, fed what the seed wrote: nothing is shown for the running version (and, as a control, an
        // unseeded home WOULD show it).
        const notes = { [version]: '## What\'s new\n\n- a thing\n' };
        expect(whatsNewFor(version, seen, notes, false)).toBeNull();
        expect(whatsNewFor(version, '', notes, false)).not.toBeNull();
    });

    it('keeps the settings already in the file', () => {
        const genie = tmp();
        mkdirSync(join(genie, 'runtime'), { recursive: true });
        writeFileSync(join(genie, 'runtime', 'settings.json'), JSON.stringify({ remote_access: true, theme: 'dark' }));
        seedWhatsNewSeen(genie, '9.9.9');
        expect(JSON.parse(readFileSync(join(genie, 'runtime', 'settings.json'), 'utf8'))).toEqual({ remote_access: true, theme: 'dark', [WHATS_NEW_SEEN]: '9.9.9' });
    });

    it('refuses a settings file that is not JSON rather than dropping what was in it', () => {
        const genie = tmp();
        mkdirSync(join(genie, 'runtime'), { recursive: true });
        writeFileSync(join(genie, 'runtime', 'settings.json'), '{ not json');
        expect(() => seedWhatsNewSeen(genie, '9.9.9')).toThrow();
        expect(readFileSync(join(genie, 'runtime', 'settings.json'), 'utf8')).toBe('{ not json');
    });
});

describe('the settings a check chooses', () => {
    const read = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

    it('go beside the version that is seen, whatever is in the file already', () => {
        const genie = tmp();
        expect(read(seedSettings(genie, { theme: 'dark' }))).toEqual({ theme: 'dark', [WHATS_NEW_SEEN]: appVersion() });
        expect(read(seedSettings(genie, { default_agent: 'codex' }))).toEqual({ theme: 'dark', default_agent: 'codex', [WHATS_NEW_SEEN]: appVersion() });
        // Of another app under test.
        expect(read(seedSettings(genie, { theme: 'light' }, '9.9.9'))).toEqual({ theme: 'light', default_agent: 'codex', [WHATS_NEW_SEEN]: '9.9.9' });
        // A check of What's new itself says so in its settings.
        expect(read(seedSettings(genie, { [WHATS_NEW_SEEN]: '1.0.0' }))[WHATS_NEW_SEEN]).toBe('1.0.0');
    });

    it('are not written over a file that is not JSON', () => {
        const genie = tmp(), file = join(genie, 'runtime', 'settings.json');
        mkdirSync(join(genie, 'runtime'), { recursive: true });
        writeFileSync(file, '{ not json');
        expect(() => seedSettings(genie, { theme: 'dark' })).toThrow();
        expect(readFileSync(file, 'utf8')).toBe('{ not json');
    });
});

/** The page as Genie draws it (WhatsNewWindow.tsx): the dialog, its backdrop, its body and its Close button. */
function openWhatsNew(version: string, closesAfterMs = 0) {
    document.body.innerHTML = `<div data-modal><div class="absolute inset-0" aria-hidden="true"></div><div role="dialog">
        <div data-whats-new="${version}"><button data-action="whats-new-close">Close</button></div></div></div>
        <button data-settings-nav="notifications">Notifications</button>`;
    const button = document.querySelector('[data-action="whats-new-close"]') as HTMLButtonElement;
    let pressed = 0;
    button.addEventListener('click', () => { pressed++; setTimeout(() => document.querySelector('[data-modal]')?.remove(), closesAfterMs); });
    return { pressed: () => pressed };
}
// The page expression runs in this document, as CDP's Runtime.evaluate runs it in the window.
const evaluate = async (expression: string) => (0, eval)(expression);

describe('the close helper', () => {
    it('closes an open What\'s new by its Close button, waits until it has gone, and logs that it did', async () => {
        const page = openWhatsNew('2.0.0-beta.62.1', 250);
        const lines: string[] = [];
        const r = await closeWhatsNew(evaluate, { log: (l: string) => lines.push(l), pollMs: 20 });
        expect(r).toEqual({ closed: true, version: '2.0.0-beta.62.1' });
        expect(page.pressed()).toBe(1);
        expect(document.querySelector('[data-whats-new]')).toBeNull();
        expect(document.querySelector('[data-settings-nav="notifications"]')).not.toBeNull();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('What\'s new 2.0.0-beta.62.1');
        expect(lines[0]).toContain('Close button');
    });

    it('does nothing and says nothing when none is open', async () => {
        document.body.innerHTML = '<button data-settings-nav="notifications">Notifications</button>';
        const lines: string[] = [];
        expect(await closeWhatsNew(evaluate, { log: (l: string) => lines.push(l) })).toEqual({ closed: false });
        expect(lines).toEqual([]);
    });

    it('throws when it will not close, so a row never clicks on through it', async () => {
        openWhatsNew('2.0.0', 60_000);
        await expect(closeWhatsNew(evaluate, { log: () => {}, timeoutMs: 200, pollMs: 20 })).rejects.toThrow(/did not close/);
    });
});

describe('the probe of a window that opens late', () => {
    afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
    const late = async () => { vi.stubEnv('GENIE_PROBE_WHATS_NEW', 'late'); vi.resetModules(); return (await import('../scripts/cdp-whats-new.mjs')).closeWhatsNew; };

    it('waits until it is there, leaves it over the page, and says so', async () => {
        const close = await late(), lines: string[] = [];
        document.body.innerHTML = '';
        let page: ReturnType<typeof openWhatsNew> | null = null;
        setTimeout(() => { page = openWhatsNew('2.0.0'); }, 60);
        expect(await close(evaluate, { log: (l: string) => lines.push(l), pollMs: 10 })).toEqual({ closed: false });
        expect(await close(evaluate, { log: (l: string) => lines.push(l), pollMs: 10 })).toEqual({ closed: false });
        expect(document.querySelector('[data-whats-new]')).not.toBeNull();
        expect(page!.pressed()).toBe(0);
        expect(lines).toEqual([expect.stringContaining('it OPENED over the page')]);
    });

    it('says that none opened where the version is seen', async () => {
        const close = await late(), lines: string[] = [];
        document.body.innerHTML = '';
        expect(await close(evaluate, { log: (l: string) => lines.push(l), pollMs: 10, lateMs: 50 })).toEqual({ closed: false });
        expect(lines).toEqual([expect.stringContaining('it did not open in 50 ms')]);
    });
});

/** Source without its comments, line by line (a comment naming the helper is not a use of it). */
const code = (file: string) => readFileSync(join(__dirname, '..', 'scripts', file), 'utf8')
    .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');

/**
 * Drivers of windows that are not Genie's, so have no What's new to close: the launcher's setup window (Tynn #1058 L3,
 * native/launcher/ui/setup.html, a page of its own in WebView2), and the host directory (Tynn #1058 L4, host-directory.html,
 * shown when there is no host). Each names its window, and the test holds that it does.
 */
const NOT_GENIE_WINDOWS: Record<string, RegExp> = { 'launcher-setup-cdp.mjs': /Set up Genie/, 'host-directory-cdp.mjs': /host-directory\.html/ };

/**
 * Files named settings.json that are not Genie's: Claude Code's own, in a project's `.claude` or in the folder of an account
 * (`dirOf` in claude-accounts-cdp).
 */
const CLAUDES_OWN = /['"`]\.claude['"`]|\bdirOf\(/;
/** Checks that change one thing in the file that is there, by reading it first, as the test holds. */
const EDITS_WHAT_IS_THERE: Record<string, RegExp> = {
    'dashboard-buttons-cdp.mjs': /writeFileSync\(settings, JSON\.stringify\(\{ \.\.\.\(existsSync\(settings\) \? JSON\.parse\(/,
    'local-door-cdp.mjs': /writeFileSync\(settingsFile, JSON\.stringify\(\{ \.\.\.readJson\(settingsFile\)/,
    'mail-empty-cdp.mjs': /const s = json\(SETTINGS\); delete s\.mail_kept_days; writeFileSync\(SETTINGS, JSON\.stringify\(s\)\)/,
};
/** The writes to Genie's own settings.json in a script: by its path, or by a name given to that path. */
function settingsWrites(source: string): string[] {
    const named = [...source.matchAll(/\b(\w+) = join\(([^;=]*?)['"`]settings\.json['"`]\)/g)].filter((m) => !CLAUDES_OWN.test(m[2]!)).map((m) => m[1]!);
    return source.split('\n').flatMap((line) => [...line.matchAll(/writeFileSync\((.*)/g)].map((m) => m[1]!)).filter((rest) => {
        const path = rest.split(/, (?:JSON\.stringify|`|'|")/)[0]!;
        return (/settings\.json/.test(rest.split('JSON.stringify')[0]!) && !CLAUDES_OWN.test(rest.split('JSON.stringify')[0]!)) || named.some((n) => path.startsWith(n));
    });
}

describe('no check writes over the version that is seen', () => {
    const scripts = readdirSync(join(__dirname, '..', 'scripts')).filter((f) => f.endsWith('.mjs') && f !== 'cdp-whats-new.mjs');

    it('its settings go in with seedSettings, or are changed in the file that is there', () => {
        const over = scripts.filter((f) => settingsWrites(code(f)).length > (f in EDITS_WHAT_IS_THERE ? 1 : 0));
        expect(over, 'write them with seedSettings(genieHome, { … }) from ./cdp-whats-new.mjs').toEqual([]);
        for (const [f, how] of Object.entries(EDITS_WHAT_IS_THERE)) expect(code(f), f).toMatch(how);
    });

    it('finds a write in every form, and leaves Claude Code\'s own files alone (a control)', () => {
        const found = (line: string) => settingsWrites(line).length;
        expect(found("writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }));")).toBe(1);
        expect(found("const SETTINGS = join(h.genie, 'runtime', 'settings.json');\nwriteFileSync(SETTINGS, JSON.stringify({ theme: 'dark' }));")).toBe(1);
        expect(found("writeFileSync(join(ws, '.claude', 'settings.json'), JSON.stringify({ env: {} }));")).toBe(0);
        expect(found("writeFileSync(join(dirOf(TEAM), 'settings.json'), JSON.stringify({ hooks: {} }));")).toBe(0);
        expect(found("writeFileSync(join(runtime, 'agents.json'), JSON.stringify([]));")).toBe(0);
        expect(scripts.filter((f) => /seedSettings\(/.test(code(f))).length).toBeGreaterThan(20);
    });
});

describe('every row that clicks uses them', () => {
    const clickers = readdirSync(join(__dirname, '..', 'scripts')).filter((f) => f.endsWith('-cdp.mjs'))
        .filter((f) => /\.click\(\)|mousePressed/.test(code(f)))
        .filter((f) => !(f in NOT_GENIE_WINDOWS));

    it('a driver let off the rule drives a window that is not Genie\'s, and says which', () => {
        for (const [file, window] of Object.entries(NOT_GENIE_WINDOWS)) expect(code(file), file).toMatch(window);
        expect(readFileSync(join(__dirname, '..', 'native', 'launcher', 'ui', 'setup.html'), 'utf8')).not.toMatch(/What.s new/i);
        expect(readFileSync(join(__dirname, '..', 'src', 'renderer', 'components', 'HostDirectoryScreen.tsx'), 'utf8')).not.toMatch(/What.s new|WhatsNew/i);
    });

    it('finds the rows that click (a control: the sweep is not empty)', () => {
        expect(clickers).toEqual(expect.arrayContaining(['sound-picker-cdp.mjs', 'accounts-popover-cdp.mjs', 'smoke-cdp.mjs', 'ui-lag-cdp.mjs']));
    });

    it('each one closes What\'s new with the shared helper before it clicks', () => {
        const without = clickers.filter((f) => !/from '\.\/cdp-whats-new\.mjs'/.test(code(f)) || !/closeWhatsNew\(/.test(code(f)));
        expect(without).toEqual([]);
    });

    it('the homes those rows start on are seeded as seen (ui-lag excepted: it measures the dialog itself)', () => {
        // Their own fresh homes; smoke-seed is the CI app home's seed, and gapp-open, local-door and the rest run it.
        for (const f of ['sound-picker-cdp.mjs', 'accounts-popover-cdp.mjs', 'trust-step-cdp.mjs', 'crash-cdp-lib.mjs', 'smoke-seed.mjs']) {
            expect(code(f), f).toMatch(/seedWhatsNewSeen\(/);
        }
        for (const f of ['gapp-open-cdp.mjs', 'local-door-cdp.mjs']) expect(code(f), f).toMatch(/smoke-seed\.mjs/);
        expect(code('smoke-seed.mjs')).toMatch(/GENIE_SEED_WHATS_NEW !== 'unseen'\) seedWhatsNewSeen\(/);
        expect(code('ui-lag-cdp.mjs')).not.toMatch(/seedWhatsNewSeen\(/);
        expect(code('ui-lag-cdp.mjs')).toMatch(/GENIE_SEED_WHATS_NEW: 'unseen'/);
    });

    it('smoke-seed, run as CI runs it, writes the setting (and leaves it unwritten when asked to)', () => {
        for (const [mode, expected] of [['', appVersion()], ['unseen', undefined]] as const) {
            const home = tmp();
            const r = spawnSync(process.execPath, [join(__dirname, '..', 'scripts', 'smoke-seed.mjs')], {
                cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home, GENIE_HOME: join(home, '.genie'), GENIE_SEED_WHATS_NEW: mode }, encoding: 'utf8',
            });
            expect(r.status, r.stderr).toBe(0);
            let settings: Record<string, unknown> = {};
            try { settings = JSON.parse(readFileSync(join(home, '.genie', 'runtime', 'settings.json'), 'utf8')); } catch { /* none written */ }
            expect(settings[WHATS_NEW_SEEN], mode || 'default').toBe(expected);
        }
    });
});
