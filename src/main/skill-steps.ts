import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { absent, foldersAbove } from './real-place.js';

/**
 * A SKILL'S OWN STEPS, UNDER THE TOOL SETTING (Tynn #1192). A skill's file may hold commands Claude Code runs as it reads
 * the skill, and hooks. Claude Code asks about the skill; this reads the skill's file:
 *
 * - no command and no hook in it: the skill is only words, so it is used at once, whatever the setting;
 * - a command: where the session blocks them (core/shell-lines.ts) the skill is used at once; elsewhere the agent's setting
 *   answers, as for a shell command, and the question shows what would run;
 * - a hook, a command in a skill the organisation installed, and a skill whose file is not found, not readable, or changed
 *   since the session started: the agent's setting answers.
 *
 * `allowed-tools` in the file is no step: Claude Code asks Genie about each call of the tools in core/claude-tools.ts before
 * it looks at what is allowed.
 *
 * Every file the name could mean is read, so which one Claude Code picks does not matter.
 */

export interface SkillPlaces {
    readonly cwd: string;
    /** The Claude directory this launch is in. */
    readonly configDir: string;
    /** The plugin folders Genie passed at launch. */
    readonly pluginDirs?: readonly string[];
    /** When the session started (ms). */
    readonly since: number;
    /** The machine's managed settings folder; the platform's own when absent. */
    readonly managedDir?: string;
}

export interface SkillSteps {
    /** What it would run, in the file's own words. */
    readonly steps: readonly string[];
    /** Those of them the agent's setting answers for also where the session blocks a file's own shell lines. */
    readonly kept: readonly string[];
    /** Why Genie cannot say what it runs, or `null`. */
    readonly unsure: string | null;
}

export const SKILL_STEP_WORDS = {
    unread: 'Genie could not read this skill’s file, so it can’t say what the skill runs.',
    changed: 'This skill’s file changed after the session started, so Genie can’t say what it runs.',
    hooks: 'the hooks in its file',
} as const;

export const MANAGED_SETTINGS_DIRS: Partial<Record<NodeJS.Platform, string>> = { win32: 'C:\\Program Files\\ClaudeCode', darwin: '/Library/Application Support/ClaudeCode', linux: '/etc/claude-code' };

/** `changed` is when it last did, or 0 for a copy in a worktree, which is new whenever its worktree is. */
interface SkillText { readonly text: string; readonly changed: number }
/** A skill or command file, and the names it answers to; `null` in place of a name = its file gives one Genie cannot read. */
interface Candidate extends SkillText { readonly names: readonly (string | null)[]; readonly managed?: boolean }

/** The file's text, read before its times: a change in between is seen as one. */
async function fileAt(path: string): Promise<SkillText | null> {
    try {
        const text = await readFile(path, 'utf8');
        const [link, file] = await Promise.all([lstat(path), stat(path)]);
        return { text, changed: Math.max(link.mtimeMs, link.ctimeMs, file.mtimeMs, file.ctimeMs) };
    } catch (e) {
        if (absent(e)) return null;
        throw e;
    }
}

async function entriesOf(dir: string): Promise<string[]> {
    try { return await readdir(dir); } catch (e) { if (absent(e)) return []; throw e; }
}

export function frontmatter(text: string): string {
    const body = text.replace(/^\uFEFF/, '');
    if (!body.startsWith('---')) return '';
    const end = body.indexOf('\n---', 3);
    return end === -1 ? body : body.slice(3, end);
}

/** The name a file gives itself: none, a plain one, or `null` for one written a way this does not read. */
function ownName(text: string): readonly (string | null)[] {
    const head = frontmatter(text);
    if (head.trimStart().startsWith('{')) return [null];
    const value = /^[ \t]*["']?name["']?[ \t]*:(.*)$/m.exec(head)?.[1]?.trim();
    if (value === undefined) return [];
    const plain = value.replace(/^(["'])(.*)\1$/, '$2');
    return [/^$|^[>|&*!]|[\\#]/.test(plain) ? null : plain];
}

async function skillsIn(dir: string): Promise<Candidate[]> {
    const found: Candidate[] = [];
    for (const entry of await entriesOf(dir)) {
        const file = await fileAt(join(dir, entry, 'SKILL.md'));
        if (file) found.push({ ...file, names: [entry, ...ownName(file.text)] });
    }
    return found;
}

/** Commands, the older form: `commands/<name>.md`, in folders too, where a file is `<folder>:<name>` or its name alone. */
async function commandsIn(dir: string, folders: readonly string[] = []): Promise<Candidate[]> {
    const found: Candidate[] = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch((e: unknown) => { if (absent(e)) return []; throw e; })) {
        const path = join(dir, entry.name);
        const file = entry.name.toLowerCase().endsWith('.md') ? await fileAt(path) : null;
        if (file) {
            const parts = entry.name === 'SKILL.md' ? folders : [...folders, entry.name.slice(0, -3)];
            found.push({ ...file, names: [parts.join(':'), parts.at(-1) ?? null, ...ownName(file.text)] });
        } else if ((entry.isDirectory() || entry.isSymbolicLink()) && folders.length < 4 && (await stat(path).then((s) => s.isDirectory(), () => false))) {
            found.push(...await commandsIn(path, [...folders, entry.name]));
        }
    }
    return found;
}

const inFolder = async (dir: string): Promise<Candidate[]> => [...await skillsIn(join(dir, 'skills')), ...await commandsIn(join(dir, 'commands'))];

/** Each installed plugin: its id, and a folder it is in. */
export async function installedPlugins(places: Pick<SkillPlaces, 'configDir'>): Promise<[id: string, folder: string][]> {
    const installed = await fileAt(join(places.configDir, 'plugins', 'installed_plugins.json'));
    const list = installed ? (JSON.parse(installed.text) as { plugins?: Record<string, unknown> }).plugins ?? {} : {};
    return Object.entries(list).flatMap(([id, installs]) => (Array.isArray(installs) ? installs as { installPath?: unknown }[] : []).flatMap((one): [string, string][] => (typeof one.installPath === 'string' ? [[id, one.installPath]] : [])));
}

/** The folders of the plugins that go by that name: the ones Genie passed, and the ones installed. */
async function pluginFolders(plugin: string, places: SkillPlaces): Promise<string[]> {
    const folders: string[] = [];
    for (const dir of places.pluginDirs ?? []) {
        const manifest = await fileAt(join(dir, '.claude-plugin', 'plugin.json'));
        if (manifest && (JSON.parse(manifest.text) as { name?: unknown }).name === plugin) folders.push(dir);
    }
    return [...folders, ...(await installedPlugins(places)).flatMap(([id, folder]) => (id.split('@')[0] === plugin ? [folder] : []))];
}

/** The project's own worktrees, where Claude Code can move a session or a subagent. */
export async function worktreeFolders(projects: readonly string[]): Promise<string[]> {
    const roots = projects.map((p) => join(p, '.claude', 'worktrees'));
    return (await Promise.all(roots.map(async (root) => (await entriesOf(root)).map((w) => join(root, w, '.claude'))))).flat();
}

export const managedFolder = (places: SkillPlaces): string | undefined => places.managedDir ?? MANAGED_SETTINGS_DIRS[process.platform];

async function candidates(name: string, places: SkillPlaces): Promise<Candidate[]> {
    const projects = foldersAbove(places.cwd), managed = managedFolder(places);
    const folders = [...projects.map((p) => join(p, '.claude')), places.configDir];
    const installed = managed ? (await inFolder(join(managed, '.claude'))).map((c) => ({ ...c, managed: true })) : [];
    const copies = (await Promise.all((await worktreeFolders(projects)).map(inFolder))).flat().map((c) => ({ ...c, changed: 0 }));
    const found = [...(await Promise.all(folders.map(inFolder))).flat(), ...installed, ...copies].filter((c) => c.names.some((n) => n === null || n === name));
    const cut = name.lastIndexOf(':');
    if (cut > 0) {
        // `apps/web:deploy` is a folder's own skill; `plugin:deploy` a plugin's.
        const [owner, short] = [name.slice(0, cut), name.slice(cut + 1)];
        const owned = [...projects.map((p) => join(p, owner, '.claude')), ...await pluginFolders(owner, places)];
        found.push(...(await Promise.all(owned.map(inFolder))).flat().filter((c) => c.names.some((n) => n === null || n === short)));
    }
    return found;
}

/** The commands written in a skill's words: `` !`…` ``, and a block fenced with `` ```! ``. */
const written = (text: string): string[] => [...text.matchAll(/```+!([\s\S]*?)(?:```|$)|!`([^`]*)/g)].map((m) => (m[1] ?? m[2] ?? '').trim());

/** Where the arguments go in: `$ARGUMENTS`, `$ARGUMENTS[0]`, `$0`, `$name`, `${…}`. */
const PLACE = String.raw`\$(?:\{[^}\n]*\}|\w+)(?:\[[^\]\n]*\])?`;
/** A place beside a mark, or beside another place: what the arguments bring can join up with it. */
const BESIDE = new RegExp(`(?:[!\`]|${PLACE})${PLACE}|${PLACE}[!\`]`);

export async function skillSteps(name: string, args: string, places: SkillPlaces): Promise<SkillSteps> {
    let found: Candidate[];
    try { found = await candidates(name.replace(/^\//, ''), places); } catch { return { steps: [], kept: [], unsure: SKILL_STEP_WORDS.unread }; }
    const brought = written(args);
    const each = found.map((c) => ({
        // The arguments are put into the words before they are read for commands.
        lines: [...written(c.text), ...(BESIDE.test(c.text) && /[!`]/.test(args) ? [args] : [])],
        hooks: /(^|[\s{,"'])hooks["']?[ \t]*:/m.test(frontmatter(c.text)) ? [SKILL_STEP_WORDS.hooks] : [],
        managed: c.managed === true,
    }));
    // A worktree's copy says what to ask about, never that the skill itself was read.
    const unsure = !found.some((c) => c.changed > 0) ? SKILL_STEP_WORDS.unread : found.some((c) => c.changed > places.since) ? SKILL_STEP_WORDS.changed : null;
    const steps = [...each.flatMap((e) => [...e.lines, ...e.hooks]), ...brought];
    const kept = [...each.flatMap((e) => [...(e.managed ? e.lines : []), ...e.hooks]), ...(unsure !== null || each.some((e) => e.managed) ? brought : [])];
    return { steps: [...new Set(steps)], kept: [...new Set(kept)], unsure };
}
