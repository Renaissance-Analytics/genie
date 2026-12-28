import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    APP_ALSO, bundled, BROWSER_NOTICES, crateParts, kindsIn, LAUNCHER_ALSO, noticesText, npmParts, packageOf, problemsOf, readRules, satisfied, unlisted, type LicenceRules, type ThirdParty,
} from '../scripts/third-party-notices.mjs';

/**
 * WHAT OTHERS MADE, WITH THEIR LICENCES (Tynn #1202). The list is made at build time from the modules the bundler really put in
 * and the packages really packed, never from package.json alone. A part with no licence text, or under a licence nobody has
 * allowed, fails the build. The same commit gives the same bytes on every system: the file counts in the tracks' fingerprints.
 */
const MIT = (who: string) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software, subject to:\n\nThe above copyright notice and this permission notice shall be included in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.`;
const RULES: LicenceRules = { allowed: ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0'], accepted: {} };
const part = (over: Partial<ThirdParty> = {}): ThirdParty => ({ from: 'npm', name: 'alpha', version: '1.0.0', licence: 'MIT', texts: [{ file: 'LICENSE', text: MIT('Alpha') }], ...over });
const BACK = String.fromCharCode(92);

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'third-party-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const put = (path: string, body: string | object) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), typeof body === 'string' ? body : JSON.stringify(body)); };
const pkg = (at: string, name: string, version: string, licence: string | undefined, text?: string) => {
    put(`${at}/package.json`, { name, version, ...(licence ? { license: licence } : {}) });
    if (text !== undefined) put(`${at}/LICENSE`, text);
};

describe('which package a bundled module is from', () => {
    it.each([
        [['C:', 'work', 'genie', 'node_modules', '@scope', 'one', 'dist', 'a.js'].join(BACK), 'node_modules/@scope/one'],
        ['/work/genie/node_modules/two/index.js?commonjs-proxy', 'node_modules/two'],
        ['\0/work/genie/node_modules/two/index.js?commonjs-module', 'node_modules/two'],
        ['/work/genie/node_modules/two/node_modules/three/x.js', 'node_modules/two/node_modules/three'],
    ])('%s', (id, at) => { expect(packageOf(id)).toEqual({ dir: at }); });

    it('Genie\'s own are nobody else\'s, and what the bundler adds itself is the bundler\'s', () => {
        for (const id of ['/work/genie/src/main/main.ts', '/work/genie/packages/sdk/src/index.ts', '\0/work/genie/src/x.cjs?commonjs-module']) expect(packageOf(id), id).toBeNull();
        expect(packageOf('\0vite/preload-helper.js')).toEqual({ dir: 'node_modules/vite', helper: true });
        expect(packageOf('\0rolldown/runtime.js')).toEqual({ dir: 'node_modules/rolldown', helper: true });
        expect(packageOf('\0somebody:else')).toEqual({ unknown: '\0somebody:else' });
    });

    it('a module the bundler dropped is not in the build; a style sheet and Tailwind\'s own output are', () => {
        const chunk = { type: 'chunk', modules: { '/w/node_modules/kept/a.js': { renderedLength: 12 }, '/w/node_modules/dropped/a.js': { renderedLength: 0 }, '\0somebody:else': { renderedLength: 3 } } };
        const css = { type: 'asset', fileName: 'assets/index.css', source: '/*! tailwindcss v4.3.3 | MIT License */.a{}' };
        expect(bundled({ 'a.js': chunk, 'assets/index.css': css }, ['/w/node_modules/styled/styles.css', '/w/node_modules/dropped/a.js'])).toEqual({
            packages: ['node_modules/kept', 'node_modules/styled', 'node_modules/tailwindcss'], helpers: [], unknown: ['\0somebody:else'],
        });
    });
});

describe('the list, from what is bundled and what is packed', () => {
    beforeEach(() => {
        pkg('node_modules/packed', 'packed', '2.0.0', 'MIT', MIT('Packed'));
        pkg('node_modules/inlined', 'inlined', '3.0.0', 'MIT', MIT('Inlined'));
        pkg('node_modules/unused-dev', 'unused-dev', '1.0.0', 'MIT', MIT('Unused'));
        pkg('node_modules/native', 'native', '4.0.0', 'MIT', MIT('Native'));
        pkg('node_modules/vite', 'vite', '8.0.0', 'MIT', `${MIT('Vite')}\n\n# Licenses of bundled dependencies\nSomebody else`);
        put('package-lock.json', { packages: {
            '': { name: 'genie' },
            'node_modules/packed': { version: '2.0.0', license: 'MIT' },
            'node_modules/inlined': { version: '3.0.0', dev: true },
            'node_modules/unused-dev': { version: '1.0.0', dev: true },
            'node_modules/native': { version: '4.0.0', license: 'MIT', optionalDependencies: { 'native-win32-x64': '4.0.0', 'native-linux-x64': '4.0.0' } },
            'node_modules/native-win32-x64': { version: '4.0.0', license: 'MIT', os: ['win32'], optional: true },
            'node_modules/native-linux-x64': { version: '4.0.0', license: 'MIT', os: ['linux'], optional: true },
        } });
    });
    const bundles = () => [{ packages: ['node_modules/inlined', 'node_modules/packed'], helpers: ['node_modules/vite'], unknown: [] }];

    it('holds what is packed and what is bundled, not a build tool nobody gets', () => {
        expect(npmParts({ root: dir, bundles: bundles() }).map((p) => `${p.name} ${p.version}`)).toEqual(['inlined 3.0.0', 'native 4.0.0', 'native-linux-x64 4.0.0', 'native-win32-x64 4.0.0', 'packed 2.0.0', 'vite 8.0.0']);
    });

    it('a package for one system is listed on every system, under its parent\'s licence', () => {
        const win = npmParts({ root: dir, bundles: bundles() }).find((p) => p.name === 'native-win32-x64');
        expect(win).toMatchObject({ licence: 'MIT', of: 'native 4.0.0', texts: [{ text: MIT('Native') }] });
    });

    it('of the bundler only its own helper is in, so only its own licence', () => {
        expect(npmParts({ root: dir, bundles: bundles() }).find((p) => p.name === 'vite')?.texts.map((t) => t.text)).toEqual([MIT('Vite')]);
    });

    it('is the same whatever order the bundler named things in, and whatever the line endings', () => {
        const now = bundles();
        const text = () => noticesText({ parts: npmParts({ root: dir, bundles: now }), rules: RULES, whose: 'Genie', source: 'here' });
        const one = text();
        expect(one).toContain(MIT('Packed'));
        now[0]!.packages.reverse();
        put('node_modules/packed/LICENSE', `\uFEFF${MIT('Packed').replaceAll('\n', '\r\n')}\r\n\r\n`);
        expect(text()).toBe(one);
        expect(one).not.toContain('\r');
        for (const path of [dir, dir.replaceAll(BACK, '/')]) expect(one).not.toContain(path);
    });
});

describe('the file', () => {
    it('names every part with its licence, and gives each text once with the names it is for', () => {
        const same = [{ file: 'LICENSE', text: MIT('One Author') }];
        const text = noticesText({ parts: [part({ name: 'beta', texts: same }), part({ name: 'gamma', version: '2.0.0', texts: [{ file: 'LICENSE', text: MIT('One Author').replaceAll('\n\n', '\n') }] }), part()], rules: RULES, whose: 'The window', source: 'Its source is at the registry.' });
        for (const s of ['The window', 'Its source is at the registry.', '\nalpha 1.0.0: MIT\n', '\nbeta 1.0.0: MIT\n', '\ngamma 2.0.0: MIT\n', '\nbeta 1.0.0\ngamma 2.0.0\n']) expect(text).toContain(s);
        expect(text.split('Copyright (c) One Author')).toHaveLength(2);
        expect(text.split('Copyright (c) Alpha')).toHaveLength(2);
    });

    it('the browser\'s says where its parts are listed: it has no program of its own', () => {
        expect(BROWSER_NOTICES).toContain('Third-party notices');
        expect(BROWSER_NOTICES).toContain('no program of its own');
        expect(BROWSER_NOTICES).not.toContain('\r');
    });

    it('a packed package the file does not name is found', () => {
        pkg('app/node_modules/alpha', 'alpha', '1.0.0', 'MIT');
        pkg('app/node_modules/alpha/node_modules/@s/deep', '@s/deep', '5.0.0', 'MIT');
        put('app/node_modules/alpha/dist/package.json', { type: 'module' });
        const text = noticesText({ parts: [part()], rules: RULES, whose: 'x', source: 'y' });
        expect(unlisted(join(dir, 'app/node_modules'), text)).toEqual(['@s/deep 5.0.0']);
        expect(unlisted(join(dir, 'app/node_modules'), noticesText({ parts: [part(), part({ name: '@s/deep', version: '5.0.0' })], rules: RULES, whose: 'x', source: 'y' }))).toEqual([]);
    });
});

describe('the build stops', () => {
    it('at a licence nobody has allowed, a part with no licence text, and one whose text is not whole', () => {
        expect(problemsOf([part()], RULES)).toEqual([]);
        const one = (over: Partial<ThirdParty>) => problemsOf([part(over)], RULES).join('\n');
        expect(one({ licence: 'MPL-2.0' })).toMatch(/npm:alpha@1[.]0[.]0.*MPL-2[.]0.*not on the allowed list/);
        expect(one({ texts: [] })).toMatch(/npm:alpha@1[.]0[.]0.*no licence text/);
        expect(one({ texts: [{ file: 'NOTICE', text: 'Alpha, by Alpha' }] })).toMatch(/no licence text/);
        expect(one({ texts: [{ file: 'LICENSE', text: 'MIT License. Permission is hereby granted, free of charge.' }] })).toMatch(/not whole/);
        expect(one({ licence: null, texts: [{ file: 'LICENSE', text: 'All rights reserved.' }] })).toMatch(/names no licence/);
    });

    it('a part that names no licence but carries a whole one is under that one, and the file says so', () => {
        expect(problemsOf([part({ licence: null })], RULES)).toEqual([]);
        expect(noticesText({ parts: [part({ licence: null })], rules: RULES, whose: 'x', source: 'y' })).toContain('\nalpha 1.0.0: MIT (by its licence text)\n');
    });

    const MPL = { licence: 'MPL-2.0', texts: [{ file: 'LICENSE', text: 'Mozilla Public License Version 2.0, whole' }] };

    it('until a person accepts that exact version, and the file then says why', () => {
        const rules = { ...RULES, accepted: { 'npm:alpha@1.0.0': { licence: 'MPL-2.0', reason: 'Genie ships it unchanged.' } } };
        expect(problemsOf([part(MPL)], rules)).toEqual([]);
        expect(problemsOf([part({ ...MPL, version: '1.0.1' })], rules)).toHaveLength(1);
        expect(problemsOf([part({ ...MPL, from: 'crate' })], rules)).toHaveLength(1);
        const text = noticesText({ parts: [part(MPL)], rules, whose: 'x', source: 'y' });
        expect(text).toContain('\nalpha 1.0.0: MPL-2.0. Genie ships it unchanged.\n');
        expect(text).toContain('Mozilla Public License Version 2.0, whole');
    });

    it('a part is accepted under one licence, for itself alone', () => {
        const rules = { ...RULES, accepted: { 'npm:alpha@1.0.0': { licence: 'Unicode-3.0', reason: 'Its text is below.' } } };
        // Another part under the same licence still stops the build, and so does the same part under another one.
        const other = problemsOf([part({ ...MPL, licence: 'Unicode-3.0', name: 'beta' })], rules);
        expect(other).toHaveLength(1);
        expect(other.join()).toMatch(/npm:beta@1[.]0[.]0.*Unicode-3[.]0, is not on the allowed list/);
        expect(problemsOf([part(MPL)], rules).join()).toMatch(/MPL-2[.]0.*accepted under Unicode-3[.]0/);
        expect(problemsOf([part({ ...MPL, licence: '(MIT OR Apache-2.0) AND Unicode-3.0' })], rules)).toEqual([]);
    });

    it('accepted is not enough where there is no text: that comes from its own repository, or the build stops', () => {
        const accepted = { licence: 'MIT', reason: 'Its text is the one of its repository.' };
        expect(problemsOf([part({ texts: [] })], { ...RULES, accepted: { 'npm:alpha@1.0.0': accepted } }).join()).toMatch(/no licence text/);
        const upstream = { file: 'alpha.txt', from: 'https://example.test/LICENSE', sha256: 'x', text: MIT('Upstream') };
        const rules = { ...RULES, accepted: { 'npm:alpha@1.0.0': { ...accepted, upstream } } };
        expect(problemsOf([part({ texts: [] })], rules)).toEqual([]);
        const text = noticesText({ parts: [part({ texts: [] })], rules, whose: 'x', source: 'y' });
        expect(text).toContain(MIT('Upstream'));
        expect(text).toContain('\nalpha 1.0.0: MIT. Its text is the one of its repository.\n');
    });

    describe('a licence that is declared, with no text published', () => {
        const SPDX = MIT('<year> <copyright holders>');
        const FROM = 'https://example.test/spdx/MIT.txt';
        const declared = { packageJson: 'a'.repeat(64), standard: { file: 'spdx-MIT.txt', from: FROM, sha256: 'x', text: SPDX } };
        const accept = (over: object = {}): LicenceRules => ({ ...RULES, accepted: { 'npm:alpha@1.0.0': { licence: 'MIT', declared, ...over } } });
        const bare = (over: Partial<ThirdParty> = {}) => part({ texts: [], manifest: { sha256: declared.packageJson, author: 'A. Author', repository: 'someone/alpha' }, ...over });
        const why = (over: Partial<ThirdParty> = {}, rules = accept()) => problemsOf([bare(over)], rules).join();

        it('is accepted for one exact version', () => {
            expect(why()).toBe('');
            expect(why({ version: '1.0.1' })).toMatch(/npm:alpha@1[.]0[.]1.*no licence text/);
        });

        it('and stops again when another licence is declared', () => {
            expect(why({ licence: 'ISC' })).toMatch(/declares ISC.*accepted as declaring MIT/);
            expect(why({ licence: 'MIT OR GPL-3.0' })).toMatch(/declares MIT OR GPL-3[.]0/);
            expect(why({ licence: null })).toMatch(/declares no licence/);
        });

        it('and stops again when its package.json is another file', () => {
            expect(why({ manifest: { sha256: 'b'.repeat(64), author: 'A. Author' } })).toMatch(/package[.]json is not the one it was accepted from/);
            expect(why({ manifest: undefined })).toMatch(/package[.]json is not the one it was accepted from/);
        });

        it('and is out of date once there is a text, in the package or from its publisher', () => {
            expect(why({ texts: [{ file: 'LICENSE', text: MIT('Alpha') }] })).toMatch(/out of date/);
            expect(why({ texts: [{ file: 'NOTICE', text: MIT('Alpha') }] })).toMatch(/out of date/);
            expect(why({}, accept({ upstream: { file: 'alpha.txt', from: FROM, sha256: 'x', text: MIT('Alpha') } }))).toMatch(/out of date/);
        });

        it('and is only for a licence of the general list', () => {
            expect(why({ licence: 'MPL-2.0' }, accept({ licence: 'MPL-2.0' }))).toMatch(/MPL-2[.]0 is not on the allowed list/);
        });

        it('a package with no text that nobody named still stops the build', () => {
            expect(problemsOf([bare(), bare({ name: 'beta' })], accept())).toEqual(['npm:beta@1.0.0: brings no licence text']);
        });

        it('the list says what is so, and marks the standard text as not the package\'s own', () => {
            const text = noticesText({ parts: [bare(), part({ name: 'beta', texts: [{ file: 'LICENSE', text: SPDX }] })], rules: accept(), whose: 'x', source: 'y' });
            expect(text).toContain('\nalpha 1.0.0: MIT. Its publisher declares the MIT licence and publishes no licence text.\n');
            const at = text.indexOf('\nalpha 1.0.0\n');
            expect(at).toBeGreaterThan(0);
            const section = text.slice(at);
            for (const s of ['\nAuthor: A. Author\n', '\nRepository: someone/alpha\n', 'Its publisher declares the MIT licence and publishes no licence text.', 'This is the standard MIT text from SPDX, not the package\'s own:', FROM, SPDX]) expect(section, s).toContain(s);
            // Beside a package whose own file has the same words, it stays apart.
            expect(text.split('Copyright (c) <year> <copyright holders>')).toHaveLength(3);
            expect(text.slice(0, at)).toContain('\nbeta 1.0.0\n');
            // What package.json does not say is not said; what it says as an object stays as it is written there.
            const less = noticesText({ parts: [bare({ manifest: { sha256: declared.packageJson, repository: { type: 'git', url: 'u' } } })], rules: accept(), whose: 'x', source: 'y' });
            expect(less).not.toContain('Author:');
            expect(less).toContain('\nRepository: {"type":"git","url":"u"}\n');
        });

        it('its package.json is read as it is, and the standard text is held to its hash and its licence', () => {
            const body = '{ "name": "bare", "version": "1.0.0", "license": "MIT", "author": "A. Author", "repository": "someone/bare" }\n';
            const sha = (s: string) => createHash('sha256').update(s).digest('hex');
            put('node_modules/bare/package.json', body);
            put('package-lock.json', { packages: { '': {}, 'node_modules/bare': { version: '1.0.0' } } });
            expect(npmParts({ root: dir, bundles: [] })).toEqual([{ from: 'npm', name: 'bare', version: '1.0.0', licence: 'MIT', texts: [], manifest: { sha256: sha(body), author: 'A. Author', repository: 'someone/bare' } }]);
            const write = (text: string, sha256: string) => {
                put('scripts/third-party-licences/spdx-MIT.txt', text);
                put('scripts/third-party-licences.json', { allowed: ['MIT'], accepted: { 'npm:bare@1.0.0': { licence: 'MIT', declared: { packageJson: sha(body), standard: { file: 'spdx-MIT.txt', from: FROM, sha256 } } } } });
                return readRules(dir);
            };
            const good = write(SPDX, sha(SPDX));
            expect(good.problems).toEqual([]);
            expect(problemsOf(npmParts({ root: dir, bundles: [] }), good.rules)).toEqual([]);
            expect(write(SPDX, '0'.repeat(64)).problems.join()).toMatch(/npm:bare@1[.]0[.]0.*spdx-MIT[.]txt is not the file/);
            expect(write('Another text', sha('Another text')).problems.join()).toMatch(/spdx-MIT[.]txt is not the MIT text/);
        });
    });

    it('a text from a repository is the very file it was taken from, by its hash', () => {
        const kept = `${MIT('Upstream')}\n`;
        const write = (sha256: string) => {
            put('scripts/third-party-licences/alpha.txt', kept);
            put('scripts/third-party-licences.json', { allowed: ['MIT'], accepted: { 'npm:alpha@1.0.0': { licence: 'MIT', reason: 'r.', upstream: { file: 'alpha.txt', from: 'https://example.test', sha256 } } } });
        };
        write(createHash('sha256').update(kept).digest('hex'));
        expect(readRules(dir).problems).toEqual([]);
        expect(readRules(dir).rules.accepted['npm:alpha@1.0.0']?.upstream?.text).toBe(MIT('Upstream'));
        write('0'.repeat(64));
        expect(readRules(dir).problems.join()).toMatch(/npm:alpha@1[.]0[.]0.*alpha[.]txt is not the file/);
    });

    it.each([
        ['MIT', true], ['MIT OR Apache-2.0', true], ['MIT/Apache-2.0', true], ['Unlicense OR MIT', true], ['MPL-2.0', false],
        ['(MIT OR Apache-2.0) AND Unicode-3.0', false], ['Apache-2.0 AND ISC', true], ['MPL-2.0 OR MIT AND ISC', true], ['MIT AND GPL-3.0 OR GPL-2.0', false],
        ['Apache-2.0 WITH LLVM-exception', false], ['Apache-2.0 WITH LLVM-exception OR MIT', true], ['', false], ['(MIT', false],
    ])('the expression "%s" is allowed: %s', (expression, ok) => { expect(satisfied(expression, RULES.allowed)).toBe(ok); });

    it('the kind of a text is read from its whole wording', () => {
        expect(kindsIn(MIT('A'))).toEqual(['MIT']);
        expect(kindsIn(readFileSync('src/core/council/vectors/change-council-LICENSE', 'utf8'))).toEqual(['MIT']);
        const bsd = 'Redistribution and use in source and binary forms, with or without modification, are permitted.';
        expect(kindsIn(`${bsd} THIS SOFTWARE IS PROVIDED "AS IS"`)).toEqual(['BSD-2-Clause']);
        expect(kindsIn(`${bsd} 3. The name of the author may not be used to endorse. PROVIDED \`\`AS IS''`)).toEqual(['BSD-3-Clause']);
        expect(kindsIn(`${bsd} * Neither the name of X nor its contributors may. PROVIDED "AS IS"`)).toEqual(['BSD-3-Clause']);
        expect(kindsIn('Permission to use, copy, modify, and/or distribute this software. THE SOFTWARE IS PROVIDED "AS IS"')).toEqual(['ISC']);
        expect(kindsIn('MIT')).toEqual([]);
    });
});

describe('the launcher\'s crates', () => {
    const crate = (name: string, over: object = {}) => {
        put(`crates/${name}/LICENSE-MIT`, MIT(name));
        return { id: name, name, version: '1.0.0', license: 'MIT', source: 'registry', manifest_path: join(dir, `crates/${name}/Cargo.toml`), targets: [{ kind: ['lib'] }], ...over };
    };
    const normal = (pkgId: string) => ({ pkg: pkgId, dep_kinds: [{ kind: null }] });
    const meta = (own: string) => ({
        packages: [crate('launcher', { source: null }), crate('shared'), crate('deep'), crate(own), crate('derive', { targets: [{ kind: ['proc-macro'] }] }), crate('only-derive'), crate('build-tool')],
        resolve: { root: 'launcher', nodes: [
            { id: 'launcher', deps: [normal('shared'), normal(own), normal('derive'), { pkg: 'build-tool', dep_kinds: [{ kind: 'build' }] }] },
            { id: 'shared', deps: [normal('deep')] }, { id: 'deep', deps: [] }, { id: own, deps: [] }, { id: 'derive', deps: [normal('only-derive')] }, { id: 'only-derive', deps: [] }, { id: 'build-tool', deps: [] },
        ] },
    });

    it('are what is linked in on either system, not what only builds it, and the same list on both', () => {
        const names = crateParts([meta('windows-only'), meta('linux-only')]).map((p) => p.name);
        expect(names).toEqual(['deep', 'linux-only', 'shared', 'windows-only']);
        expect(crateParts([meta('linux-only'), meta('windows-only')])).toEqual(crateParts([meta('windows-only'), meta('linux-only')]));
    });
});

describe('the list is made by the build', () => {
    it('every bundle records what is in it, and the build ends with the list', () => {
        for (const [config, name] of [['vite.config.ts', 'renderer'], ['vite.main.config.ts', 'main'], ['vite.preload.config.ts', 'preload']] as const) expect(readFileSync(config, 'utf8'), config).toContain(`recordBundle('${name}')`);
        expect(JSON.parse(readFileSync('package.json', 'utf8')).scripts.build).toMatch(/npm run build:preload && node scripts[/]third-party-notices[.]mjs app$/);
    });

    it('every decision names one version, its licence and why, and a kept text names its commit and is that file', () => {
        const { rules, problems } = readRules('.');
        expect(problems).toEqual([]);
        expect(Object.keys(rules.accepted).length).toBeGreaterThan(20);
        for (const [key, a] of Object.entries(rules.accepted)) {
            expect(key).toMatch(/^(?:(?:npm|crate):(?:@[a-z0-9-]+[/])?[a-z0-9_-]+@|go:[a-z0-9.]+(?:[/][A-Za-z0-9._-]+)+@v)[0-9]+[.][0-9]+[.][0-9]+$/);
            expect(a.licence, key).toMatch(/^[A-Za-z0-9.-]+$/);
            if (a.declared) continue;
            expect(a.reason, key).toMatch(/[.]$/);
            // Its repository's file at that version's commit. One is from a later package of the same publisher, and says so.
            if (key === 'npm:@particle-academy/fancy-diff@0.5.1') {
                expect(a.upstream?.from).toBe('https://registry.npmjs.org/@particle-academy/fancy-diff/-/fancy-diff-0.7.0.tgz');
                expect(a.reason).toContain('version 0.7.0');
            } else if (a.upstream) expect(a.upstream.from, key).toMatch(/^https:[/][/]github[.]com[/][^/]+[/][^/]+[/]blob[/][0-9a-f]{40}[/]LICENSE$/);
        }
    });

    it('one package is accepted as declared without a text, and fancy-auto-common says its text came later', () => {
        const { accepted } = readRules('.').rules;
        expect(Object.keys(accepted).filter((k) => accepted[k]?.declared)).toEqual(['npm:lazy-val@1.0.5']);
        expect(accepted['npm:lazy-val@1.0.5']).toEqual({ licence: 'MIT', declared: {
            packageJson: 'a5096f95098452cf6fe5c8ac9be8f13f59ab7c9f605ba5ef92c91b2c505744f0',
            standard: {
                file: 'spdx-MIT.txt', from: 'https://raw.githubusercontent.com/spdx/license-list-data/31ba1a50e5397e00a304dbadc76531740e89ee48/text/MIT.txt',
                sha256: 'b05785f9f18e6716bab63424b11454513b9943a222595b70411009202fc592b5', text: expect.stringContaining('Copyright (c) <year> <copyright holders>'),
            },
        } });
        const common = accepted['npm:@particle-academy/fancy-auto-common@0.2.0'];
        expect(common?.reason).toContain('added after version 0.2.0');
        expect(common?.upstream?.from).toContain('/blob/9896def487011fa3f2563dd9ac78fa134a207adf/');
    });

    it('nothing among the packages packed whole is left undecided', () => {
        const parts = npmParts({ root: '.', bundles: [] });
        expect(parts.map((p) => p.name)).toContain('lazy-val');
        expect(problemsOf(parts, readRules('.').rules)).toEqual([]);
    });

    it('option-ext (MPL-2.0) says where its source is, and is shipped as it was published', () => {
        const mpl = readRules('.').rules.accepted['crate:option-ext@0.2.0'];
        expect(mpl?.reason).toContain('https://crates.io/crates/option-ext/0.2.0');
        expect(mpl?.reason).toContain('unchanged');
        // cargo takes it from the registry by this checksum, and nothing puts another in its place.
        const lock = readFileSync('native/launcher/Cargo.lock', 'utf8').replaceAll('\r\n', '\n');
        expect(lock).toContain('name = "option-ext"\nversion = "0.2.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "04744f49eae99ab78e0d5c0b603ab218f515ea8cfe5a456d7629ad883a3b6e7d"');
        for (const f of ['native/launcher/Cargo.toml', 'native/launcher/.cargo/config.toml']) expect(readFileSync(f, 'utf8'), f).not.toMatch(/^ *[[](?:patch|replace|source|paths)/m);
    });

    it('where the parts that are not from the registry are from is said: Go in Caddy, and Rust itself', () => {
        expect(APP_ALSO).toContain('"in Caddy" are the Go modules');
        expect(LAUNCHER_ALSO).toContain('"in the Rust standard library"');
        const script = readFileSync('scripts/third-party-notices.mjs', 'utf8').replaceAll('\r\n', '\n');
        for (const [fn, line] of [['writeAppNotices', 'APP_ALSO'], ['writeLauncherNotices', 'LAUNCHER_ALSO']] as const) expect(script.slice(script.indexOf(`export function ${fn}`)).split('\n}\n')[0], fn).toContain(`also: ${line}`);
        expect(noticesText({ parts: [part()], rules: RULES, whose: 'x', source: 'y', also: 'Said plainly.' })).toContain('\nSaid plainly.\n');
        expect(script).not.toContain('not listed here one by one');
    });

    it('the allowed kinds are the four families whose only ask is their notice', () => {
        expect(JSON.parse(readFileSync('scripts/third-party-licences.json', 'utf8')).allowed).toEqual(RULES.allowed);
    });
});
