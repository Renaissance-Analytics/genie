import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allScripts, appChecks, isAppCheck, reached, wholeRun, withoutComments } from '../scripts/app-check-rows.mjs';

/*
 * EVERY CHECK OF THE REAL APP IS A ROW, OR SAYS HERE WHY NOT (Tynn #1530). The checks of 2.0.0-beta.70 were written, run once and put into
 * no list, so nothing said it when a later change broke what they hold. A new `*-cdp.mjs`, `*-proof.mjs` or `*-row.mjs` is red here until
 * a row of scripts/ci/linux.sh and windows.ps1 runs it, or until it is in one of the two lists below with its reason.
 */
const OUTSIDE = 'it asks a site of somebody else, and the gate is not red because that one is down; run by hand before a release';
const MODEL = 'it needs a real model, which a gate machine does not have';
const PICTURES = 'it takes pictures or measures; nothing in it passes or fails for a person';
const OLD_UPGRADE = 'the way up from a release before 2.0.0-beta.57, with programs that were published then; run by hand';
const NOT_YET = 'not looked at yet: whether it is a row is decided in a Slice of its own (Tynn #1530)';

/** In no whole run of either system. */
const LEFT_OUT: Readonly<Record<string, string>> = {
    'composer-page-cdp': OUTSIDE, 'toolchain-patch-cdp': OUTSIDE, 'php-live-shots-cdp': OUTSIDE, 'published-host-update-row': OUTSIDE,
    'github-live-cdp': 'it needs a person who signs in to GitHub',
    'bring-back-cdp': MODEL, 'goes-on-cdp': MODEL, 'switch-keeps-helpers-cdp': MODEL, 'kept-message-cdp': MODEL, 'update-hold-cdp': MODEL, 'real-claude-cdp': MODEL, 'real-compliance-cdp': MODEL, 'skill-off-real-cdp': MODEL,
    'comms-arcs-proof': PICTURES, 'one-bar-proof': PICTURES, 'mcp-shots-cdp': PICTURES, 'real-buttons-shots-cdp': PICTURES, 'toolchain-shots-cdp': PICTURES, 'ui-shots-cdp': PICTURES,
    'files-content-cdp': PICTURES, 'memory-soak-cdp': PICTURES,
    'upgrade-acceptance-cdp': OLD_UPGRADE, 'upgrade-acceptance-mint-cdp': OLD_UPGRADE, 'upgrade-from-v1-cdp': OLD_UPGRADE, 'upgrade-v1-github-acceptance-cdp': OLD_UPGRADE,
    'agent-key-no-window-cdp': NOT_YET, 'agent-never-minted-cdp': NOT_YET, 'agent-put-back-cdp': NOT_YET, 'cloud-accounts-cdp': NOT_YET,
    'device-link-cdp': NOT_YET, 'idle-waits-cdp': NOT_YET, 'keyring-card-cdp': NOT_YET, 'keyring-install-cdp': NOT_YET, 'mail-empty-cdp': NOT_YET,
    'mount-shared-agent-cdp': NOT_YET, 'passkey-window-cdp': NOT_YET, 'proxy-os-answer-cdp': NOT_YET, 'remembered-address-cdp': NOT_YET, 'tab-tooltips-cdp': NOT_YET,
    'title-bar-cdp': NOT_YET, 'toolchain-versions-cdp': NOT_YET, 'tools-back-cdp': NOT_YET, 'typed-text-cdp': NOT_YET,
};

const KEYCHAIN = 'it signs in with a keychain made for the run, which only Linux has';
const OWN_CA = 'its stand-in server has a certificate made for the run; on Windows the host trusts only the certificates of the machine, and a test user cannot add one';
const DOCKER = 'it stops and starts Docker as a service of Linux';
const NEVER_TRIED = 'it was a Linux row before #1530; it was not tried on Windows';

/** A row of one system only. */
const ONE_SYSTEM: Readonly<Record<string, readonly ['linux' | 'windows', string]>> = {
    'agent-key-renew-cdp': ['linux', KEYCHAIN], 'agent-sync-cdp': ['linux', KEYCHAIN], 'tynn-too-old-cdp': ['linux', KEYCHAIN], 'tynn-approvals-cdp': ['linux', KEYCHAIN], 'council-notices-cdp': ['linux', KEYCHAIN],
    'councils-page-cdp': ['linux', `${OWN_CA}; and it gives the test account a password`], 'compliance-write-cdp': ['linux', OWN_CA],
    'helpers-cdp': ['linux', 'it ends what it started, and reads what runs, with the programs of Linux'],
    'genie-mail-cdp': ['linux', DOCKER], 'mail-html-cdp': ['linux', 'on Windows it downloads Mailpit\'s own build: asked for by name there'],
    'full-disk-start-row': ['linux', 'it fills a small disk, and Windows makes one for an administrator only: asked for by name there'],
    'browser-process-cdp': ['linux', 'it reads the processes of Linux'],
    'toolchain-real-cdp': ['linux', 'it installs with the package manager of Omarchy'],
    'launcher-setup-cdp': ['windows', 'the window of the launcher that it drives is WebView2'],
    'connect-roles-cdp': ['linux', NEVER_TRIED], 'host-update-offer-cdp': ['linux', NEVER_TRIED],
    'question-visuals-cdp': ['linux', NEVER_TRIED], 'site-panel-cdp': ['linux', NEVER_TRIED],
};

const checks = appChecks(), nameOf = (path: string): string => path.split('/').at(-1)!.replace('.mjs', '');

describe('every check of the app is a row, or says why not (Tynn #1530)', () => {
    it('none is in no list', () => {
        expect(checks.filter((c) => !c.linux && !c.windows).map((c) => nameOf(c.path)).filter((name) => LEFT_OUT[name] === undefined)).toEqual([]);
    });

    it('none is a row of one system without a reason', () => {
        expect(checks.filter((c) => c.linux !== c.windows).map((c) => `${nameOf(c.path)}: ${c.linux ? 'linux' : 'windows'}`).filter((said) => { const [name, system] = said.split(': '); return ONE_SYSTEM[name!]?.[0] !== system; })).toEqual([]);
    });

    it('the two lists name only what is so: no script that is gone, none that is a row by now', () => {
        const state = new Map(checks.map((c) => [nameOf(c.path), c.linux && c.windows ? 'both' : c.linux ? 'linux' : c.windows ? 'windows' : 'none']));
        expect(Object.keys(LEFT_OUT).filter((name) => state.get(name) !== 'none')).toEqual([]);
        expect(Object.entries(ONE_SYSTEM).filter(([name, [system]]) => state.get(name) !== system).map(([name]) => name)).toEqual([]);
    });

    it('the newest Claude Code\'s own tools are asked for on both systems (Tynn #1523)', () => {
        const scripts = allScripts();
        for (const system of ['linux', 'windows'] as const) expect([...reached(wholeRun(system), scripts)], system).toContain('scripts/claude-tools-newest.mjs');
        expect(scripts.get('scripts/claude-tools-newest.mjs')).toContain('test/live/claude-tools.live.ts');
    });
});

describe('CONTROL: how it reads', () => {
    it('what a row runs, and what that runs; a name in a comment is no run', () => {
        const scripts = new Map([['scripts/a.sh', withoutComments('a.sh', '# see c-cdp.mjs\nnode "$here/b-cdp.mjs"\n')], ['scripts/b-cdp.mjs', withoutComments('b-cdp.mjs', '/** as d-cdp.mjs does */\nimport "./e-cdp.mjs";\n// c-cdp.mjs\n')], ['scripts/c-cdp.mjs', ''], ['scripts/d-cdp.mjs', ''], ['scripts/e-cdp.mjs', '']]);
        expect([...reached('bash scripts/a.sh', scripts)].sort()).toEqual(['scripts/a.sh', 'scripts/b-cdp.mjs', 'scripts/e-cdp.mjs']);
    });

    it('rows that are known to run, on each system, and one that is asked for by name only', () => {
        const at = (name: string) => checks.find((c) => nameOf(c.path) === name);
        expect(at('deck-card-cdp')).toMatchObject({ linux: true, windows: true });
        expect(at('site-panel-cdp')).toMatchObject({ linux: true, windows: false });
        expect(at('composer-page-cdp')).toMatchObject({ linux: false, windows: false });
        expect(checks.length).toBeGreaterThan(100);
        expect(['scripts/x-cdp.mjs', 'scripts/x-proof.mjs', 'scripts/x-row.mjs', 'scripts/x.mjs', 'scripts/ci/counted-row.mjs'].map(isAppCheck)).toEqual([true, true, true, false, false]);
    });
});

describe('a check with several ways to run is one row (Tynn #1530)', () => {
    const run = (ways: string, body: string) => {
        const dir = mkdtempSync(join(tmpdir(), 'ways-1530-'));
        try {
            writeFileSync(join(dir, 'x.mjs'), body);
            const r = spawnSync(process.execPath, ['scripts/ci/each-way.mjs', ways, join(dir, 'x.mjs'), '{}', join(dir, 'out-{}')], { encoding: 'utf8', timeout: 30_000 });
            return { status: r.status, out: r.stdout, dir };
        } finally { rmSync(dir, { recursive: true, force: true }); }
    };

    it('each is run, with its own arguments; one that fails fails it, and the others still run', () => {
        const all = run('one,two', 'console.log(`PASS ${process.argv[2]} ${process.argv[3]}`);');
        expect(all.out.trim().split(/\r?\n/)).toEqual([`PASS one ${join(all.dir, 'out-one')}`, `PASS two ${join(all.dir, 'out-two')}`]);
        expect(all.status).toBe(0);
        const bad = run('one,two', 'console.log(`PASS ${process.argv[2]}`); process.exitCode = process.argv[2] === "one" ? 3 : 0;');
        expect(bad.out).toContain('PASS two');
        expect(bad.status).toBe(1);
    });

    it('no way at all is not a pass', () => {
        expect(run('', 'console.log("PASS");').status).toBe(64);
    });

    it('it is what the rows of such a check run', () => {
        for (const file of ['linux.sh', 'windows.ps1']) {
            const text = readFileSync(join('scripts', 'ci', file), 'utf8').replaceAll("'", '');
            for (const ways of ['queued,first-run,tabs,notice scripts/narrow-words-cdp.mjs', 'one,long,many scripts/dashboard-badge-cdp.mjs']) expect(text, file).toContain(`scripts/ci/each-way.mjs ${ways}`);
        }
    });
});
