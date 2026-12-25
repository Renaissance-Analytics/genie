import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noticeFile } from '../src/core/compliance/content/notices.js';
import { LICENSOR } from '../src/core/licensor.js';
import { clientBuilderConfig } from '../scripts/track-packages.mjs';
import { licenceFor, NOTICE_PARTS, rootNotice } from '../scripts/write-notices.js';
import { putHostIdentity } from './helpers/host-build.js';

/**
 * GENIE'S LICENCE, AND OTHER PEOPLE'S (Tynn #1202). Every package carries LICENSE and NOTICE; what others made keeps its own
 * licence and notice; nothing calls Genie open source; the licensor's name is written once. What a BUILT package holds is read
 * by the rows packed-tree, packed-tree-* and track-manifest, and what is installed by launcher-install.
 */
const require = createRequire(import.meta.url);
const text = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8').replaceAll('\r\n', '\n') : '');
const oneLine = (s: string) => s.replace(/\s+/g, ' ');
const POLYFORM = '# PolyForm Noncommercial License 1.0.0';
const EXCEPTION = 'Exception: the compliance content';
const PARTS = ['src/core/council/vectors/change-council-LICENSE', 'src/renderer/fonts/OFL.txt', 'src/renderer/sounds/LICENSE-kenney-cc0.txt'];

describe('third-party parts keep their own licences', () => {
    it('LICENSE says so in Genie\'s own words, before the PolyForm text', () => {
        const licence = text('LICENSE');
        const ours = oneLine(licence.slice(0, licence.indexOf(POLYFORM)));
        for (const s of ['Third-party parts', 'stay under their own licences, not this one', 'change-council (MIT)', 'the sounds by Kenney (CC0)', 'the Geist fonts (SIL Open Font License 1.1)', 'Caddy (Apache License 2.0)', 'Their notices are in the NOTICE file beside this one.']) expect(ours, s).toContain(s);
    });

    it('NOTICE carries each one\'s licence whole, and the compliance content\'s notice', () => {
        const notice = text('NOTICE');
        expect([...NOTICE_PARTS].sort()).toEqual(PARTS);
        for (const p of PARTS) expect(notice, p).toContain(text(p).trim());
        expect(notice).toContain(noticeFile().trim());
        for (const s of ['MIT License', 'Creative Commons Zero, CC0', 'SIL OPEN FONT LICENSE Version 1.1', 'LICENSE.caddy.txt', 'LICENSE.electron.txt', 'LICENSES.chromium.html', 'THIRD-PARTY-NOTICES']) expect(notice, s).toContain(s);
    });

    it('NOTICE is what `npm run write:notices` writes: one text, not two', () => {
        expect(text('NOTICE').length).toBeGreaterThan(5000);
        expect(text('NOTICE')).toBe(rootNotice(text));
    });
});

/** What is no part of the repository: installed, built, or a run's own output. */
const NOT_OURS = new Set(['node_modules', 'dist', 'out', 'release', '.git', 'ci-out', 'sandbox', 'v1-installers', '.patch', 'test-results', 'playwright-report', '.vite', 'target', 'target-l3', 'target-l6']);
function files(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const path = dir === '.' ? e.name : `${dir}/${e.name}`;
        if (NOT_OURS.has(e.name) || e.isSymbolicLink()) return [];
        return e.isDirectory() ? files(path) : e.isFile() ? [path] : [];
    });
}
const READABLE = /(?:^|\/)(?:LICENSE|NOTICE)$|\.(?:md|txt|json|ya?ml|toml|html|css|nsh|rs|sh|ps1|[cm]?[jt]sx?)$/i;
const linesWith = (what: Pick<RegExp, 'test'>) => files('.').filter((f) => READABLE.test(f)).flatMap((f) => text(f).split('\n').flatMap((line, i) => (what.test(line) ? [{ file: f, line: i + 1, text: line.trim() }] : [])));

describe('the licensor\'s name', () => {
    // The person's answer, 2026-12-23.
    it('is Renaissance Analytics in each licence file, and the name before it is nowhere', () => {
        expect(LICENSOR).toBe('Renaissance Analytics');
        expect(text('LICENSE').split('\n')[1]).toBe('Copyright (c) 2026 Renaissance Analytics');
        const credit = "produced with OpenAI Codex for Renaissance Analytics, revised by Genie's maintainers";
        for (const f of ['LICENSE', 'NOTICE', 'src/core/compliance/content/NOTICE']) expect(text(f).split('\n').map((l) => l.trim()), f).toContain(credit);
        // A GitHub login in the tests is not the licensor.
        expect(linesWith(/wish ?born/i).filter((l) => !l.file.startsWith('test/')).map((l) => `${l.file}:${l.line}`)).toEqual([]);
    }, 60_000);

    it('is written by hand in one place; the rest is written from it', () => {
        // Genie's signer has the same name. These name who signs the programs, and one of them the installer's copyright line.
        const signer = ['.github/workflows/release.yml', 'electron-builder.yml', 'scripts/verify-track-signatures.ps1', 'scripts/verify-windows-signatures.ps1', 'scripts/win-sign-plan.mjs'];
        const places = [...new Set(linesWith(new RegExp(LICENSOR)).map((l) => l.file))].filter((f) => !/^(?:test|docs)\//.test(f)).sort();
        expect(places).toEqual([...signer, 'LICENSE', 'NOTICE', 'src/core/compliance/content/NOTICE', 'src/core/licensor.ts'].sort());
    }, 60_000);

    it('is never cut in two by the end of a line, where a change of it would miss it', () => {
        const licence = text('LICENSE');
        expect(oneLine(licence).split(LICENSOR).length).toBe(licence.split(LICENSOR).length);
    });

    it('is on the copyright line of the installed programs, as in LICENSE', () => {
        const base = require('js-yaml').load(text('electron-builder.yml')) as Record<string, unknown>;
        expect(base['copyright']).toBe(text('LICENSE').split('\n')[1]);
    });

    it('changed, it changes everywhere in Genie\'s own words and nowhere in the PolyForm text', () => {
        const before = text('LICENSE');
        const after = licenceFor(before, 'Orbit Tools Ltd');
        expect(after).not.toContain(LICENSOR);
        expect(after.split('Orbit Tools Ltd').length).toBe(before.split(LICENSOR).length);
        const polyform = (s: string) => s.slice(s.indexOf(POLYFORM), s.indexOf(EXCEPTION));
        expect(polyform(after)).toBe(polyform(before));
        // The PolyForm text names a company of its own: a licensor called so leaves it as it is.
        const same = licenceFor(before, 'Yoyodyne');
        expect(polyform(before)).toContain('Yoyodyne, Inc.');
        expect(polyform(licenceFor(same, 'Orbit Tools Ltd'))).toBe(polyform(before));
        // A new name that holds the old one is not put in twice, and the old one can be put back.
        const longer = licenceFor(before, `${LICENSOR} Ltd`);
        expect(longer).toContain(`${LICENSOR} Ltd`);
        expect(licenceFor(longer, `${LICENSOR} Ltd`)).toBe(longer);
        expect(licenceFor(longer, LICENSOR)).toBe(before);
        expect(rootNotice(text, 'Orbit Tools Ltd')).toContain('for Orbit Tools Ltd,');
        expect(rootNotice(text, 'Orbit Tools Ltd')).not.toContain(LICENSOR);
    });
});

describe('everyone may use Genie for free', () => {
    const PERMISSION = 'Added permission: free use for everyone';
    const licence = text('LICENSE');
    const permission = licence.indexOf(`\n${PERMISSION}\n`);
    const conditions = licence.indexOf('\nAdded conditions: no rebranding\n');
    const opening = oneLine(licence.slice(0, permission));

    it('the added permission is there in the words the person approved, before the conditions', () => {
        expect(permission).toBeGreaterThan(0);
        expect(conditions).toBeGreaterThan(permission);
        expect(licence.indexOf(`\n${POLYFORM}\n`)).toBeGreaterThan(conditions);
        expect(oneLine(licence.slice(permission, conditions)).trim()).toBe(`${PERMISSION} Anyone, companies included, may install and use Genie for free, also at work and for paid work. This does not allow selling Genie, or offering it or a changed copy as a paid product or service.`);
    });

    it('the opening says so too, and does not forbid commercial use', () => {
        expect(permission).toBeGreaterThan(0);
        expect(opening).not.toMatch(/commercial (?:use|purpose)/i);
        for (const s of ['Everyone may use Genie for free.', 'Reading, changing and sharing it is under the PolyForm Noncommercial License 1.0.0.', `Selling Genie, or offering it as a paid product or service, needs a separate written agreement with ${LICENSOR}.`]) expect(opening).toContain(s);
    });

    it('the opening says which text counts', () => {
        expect(permission).toBeGreaterThan(0);
        expect(opening).toContain('The PolyForm text, the added permission and the added conditions below apply together. Where the PolyForm text is narrower than the added permission, the added permission counts.');
    });
});

/** The words, however they are written. `openSource` is a name in the code (a source that is opened), not text. */
const OPEN_SOURCE = { test: (line: string) => (line.match(/open[- ]?sourced?\b/gi) ?? []).some((said) => !said.startsWith('openSource')) };

describe('what Genie is called', () => {
    it.each(['open source', 'open-source', 'Open Source', 'opensource', 'open-sourced'])('"%s" is found in a text', (said) => {
        expect(OPEN_SOURCE.test(`Genie is ${said}.`)).toBe(true);
        expect(OPEN_SOURCE.test(`this.#openSource = openSource; // ${said}`)).toBe(true);
    });

    it('the identifier openSource is not text', () => {
        expect(OPEN_SOURCE.test('constructor(openSource?: BlobOpener) { this.#openSource = openSource; }')).toBe(false);
    });

    it('no text calls it open source: the only one that says the words is LICENSE, to say it is not', () => {
        // The texts of Caddy's modules are other people's licences, kept word for word (Tynn #1224): they say nothing of Genie.
        const said = linesWith(OPEN_SOURCE).filter((l) => !l.file.startsWith('test/') && l.file !== 'scripts/caddy-modules.json');
        expect(said.map((l) => `${l.file}: ${l.text}`)).toEqual([
            'LICENSE: This makes Genie\'s source available to everyone. It is not an "open source"',
            'LICENSE: licence as the Open Source Initiative defines one, because it does not let',
        ]);
    }, 60_000);

    it('package.json names the licence in npm\'s form for one with added conditions, and the lockfile agrees', () => {
        // Not the bare SPDX id: the conditions in LICENSE are part of the licence, and the id alone would leave them out.
        expect(JSON.parse(text('package.json')).license).toBe('SEE LICENSE IN LICENSE');
        expect(JSON.parse(text('package-lock.json')).packages[''].license).toBe('SEE LICENSE IN LICENSE');
    });
});

describe('the files get into what is installed', () => {
    const base = require('js-yaml').load(text('electron-builder.yml')) as Record<string, unknown>;

    it('electron-builder puts the list of third-party parts beside the app too, and beside the launcher the single app holds', () => {
        const app = { from: 'build/third-party/THIRD-PARTY-NOTICES', to: 'THIRD-PARTY-NOTICES' };
        for (const config of [base, clientBuilderConfig(base)]) expect(config['extraResources']).toEqual(expect.arrayContaining([app]));
        expect(base['extraResources']).toEqual(expect.arrayContaining([
            { from: 'build/runtime', to: 'runtime', filter: ['caddy', 'caddy.exe', 'LICENSE.caddy.txt', 'NOTICE.caddy.txt'] },
            { from: 'build/win-launcher', to: 'bin', filter: ['genie-launch.exe', 'THIRD-PARTY-NOTICES'] },
        ]));
    });

    it('electron-builder puts both beside the app, in the single app and in the client', () => {
        const both = [{ from: 'LICENSE', to: 'LICENSE' }, { from: 'NOTICE', to: 'NOTICE' }];
        for (const config of [base, clientBuilderConfig(base)]) expect(config['extraResources']).toEqual(expect.arrayContaining(both));
    });

    it('the installer and the bridge put all three beside the launcher', () => {
        const script = text('scripts/build-track-packages.mjs');
        for (const fn of ['installer', 'bridge']) {
            const body = script.slice(script.indexOf(`async function ${fn}(a)`)).split('\n}\n')[0]!;
            expect(body, fn).toMatch(/await copyLicences\(ROOT, dir\);\s+await launcherNotices\(\{ from, to: dir, platform, arch \}\);[\s\S]*prepackaged: dir/);
        }
    });

    it('are the same bytes on every system', () => {
        for (const f of ['LICENSE', 'NOTICE']) expect(text('.gitattributes').split('\n')).toContain(`/${f} text eol=lf`);
    });
});

describe('a changed licence is released', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'licence-1202-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
    const put = (path: string, body: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), body); };
    const fingerprints = () => {
        const run = spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('scripts/track-release-plan.ts'), 'fingerprints', '--out', 'fp.json'], { cwd: dir, encoding: 'utf8' });
        expect(run.status, run.stdout + run.stderr).toBe(0);
        return JSON.parse(readFileSync(join(dir, 'fp.json'), 'utf8')) as Record<string, string>;
    };

    it.each(['LICENSE', 'NOTICE'])('%s is part of every track\'s fingerprint, so no track is skipped with an old one', (name) => {
        for (const [path, body] of Object.entries({ 'dist/main/host.js': '', 'dist/main/main.js': '', 'package.json': '{}', 'package-lock.json': '{}', 'build/tray-icon.png': 'png', LICENSE: 'one', NOTICE: 'one' })) put(path, body);
        putHostIdentity(join(dir, 'dist/main'), ['host.js']);
        const before = fingerprints();
        expect(Object.keys(before).sort()).toEqual(['browser', 'client', 'host', 'launcher']);
        expect(fingerprints(), 'CONTROL: nothing changed').toEqual(before);
        put(name, 'two');
        const after = fingerprints();
        expect(Object.keys(before).filter((t) => after[t] === before[t])).toEqual([]);
    }, 60_000);

    it('a changed list of third-party parts releases the tracks that carry it', () => {
        const app = 'build/third-party/THIRD-PARTY-NOTICES';
        for (const [path, body] of Object.entries({ 'dist/main/host.js': '', 'dist/main/main.js': '', 'package.json': '{}', 'package-lock.json': '{}', 'build/tray-icon.png': 'png', LICENSE: 'one', NOTICE: 'one', [app]: 'one', 'scripts/third-party-notices.mjs': 'one', 'scripts/program-parts.mjs': 'one', 'scripts/third-party-licences.json': 'one' })) put(path, body);
        putHostIdentity(join(dir, 'dist/main'), ['host.js']);
        const changed = (path: string) => { const before = fingerprints(); put(path, 'two'); const after = fingerprints(); return Object.keys(before).filter((t) => after[t] !== before[t]).sort(); };
        expect(changed(app)).toEqual(['client', 'host']);
        // The launcher's own list is made from its Cargo.lock and its Rust by these, and needs cargo: they stand for it.
        expect(changed('scripts/third-party-notices.mjs')).toEqual(['launcher']);
        expect(changed('scripts/program-parts.mjs')).toEqual(['launcher']);
        expect(changed('scripts/third-party-licences.json')).toEqual(['launcher']);
    }, 60_000);
});
