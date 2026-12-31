import yaml from 'js-yaml';
import { parse as toml } from 'smol-toml';
import type { Asks, Touches } from './council/types.js';

/**
 * WHO USES A PACKAGE (Tynn #1442). Pure: what manifests and lockfiles say, and which members a proposal about packages concerns.
 * The files are read by main/council-uses-host.ts; here they are data, whoever wrote them, and nothing in them is run.
 *
 * NOT KNOWN IS NOT "DOES NOT USE IT": a file that is not what its name says is in `unread`, and its member is asked.
 * WHERE THERE IS NO LOCKFILE, what came with a package is known as far as the members' own packages say what they need.
 */
export type Ecosystem = 'npm' | 'composer' | 'pypi';
export interface PackageId { readonly ecosystem: Ecosystem; readonly name: string }
/** A package a repository makes, and what its manifest says it needs. */
export interface Made extends PackageId { readonly file: string; readonly needs: readonly PackageId[] }
/** `through`: the direct dependency it came with; null when it is one itself. */
export interface Used extends PackageId { readonly file: string; readonly through: string | null }
/** One workspace, read. `unread`: what may hold a use Genie cannot see. */
export interface Reading { readonly makes: readonly Made[]; readonly uses: readonly Used[]; readonly unread: readonly { readonly file: string; readonly why: string }[] }

/** Why a member is asked. */
export type Because =
    | { readonly kind: 'makes'; readonly package: string; readonly file: string }
    | { readonly kind: 'uses'; readonly package: string; readonly file: string; readonly through: string | null }
    | { readonly kind: 'unread'; readonly file: string; readonly why: string };

/** Why a member is asked, by whichever rule its council has. */
export type Why = Because
    | { readonly kind: 'subject' | 'watches'; readonly subjects: readonly string[] }
    | { readonly kind: 'whole_kit' | 'everyone' };

const placed = (w: Because & { readonly package: string }): string => `${w.package}${w.kind === 'uses' && w.through !== null ? ` through ${w.through}` : ''} (${w.file})`;
function sorted(why: readonly Why[]) {
    return {
        makes: why.flatMap((w) => (w.kind === 'makes' ? [placed(w)] : [])).join(', '), uses: why.flatMap((w) => (w.kind === 'uses' ? [placed(w)] : [])).join(', '),
        unread: why.flatMap((w) => (w.kind === 'unread' ? [`${w.file} ${w.why}`] : [])).join('; '),
        depends: why.flatMap((w) => (w.kind === 'subject' ? w.subjects : [])).join(', '), watches: why.flatMap((w) => (w.kind === 'watches' ? w.subjects : [])).join(', '),
        kit: why.some((w) => w.kind === 'whole_kit'), all: why.some((w) => w.kind === 'everyone'),
    };
}

/** Why this member is asked, to itself. `packages`: what the proposal names. */
export function whyYou(why: readonly Why[], required: boolean, packages: readonly string[]): string {
    const { makes, uses, unread, depends, watches, kit, all } = sorted(why);
    if (!required) return `You watch ${watches || 'what it touches'}. You may vote; nothing waits for you.`;
    const said = kit ? 'It concerns the whole kit' : all ? 'This council asks every member'
        : makes ? `Your workspace makes ${makes}${uses ? ` and you use ${uses}` : ''}` : uses ? `You use ${uses}`
            : unread ? `Genie cannot tell whether you use ${packages.join(', ')}: ${unread}` : `You depend on ${depends || 'what it touches'}`;
    return `${said}, so your vote is needed.`;
}

/** The same of a member, to somebody else: a short line beside its name. */
export function whyIt(why: readonly Why[]): string {
    const { makes, uses, unread, depends, watches, kit, all } = sorted(why);
    return [
        makes && `makes ${makes}`, uses && `uses ${uses}`, unread && `may use it: ${unread}`, depends && `depends on ${depends}`, watches && `watches ${watches}`,
        kit && 'the whole kit', all && 'every member is asked',
    ].filter(Boolean).join('; ');
}

/** Why the others are not asked, by the council's rule; `one`: said of a single member. */
export function whyNot(asks: Asks, touches: Touches | undefined, subjects: readonly string[], one: boolean): string | null {
    if (asks === 'everyone' || (asks === 'users' && touches?.whole_kit)) return null;
    const or = (names: readonly string[]): string => (names.length > 3 ? `${names.slice(0, 3).join(', ')} or ${names.length - 3} more` : names.join(' or '));
    const by = asks === 'users' ? touches?.packages : undefined, uses = by ? `use ${or(by)}` : null, depends = !by || touches?.new_packages ? `depend on ${or(subjects)}` : null;
    return `${one ? 'it does not' : 'they do not'} ${[uses, depends].filter(Boolean).join(' or ')}`;
}

/** What a proposal names, in words; null when it names none. */
export function touchesWords(t: Touches | undefined): string | null {
    if (!t) return null;
    return t.whole_kit ? 'the whole kit' : [...(t.packages ?? []), ...(t.new_packages ?? []).map((n) => `${n} (new)`)].join(', ') || null;
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
class NotOne extends Error {}
/** The names a table of dependencies has; none when it is not there. */
function keys(v: unknown): string[] {
    if (v === undefined || v === null) return [];
    // PHP writes an empty table as a list.
    if (Array.isArray(v) && v.length === 0) return [];
    if (!isRec(v)) throw new NotOne('lists its dependencies in a way Genie does not know');
    return Object.keys(v);
}
const list = (v: unknown): unknown[] => { if (v === undefined || v === null) return []; if (!Array.isArray(v)) throw new NotOne('lists its dependencies in a way Genie does not know'); return v; };
const rec = (v: unknown): Rec => { if (!isRec(v)) throw new NotOne('is not what its name says'); return v; };
const json = (text: string): Rec => rec(JSON.parse(text.replace(/^\uFEFF/, '')));

const pypiName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');
const NAME_OF: Readonly<Record<Ecosystem, (name: string) => string>> = { npm: (n) => n, composer: (n) => n.toLowerCase(), pypi: pypiName };
/** The package a requirement names: `Kit.Mail[async]>=1 ; python_version > "3"`. */
const requirement = (text: unknown): string[] => { const m = typeof text === 'string' ? /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?=$|[[<>=!~;@( ])/.exec(text) : null; return m ? [m[1]!] : []; };

interface Manifest { readonly ecosystem: Ecosystem; readonly name: string | null; readonly needs: readonly string[] }
/** What each package in a lockfile needs, by name. Several versions of one are one: it is used either way. */
type Locked = Map<string, Set<string>>;
const into = (locked: Locked, name: string, needs: readonly string[]): void => { const has = locked.get(name) ?? new Set<string>(); for (const n of needs) has.add(n); locked.set(name, has); };

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const NPM_TABLES = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** The packages a table names, each by its own name where it is there under another: `"knob": "npm:@kit/button@^2"`. */
const npmNeeds = (table: unknown): string[] => keys(table).flatMap((key) => npmMeant(key, (table as Rec)[key]));
function npmMeant(key: string, spec: unknown): string[] {
    const m = typeof spec === 'string' ? /^(npm|workspace):(@[^/@]+[/][^@]+|[^@/]+)(@.*)?$/.exec(spec) : null;
    if (!m) return [key];
    const name = m[2]!;
    if (m[3] !== undefined || name.startsWith('@')) return [name];
    // Yarn writes `npm:` before a version too; before a word it can be either.
    return m[1] === 'workspace' || /^([\d^~<>=*]|v\d)/.test(name) ? [key] : [key, name];
}

function npmManifest(source: string): Manifest {
    const p = json(source);
    return { ecosystem: 'npm', name: text(p.name), needs: NPM_TABLES.flatMap((t) => npmNeeds(p[t])) };
}
function composerManifest(source: string): Manifest {
    const p = json(source);
    return { ecosystem: 'composer', name: text(p.name), needs: [...keys(p.require), ...keys(p['require-dev'])].filter((n) => n.includes('/')) };
}
function pyproject(source: string): Manifest | null {
    const p = toml(source) as Rec, project = p.project === undefined ? null : rec(p.project), tool = isRec(p.tool) ? p.tool : {}, poetry = isRec(tool.poetry) ? tool.poetry : null, groups = isRec(p['dependency-groups']) ? p['dependency-groups'] : {};
    const optional = project && isRec(project['optional-dependencies']) ? project['optional-dependencies'] : {}, poetryGroups = poetry && isRec(poetry.group) ? poetry.group : {};
    // Only settings of tools: another file says what it needs.
    if (!project && !poetry && !Object.keys(groups).length) return null;
    const dynamic = project ? list(project.dynamic) : [];
    if (dynamic.includes('dependencies')) throw new NotOne('leaves its dependencies to a program, which Genie does not run');
    return {
        ecosystem: 'pypi', name: text(project?.name) ?? text(poetry?.name),
        needs: [
            ...list(project?.dependencies).flatMap(requirement), ...Object.values(optional).flatMap((l) => list(l).flatMap(requirement)), ...Object.values(groups).flatMap((l) => list(l).flatMap(requirement)),
            ...keys(poetry?.dependencies), ...keys(poetry?.['dev-dependencies']), ...Object.values(poetryGroups).flatMap((g) => keys(rec(g).dependencies)),
        ].filter((n) => n.toLowerCase() !== 'python'),
    };
}
/** A list of requirements: an option, a comment, a file of its own and an address without a name say no package. */
const requirements = (source: string): Manifest => ({ ecosystem: 'pypi', name: null, needs: source.split(/\r?\n/).flatMap((l) => (/^\s*(#|-|$)|^\s*[a-z+]+:\/\//i.test(l) ? [] : requirement(l.replace(/\s+#.*$/, '')))) });

function npmLock(source: string): Locked {
    const lock = json(source), locked: Locked = new Map();
    if (lock.packages !== undefined) {
        for (const [at, p] of Object.entries(rec(lock.packages))) {
            const i = at.lastIndexOf('node_modules/');
            if (i >= 0) into(locked, text(rec(p).name) ?? at.slice(i + 'node_modules/'.length), [...npmNeeds(rec(p).dependencies), ...npmNeeds(rec(p).optionalDependencies), ...npmNeeds(rec(p).peerDependencies)]);
        }
        return locked;
    }
    // Its packages can hold packages of their own, to any depth: walked with a list, not by calling itself.
    const waits: Rec[] = [rec(lock.dependencies ?? {})];
    for (let all = waits.pop(); all; all = waits.pop()) for (const [name, p] of Object.entries(all)) {
        const needs = npmNeeds(rec(p).requires === true ? undefined : rec(p).requires);
        for (const n of npmMeant(name, rec(p).version)) into(locked, n, needs);
        if (rec(p).dependencies !== undefined) waits.push(rec(rec(p).dependencies));
    }
    return locked;
}
/** `@kit/button@npm:^2`: the name before the version. */
const beforeVersion = (spec: string): string => { const i = spec.indexOf('@', 1); return i < 0 ? spec : spec.slice(0, i); };
/** The packages `knob@npm:@kit/button@^2` can mean. */
const specMeans = (spec: string): string[] => { const name = beforeVersion(spec); return npmMeant(name, spec.slice(name.length + 1)); };
function yarnLock(source: string): Locked {
    const locked: Locked = new Map();
    let names: string[] = [], inside = false;
    for (const line of source.split(/\r?\n/)) {
        if (/^\s*(#|$)/.test(line)) continue;
        const depth = line.length - line.trimStart().length, said = line.trim();
        if (depth === 0) {
            if (!said.endsWith(':')) throw new NotOne('is not what its name says');
            names = said.slice(0, -1).replaceAll('"', '').split(/,\s*/).flatMap(specMeans).filter((n) => n !== '__metadata');
            inside = false;
            for (const n of names) into(locked, n, []);
        } else if (depth === 2) inside = /^(optionalDependencies|peerDependencies|dependencies):$/.test(said);
        else if (inside && depth === 4) { const m = /^"?(@?[^"\s:@]+)"?[:\s]\s*"?([^"]*)/.exec(said); if (m) for (const n of names) into(locked, n, npmMeant(m[1]!, m[2])); }
    }
    return locked;
}
/** `@kit/button@2.0.0`; before version 6 it was `/@kit/button/2.0.0`. */
const pnpmName = (spec: string): string => /^[/]((?:@[^/]+[/])?[^/@]+)[/@]/.exec(spec)?.[1] ?? beforeVersion(spec);
/** JSON with a comma after the last one. `"@kit/dialog/@kit/button": ["@kit/button@2.0.0", "", { its tables }, …]`. */
function bunLock(source: string): Locked {
    const locked: Locked = new Map(), lock = json(source.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, '$1'));
    for (const entry of Object.values(rec(lock.packages))) {
        const spec = text(list(entry)[0]), is = list(entry).find(isRec) ?? {};
        if (spec) into(locked, beforeVersion(spec), [...npmNeeds(is.dependencies), ...npmNeeds(is.optionalDependencies), ...npmNeeds(is.peerDependencies)]);
    }
    return locked;
}
function pnpmLock(source: string): Locked {
    const lock = rec(yaml.load(source)), locked: Locked = new Map();
    for (const table of [lock.packages, lock.snapshots]) for (const [spec, p] of Object.entries(table === undefined || table === null ? {} : rec(table))) {
        const is = isRec(p) ? p : {};
        into(locked, pnpmName(spec), [is.dependencies, is.optionalDependencies].flatMap((table) => Object.entries(isRec(table) ? table : {}).map(([key, at]) => (typeof at === 'string' && /^([/]|@?[a-z][^@()]*@\d)/i.test(at) ? pnpmName(at) : key))));
    }
    return locked;
}
function composerLock(source: string): Locked {
    const lock = json(source), locked: Locked = new Map();
    if (lock.packages === undefined) throw new NotOne('is not what its name says');
    for (const p of [...list(lock.packages), ...list(lock['packages-dev'])].map(rec)) { const name = text(p.name); if (name) into(locked, name, keys(p.require).filter((n) => n.includes('/'))); }
    return locked;
}
function tomlLock(source: string): Locked {
    const locked: Locked = new Map();
    const lock = toml(source) as Rec;
    for (const p of list(lock.package ?? lock.packages).map(rec)) {
        const name = text(p.name), needs = p.dependencies;
        if (name) into(locked, name, Array.isArray(needs) ? needs.flatMap((d) => (isRec(d) ? [text(d.name) ?? ''] : requirement(d))).filter(Boolean) : keys(needs));
    }
    return locked;
}
/** Each of its tables is a list of packages, but for these. */
const pipfile = (source: string): Manifest => ({ ecosystem: 'pypi', name: null, needs: Object.entries(toml(source) as Rec).flatMap(([table, v]) => (['source', 'requires', 'scripts', 'pipenv'].includes(table) ? [] : keys(v))) });
function pipfileLock(source: string): Locked {
    const lock = json(source), locked: Locked = new Map();
    for (const name of [...keys(lock.default), ...keys(lock.develop)]) into(locked, name, []);
    return locked;
}

const LOCKS: Readonly<Record<string, readonly [Ecosystem, (source: string) => Locked]>> = {
    'package-lock.json': ['npm', npmLock], 'npm-shrinkwrap.json': ['npm', npmLock], 'yarn.lock': ['npm', yarnLock], 'pnpm-lock.yaml': ['npm', pnpmLock], 'bun.lock': ['npm', bunLock],
    'composer.lock': ['composer', composerLock], 'poetry.lock': ['pypi', tomlLock], 'uv.lock': ['pypi', tomlLock], 'pdm.lock': ['pypi', tomlLock], 'Pipfile.lock': ['pypi', pipfileLock],
};
const MANIFESTS: Readonly<Record<string, (source: string) => Manifest | null>> = { 'package.json': npmManifest, 'composer.json': composerManifest, 'pyproject.toml': pyproject, Pipfile: pipfile };
/** Lockfiles Genie does not read. Bun's older one says the same as bun.lock, where that is there too. */
const STRANGE = ['bun.lockb', 'deno.lock', 'pixi.lock', 'conda-lock.yml', 'conda-lock.yaml'];
/** Its lockfile, or one of its kind: `pylock.toml`, and `pylock.dev.toml` for one purpose. */
const lockOf = (name: string): readonly [Ecosystem, (source: string) => Locked] | null => (Object.hasOwn(LOCKS, name) ? LOCKS[name]! : /^pylock([.][^.]+)?[.]toml$/.test(name) ? ['pypi', tomlLock] : null);
const isRequirements = (name: string): boolean => /^requirements([-_.][\w.-]+)?\.txt$/i.test(name);
/** `requirements/base.txt`. */
const listed = (name: string, folder: string): boolean => /(^|[/])requirements$/i.test(folder) && /[.]txt$/i.test(name);
const PROGRAM = 'setup.py', SETUP = 'setup.cfg';
/** Whether Genie looks into a file of this name, in this folder. */
export const isManifest = (name: string, folder: string): boolean => Object.hasOwn(MANIFESTS, name) || lockOf(name) !== null || STRANGE.includes(name) || name === PROGRAM || name === SETUP || isRequirements(name) || listed(name, folder);

const why = (error: unknown): string => (error instanceof NotOne ? error.message : 'cannot be read as what its name says');

/** One folder's manifests and lockfiles, by name, taken apart. `at`: the folder, as the workspace names it; '' for the workspace itself. */
export function readFolder(at: string, files: ReadonlyMap<string, string>): Reading {
    const makes: Made[] = [], uses: Used[] = [], unread: { file: string; why: string }[] = [], place = (name: string): string => (at === '' ? name : `${at}/${name}`);
    const direct = new Map<Ecosystem, Set<string>>(), seen = new Set<string>();
    const use = (ecosystem: Ecosystem, name: string, file: string, through: string | null): void => {
        const key = `${ecosystem}:${name}`;
        if (!seen.has(key)) { seen.add(key); uses.push({ ecosystem, name, file, through }); }
    };
    let python = false;
    for (const [name, source] of files) {
        const read = Object.hasOwn(MANIFESTS, name) ? MANIFESTS[name]! : isRequirements(name) || listed(name, at) ? requirements : null;
        if (!read) continue;
        try {
            const m = read(source);
            if (!m) continue;
            if (m.ecosystem === 'pypi') python = true;
            const names = m.needs.map(NAME_OF[m.ecosystem]);
            if (m.name) makes.push({ ecosystem: m.ecosystem, name: NAME_OF[m.ecosystem](m.name), file: place(name), needs: [...new Set(names)].map((n) => ({ ecosystem: m.ecosystem, name: n })) });
            const has = direct.get(m.ecosystem) ?? new Set<string>();
            for (const n of names) { has.add(n); use(m.ecosystem, n, place(name), null); }
            direct.set(m.ecosystem, has);
        } catch (error) { unread.push({ file: place(name), why: why(error) }); if (name === 'pyproject.toml') python = true; }
    }
    for (const [name, source] of files) {
        const lock = lockOf(name);
        if (!lock) continue;
        const [ecosystem, read] = lock, norm = NAME_OF[ecosystem];
        if (ecosystem === 'pypi') python = true;
        try {
            const locked: Locked = new Map();
            for (const [n, needs] of read(source)) into(locked, norm(n), [...needs].map(norm));
            // From each direct one to what it brings; what nothing leads to is there all the same.
            for (const first of direct.get(ecosystem) ?? []) {
                const gone = new Set([first]), waits = [first];
                for (let n = waits.shift(); n !== undefined; n = waits.shift()) for (const next of locked.get(n) ?? []) if (!gone.has(next)) { gone.add(next); waits.push(next); if (locked.has(next)) use(ecosystem, next, place(name), first); }
            }
            for (const n of locked.keys()) use(ecosystem, n, place(name), null);
        } catch (error) { unread.push({ file: place(name), why: why(error) }); }
    }
    const read = (name: string): boolean => files.has(name) && !unread.some((u) => u.file === place(name));
    for (const name of STRANGE) if (files.has(name) && !(name === 'bun.lockb' && read('bun.lock'))) unread.push({ file: place(name), why: 'is a lockfile Genie does not read' });
    if (/^\s*(install_requires|setup_requires|tests_require)\s*=|^\[options[.]extras_require\]/m.test(files.get(SETUP) ?? '')) unread.push({ file: place(SETUP), why: 'lists what it needs in a way Genie does not read' });
    if (files.has(PROGRAM) && !python) unread.push({ file: place(PROGRAM), why: 'is a program, which Genie does not run' });
    return { makes, uses, unread };
}

/** What is known of a package, by its name, for each kind of package. Asked for every package of every lockfile, so it is one lookup. */
type Named<V> = Readonly<Record<Ecosystem, Map<string, V>>>;
const named = <V>(): Named<V> => ({ npm: new Map(), composer: new Map(), pypi: new Map() });
const ECOSYSTEMS = Object.keys(NAME_OF) as Ecosystem[];
/** `npm:@kit/button`, or a name alone for a package of any kind. */
function meant(said: string): PackageId[] {
    const m = /^(npm|composer|pypi):(.+)$/.exec(said), only = m?.[1] as Ecosystem | undefined, name = m ? m[2]! : said;
    return ECOSYSTEMS.filter((e) => only === undefined || e === only).map((ecosystem) => ({ ecosystem, name: NAME_OF[ecosystem](name) }));
}

/** A name as the words in it, each without a plural's s: `Date fields`, `@kit/date-field`. */
const wordsIn = (name: string): string[] => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

/**
 * THE PACKAGES A COUNCIL LOOKS AFTER, before it is there: one member makes them, another uses them, and what its proposals touch
 * names them. A council about a convention has none, whatever else its members share.
 */
export function looksAfter(readings: ReadonlyMap<string, Reading>, subjects: readonly string[]): readonly string[] {
    const said = subjects.map((s) => ({ name: s.trim().toLowerCase(), words: wordsIn(s) })).filter((s) => s.words.length);
    const makers = named<Set<string>>(), shared = new Set<string>();
    for (const [maker, r] of readings) for (const { ecosystem, name } of r.makes) makers[ecosystem].set(name, (makers[ecosystem].get(name) ?? new Set()).add(maker));
    for (const [user, r] of readings) for (const { ecosystem, name } of r.uses) { const by = makers[ecosystem].get(name); if (by && (by.size > 1 || !by.has(user))) shared.add(name); }
    return [...shared].filter((name) => {
        // Without its family: every package of a kit has that in its name.
        const own = wordsIn(name.slice(name.lastIndexOf('/') + 1));
        return said.some((s) => s.name === name.toLowerCase() || s.words.every((w) => own.includes(w)));
    }).sort();
}

/** Who must vote in a council that is made now, unless somebody chooses: the users where it looks after a package, else by subject. */
export function asksFit(readings: ReadonlyMap<string, Reading>, subjects: readonly string[]): { readonly asks: 'users' | 'subject'; readonly because: string } {
    const names = looksAfter(readings, subjects), more = names.length - 3;
    return names.length ? { asks: 'users', because: `Its members share ${names.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}, which its proposals touch.` }
        : { asks: 'subject', because: 'Its proposals touch no package that one member makes and another uses.' };
}

/** For each member: why these packages concern it, or nothing. `strange`: names no reading knows. */
export function whoUses(readings: ReadonlyMap<string, Reading>, packages: readonly string[]): { readonly because: ReadonlyMap<string, readonly Because[]>; readonly strange: readonly string[] } {
    /** For a name: which of `packages` it is (their places in the list), and which of them it brings, made here and needing it, itself or through others. */
    const is = named<number[]>(), brings = named<number[]>(), needers = named<PackageId[]>(), seen = new Set<number>();
    const add = <T>(to: Named<T[]>, { ecosystem, name }: PackageId, one: T): void => { const has = to[ecosystem].get(name); if (has) has.push(one); else to[ecosystem].set(name, [one]); };
    for (const r of readings.values()) for (const m of r.makes) for (const n of m.needs) add(needers, n, m);
    packages.forEach((said, i) => {
        const gone = named<true>(), waits = meant(said);
        for (const p of waits) add(is, p, i);
        for (let p = waits.pop(); p; p = waits.pop()) for (const by of needers[p.ecosystem].get(p.name) ?? []) {
            if (gone[by.ecosystem].has(by.name)) continue;
            gone[by.ecosystem].set(by.name, true);
            add(brings, by, i);
            waits.push(by);
        }
    });
    const because = new Map([...readings].map(([member, r]) => {
        const found: { makes?: Because; direct?: Because; uses?: Because; by?: Because }[] = packages.map(() => ({}));
        for (const { ecosystem, name, file } of r.makes) for (const i of is[ecosystem].get(name) ?? []) { seen.add(i); found[i]!.makes ??= { kind: 'makes', package: packages[i]!, file }; }
        for (const { ecosystem, name, file, through } of r.uses) {
            for (const i of is[ecosystem].get(name) ?? []) { seen.add(i); found[i]![through === null ? 'direct' : 'uses'] ??= { kind: 'uses', package: packages[i]!, file, through }; }
            if (through === null) for (const i of brings[ecosystem].get(name) ?? []) found[i]!.by ??= { kind: 'uses', package: packages[i]!, file, through: name };
        }
        const why = found.flatMap((f): Because[] => { const one = f.makes ?? f.direct ?? f.uses ?? f.by; return one ? [one] : []; });
        // Known for one thing is enough to be asked; not known for any other is said when nothing else is.
        return [member, why.length ? why : r.unread.slice(0, 3).map((u): Because => ({ kind: 'unread', ...u }))] as const;
    }));
    const strange = packages.filter((_, i) => !seen.has(i));
    return { because, strange };
}
