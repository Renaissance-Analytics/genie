import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { answerFor, type DriverEvents, type PermissionRequestLike } from '../core/session.js';

/**
 * A SKILL'S OWN STEPS, UNDER THE TOOL SETTING (Tynn #1192). A skill's file may hold commands Claude Code runs as it reads
 * the skill, and hooks. Claude Code asks about the skill; this reads the skill's file:
 *
 * - no command and no hook in it: the skill is only words, so it is used at once, whatever the setting;
 * - a command or a hook: the agent's setting answers, as for a shell command, and the question shows what would run;
 * - not found, not readable, or changed since the session started (Claude Code may hold the older text): the same.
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
    /** Why Genie cannot say what it runs, or `null`. */
    readonly unsure: string | null;
}

export const SKILL_STEP_WORDS = {
    unread: 'Genie could not read this skill’s file, so it can’t say what the skill runs.',
    changed: 'This skill’s file changed after the session started, so Genie can’t say what it runs.',
    hooks: 'the hooks in its file',
} as const;

const MANAGED: Partial<Record<NodeJS.Platform, string>> = { win32: 'C:\\Program Files\\ClaudeCode', darwin: '/Library/Application Support/ClaudeCode', linux: '/etc/claude-code' };

/** `changed` is when it last did, or 0 for a copy in a worktree, which is new whenever its worktree is. */
interface SkillText { readonly text: string; readonly changed: number }
/** A skill or command file, and the names it answers to; `null` in place of a name = its file gives one Genie cannot read. */
interface Candidate extends SkillText { readonly names: readonly (string | null)[] }

const absent = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(String((e as { code?: unknown } | null)?.code));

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

function frontmatter(text: string): string {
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

/** The folders of the plugins that go by that name: the ones Genie passed, and the ones installed. */
async function pluginFolders(plugin: string, places: SkillPlaces): Promise<string[]> {
    const folders: string[] = [];
    for (const dir of places.pluginDirs ?? []) {
        const manifest = await fileAt(join(dir, '.claude-plugin', 'plugin.json'));
        if (manifest && (JSON.parse(manifest.text) as { name?: unknown }).name === plugin) folders.push(dir);
    }
    const installed = await fileAt(join(places.configDir, 'plugins', 'installed_plugins.json'));
    const list = installed ? (JSON.parse(installed.text) as { plugins?: Record<string, unknown> }).plugins ?? {} : {};
    for (const [id, installs] of Object.entries(list)) {
        if (id.split('@')[0] !== plugin || !Array.isArray(installs)) continue;
        for (const one of installs as { installPath?: unknown }[]) if (typeof one.installPath === 'string') folders.push(one.installPath);
    }
    return folders;
}

/** The project's own worktrees, where Claude Code can move a session or a subagent. */
async function worktreeFolders(projects: readonly string[]): Promise<string[]> {
    const roots = projects.map((p) => join(p, '.claude', 'worktrees'));
    return (await Promise.all(roots.map(async (root) => (await entriesOf(root)).map((w) => join(root, w, '.claude'))))).flat();
}

async function candidates(name: string, places: SkillPlaces): Promise<Candidate[]> {
    const projects = [places.cwd];
    while (dirname(projects.at(-1)!) !== projects.at(-1)) projects.push(dirname(projects.at(-1)!));
    const managed = places.managedDir ?? MANAGED[process.platform];
    const folders = [...projects.map((p) => join(p, '.claude')), places.configDir, ...(managed ? [join(managed, '.claude')] : [])];
    const copies = (await Promise.all((await worktreeFolders(projects)).map(inFolder))).flat().map((c) => ({ ...c, changed: 0 }));
    const found = [...(await Promise.all(folders.map(inFolder))).flat(), ...copies].filter((c) => c.names.some((n) => n === null || n === name));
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
    try { found = await candidates(name.replace(/^\//, ''), places); } catch { return { steps: [], unsure: SKILL_STEP_WORDS.unread }; }
    const steps = found.flatMap((c) => [
        ...written(c.text),
        ...(/(^|[\s{,"'])hooks["']?[ \t]*:/m.test(frontmatter(c.text)) ? [SKILL_STEP_WORDS.hooks] : []),
        // The arguments are put into the words before they are read for commands.
        ...(BESIDE.test(c.text) && /[!`]/.test(args) ? [args] : []),
    ]);
    steps.push(...written(args));
    // A worktree's copy says what to ask about, never that the skill itself was read.
    if (!found.some((c) => c.changed > 0)) return { steps: [...new Set(steps)], unsure: SKILL_STEP_WORDS.unread };
    return { steps: [...new Set(steps)], unsure: found.some((c) => c.changed > places.since) ? SKILL_STEP_WORDS.changed : null };
}

/** The skill a request is about, or `null` when it is about another tool. */
function skillOf(request: PermissionRequestLike): { name: string; args: string; input: Record<string, unknown> } | null {
    const input = request.toolCall['rawInput'];
    if (!/^Skill(:|$)/.test(String(request.toolCall['title'] ?? '')) || typeof input !== 'object' || input === null) return null;
    const { skill, args } = input as { skill?: unknown; args?: unknown };
    if (typeof skill !== 'string') return null;
    return { name: skill, args: typeof args === 'string' ? args : args === undefined ? '' : JSON.stringify(args), input: input as Record<string, unknown> };
}

/** The session's events, with a skill that is only words answered here and every other question passed on. */
export function withSkillSteps(events: DriverEvents, places: SkillPlaces): DriverEvents {
    const ask = events.onRequestPermission;
    if (!ask) return events;
    return {
        ...events,
        onRequestPermission: async (request) => {
            const skill = skillOf(request);
            if (skill === null) return ask(request);
            const { steps, unsure } = await skillSteps(skill.name, skill.args, places);
            if (steps.length === 0 && unsure === null) return answerFor(request, 'allow');
            const command = steps.join('\n');
            const title = `Skill ${skill.name}: ${[unsure, command].filter(Boolean).join(' ')}`;
            return ask({ ...request, toolCall: { ...request.toolCall, title, rawInput: { ...skill.input, ...(command ? { command } : {}) } } });
        },
    };
}
