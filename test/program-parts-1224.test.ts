import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { caddyParts, caddyProblems, goModulesIn, leftOut, namedIn, readCaddyModules, rustIn, rustParts, rustPartsOf, type CaddyModules } from '../scripts/program-parts.mjs';
import { APP_ALSO, LAUNCHER_ALSO, kindsIn, noticesText, problemsOf, readRules, writeAppNotices, type LicenceRules, type ThirdParty } from '../scripts/third-party-notices.mjs';
import { escaped, goSum, moduleTexts } from '../scripts/write-caddy-modules.js';
import { CADDY_VERSION } from '../src/main/caddy-runtime.js';

/**
 * THE GO MODULES IN CADDY AND THE RUST STANDARD LIBRARY IN THE LAUNCHER HAVE THEIR LICENCES IN THE NOTICES (Tynn #1224), and so
 * has lazy-val. What is there is read from the programs themselves, so a part somebody forgot is one the package check names.
 */
const MIT = (who: string) => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software, subject to:\n\nThe above copyright notice and this permission notice shall be included in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.`;
const RULES: LicenceRules = { allowed: ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0'], accepted: {} };
const COMMIT = 'a1'.repeat(20), OTHER = 'b2'.repeat(20);
const BACK = String.fromCharCode(92);

const varint = (n: number) => { const out: number[] = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) + 128); return Buffer.from([...out, n]); };
/** A program as Go builds one: its record between other bytes, the modules a line each. */
const goProgram = (version: string, lines: string[]) => {
    const record = Buffer.concat([Buffer.alloc(16, 0x30), Buffer.from(lines.map((l) => `${l}\n`).join('')), Buffer.alloc(16, 0xf9)]);
    const head = Buffer.alloc(32);
    Buffer.from('ff20476f206275696c64696e663a0802', 'hex').copy(head);
    return Buffer.concat([Buffer.alloc(64, 1), head, varint(version.length), Buffer.from(version), varint(record.length), record, Buffer.alloc(64, 2)]);
};
const LINES = ['path\tcaddy', 'mod\tcaddy\t(devel)\t', 'dep\texample.test/one\tv1.0.0\th1:one=', 'dep\texample.test/Two/v2\tv2.1.0\th1:two=', 'build\tGOOS=linux'];
const CADDY = goProgram('go1.26.8', LINES);
const launcher = (commit: string, slash = '/') => Buffer.from(`\0\0/rustc/${commit}${slash}library${slash}core${slash}src${slash}fmt.rs\0/rustc/${commit}${slash}library${slash}std\0`);

const part = (over: Partial<ThirdParty> = {}): ThirdParty => ({ from: 'npm', name: 'lazy-val', version: '1.0.5', licence: 'MIT', texts: [{ file: 'LICENSE', text: MIT('Alpha') }], ...over });
const go = (name: string, version: string) => part({ from: 'go', name, version, licence: null, within: 'in Caddy' });
const rust = (commit: string) => part({ from: 'rust', name: 'Rust standard library', version: `1.100.0 (${commit})` });
const notices = (parts: ThirdParty[]) => noticesText({ parts, rules: RULES, whose: 'x', source: 'y' });
const ALL = [part(), go('Go', '1.26.8'), go('example.test/one', 'v1.0.0'), go('example.test/Two/v2', 'v2.1.0'), rust(COMMIT)];

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'program-parts-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const put = (path: string, body: string | Buffer | object) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

describe('what a program says it was made from', () => {
    it('Go: its version, and each module with its version and hash, not the program itself', () => {
        expect(goModulesIn(CADDY)).toEqual({ go: '1.26.8', modules: [{ name: 'example.test/one', version: 'v1.0.0', sum: 'h1:one=' }, { name: 'example.test/Two/v2', version: 'v2.1.0', sum: 'h1:two=' }] });
    });

    it('Go: of a module put in the place of another, the one that is in', () => {
        const program = goProgram('go1.26.8', ['dep\texample.test/one\tv1.0.0', '=>\texample.test/fork\tv1.0.1\th1:fork=']);
        expect(goModulesIn(program).modules).toEqual([{ name: 'example.test/fork', version: 'v1.0.1', sum: 'h1:fork=' }]);
    });

    it('a program with no Go record, or one that names no modules, is refused, not taken as empty', () => {
        expect(() => goModulesIn(Buffer.from('nothing here'))).toThrow(/no Go build record/);
        expect(() => goModulesIn(goProgram('go1.26.8', ['path\tcaddy']))).toThrow(/names no modules/);
    });

    it.each([['Linux', '/'], ['Windows', BACK]])('Rust: the commit its standard library is from, as a program for %s has it', (_os, slash) => {
        expect(rustIn(launcher(COMMIT, slash))).toEqual([COMMIT]);
        expect(rustIn(Buffer.from('/rustc/short/library and nothing else'))).toEqual([]);
    });
});

describe('what the notices leave out', () => {
    it('nothing, when every part has its line and its text', () => {
        expect(leftOut({ notices: notices(ALL), modules: ['lazy-val 1.0.5'], caddy: CADDY, launcher: launcher(COMMIT) })).toEqual([]);
    });

    it.each([
        ['lazy-val', 'lazy-val 1.0.5', /^lazy-val 1[.]0[.]5$/],
        ['a Go module', 'example.test/Two/v2 v2.1.0', /^example[.]test[/]Two[/]v2 v2[.]1[.]0 [(]in Caddy[)]$/],
        ['Go itself', 'Go 1.26.8', /^Go 1[.]26[.]8 [(]in Caddy[)]$/],
        ['Rust', `Rust standard library 1.100.0 (${COMMIT})`, /^Rust standard library [(]a1/],
    ])('%s: it is named when its line is there and its text is not, and when both are gone', (_what, name, said) => {
        const held = { modules: ['lazy-val 1.0.5'], caddy: CADDY, launcher: launcher(COMMIT) };
        const whole = notices(ALL).split('\n');
        for (const gone of [(l: string) => l === name, (l: string) => l === name || l.startsWith(`${name}: `)]) {
            const out = leftOut({ notices: whole.filter((l) => !gone(l)).join('\n'), ...held });
            expect(out).toHaveLength(1);
            expect(out[0]).toMatch(said);
        }
    });

    it('a part listed at another version is left out', () => {
        const program = goProgram('go1.26.8', [...LINES, 'dep\texample.test/three\tv0.1.0\th1:three=']);
        expect(leftOut({ notices: notices([...ALL, go('example.test/three', 'v0.2.0')]), caddy: program })).toEqual(['example.test/three v0.1.0 (in Caddy)']);
        expect(leftOut({ notices: notices(ALL), launcher: launcher(OTHER) })).toEqual([`Rust standard library (${OTHER})`]);
    });

    it('a launcher that does not say its Rust is not taken as holding none', () => {
        expect(leftOut({ notices: notices(ALL), launcher: Buffer.from('a program') }).join()).toMatch(/does not say which one/);
    });

    it('names what is in the list and over a text', () => {
        expect([...namedIn(notices([part(), rust(COMMIT)]))].sort()).toEqual([`Rust standard library 1.100.0 (${COMMIT})`, 'lazy-val 1.0.5']);
        expect([...namedIn('lazy-val 1.0.5: MIT\n')]).toEqual([]);
    });
});

describe('Caddy\'s modules, as they are kept', () => {
    const file: CaddyModules = { caddy: '1', parts: [
        { name: 'Go', version: '1.26.8', texts: [{ file: 'LICENSE', text: 'k' }] },
        { name: 'example.test/Two/v2', version: 'v2.1.0', sum: 'h1:two=', texts: [{ file: 'LICENSE', text: 'k' }] },
        { name: 'example.test/one', version: 'v1.0.0', sum: 'h1:one=', texts: [{ file: 'LICENSE', text: 'k' }] },
    ], texts: { k: MIT('One') } };

    it('a Caddy with a module the file lacks, or has with another hash, or made with another Go, is refused', () => {
        expect(caddyProblems(CADDY, file)).toEqual([]);
        expect(caddyProblems(goProgram('go1.26.8', [...LINES, 'dep\texample.test/new\tv1.0.0\th1:new=']), file)).toEqual(['example.test/new v1.0.0 is not in scripts/caddy-modules.json']);
        expect(caddyProblems(goProgram('go1.26.8', LINES.map((l) => l.replace('h1:one=', 'h1:else='))), file).join()).toMatch(/example[.]test[/]one v1[.]0[.]0 .*another hash/);
        expect(caddyProblems(goProgram('go1.27.0', LINES), file)).toEqual(['Go 1.27.0 is not in scripts/caddy-modules.json']);
    });

    it('each is a part under the licence whose text it brings, marked as in Caddy', () => {
        expect(caddyParts(file)[1]).toEqual({ from: 'go', name: 'example.test/Two/v2', version: 'v2.1.0', licence: null, within: 'in Caddy', texts: [{ file: 'LICENSE', text: MIT('One') }] });
        expect(notices(caddyParts(file))).toContain('\nexample.test/one v1.0.0: MIT (by its licence text) (in Caddy)\n');
    });

    it('the committed file is that of the pinned Caddy: run npm run write:caddy-modules after a new CADDY_VERSION', () => {
        const kept = readCaddyModules('.');
        expect(kept.caddy).toBe(CADDY_VERSION);
        expect(kept.parts.length).toBeGreaterThan(100);
        for (const p of kept.parts) expect(p.name === 'Go' ? 'h1:' : p.sum, p.name).toMatch(/^h1:/);
        for (const [key, text] of Object.entries(kept.texts)) expect(createHash('sha256').update(text).digest('hex').slice(0, 16)).toBe(key);
        const used = new Set(kept.parts.flatMap((p) => p.texts.map((t) => t.text)));
        expect([...used].sort()).toEqual(Object.keys(kept.texts).sort());
    });

    it('and every module in it has a whole licence text, under a licence that is allowed or decided', () => {
        const parts = caddyParts(readCaddyModules('.'));
        expect(problemsOf(parts, readRules('.').rules)).toEqual([]);
        // The one that is not of the general list is there by its own decision.
        expect(problemsOf(parts, RULES).join('\n')).toMatch(/^go:github[.]com[/]zeebo[/]blake3@v0[.]2[.]4: its licence, CC0-1[.]0, is not on the allowed list[^\n]*$/);
    });

    it('the CC0 text is known by its whole wording', () => {
        expect(kindsIn('CC0 1.0 Universal. Statement of Purpose. 2. Waiver.')).toEqual(['CC0-1.0']);
        expect(kindsIn('This is under CC0 1.0 Universal.')).toEqual([]);
    });

    it('the build puts them in the app\'s list, and stops at one whose licence nobody allowed', () => {
        put('package-lock.json', { packages: { '': {}, 'node_modules/lazy-val': { version: '1.0.5', license: 'MIT' } } });
        put('node_modules/lazy-val/package.json', { name: 'lazy-val', version: '1.0.5', license: 'MIT' });
        put('node_modules/lazy-val/LICENSE', MIT('Lazy'));
        put('scripts/third-party-licences.json', RULES);
        put('scripts/caddy-modules.json', file);
        for (const b of ['renderer', 'main', 'preload']) put(`build/third-party/bundle-${b}.json`, { packages: [], helpers: [], unknown: [] });
        expect(writeAppNotices(dir)).toEqual([]);
        const list = readFileSync(join(dir, 'build/third-party/THIRD-PARTY-NOTICES'), 'utf8');
        expect(leftOut({ notices: list, modules: ['lazy-val 1.0.5'], caddy: CADDY })).toEqual([]);
        expect(list).toContain(APP_ALSO);
        put('scripts/caddy-modules.json', { ...file, texts: { k: 'All rights reserved.' } });
        expect(writeAppNotices(dir).join('\n')).toMatch(/go:example[.]test[/]one@v1[.]0[.]0: names no licence/);
    });

    it('fetching Caddy holds it to the file, the one already there too', () => {
        const script = readFileSync('scripts/fetch-caddy.ts', 'utf8');
        expect(script).toMatch(/includes[(]`v[$][{]CADDY_VERSION[}]`[)][)] [{] holdModules[(][)];/);
        expect(script).toMatch(/\nholdModules[(][)];\r?\nconsole[.]log/);
    });
});

describe('taking a module\'s texts', () => {
    it('its hash is Go\'s: over each file\'s hash and name, in order', () => {
        const files = new Map([['m@v1/b.go', Buffer.from('package b\n')], ['m@v1/LICENSE', Buffer.from('MIT\n')]]);
        const line = (body: string, name: string) => `${createHash('sha256').update(body).digest('hex')}  ${name}\n`;
        const sum = `h1:${createHash('sha256').update(line('MIT\n', 'm@v1/LICENSE') + line('package b\n', 'm@v1/b.go')).digest('base64')}`;
        expect(goSum(files)).toBe(sum);
        expect(goSum(new Map([...files, ['m@v1/c.go', Buffer.from('')]]))).not.toBe(sum);
    });

    it('takes those at its top, and those of a folder whose code is in the program', () => {
        const files = new Map(['LICENSE', 'NOTICE', 'license.go', 'in/deep/LICENSE.txt', 'out/LICENSE', 'README.md'].map((f) => [`m@v1/${f}`, Buffer.from(`\uFEFF${f}\r\nx\r\n`)]));
        const program = Buffer.from('..m@v1/in/deep/a.go..m@v1/other/out.go..');
        expect(moduleTexts('m@v1/', files, [program])).toEqual([
            { file: 'LICENSE', text: 'LICENSE\nx' }, { file: 'NOTICE', text: 'NOTICE\nx' }, { file: 'in/deep/LICENSE.txt', text: 'in/deep/LICENSE.txt\nx' },
        ]);
        expect(escaped('github.com/BurntSushi/toml')).toBe('github.com/!burnt!sushi/toml');
    });
});

describe('the Rust standard library, from Rust\'s own list', () => {
    const crate = (name: string, version: string, licence: string, texts: string[]) => `<h3>x ${name}-${version}</h3>\n<p><b>URL:</b> <a href="https://crates.io/crates/${name}/${version}">y</a></p>\n<p><b>License:</b> ${licence}</p>\n${texts.map((t) => `<details>\n<summary><code>LICENSE-MIT</code></summary>\n<pre>\n${t}\n</pre>\n</details>`).join('\n')}`;
    const page = (crates: string[]) => `<h2 id="in-tree-files">In-tree files</h2>\n<p>These:</p>\n<b>File/Directory:</b> <code>.</code>\n\n\n    <p><b>License:</b> Apache-2.0 OR MIT</p>\n<p><b>Copyright:</b> The Rust Project Developers</p>\n<p><b>License:</b> Unicode-3.0</p>\n<h2 id="out-of-tree-dependencies">Out</h2>\n${crates.join('\n')}`;
    const CRATES = [crate('memchr', '2.7.6', 'Unlicense OR MIT', [MIT('A &#60;a@example.invalid&#62;').replaceAll('"', '&#34;')]), crate('wasip1', '1.0.0+w-0.2', 'MIT', [])];
    const licence = (id: string) => `the text of ${id}\n`;
    const parts = (html = page(CRATES), texts: (id: string) => string | null = licence) => rustParts({ html, release: '1.100.0', commit: COMMIT, licence: texts });

    it('its own files come first, with who made them and the text of every licence they are under', () => {
        expect(parts()[0]).toEqual({ from: 'rust', name: 'Rust standard library', version: `1.100.0 (${COMMIT})`, licence: 'Apache-2.0 OR MIT', texts: [
            { file: 'COPYRIGHT', text: 'In-tree files\nThese:\nFile/Directory: .\nLicense: Apache-2.0 OR MIT\nCopyright: The Rust Project Developers\nLicense: Unicode-3.0' },
            { file: 'LICENSE-Apache-2.0', text: 'the text of Apache-2.0' }, { file: 'LICENSE-MIT', text: 'the text of MIT' }, { file: 'LICENSE-Unicode-3.0', text: 'the text of Unicode-3.0' },
        ] });
    });

    it('then each crate in it with its text as it was written, and one Rust has no text for says so', () => {
        const [, memchr, wasi] = parts();
        expect(memchr).toEqual({ from: 'rust', name: 'memchr', version: '2.7.6', licence: 'Unlicense OR MIT', within: 'in the Rust standard library', texts: [{ file: 'LICENSE-MIT', text: MIT('A <a@example.invalid>') }] });
        expect(wasi).toMatchObject({ version: '1.0.0+w-0.2', within: 'in the Rust standard library; Rust gives no licence text for it', texts: [] });
        const text = notices(parts());
        expect(text).toContain('\nmemchr 2.7.6: Unlicense OR MIT (in the Rust standard library)\n');
        expect(leftOut({ notices: text, launcher: launcher(COMMIT) })).toEqual([]);
    });

    it('a list that cannot be read whole stops the build: no part is dropped in silence', () => {
        expect(() => parts('<h1>Another page</h1>')).toThrow(/not laid out/);
        expect(() => parts(page([]))).toThrow(/names no parts/);
        expect(() => parts(page(['<h3>nameless</h3>']))).toThrow(/cannot be read/);
        expect(() => parts(page([CRATES[0]!.replace('<summary>', '<span>')]))).toThrow(/a text of memchr/);
        expect(() => parts(page([CRATES[0]!.replace('&#60;', '&unknown;')]))).toThrow(/&unknown;/);
        expect(() => parts(undefined, (id) => (id === 'Unicode-3.0' ? null : 'text'))).toThrow(/no text of Unicode-3[.]0/);
    });

    it('is read from the toolchain that builds the launcher, at the commit it names', () => {
        const about = `rustc 1.100.0\ncommit-hash: ${COMMIT}\nrelease: 1.100.0\n`;
        expect(() => rustPartsOf(dir, about)).toThrow(/no COPYRIGHT-library[.]html/);
        put('share/doc/rust/COPYRIGHT-library.html', page(CRATES));
        for (const id of ['Apache-2.0', 'MIT', 'Unicode-3.0']) put(`share/doc/rust/licenses/${id}.txt`, licence(id));
        expect(rustPartsOf(dir, about)).toEqual(parts());
        expect(() => rustPartsOf(dir, 'rustc 1.100.0\ncommit-hash: unknown\nrelease: 1.100.0\n')).toThrow(/does not say its version/);
    });

    it('the launcher\'s list has it, and says whose list it is', () => {
        const script = readFileSync('scripts/third-party-notices.mjs', 'utf8').replaceAll('\r\n', '\n');
        const writes = script.slice(script.indexOf('export function writeLauncherNotices')).split('\n}\n')[0]!;
        expect(writes).toContain("rustPartsOf(rustc('--print', 'sysroot'), rustc('-vV'))");
        expect(writes).toContain('const parts = [...crates, ...rust.filter(');
        expect(writes).toContain('also: LAUNCHER_ALSO');
        expect(LAUNCHER_ALSO).toContain('"in the Rust standard library"');
    });
});

describe('the package checks', () => {
    const run = () => spawnSync(process.execPath, [resolve('scripts/packed-tree-check.mjs'), join(dir, 'tree')], { encoding: 'utf8' });
    const lines = () => run().stdout.split('\n').filter((l) => l.includes('MISSING') && l.includes('NOTICES')).map((l) => l.replace('### MISSING', '').trim());

    it('the packed Windows app: a module, a Go module or a Rust with no licence in the notices fails it', async () => {
        const asar = createRequire(import.meta.url)('@electron/asar') as { createPackage: (from: string, to: string) => Promise<void> };
        put('app/package.json', { name: 'genie' });
        put('app/node_modules/lazy-val/package.json', { name: 'lazy-val', version: '1.0.5' });
        put('app/node_modules/lazy-val/dist/package.json', { type: 'module' });
        mkdirSync(join(dir, 'tree/resources'), { recursive: true });
        await asar.createPackage(join(dir, 'app'), join(dir, 'tree/resources/app.asar'));
        put('tree/resources/runtime/caddy.exe', CADDY);
        put('tree/resources/bin/genie-launch.exe', launcher(COMMIT, BACK));
        const write = (parts: ThirdParty[]) => { for (const at of ['', 'bin/']) put(`tree/resources/${at}THIRD-PARTY-NOTICES`, notices(parts)); };
        write(ALL);
        expect(lines()).toEqual([]);
        write([go('Go', '1.26.8'), go('example.test/one', 'v1.0.0'), rust(OTHER)]);
        expect(lines()).toEqual([
            'lazy-val 1.0.5 in resources/THIRD-PARTY-NOTICES', 'example.test/Two/v2 v2.1.0 (in Caddy) in resources/THIRD-PARTY-NOTICES',
            `Rust standard library (${COMMIT}) in resources/bin/THIRD-PARTY-NOTICES`,
        ]);
        expect(run().status).toBe(1);
    }, 60_000);

    it('the packages per track are held to it when they are made, and again as they are packed', () => {
        const build = readFileSync('scripts/build-track-packages.mjs', 'utf8');
        expect(build).toMatch(/refuse[(]leftOut[(][{][^\n]*APP_NOTICES[^\n]*, caddy [}][)]/);
        expect(build).toMatch(/refuse[(]leftOut[(][{][^\n]*LAUNCHER_NOTICES[^\n]*launcher: await readFile[(]resolve[(]a[.]launcher[)][)] [}][)]/);
        const check = readFileSync('scripts/track-manifest-check.mts', 'utf8');
        expect(check).toContain('leftOut({ notices: list, ...held })');
        for (const kind of ["['Rust', ", "['lazy-val', ", "['a Go module', ", "['Go', "]) expect(check).toContain(kind);
    });
});
