/**
 * WHAT IS LINKED INTO THE TWO PROGRAMS GENIE CARRIES THAT ARE NOT npm PACKAGES (Tynn #1224): the Go modules in Caddy, and the
 * Rust standard library in the launcher. Each program says itself what it was made with, and the package checks hold its
 * notices to that, not to a list somebody keeps:
 *   - Go writes a program's modules, their versions and their hashes into it (`goModulesIn`);
 *   - Rust leaves the commit its standard library is from in the program, in the names of its source files (`rustIn`).
 *
 * WHERE THE TEXTS ARE FROM
 *   Caddy   scripts/caddy-modules.json, written by `npm run write:caddy-modules` from the very modules the program names, each
 *           held to the hash that is in the program. Fetching Caddy fails when that file is not that Caddy's.
 *   Rust    the list Rust ships with each toolchain (share/doc/rust/COPYRIGHT-library.html), of the toolchain that builds the
 *           launcher. Rust makes it, for every system: it names more than one launcher holds.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const CADDY_MODULES = 'scripts/caddy-modules.json';
export const IN_CADDY = 'in Caddy';
export const IN_RUST = 'in the Rust standard library';
const RUST_NAME = 'Rust standard library';

// ---------------------------------------------------------------- what a program says it holds

const GO_MARK = Buffer.from('ff20476f206275696c64696e663a', 'hex');

/** The Go version and the modules of a Go program: Go's own record in it (debug/buildinfo). The program itself is not one of them. */
export function goModulesIn(program) {
    const at = program.indexOf(GO_MARK);
    if (at < 0 || (program[at + 15] & 2) === 0) throw new Error('no Go build record is in this program');
    let next = at + 32;
    const text = () => {
        let length = 0;
        for (let shift = 0; ; shift += 7) {
            const byte = program[next++];
            length += (byte & 127) * 2 ** shift;
            if (byte < 128) break;
        }
        const bytes = program.subarray(next, next + length);
        next += length;
        return bytes;
    };
    const go = text().toString('utf8').replace(/^go/, '');
    // Go puts 16 bytes before the record and 16 after it.
    const record = text();
    const modules = [];
    for (const line of record.subarray(16, record.length - 16).toString('utf8').split('\n')) {
        const [kind, name, version, sum] = line.split('\t');
        if (kind === 'dep') modules.push({ name, version, sum });
        // One module put in the place of another: that one is in the program.
        else if (kind === '=>') modules[modules.length - 1] = { name, version, sum };
    }
    if (!go || modules.length === 0) throw new Error('the Go build record in this program names no modules');
    return { go, modules };
}

/** The commits of Rust whose standard library is in a program, from the source names its panics carry. */
export function rustIn(program) {
    const commits = new Set();
    for (let at = program.indexOf('/rustc/'); at >= 0; at = program.indexOf('/rustc/', at + 1)) {
        const m = /^[/]rustc[/]([0-9a-f]{40})[^0-9A-Za-z]library/.exec(program.subarray(at, at + 56).toString('latin1'));
        if (m) commits.add(m[1]);
    }
    return [...commits].sort();
}

// ---------------------------------------------------------------- what the notices name

/** The parts a notices file names both in its list and over a text. */
export function namedIn(notices) {
    const lines = notices.split('\n');
    const over = new Set(lines);
    const named = new Set();
    for (const line of lines) {
        const name = /^((?:Rust standard library )?\S+ (?:\S+|\([0-9a-f]{40}\))): /.exec(line)?.[1];
        if (name && over.has(name)) named.add(name);
    }
    return named;
}

/**
 * What a package holds and its notices leave out, a line each. `modules`: the npm packages in it ("name version"); `caddy` and
 * `launcher`: the programs, when it has them.
 */
export function leftOut({ notices, modules = [], caddy, launcher }) {
    const named = namedIn(notices);
    const out = modules.filter((m) => !named.has(m));
    if (caddy) {
        const { go, modules: linked } = goModulesIn(caddy);
        for (const m of [`Go ${go}`, ...linked.map((l) => `${l.name} ${l.version}`)]) if (!named.has(m)) out.push(`${m} (${IN_CADDY})`);
    }
    if (launcher) {
        const commits = rustIn(launcher);
        if (commits.length === 0) out.push(`${RUST_NAME}: the launcher does not say which one it holds`);
        for (const c of commits) if (![...named].some((n) => n.startsWith(`${RUST_NAME} `) && n.endsWith(`(${c})`))) out.push(`${RUST_NAME} (${c})`);
    }
    return out;
}

// ---------------------------------------------------------------- Caddy's modules

/** The committed file: what is in the pinned Caddy, over the systems Genie is made for, with the licence texts. */
export const readCaddyModules = (root) => JSON.parse(readFileSync(join(root, CADDY_MODULES), 'utf8'));

/** Caddy's modules, and Go itself, as parts of the notices. A Go module names no licence: it is the one whose whole text it brings. */
export function caddyParts(file) {
    return file.parts.map((p) => ({
        from: 'go', name: p.name, version: p.version, licence: null, within: IN_CADDY,
        texts: p.texts.map((t) => ({ file: t.file, text: file.texts[t.text] })),
    }));
}

/** Why the committed file is not that of this Caddy: a Go or a module it lacks, or has with another version or hash. */
export function caddyProblems(program, file) {
    const { go, modules } = goModulesIn(program);
    const have = new Map(file.parts.map((p) => [`${p.name} ${p.version}`, p.sum]));
    const out = have.has(`Go ${go}`) ? [] : [`Go ${go} is not in ${CADDY_MODULES}`];
    for (const m of modules) {
        const key = `${m.name} ${m.version}`;
        if (!have.has(key)) out.push(`${key} is not in ${CADDY_MODULES}`);
        else if (have.get(key) !== m.sum) out.push(`${key} in ${CADDY_MODULES} has another hash than in the program`);
    }
    return out;
}

// ---------------------------------------------------------------- the Rust standard library

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const words = (html) => html.replace(/&(?:#([0-9]+)|([a-z]+));/g, (whole, code, name) => {
    if (code) return String.fromCodePoint(Number(code));
    if (ENTITIES[name] === undefined) throw new Error(`Rust's list of its standard library has ${whole}, which is not known here`);
    return ENTITIES[name];
});
/** The text between the tags: what stands before the first `<`, and after each tag's `>`. */
const betweenTags = (html) => html.split('<').map((piece, i) => (i === 0 ? piece : piece.slice(piece.indexOf('>') + 1))).join('');
const plain = (text) => text.replaceAll('\r\n', '\n').trim();

/**
 * The standard library's parts, out of Rust's own list. `licence(id)`: the text Rust ships for a licence, or null.
 * It throws on a list it cannot read whole: a part is never dropped in silence.
 */
export function rustParts({ html, release, commit, licence }) {
    const [own, others] = html.replaceAll('\r\n', '\n').split(/<h2 id="out-of-tree-dependencies">/);
    const inTree = own?.split(/<h2 id="in-tree-files">/)[1];
    if (!inTree || !others) throw new Error("Rust's list of its standard library is not laid out as it was");
    const files = plain(words(betweenTags(inTree)).replace(/[ \t]*\n\s*/g, '\n'));
    const expressions = [...inTree.matchAll(/<b>License:<\/b>([^<]*)</g)].map((m) => words(m[1]).trim());
    const ids = [...new Set(expressions.flatMap((e) => e.match(/[A-Za-z0-9.-]+/g) ?? []).filter((w) => !['AND', 'OR', 'WITH'].includes(w)))].sort();
    if (ids.length === 0) throw new Error("Rust's list of its standard library names no licence for its own files");
    const texts = ids.map((id) => {
        const text = licence(id);
        if (!text) throw new Error(`the Rust toolchain has no text of ${id}, which its standard library is under`);
        return { file: `LICENSE-${id}`, text: plain(text) };
    });
    const parts = [{ from: 'rust', name: RUST_NAME, version: `${release} (${commit})`, licence: expressions[0], texts: [{ file: 'COPYRIGHT', text: files }, ...texts] }];
    for (const entry of others.split('<h3>').slice(1)) {
        const at = /crates[.]io[/]crates[/]([^/"<]+)[/]([^"<]+)"/.exec(entry);
        const named = /<b>License:<\/b>([^<]*)</.exec(entry)?.[1]?.trim();
        if (!at || !named) throw new Error(`Rust's list of its standard library has a part that cannot be read: ${entry.slice(0, 80)}`);
        const brought = [...entry.matchAll(/<summary><code>([^<]*)<\/code><\/summary>\s*<pre>([^<]*)<\/pre>/g)].map((m) => ({ file: words(m[1]), text: plain(words(m[2])) }));
        if (brought.length !== entry.split('<pre>').length - 1) throw new Error(`Rust's list of its standard library has a text of ${at[1]} that cannot be read`);
        parts.push({ from: 'rust', name: at[1], version: at[2], licence: words(named), within: brought.length ? IN_RUST : `${IN_RUST}; Rust gives no licence text for it`, texts: brought });
    }
    if (parts.length === 1) throw new Error("Rust's list of its standard library names no parts");
    return parts;
}

/** The parts of the standard library of a toolchain: `sysroot` its folder, `about` what `rustc -vV` says. */
export function rustPartsOf(sysroot, about) {
    const release = /^release: (\S+)$/m.exec(about)?.[1];
    const commit = /^commit-hash: ([0-9a-f]{40})$/m.exec(about)?.[1];
    if (!release || !commit) throw new Error('rustc does not say its version and its commit');
    const doc = join(sysroot, 'share', 'doc', 'rust');
    const list = join(doc, 'COPYRIGHT-library.html');
    if (!existsSync(list)) throw new Error(`the Rust ${release} that builds the launcher has no COPYRIGHT-library.html: install Rust with rustup`);
    const licence = (id) => { const f = join(doc, 'licenses', `${id}.txt`); return existsSync(f) ? readFileSync(f, 'utf8') : null; };
    return rustParts({ html: readFileSync(list, 'utf8'), release, commit, licence });
}
