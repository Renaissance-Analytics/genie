#!/usr/bin/env node
/**
 * WHAT OTHERS MADE, WITH THEIR LICENCES (Tynn #1202): the THIRD-PARTY-NOTICES file of each package, made by the build from
 * what is REALLY in it.
 *
 *   node scripts/third-party-notices.mjs app
 *       the last step of `npm run build`. The packages whose modules the bundler put in dist/ (each bundle records them,
 *       `recordBundle` below), the production packages of package-lock.json, which are packed whole, and the Go modules in
 *       Caddy (scripts/program-parts.mjs). The client and the
 *       host carry this list. It is also put in dist/, where Settings opens it. On Windows, the list of genie-launch.exe too.
 *   node scripts/third-party-notices.mjs launcher
 *       the crates linked into the launcher on Windows and on Linux, from `cargo metadata` (scripts/build-track-packages.mjs),
 *       and the Rust standard library of the toolchain that builds it (scripts/program-parts.mjs)
 *
 * IT FAILS THE BUILD on a part whose licence is not on the allowed list (scripts/third-party-licences.json), or that brings
 * no whole licence text. A person settles such a part: they add its exact version to `accepted`, with the licence it is taken
 * under and the reason, which is written in the file. That licence is then good for that part alone. One that brings no text
 * needs its publisher's own, from that version's commit where there is one, kept in scripts/third-party-licences and held by its hash.
 *
 * WHERE A PUBLISHER DECLARES A LICENCE AND PUBLISHES NO TEXT ANYWHERE, a person may accept that instead (`declared`): one exact
 * version, a licence of the allowed list, and the hash of the package.json it was read from. The file then says just that, and
 * shows the standard text of the licence, marked as such. When a text turns up, the build stops: the acceptance is out of date.
 *
 * THE SAME COMMIT GIVES THE SAME BYTES on Windows and Linux: sorted by code point, LF alone, no path and no date, and
 * a package that is only for one system is listed on all of them. The file counts in the tracks' fingerprints. The launcher's
 * is the same where the Rust is: it lists the standard library of the one it was built with.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CADDY_MODULES, IN_CADDY, IN_RUST, caddyParts, leftOut, namedIn, readCaddyModules, rustPartsOf } from './program-parts.mjs';

export const THIRD_PARTY_FILE = 'THIRD-PARTY-NOTICES';
export const APP_NOTICES = 'build/third-party/THIRD-PARTY-NOTICES';
export const LAUNCHER_NOTICES = 'build/third-party/launcher/THIRD-PARTY-NOTICES';
/** The list of the Rust programs in the app's resources/bin: genie-launch.exe and composer.exe. */
export const BIN_NOTICES = 'build/win-launcher/THIRD-PARTY-NOTICES';
/** The app's list as the window reads it (src/renderer/components/LicenceRow.tsx). */
const WINDOW_NOTICES = 'dist/renderer/assets/third-party-notices.json';
const RULES = 'scripts/third-party-licences.json';
const KEPT = 'scripts/third-party-licences';
const BUNDLES = ['renderer', 'main', 'preload'];

/** The browser's: its package holds no program, so nobody else's either. */
export const BROWSER_NOTICES = `Third-party notices

The Genie browser has no program of its own: it runs the installed Genie client.
What others made in it is listed in the client's THIRD-PARTY-NOTICES file, and in
LICENSE.electron.txt and LICENSES.chromium.html beside the client's program.
`;

/** Where the parts that are not from the registry named above are from, said in the file. */
export const APP_ALSO = `Those marked "${IN_CADDY}" are the Go modules its program is made of, and Go itself:\nhttps://pkg.go.dev/<name>@<version>`;
export const LAUNCHER_ALSO = `Those marked "${IN_RUST}" are the ones Rust\nnames for the version the launcher was built with. Rust names those of every\nsystem, so not all of them are in the launcher.`;

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const slashes = (path) => path.replaceAll(String.fromCharCode(92), '/');

// ---------------------------------------------------------------- what is bundled

/** What the bundler adds itself, by the start of the module's name. */
const HELPERS = [[/^_*vite\b/, 'vite'], [/^rolldown\b/, 'rolldown'], [/^@oxc-project\+runtime/, '@oxc-project/runtime']];

/**
 * The package a bundled module is from: its folder from `node_modules` on, `helper` for what the bundler adds itself, null for
 * Genie's own, and `unknown` for a module that is neither a file nor a helper known here (which fails the build).
 */
export function packageOf(id) {
    const virtual = id.startsWith('\0');
    const path = slashes(virtual ? id.slice(1) : id);
    const inside = /(?:^|\/)(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//.exec(path);
    if (inside) return { dir: inside[1] };
    if (!virtual || /^(?:\/|[A-Za-z]:\/)/.test(path)) return null;
    const helper = HELPERS.find(([at]) => at.test(path));
    return helper ? { dir: `node_modules/${helper[1]}`, helper: true } : { unknown: id };
}

/** What one written bundle holds. `moduleIds`: its graph, read for the style sheets alone (a chunk does not count them). */
export function bundled(bundle, moduleIds = []) {
    const packages = new Set();
    const helpers = new Set();
    const unknown = new Set();
    const add = (id) => {
        const at = packageOf(id);
        if (at === null) return;
        if ('unknown' in at) unknown.add(at.unknown);
        else (at.helper ? helpers : packages).add(at.dir);
    };
    for (const file of Object.values(bundle)) {
        if (file.type === 'chunk') {
            for (const [id, m] of Object.entries(file.modules ?? {})) if (m.renderedLength > 0) add(id);
        } else if (String(file.fileName ?? '').endsWith('.css') && /\/\*! tailwindcss v/.test(typeof file.source === 'string' ? file.source : Buffer.from(file.source ?? '').toString('utf8'))) {
            // Tailwind writes its own rules into the sheet and signs them; no module of the graph is its.
            packages.add('node_modules/tailwindcss');
        }
    }
    for (const id of moduleIds) if (/\.css(?:\?|$)/.test(id)) add(id);
    return { packages: [...packages].sort(compare), helpers: [...helpers].sort(compare), unknown: [...unknown].sort(compare) };
}

/** The Vite plugin each of the three configs has: it writes down what its bundle holds, for `app` below. */
export function recordBundle(name, out = 'build/third-party') {
    return {
        name: 'genie-third-party',
        apply: 'build',
        writeBundle(_options, bundle) {
            mkdirSync(out, { recursive: true });
            writeFileSync(join(out, `bundle-${name}.json`), `${JSON.stringify(bundled(bundle, this.getModuleIds()), null, 2)}\n`);
        },
    };
}

// ---------------------------------------------------------------- licences

const LICENCE = /^(?:licen[cs]e|copying|unlicense)/i;
const NOTICE = /^(?:notice|copyright|third[-_ ]?party)/i;
const NOT_TEXT = /\.(?:[cm]?[jt]sx?|json|map|rs|toml|html)$/i;
const plain = (text) => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();

/** The licence and notice files at the top of a package, by name. */
function textsIn(dir, more = []) {
    const named = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && (LICENCE.test(e.name) || NOTICE.test(e.name)) && !NOT_TEXT.test(e.name)).map((e) => e.name);
    return [...new Set([...named, ...more])].sort(compare).map((file) => ({ file, text: plain(readFileSync(join(dir, file), 'utf8')) })).filter((t) => t.text !== '');
}

/** The licences whose whole wording is in `text`: a file that only names or shortens one is not that licence's text. */
export function kindsIn(text) {
    const s = text.replace(/[\u201c\u201d]/g, '"').replace(/[\s*#>/`_]+/g, ' ').toLowerCase();
    const asIs = s.includes('as is');
    const kinds = [];
    if (asIs && s.includes('permission is hereby granted, free of charge') && s.includes('this permission notice')) kinds.push('MIT');
    if (asIs && /permission to use, copy, modify,? and (?:or )?distribute/.test(s)) kinds.push('ISC');
    if (asIs && s.includes('redistribution and use in source and binary forms')) kinds.push(/neither the names?|names? of [^.]{0,120}may (?:not )?be used/.test(s) ? 'BSD-3-Clause' : 'BSD-2-Clause');
    if (s.includes('cc0 1.0 universal') && s.includes('statement of purpose') && s.includes('waiver')) kinds.push('CC0-1.0');
    if (s.includes('apache license') && s.includes('terms and conditions for use, reproduction, and distribution') && s.includes('grant of patent license')) kinds.push('Apache-2.0');
    return kinds;
}

/** Whether an SPDX expression is met by `kinds`: one side of an OR, both sides of an AND. An older crate's `/` is an OR. */
export function satisfied(expression, kinds) {
    const have = new Set(kinds);
    const words = expression.replaceAll('/', ' OR ').match(/[()]|[^\s()]+/g) ?? [];
    let at = 0;
    const one = () => {
        const word = words[at++];
        if (word === '(') {
            const inner = either();
            if (words[at++] !== ')') throw new Error('unclosed');
            return inner;
        }
        if (word === undefined || word === ')' || word === 'AND' || word === 'OR' || word === 'WITH') throw new Error('not a licence');
        // A licence with an exception is a licence of its own.
        if (words[at] === 'WITH') { at += 2; return have.has(`${word} WITH ${words[at - 1]}`); }
        return have.has(word);
    };
    const both = () => { let ok = one(); while (words[at] === 'AND') { at++; const next = one(); ok = ok && next; } return ok; };
    const either = () => { let ok = both(); while (words[at] === 'OR') { at++; const next = both(); ok = ok || next; } return ok; };
    try {
        const ok = either();
        return at === words.length && ok;
    } catch {
        return false;
    }
}

const keyOf = (part) => `${part.from}:${part.name}@${part.version}`;
const kindsOf = (part) => [...new Set(part.texts.flatMap((t) => kindsIn(t.text)))].sort(compare);
/** What it is under: what it names, or, when it names nothing, the licence whose whole text it brings. */
const licenceOf = (part) => part.licence ?? kindsOf(part).join(' AND ');

/** The texts a part is listed with: its own, with its repository's licence file in place of one it lacks or has cut short. */
const textsOf = (part, rules) => {
    const upstream = rules.accepted[keyOf(part)]?.upstream;
    return upstream ? [{ file: 'LICENSE', text: upstream.text }, ...part.texts.filter((t) => !LICENCE.test(t.file))] : part.texts;
};

/** Why a part is not to be taken with its licence and its text. */
function whyNot(part, rules, accepted) {
    const licence = licenceOf(part);
    const why = [];
    if (!licence) why.push('names no licence');
    else if (!satisfied(licence, [...rules.allowed, ...(accepted ? [accepted.licence] : [])])) why.push(`its licence, ${licence}, is not on the allowed list${accepted ? `, and it is accepted under ${accepted.licence}` : ''}`);
    if (!textsOf(part, rules).some((t) => LICENCE.test(t.file))) why.push('brings no licence text');
    else if (why.length === 0 && !accepted && !satisfied(licence, kindsOf(part).filter((k) => rules.allowed.includes(k)))) why.push(`its licence text is not whole (${licence})`);
    return why;
}

/** Why a part accepted as "licence declared, no text published" is no longer that. */
function whyNotDeclared(part, rules, accepted) {
    const why = [];
    if (part.licence !== accepted.licence) why.push(`it declares ${part.licence ?? 'no licence'}, and it is accepted as declaring ${accepted.licence}`);
    if (!rules.allowed.includes(accepted.licence)) why.push(`${accepted.licence} is not on the allowed list, so it needs its publisher's text`);
    if (part.manifest?.sha256 !== accepted.declared.packageJson) why.push('its package.json is not the one it was accepted from');
    if (accepted.upstream || part.texts.some((t) => LICENCE.test(t.file) || kindsIn(t.text).length > 0)) why.push('there is a licence text now, so its acceptance without one is out of date');
    return why;
}

/** Everything that stops the build, a line per part; empty when every part's licence is allowed and its text is there. */
export function problemsOf(parts, rules) {
    const out = [];
    for (const part of parts) {
        const accepted = rules.accepted[keyOf(part)];
        const why = (accepted?.declared ? whyNotDeclared : whyNot)(part, rules, accepted);
        if (why.length) out.push(`${keyOf(part)}: ${why.join('; ')}`);
    }
    return out;
}

// ---------------------------------------------------------------- the parts

const byName = (a, b) => compare(a.name, b.name) || compare(a.version, b.version);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const declared = (p) => (typeof p.license === 'string' && p.license) || (typeof p.license?.type === 'string' && p.license.type) || (Array.isArray(p.licenses) && p.licenses.map((l) => l.type ?? l).join(' OR ')) || null;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The committed decisions, each kept text read and held to its hash. */
export function readRules(root) {
    const rules = read(join(root, RULES));
    const problems = [];
    for (const [key, { licence, upstream, declared: without }] of Object.entries(rules.accepted)) {
        for (const kept of [upstream, without?.standard].filter(Boolean)) {
            const bytes = readFileSync(join(root, KEPT, kept.file));
            if (sha256(bytes) !== kept.sha256) problems.push(`${key}: ${KEPT}/${kept.file} is not the file of ${kept.from}`);
            kept.text = plain(bytes.toString('utf8'));
        }
        if (without && !kindsIn(without.standard.text).includes(licence)) problems.push(`${key}: ${KEPT}/${without.standard.file} is not the ${licence} text`);
    }
    return { rules, problems };
}

/** The npm packages in the app: those the bundles hold, and the production packages, which are packed whole. */
export function npmParts({ root, bundles }) {
    const lock = Object.entries(read(join(root, 'package-lock.json')).packages).filter(([at]) => at !== '');
    const packed = lock.filter(([, p]) => !p.dev);
    const dirs = new Map();
    for (const b of bundles) for (const d of b.helpers) dirs.set(d, true);
    for (const d of [...packed.filter(([, p]) => !p.os).map(([at]) => at), ...bundles.flatMap((b) => b.packages)]) dirs.set(d, false);
    const parts = new Map();
    const add = (part) => parts.set(`${part.name}@${part.version}`, part);
    for (const [dir, helper] of dirs) {
        const bytes = readFileSync(join(root, dir, 'package.json'));
        const p = JSON.parse(bytes.toString('utf8'));
        let texts = textsIn(join(root, dir));
        // Of the bundler only a small helper of its own is in the bundle, not the packages it is itself built with.
        if (helper) texts = texts.filter((t) => LICENCE.test(t.file)).map((t) => ({ ...t, text: t.text.split(/^# Licenses of bundled dependencies$/m)[0].trim() }));
        add({ from: 'npm', name: p.name, version: p.version, licence: declared(p), texts, manifest: { sha256: sha256(bytes), author: p.author, repository: p.repository } });
    }
    // The packages made for one system: only this system's is installed, so they are read from the lockfile, all of them, under
    // the package that asks for them.
    for (const [at, p] of packed.filter(([, q]) => q.os)) {
        const name = at.slice(at.lastIndexOf('node_modules/') + 'node_modules/'.length);
        const owner = packed.find(([, q]) => !q.os && q.optionalDependencies?.[name] !== undefined);
        const parent = owner && [...parts.values()].find((x) => x.name === owner[0].slice(owner[0].lastIndexOf('node_modules/') + 'node_modules/'.length) && x.version === owner[1].version);
        add({ from: 'npm', name, version: p.version, licence: p.license ?? null, texts: parent?.texts ?? [], ...(parent ? { of: `${parent.name} ${parent.version}` } : {}) });
    }
    return [...parts.values()].sort(byName);
}

/** The crates linked into the launcher, over every system's `cargo metadata`: not what only builds it, nor what a macro needs. */
export function crateParts(metadatas) {
    const parts = new Map();
    for (const meta of metadatas) {
        const packages = new Map(meta.packages.map((p) => [p.id, p]));
        const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
        const seen = new Set();
        const next = [meta.resolve.root];
        while (next.length) {
            const id = next.pop();
            const p = packages.get(id);
            if (seen.has(id) || p.targets.some((t) => t.kind.includes('proc-macro'))) continue;
            seen.add(id);
            for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) next.push(d.pkg);
            // The launcher itself has no source.
            if (p.source) parts.set(`${p.name}@${p.version}`, { from: 'crate', name: p.name, version: p.version, licence: p.license ?? null, texts: textsIn(dirname(p.manifest_path), p.license_file ? [slashes(p.license_file)] : []) });
        }
    }
    return [...parts.values()].sort(byName);
}

// ---------------------------------------------------------------- the file

const RULE = '='.repeat(72);

const withoutText = (licence) => `Its publisher declares the ${licence} licence and publishes no licence text.`;
/** A value of a package.json as it stands there. */
const asWritten = (value) => (typeof value === 'string' ? value : JSON.stringify(value));

/** A part accepted without a text: what is so, and the standard text, never grouped with the texts that packages bring. */
function declaredSection(part, { licence, declared: { standard } }) {
    const { author, repository } = part.manifest ?? {};
    return [
        `${RULE}\n${part.name} ${part.version}\n${RULE}\n`,
        ...(author === undefined ? [] : [`Author: ${asWritten(author)}`]),
        ...(repository === undefined ? [] : [`Repository: ${asWritten(repository)}`]),
        withoutText(licence),
        `\nThis is the standard ${licence} text from SPDX, not the package's own:\n${standard.from}\n\n${standard.text}`,
    ].join('\n');
}

/** The whole file: what is in it and under what, then each licence text once, with the parts it came with. */
export function noticesText({ parts, rules, whose, source, also }) {
    const sorted = [...parts].sort(byName);
    const line = (part) => {
        const accepted = rules.accepted[keyOf(part)];
        const licence = part.licence ?? (licenceOf(part) ? `${licenceOf(part)} (by its licence text)` : 'no licence named');
        return `${part.name} ${part.version}: ${licence}${part.of ? ` (for one system; its licence is that of ${part.of})` : ''}${part.within ? ` (${part.within})` : ''}${accepted ? `. ${accepted.declared ? withoutText(accepted.licence) : accepted.reason}` : ''}`;
    };
    const groups = new Map();
    for (const part of sorted) {
        for (const { text } of textsOf(part, rules)) {
            const key = text.replace(/\s+/g, ' ');
            const group = groups.get(key) ?? { text, names: new Set() };
            // Two layouts of one text: the same one is shown whichever came first.
            if (compare(text, group.text) < 0) group.text = text;
            group.names.add(`${part.name} ${part.version}`);
            groups.set(key, group);
        }
    }
    const sections = [...groups.values()].map((g) => `${RULE}\n${[...g.names].join('\n')}\n${RULE}\n\n${g.text}`);
    const without = sorted.filter((p) => rules.accepted[keyOf(p)]?.declared).map((p) => declaredSection(p, rules.accepted[keyOf(p)]));
    return `${[`Third-party notices\n\n${whose}\nEach part stays under its own licence. ${source}${also ? `\n${also}` : ''}`, `${RULE}\nWhat others made\n${RULE}\n\n${sorted.map(line).join('\n')}`, ...sections, ...without].join('\n\n')}\n`;
}

/** The packages under a `node_modules` folder that `notices` does not name, or names without a text. */
export function unlisted(root, notices) {
    const named = namedIn(notices);
    const missing = new Set();
    const walk = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (!e.isDirectory()) continue;
            const at = join(dir, e.name);
            if (e.name.startsWith('@')) { walk(at); continue; }
            const file = join(at, 'package.json');
            const p = existsSync(file) ? read(file) : null;
            if (p?.name && p.version && !named.has(`${p.name} ${p.version}`)) missing.add(`${p.name} ${p.version}`);
            const deeper = join(at, 'node_modules');
            if (existsSync(deeper)) walk(deeper);
        }
    };
    if (existsSync(root)) walk(root);
    return [...missing].sort(compare);
}

// ---------------------------------------------------------------- the build

function write(path, text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    console.log(`[third-party] ${slashes(path)}: ${Math.round(Buffer.byteLength(text) / 1024)} KB`);
}

const sayKinds = (what, parts) => {
    const kinds = new Map();
    for (const p of parts) kinds.set(licenceOf(p) || 'none named', (kinds.get(licenceOf(p) || 'none named') ?? 0) + 1);
    console.log(`[third-party] ${what}: ${parts.length} parts; ${[...kinds].sort((a, b) => b[1] - a[1] || compare(a[0], b[0])).map(([k, n]) => `${k} ${n}`).join(', ')}`);
};

/** Writes the app's list, unless something stops it; returns what does. A list of an earlier build never stays. */
export function writeAppNotices(root) {
    for (const f of [APP_NOTICES, WINDOW_NOTICES]) rmSync(join(root, f), { force: true });
    const { rules, problems: kept } = readRules(root);
    const bundles = BUNDLES.map((b) => read(join(root, 'build', 'third-party', `bundle-${b}.json`)));
    const packages = npmParts({ root, bundles });
    const caddy = caddyParts(readCaddyModules(root));
    const parts = [...packages, ...caddy];
    sayKinds('the app', packages);
    sayKinds(`Caddy (${CADDY_MODULES})`, caddy);
    const problems = [...kept, ...bundles.flatMap((b) => b.unknown).map((id) => `${JSON.stringify(id)}: a bundled module of no known package`), ...problemsOf(parts, rules)];
    if (problems.length) return problems;
    const text = noticesText({
        parts, rules,
        whose: 'What others made in the Genie app: its client and its host. The launcher\'s own\nlist is in its folder.',
        source: 'The source of each is at\nhttps://www.npmjs.com/package/<name>/v/<version>. Where one brings a\nLICENSE.third-party.md, that file is beside it in the app.',
        also: APP_ALSO,
    });
    write(join(root, APP_NOTICES), text);
    write(join(root, WINDOW_NOTICES), JSON.stringify({ text }));
    return [];
}

function rustTool(name) {
    const exe = process.platform === 'win32' ? `${name}.exe` : name;
    const at = [join(homedir(), '.cargo', 'bin'), ...(process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':')].filter(Boolean).map((d) => join(d, exe)).find((p) => existsSync(p));
    if (!at) throw new Error(`no ${name}: the launcher's third-party notices are made from its crates and its Rust`);
    return at;
}

/** Writes the launcher's list, unless something stops it; returns what does. */
export function writeLauncherNotices(root, out = LAUNCHER_NOTICES) {
    rmSync(join(root, out), { force: true });
    const { rules, problems: kept } = readRules(root);
    const crate = join(root, 'native', 'launcher');
    // Both systems' crates on either, so that both builds write one file.
    const metadata = (target) => JSON.parse(execFileSync(rustTool('cargo'), ['metadata', '--format-version', '1', '--locked', '--filter-platform', target, '--manifest-path', join(crate, 'Cargo.toml')], { cwd: crate, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] }));
    const crates = crateParts(['x86_64-pc-windows-msvc', 'x86_64-unknown-linux-gnu'].map(metadata));
    sayKinds('the launcher', crates);
    // The Rust this folder is built with (cargo and rustc read the folder's own choice of toolchain, when it has one).
    const rustc = (...args) => execFileSync(rustTool('rustc'), args, { cwd: crate, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
    const rust = rustPartsOf(rustc('--print', 'sysroot'), rustc('-vV'));
    sayKinds('the Rust standard library', rust);
    // Rust names those of systems Genie is not made for too, some under other licences: they are listed, not held to the rules.
    const problems = [...kept, ...problemsOf(crates, rules)];
    if (problems.length) return problems;
    const linked = new Set(crates.map((p) => `${p.name}@${p.version}`));
    const parts = [...crates, ...rust.filter((p) => !linked.has(`${p.name}@${p.version}`))];
    write(join(root, out), noticesText({
        parts, rules,
        whose: `What others made in the Genie launcher, on Windows and on Linux${out === BIN_NOTICES ? ", and in\ncomposer.exe, which holds the Rust standard library's alone" : ''}.`,
        source: 'The source of each is at\nhttps://crates.io/crates/<name>/<version>.',
        also: LAUNCHER_ALSO,
    }));
    return [];
}

/** Says each problem and fails. */
export function refuse(problems) {
    if (problems.length === 0) return;
    for (const p of problems) console.error(`### THIRD PARTY ${p}`);
    throw new Error(`${problems.length} third-party part(s) (above) are not in the notices, have a licence nobody has allowed, or bring no whole licence text. A person decides on each (scripts/third-party-licences.json).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    try {
        const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
        const what = process.argv[2];
        if (what === 'app') {
            // The single app on Windows holds the launcher as genie-launch.exe, when this machine could build it.
            const launch = existsSync(join(root, 'build', 'win-launcher', 'genie-launch.exe'));
            const beside = BIN_NOTICES;
            refuse([...writeAppNotices(root), ...(launch ? writeLauncherNotices(root, beside) : [])]);
            if (launch) refuse(leftOut({ notices: readFileSync(join(root, beside), 'utf8'), launcher: readFileSync(join(root, 'build', 'win-launcher', 'genie-launch.exe')) }).map((p) => `${p}: in genie-launch.exe, and not in ${beside}`));
        } else if (what === 'launcher') refuse(writeLauncherNotices(root));
        else throw new Error('usage: third-party-notices.mjs app|launcher');
    } catch (e) {
        console.error(`third-party-notices: ${e instanceof Error ? e.message : e}`);
        process.exit(1);
    }
}
