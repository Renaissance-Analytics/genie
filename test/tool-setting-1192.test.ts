import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissionDecisionFor } from '../src/core/agent-ops.js';
import { approvalFrom } from '../src/core/approval.js';
import { CLAUDE_COMMAND_TOOLS, CLAUDE_OTHER_TOOLS, unknownClaudeTools } from '../src/core/claude-tools.js';
import { agentRecord, mintAgentId, type AgentPermissions } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { answerFor, type DriverEvents, type PermissionRequestLike } from '../src/core/session.js';
import { REVIEW_TOOLS } from '../src/core/compliance/review-rules.js';
import { ShellLinesGate, toolSettingOf } from '../src/core/shell-lines.js';

/**
 * TYNN #1192, THE TOOL SETTING AND SKILLS. A skill can hold commands Claude Code runs as it reads the skill. The setting
 * covers them like any shell command; a skill that is only words is used at once, as before.
 */
const captured = vi.hoisted(() => [] as Array<{ options: Record<string, unknown>; events: DriverEvents; prompts: unknown[]; changed: string[] }>);
const own = vi.hoisted(() => ({ home: '' }));
vi.mock('../src/main/paths.js', async (original) => ({ ...await original<typeof import('../src/main/paths.js')>(), userHome: () => own.home }));
vi.mock('@particle-academy/prism-acp', async (original) => ({
    ...await original<typeof import('@particle-academy/prism-acp')>(),
    ClaudeDriver: class {
        readonly #it: (typeof captured)[number];
        readonly cliSessionId = null;
        constructor(options: Record<string, unknown>, events: DriverEvents) { this.#it = { options, events, prompts: [], changed: [] }; captured.push(this.#it); }
        start() {}
        prompt(content: unknown) { this.#it.prompts.push(content); }
        kill() { this.#it.events.onExit?.(0, null); }
        async setShellLines(mode: string) { this.#it.changed.push(mode); }
    },
}));
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { SKILL_STEP_WORDS, skillSteps, type SkillPlaces } from '../src/main/skill-steps.js';
import { COMMAND_FILE_WORDS, CommandFiles, commandWords, GIT_FILE_WORDS, LINKS_WORDS, OWN_FILE_WORDS, STARTED_WORDS, UNPLACED_WORDS, type CommandFilePlaces } from '../src/main/command-files.js';
import { DATA_ROOT_RULES } from '../src/main/data-root.js';
import { partsOf } from '../src/main/real-place.js';
import { writeGenieInstructions } from '../src/main/genie-instructions.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { claudeTrustOptions, realDriverFor, SessionHost } from '../src/main/session-host.js';

const roots: string[] = [];
afterAll(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }); });
let root = '', ws = '', configDir = '', data = '';
const later = () => Date.now() + 60_000;
const places = (more: Partial<SkillPlaces> = {}): SkillPlaces => ({ cwd: ws, configDir, managedDir: join(root, 'managed'), since: later(), ...more });
const put = (path: string, text: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, text); return path; };
const skill = (base: string, name: string, body: string, head = '') => put(join(base, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: d\n${head}---\n\n${body}\n`);
const project = () => join(ws, '.claude');
beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1192-')));
    roots.push(root);
    ws = join(root, 'ws'); configDir = join(root, 'claude-home');
    mkdirSync(ws, { recursive: true }); mkdirSync(configDir, { recursive: true });
    own.home = join(root, 'person'); mkdirSync(own.home);
    // The root this Genie uses is not the person's usual one.
    data = join(root, 'data'); mkdirSync(data); vi.stubEnv('GENIE_HOME', data);
});
const none = { steps: [], kept: [], unsure: null };

describe('what a skill runs, from its file', () => {
    it('words alone run nothing: a project’s, a person’s, a command file, a folder above, a plugin’s', async () => {
        skill(project(), 'notes', 'Write the notes. Use `git log` yourself.\n\n```bash\nnpm test\n```');
        skill(configDir, 'mine', 'Mine!');
        put(join(project(), 'commands', 'team', 'plan.md'), 'Plan $ARGUMENTS');
        skill(join(root, '.claude'), 'above', 'Words');
        put(join(configDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'kit@shop': [{ installPath: join(root, 'kit') }] } }));
        skill(join(root, 'kit'), 'design', 'Words');
        for (const name of ['notes', '/notes', 'mine', 'plan', 'team:plan', 'above', 'kit:design']) expect(await skillSteps(name, '', places()), name).toEqual(none);
    });

    it('says each command in the file: inline, in a fenced block, and in the arguments', async () => {
        skill(project(), 'status', 'Now: !`git status` and !`git log -1`');
        skill(project(), 'block', '```!\nnode --version\nnpm --version\n```');
        skill(project(), 'echo', 'Say $ARGUMENTS');
        skill(project(), 'joined', 'Say !$ARGUMENTS');
        expect((await skillSteps('status', '', places())).steps).toEqual(['git status', 'git log -1']);
        expect((await skillSteps('block', '', places())).steps).toEqual(['node --version\nnpm --version']);
        expect((await skillSteps('echo', 'x !`id`', places())).steps).toEqual(['id']);
        expect((await skillSteps('joined', '`id`', places())).steps).toEqual(['`id`']);
        expect(await skillSteps('echo', 'hello `there`', places())).toEqual(none);
    });

    it('reads the arguments where the file puts them beside other marks', async () => {
        const bodies = ['Say !$ARGUMENTS', 'Say $ARGUMENTS`', 'Say $ARGUMENTS[0]`', 'Say $0`', 'Say `$1', 'Say $topic`', 'Say ${topic}`', '$0$1', '$ARGUMENTS[0]$ARGUMENTS[1]', '${a}${b}', '$first$second'];
        for (const [i, body] of bodies.entries()) {
            skill(project(), `marks-${i}`, body);
            for (const args of ['!`id', '! `id`']) expect((await skillSteps(`marks-${i}`, args, places())).steps, `${body} with ${args}`).toContain(args);
            expect(await skillSteps(`marks-${i}`, 'plain words', places()), body).toEqual(none);
        }
        skill(project(), 'apart', 'Say $0 and $1, or `it`: $ARGUMENTS');
        for (const args of ['use `npm test`', 'now!']) expect(await skillSteps('apart', args, places()), args).toEqual(none);
    });

    it('names the hooks a skill’s file brings', async () => {
        skill(project(), 'hooked', 'Words', 'hooks:\n  PreToolUse:\n    - matcher: Read\n');
        expect((await skillSteps('hooked', '', places())).steps).toEqual([SKILL_STEP_WORDS.hooks]);
    });

    it('reads every file the name could mean, by its folder or by the name it gives itself', async () => {
        skill(configDir, 'deploy', 'Words');
        put(join(project(), 'skills', 'other', 'SKILL.md'), '---\nname: "deploy"\ndescription: d\n---\n!`make deploy`');
        expect((await skillSteps('deploy', '', places())).steps).toEqual(['make deploy']);
        skill(join(root, 'managed', '.claude'), 'deploy', '!`managed`');
        skill(join(ws, 'apps', 'web', '.claude'), 'ship', '!`npm run ship`');
        skill(join(project(), 'worktrees', 'w1', '.claude'), 'deploy', '!`from a worktree`');
        expect((await skillSteps('deploy', '', places())).steps).toEqual(expect.arrayContaining(['make deploy', 'managed', 'from a worktree']));
        expect((await skillSteps('apps/web:ship', '', places())).steps).toEqual(['npm run ship']);
        put(join(project(), 'skills', 'odd', 'SKILL.md'), '---\nname: >\n  notes\n---\n!`odd`');
        skill(configDir, 'notes', 'Words');
        expect((await skillSteps('notes', '', places())).steps).toEqual(['odd']);
    });

    it('is unsure of a skill with no file, one it cannot read, and one that changed since the session started', async () => {
        expect(await skillSteps('built-in', '', places())).toEqual({ steps: [], kept: [], unsure: SKILL_STEP_WORDS.unread });
        skill(join(project(), 'worktrees', 'w1', '.claude'), 'only-there', 'Words');
        expect((await skillSteps('only-there', '', places())).unsure).toBe(SKILL_STEP_WORDS.unread);
        const file = skill(project(), 'notes', 'Words');
        expect(await skillSteps('notes', '', places())).toEqual(none);
        // Its own time says long ago; the machine's says now.
        utimesSync(file, 1, 1);
        expect((await skillSteps('notes', '', places({ since: Date.now() - 60_000 }))).unsure).toBe(SKILL_STEP_WORDS.changed);
        mkdirSync(join(configDir, 'skills', 'broken', 'SKILL.md'), { recursive: true });
        expect((await skillSteps('notes', '', places())).unsure).toBe(SKILL_STEP_WORDS.unread);
    });

    it('Genie’s own skills are words, and a second launch leaves their files as they are', async () => {
        const home = join(root, 'own');
        const { pluginDir } = await writeGenieInstructions(home, []);
        const name = GENIE_SKILLS[0]!.name, file = join(pluginDir, 'skills', name, 'SKILL.md');
        for (const s of GENIE_SKILLS) expect(await skillSteps(`genie-own:${s.name}`, '', places({ pluginDirs: [pluginDir] })), s.name).toEqual(none);
        const before = await stat(file);
        await writeGenieInstructions(home, []);
        expect(await stat(file)).toMatchObject({ ino: before.ino, ctimeMs: before.ctimeMs });
    });
});

/** A link to a file or a folder; Windows links folders only, without more rights. */
const link = (to: string, at: string, folder = true) => { mkdirSync(join(at, '..'), { recursive: true }); symlinkSync(to, at, folder ? 'junction' : 'file'); };
const filePlaces = (more: Partial<CommandFilePlaces> = {}): CommandFilePlaces => ({ ...places(), home: own.home, root: data, ...more });

const taken = async (paths: readonly string[], later = false) => {
    const files = new CommandFiles(filePlaces()), found: string[] = [];
    files.later = later;
    for (const p of paths) if (await files.has(p)) found.push(p);
    return found;
};

describe('the files Claude Code runs something from by itself', () => {
    it('its settings, agents, plugins, schedule and server lists: the project’s, one above it, a worktree’s, the person’s, the account’s', async () => {
        const claude = [project(), join(root, '.claude'), join(project(), 'worktrees', 'w1', '.claude'), join(ws, 'apps', 'web', '.claude'), join(own.home, '.claude'), configDir];
        const files = claude.flatMap((c) => ['settings.json', 'settings.local.json', 'agents/a.md', 'agents/deep/a.md', 'plugins/installed_plugins.json', 'plugins/cache/kit/hooks/hooks.json', 'scheduled_tasks.json'].map((f) => join(c, ...f.split('/'))));
        files.push(join(ws, '.lsp.json'), join(project(), '.lsp.json'), join(ws, '.mcp.json'), join(ws, 'apps', '.mcp.json'), join(own.home, '.claude.json'), join(configDir, '.claude.json'), join(ws, 'kit', '.claude-plugin', 'plugin.json'), join(root, 'managed', 'managed-settings.json'));
        // Also as they can be written: from the folder, with a way round, in other letters, from the home folder.
        files.push('.claude/settings.json', join(ws, 'src') + '/../.claude/settings.json', join(ws, '.Claude', 'Settings.JSON'), '~/.claude/settings.json');
        expect(await taken(files)).toEqual(files);
    });

    it('what is in dev-mods, in the project’s folder and in the account’s', async () => {
        const files = [project(), configDir].flatMap((c) => ['dev-mods/a.js', 'dev-mods/one/src/index.js', 'dev-mods/11111111-2222-4333-8444-555555555555/index.js', 'dev-mods/11111111-2222-4333-8444-555555555555/lib/deep/a.js'].map((f) => join(c, ...f.split('/'))));
        expect(await taken([...files, join(ws, 'dev-mods', 'a.js'), join(configDir, 'dev-mods.md')])).toEqual(files);
    });

    it('an ordinary file is none, also in a Claude folder, and also when its folder is still to be made', async () => {
        const files = ['src/a.ts', 'README.md', 'CLAUDE.md', 'settings.json', 'agents/a.md', 'plugins/a.ts', 'hooks/useThing.ts', '.claude/hooks/not-named.sh', '.claude/settings.old.json', 'new/folder/a.ts', '.claude/CLAUDE.md', '.claude/rules/a.md', '.claude/skills/notes/SKILL.md', '.claude/commands/plan.md', '.claude/worktrees/w1/src/a.ts', '.claude/settings-notes.md'].map((f) => join(ws, ...f.split('/')));
        files.push(join(configDir, 'projects', 'x', 'memory', 'MEMORY.md'), join(configDir, 'CLAUDE.md'), join(root, 'elsewhere', 'a.ts'));
        expect(await taken(files)).toEqual([]);
    });

    it('a plugin that is installed or passed by Genie, and one among the skills; not a skill beside it', async () => {
        put(join(configDir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'kit@shop': [{ installPath: join(root, 'kit') }] } }));
        put(join(project(), 'skills', 'whole', '.claude-plugin', 'plugin.json'), '{}');
        const files = [join(root, 'kit', 'hooks', 'hooks.json'), join(root, 'kit', 'a.js'), join(project(), 'skills', 'whole', 'hooks', 'hooks.json')];
        expect(await taken([...files, join(project(), 'skills', 'notes', 'SKILL.md'), join(root, 'kitten', 'a.js')])).toEqual(files);
        expect(await new CommandFiles(filePlaces({ pluginDirs: [join(root, 'own-plugin')] })).has(join(root, 'own-plugin', 'a.js'))).toBe(true);
    });

    it('Genie’s own files of the launch: a folder of the temp folder with the name prism-acp gives it', async () => {
        const files = [join(tmpdir(), 'prism-acp-mcp-Ab12Cd', 'approve.cjs'), join(tmpdir(), 'prism-acp-mcp-Ab12Cd', 'settings.json'), join(realpathSync.native(tmpdir()), 'prism-acp-login-Ab12Cd', 'a.json')];
        expect(await taken(files)).toEqual(files);
        // Its names are prism-acp's to give: a new one there must be known here.
        const driver = readFileSync('node_modules/@particle-academy/prism-acp/dist/claude/driver.js', 'utf8');
        expect(driver).toContain("mkdtempSync(join(tmpdir(), 'prism-acp-mcp-'))");
    });

    it('a checkout or a worktree of prism-acp is none, in a workspace or in the temp folder', async () => {
        const files = [join(ws, 'prism-acp-mcp-Ab12Cd', 'approve.cjs'), join(ws, 'prism-acp-fix', 'src', 'claude', 'driver.ts'), join(root, 'prism-acp-main', 'src', 'a.ts'), join(tmpdir(), 'prism-acp-main', 'src', 'a.ts'), join(tmpdir(), 'prism-acp', 'src', 'a.ts'), join(tmpdir(), 'work', 'prism-acp-mcp-Ab12Cd', 'a.ts')];
        expect(await taken(files)).toEqual([]);
        expect(await new CommandFiles(filePlaces({ cwd: join(root, 'prism-acp-fix') })).has(join(root, 'prism-acp-fix', 'package.json'))).toBe(false);
    });

    it('through a link either way, also a link to what is not there yet', async () => {
        mkdirSync(project());
        link(project(), join(ws, 'docs'));
        mkdirSync(join(root, 'dotfiles', 'claude', 'agents'), { recursive: true });
        link(join(root, 'dotfiles', 'claude'), join(own.home, '.claude'));
        link(join(root, 'shared-agents'), join(project(), 'agents'));
        const files = [join(ws, 'docs', 'settings.json'), join(root, 'dotfiles', 'claude', 'settings.json'), join(root, 'dotfiles', 'claude', 'agents', 'a.md'), join(root, 'shared-agents', 'a.md')];
        expect(await taken([...files, join(ws, 'docs', 'notes.md'), join(root, 'dotfiles', 'claude', 'notes.md'), join(root, 'dotfiles', 'a.md')])).toEqual(files);
    });

    it('through a link either way, when the account’s folder is a link and so are its agents’ folder and one in that', async () => {
        const kept = join(root, 'kept', 'one'), files = new CommandFiles(filePlaces({ configDir: join(root, 'account') }));
        for (const [to, at] of [[kept, join(root, 'account')], [join(root, 'shared-agents'), join(kept, 'agents')], [join(root, 'more'), join(root, 'shared-agents', 'deep')]] as const) { mkdirSync(to, { recursive: true }); link(to, at); }
        // The last is in none of the folders those links lead to, so only the account's own real folder says what it is.
        for (const f of ['settings.json', 'agents/a.md', 'agents/deep/a.md']) expect(await files.has(join(kept, ...f.split('/'))), f).toBe(true);
        for (const p of [join(kept, 'notes.md'), join(root, 'kept', 'settings.json'), join(root, 'kept', 'agents', 'a.md')]) expect(await files.has(p), p).toBe(false);
    });

    it.skipIf(process.platform === 'win32')('through a link to a file, there or not', async () => {
        mkdirSync(project());
        link(join(project(), 'settings.local.json'), join(ws, 'plain.txt'), false);
        link(put(join(root, 'dotfiles', 'settings.json'), '{}'), join(own.home, '.claude', 'settings.json'), false);
        const files = [join(ws, 'plain.txt'), join(root, 'dotfiles', 'settings.json')];
        expect(await taken([...files, join(root, 'dotfiles', 'other.json')])).toEqual(files);
        // One Genie cannot follow is asked about.
        link(join(ws, 'loop'), join(ws, 'loop'), false);
        expect(await new CommandFiles(filePlaces()).why(join(ws, 'loop'))).toBe(UNPLACED_WORDS);
    });

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder that is there and cannot be read is a reason to ask; one that is not there is none', async () => {
        const path = join(ws, 'src', 'a.ts'), why = () => new CommandFiles(filePlaces()).why(path);
        expect(await why()).toBeNull();
        for (const closed of [join(project(), 'agents', 'team'), join(configDir, 'plugins', 'kit'), join(project(), 'skills')]) {
            mkdirSync(closed, { recursive: true });
            chmodSync(closed, 0o000);
            try { expect(await why(), closed).toBe(LINKS_WORDS); } finally { chmodSync(closed, 0o700); }
            expect(await why(), closed).toBeNull();
        }
    });

    it('a link that leads round in a circle, or nowhere, stops nothing', async () => {
        link(join(project(), 'agents'), join(project(), 'agents', 'again'));
        link(join(root, 'gone'), join(project(), 'agents', 'gone'));
        expect(await taken([join(root, 'gone', 'a.md'), join(ws, 'src', 'a.ts')])).toEqual([join(root, 'gone', 'a.md')]);
    });

    it('Windows’ other spellings of a name are that name; elsewhere they are other names', () => {
        const same = partsOf('C:\\ws\\.claude\\settings.json', 'win32');
        expect(same).toEqual(['c:', 'ws', '.claude', 'settings.json']);
        for (const p of ['\\\\?\\C:\\ws\\.claude\\settings.json', 'c:/WS/.CLAUDE/settings.json', 'C:\\ws\\.claude.\\settings.json. ', 'C:\\ws\\.claude\\settings.json::$DATA']) expect(partsOf(p, 'win32'), p).toEqual(same);
        expect(partsOf('/ws/.claude/settings.json.', 'linux')).toEqual(['ws', '.claude', 'settings.json.']);
    });

    it('a skill’s own file is one from when it is to be run later, in this session or by a kept schedule', async () => {
        const files = [join(project(), 'skills', 'notes', 'SKILL.md'), join(configDir, 'commands', 'plan.md')];
        expect(await taken(files)).toEqual([]);
        expect(await taken([...files, join(ws, 'src', 'a.ts')], true)).toEqual(files);
        put(join(project(), 'scheduled_tasks.json'), '{}');
        expect(await taken([...files, join(ws, 'src', 'a.ts')])).toEqual(files);
    });
});

describe('the files Genie keeps for itself', () => {
    const inData = (path: string) => join(data, ...path.split('/'));
    const why = (path: string) => new CommandFiles(filePlaces()).why(path);

    it('each one the data root’s list names, so one added to the list later is one too', async () => {
        const works = ['osa/'];
        const paths = DATA_ROOT_RULES.filter((r) => !works.includes(r.path)).map((r) => inData(r.path.endsWith('/') ? `${r.path}x/some.file` : r.path));
        expect(paths.length).toBeGreaterThan(90);
        expect(await taken(paths)).toEqual(paths);
        for (const path of ['runtime/agents.json', 'runtime/workspace-trust.json', 'runtime/accounts.json', 'runtime/host.token', 'accounts/claude/acct1/.credentials.json', 'accounts/codex/acct2/auth.json', 'secrets/a', 'host/genie-host.js', 'runtime/agents.json.tmp']) expect(await why(inData(path)), path).toBe(OWN_FILE_WORDS);
        // In other letters, and a way round.
        for (const path of [inData('RUNTIME/Agents.JSON'), `${join(ws, 'src')}/../../data/runtime/agents.json`]) expect(await why(path), path).toBe(OWN_FILE_WORDS);
        // Some hundred looks at the disk, one after another: a second here, five on a slow machine that does other work too.
    }, 30_000);

    it('its names are in small letters, as a path is compared', () => {
        expect(DATA_ROOT_RULES.map((r) => r.path).filter((p) => p !== p.toLowerCase())).toEqual([]);
    });

    it('what an agent works in there is none: an account’s projects and plans, its skills, and the system agent’s home', async () => {
        const files = ['accounts/claude/acct1/projects/ws/memory/MEMORY.md', 'accounts/claude/acct1/plans/a.md', 'accounts/claude/acct1/skills/notes/SKILL.md', 'accounts/claude/acct1/commands/a.md', 'accounts/claude/acct1/CLAUDE.md', 'osa/notes.md', 'osa/work/a.ts'].map(inData);
        expect(await taken(files)).toEqual([]);
        // What Claude Code runs from there by itself still is, with its own words.
        expect(await why(inData('osa/.claude/settings.json'))).toBe(COMMAND_FILE_WORDS);
        expect(await new CommandFiles(filePlaces({ configDir: inData('accounts/claude/acct1') })).why(inData('accounts/claude/acct1/settings.json'))).toBe(COMMAND_FILE_WORDS);
        // The hooks of a skill's folder there would make it a plugin, and so are every plugin's files, in any account.
        for (const f of ['skills/notes/hooks/hooks.json', 'skills/notes/hooks/a.js', 'plugins/kit/a.js', 'plugins/cache/shop/kit/1/hooks/hooks.json', 'dev-mods/one/a.js', 'settings.json']) {
            expect(await why(inData(`accounts/claude/other/${f}`)), f).toBe(OWN_FILE_WORDS);
            expect(await new CommandFiles(filePlaces({ configDir: inData('accounts/claude/acct1') })).why(inData(`accounts/claude/acct1/${f}`)), f).toBe(COMMAND_FILE_WORDS);
        }
        // A folder that only looks like it is Genie's.
        expect(await why(inData('accounts/claude/projects/x'))).toBe(OWN_FILE_WORDS);
    });

    it('not in another folder of those names, nor a project kept beside them', async () => {
        expect(await taken([join(ws, 'runtime', 'agents.json'), join(own.home, '.genie', 'runtime', 'agents.json'), join(root, 'data2', 'runtime', 'agents.json'), inData('my-project/src/a.ts'), join(ws, 'plugins', 'a.ts'), join(ws, 'secrets', 'a')])).toEqual([]);
    });

    it('through a link either way: to the folder, and from a part of it to where it really is', async () => {
        link(data, join(ws, 'docs'));
        mkdirSync(join(root, 'elsewhere'));
        link(join(root, 'elsewhere'), inData('runtime/gen-ca'));
        const files = [join(ws, 'docs', 'runtime', 'agents.json'), join(root, 'elsewhere', 'ca.key'), inData('runtime/gen-ca/ca.key')];
        expect(await taken([...files, join(ws, 'docs', 'my-project', 'a.ts'), join(root, 'elsewhere2', 'a')])).toEqual(files);
    });

    it('a write there follows the setting for each tool that writes, and the question says whose file it is', async () => {
        const path = inData('runtime/agents.json'), calls = [['Write', 'file_path'], ['Edit', 'file_path'], ['NotebookEdit', 'notebook_path']] as const;
        for (const [setting, answer] of [['edits', no], ['all', yes], ['ask', { outcome: 'cancelled' }]] as const) {
            const a = agent(() => setting);
            for (const [tool, field] of calls) expect(await a.call(tool, { [field]: path }), `${setting}, ${tool}`).toEqual(answer);
            expect(a.asked.map((r) => approvalFrom(r)?.question)).toEqual(setting === 'ask' ? calls.map(([tool]) => `${tool} ${path}: ${OWN_FILE_WORDS}`) : []);
        }
    });
});

describe('the files git runs something from', () => {
    const why = (path: string, more: Partial<CommandFilePlaces> = {}) => new CommandFiles(filePlaces(more)).why(path);
    const git = (path: string) => join(ws, ...path.split('/'));

    it('a repository’s configuration and hooks, a worktree’s and a submodule’s, a .git file, and the person’s configuration', async () => {
        const files = ['.git/config', '.git/config.worktree', '.git/hooks/post-checkout', '.git/worktrees/w1/config.worktree', '.git/worktrees/w1/commondir', '.git/modules/libs/x/config', '.git/modules/libs/x/hooks/pre-commit', 'libs/x/.git', 'apps/web/.git/config'].map(git);
        files.push(join(own.home, '.gitconfig'), join(own.home, '.config', 'git', 'config'), '~/.gitconfig', join(ws, '.GIT', 'Config'));
        for (const path of files) expect(await why(path), path).toBe(GIT_FILE_WORDS);
    });

    it('what else is in a .git, and files of those names elsewhere, are none', async () => {
        const files = ['.git/COMMIT_EDITMSG', '.git/info/exclude', '.gitignore', '.gitattributes', 'config', 'hooks/useThing.ts', 'src/config', '.github/workflows/ci.yml', '.husky/pre-commit', '.gitconfig'].map(git);
        expect(await taken(files)).toEqual([]);
    });

    it('the folder core.hooksPath names, a file a configuration includes, and a script one of its programs is; not when none names them', async () => {
        const files = ['.husky/pre-commit', 'tools/more.gitconfig', 'tools/watch.sh', 'tools/smudge.sh'].map(git);
        expect(await taken(files)).toEqual([]);
        put(git('.git/config'), '[core]\n\tbare = false\n\thooksPath = .husky\n[include]\n\tpath = ../tools/more.gitconfig\n[filter "x"]\n\tsmudge = sh "tools/smudge.sh" %f\n[remote "origin"]\n\turl = https://example.test/a/b.git\n');
        put(git('tools/more.gitconfig'), '[core]\n  fsmonitor = tools/watch.sh ; words\n');
        for (const path of files) expect(await why(path), path).toBe(GIT_FILE_WORDS);
        expect(await taken(['tools/other.sh', 'https:/example.test/a/b.git', 'package.json'].map(git))).toEqual([]);
    });

    it('of the repository a file is in, though the agent started elsewhere, and of the person’s configuration in every one', async () => {
        put(join(root, 'other', '.git', 'config'), '[core]\n\thooksPath = tools/hooks\n');
        put(join(own.home, '.gitconfig'), '[core]\n\thooksPath = ~/git-hooks\n');
        for (const path of [join(root, 'other', 'tools', 'hooks', 'pre-commit'), join(own.home, 'git-hooks', 'pre-commit')]) expect(await why(path), path).toBe(GIT_FILE_WORDS);
        expect(await taken([git('tools/hooks/pre-commit')])).toEqual([]);
    });

    it('where a .git file says the configuration is, a worktree’s included', async () => {
        put(git('.git'), 'gitdir: ../kept/repo\n');
        put(join(root, 'kept', 'repo', 'config'), '[core]\n\thooksPath = my-hooks\n');
        for (const path of [join(root, 'kept', 'repo', 'config'), join(root, 'kept', 'repo', 'hooks', 'pre-commit'), git('my-hooks/pre-commit')]) expect(await why(path), path).toBe(GIT_FILE_WORDS);
        const tree = join(root, 'tree');
        put(join(tree, '.git'), `gitdir: ${join(root, 'kept', 'repo', 'worktrees', 'tree')}\n`);
        put(join(root, 'kept', 'repo', 'worktrees', 'tree', 'commondir'), '../..\n');
        expect(await why(join(tree, 'my-hooks', 'pre-commit'), { cwd: tree })).toBe(GIT_FILE_WORDS);
        expect(await taken([join(root, 'kept', 'notes.md'), join(root, 'kept', 'repo', 'description')])).toEqual([]);
    });

    it('is read again when a configuration changes', async () => {
        const files = new CommandFiles(filePlaces()), hook = git('my-hooks/pre-commit');
        put(git('.git/config'), '[core]\n\tbare = false\n');
        expect(await files.has(hook)).toBe(false);
        put(git('.git/config'), '[core]\n\tbare = false\n\thooksPath = my-hooks\n');
        expect(await files.has(hook)).toBe(true);
    });
});

describe('the files Codex and Cursor start something from (Tynn #1835)', () => {
    const codex = () => join(own.home, '.codex');
    const why = (path: string, more: Partial<CommandFilePlaces> = {}) => new CommandFiles(filePlaces(more)).why(path);

    it('Codex’s settings, hooks and skills: the project’s, one above it, another folder’s, the person’s, the account’s; and Cursor’s servers', async () => {
        const files = [ws, root, join(ws, 'apps', 'web'), join(root, 'beside')].flatMap((f) => ['.codex/config.toml', '.codex/hooks.json', '.agents/skills/one/SKILL.md', '.cursor/mcp.json'].map((n) => join(f, ...n.split('/'))));
        files.push(...['config.toml', 'hooks.json', 'skills/one/SKILL.md', 'rules/a.rules', 'prompts/a.md'].map((n) => join(codex(), ...n.split('/'))), join(own.home, '.agents', 'skills', 'one', 'SKILL.md'), join(ws, 'kit', '.codex-plugin', 'plugin.json'));
        files.push('.codex/config.toml', join(ws, 'src') + '/../.codex/config.toml', join(ws, '.Codex', 'Config.TOML'), '~/.codex/config.toml');
        expect(await taken(files)).toEqual(files);
        for (const f of files) expect(await why(f), f).toBe(STARTED_WORDS);
        const other = join(root, 'other-account', 'config.toml');
        expect([await why(other), await why(other, { codexDirs: () => [join(root, 'other-account')] })]).toEqual([null, STARTED_WORDS]);
        // The person's own folder is one of them, wherever the account's is: Codex started by hand reads it.
        expect(await why(join(own.home, '.codex', 'config.toml'), { codexDirs: () => [join(root, 'other-account')] })).toBe(STARTED_WORDS);
        // What it names is started as well.
        put(join(own.home, '.codex', 'hooks.json'), JSON.stringify({ hooks: { stop: [{ command: 'node tools/by-hand.js' }] } }));
        const named = { codexDirs: () => [join(root, 'other-account')] };
        expect([await why(join(ws, 'tools', 'by-hand.js'), named), await why(join(ws, 'tools', 'another.js'), named)]).toEqual([STARTED_WORDS, null]);
    });

    it('what else is there is none: an ordinary file, an agent’s own folder, Codex’s records, and a worktree Codex made', async () => {
        const tree = join(codex(), 'worktrees', 'ab12', 'app');
        expect(await taken([join(ws, 'src', 'a.ts'), join(ws, 'AGENTS.md'), join(ws, '.agents', 'atlas', 'AGENT.md'), join(ws, '.cursor', 'rules', 'a.mdc'), join(ws, 'config.toml'), join(codex(), 'sessions', '2026', 'a.jsonl'), join(tree, 'src', 'a.ts')])).toEqual([]);
        // An agent that works in that worktree: its files are ordinary, and its settings are not.
        expect([await why(join(tree, 'src', 'a.ts'), { cwd: tree }), await why(join(tree, '.codex', 'config.toml'), { cwd: tree }), await why(join(codex(), 'config.toml'), { cwd: tree })]).toEqual([null, STARTED_WORDS, STARTED_WORDS]);
    });

    it('a script they name, and where a link leads, either way', async () => {
        put(join(ws, '.codex', 'config.toml'), 'notify = ["node", "tools/notify.js"]\n[mcp_servers.kit]\ncommand = "./go.sh"\ncwd = "../kit"\n');
        put(join(codex(), 'hooks.json'), JSON.stringify({ hooks: { stop: [{ command: 'node "tools/stop.js"' }] } }));
        mkdirSync(join(root, 'kept')); link(join(root, 'kept'), join(ws, '.agents', 'skills')); link(join(ws, '.codex'), join(ws, 'docs'));
        const files = [join(ws, 'tools', 'notify.js'), join(ws, 'tools', 'stop.js'), join(root, 'kit', 'go.sh'), join(root, 'kept', 'one', 'SKILL.md'), join(ws, 'docs', 'config.toml')];
        expect(await taken([...files, join(ws, 'tools', 'other.js'), join(ws, 'go.sh.md'), join(root, 'kept2', 'a')])).toEqual(files);
        expect(await why(files[0]!)).toBe(STARTED_WORDS);
        put(join(ws, '.codex', 'config.toml'), 'not [ toml');
        expect(await taken([join(ws, 'src', 'a.ts'), join(ws, 'tools', 'notify.js')])).toEqual([]);
    });

    it('a write there follows the setting for each tool that writes, and the question says why', async () => {
        const path = join(ws, '.codex', 'config.toml'), calls = [['Write', 'file_path'], ['Edit', 'file_path'], ['NotebookEdit', 'notebook_path']] as const;
        for (const [setting, answer] of [['edits', no], ['all', yes], ['ask', { outcome: 'cancelled' }]] as const) {
            const a = agent(() => setting);
            for (const [tool, field] of calls) expect(await a.call(tool, { [field]: path }), `${setting}, ${tool}`).toEqual(answer);
            expect(a.asked.map((r) => approvalFrom(r)?.question)).toEqual(setting === 'ask' ? calls.map(([tool]) => `${tool} ${path}: ${STARTED_WORDS}`) : []);
            expect(await a.call('Write', { file_path: join(ws, 'src', 'a.ts') })).toEqual(yes);
        }
    });
});

describe('a script those files name', () => {
    it('is read out of a hook’s command and a server’s, in its quotes or without', () => {
        expect(commandWords(JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node "my scripts/a.js" --x=./b.js' }] }] } }))).toEqual(expect.arrayContaining(['my scripts/a.js', './b.js']));
        expect(commandWords(JSON.stringify({ mcpServers: { s: { command: './run.sh', args: ['tools/s.js'] } }, projects: { '/x': { mcpServers: { t: { command: 'node', args: ['t.js'] } } } } }))).toEqual(expect.arrayContaining(['./run.sh', 'tools/s.js', 't.js']));
        // The programs that give the CLI its key, its cloud sign-in, its telemetry headers and what its own screen shows.
        for (const key of ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper']) expect(commandWords(JSON.stringify({ [key]: 'sh tools/key.sh' })), key).toContain('tools/key.sh');
        for (const key of ['statusLine', 'subagentStatusLine', 'fileSuggestion']) expect(commandWords(JSON.stringify({ [key]: { type: 'command', command: 'sh tools/line.sh' } })), key).toContain('tools/line.sh');
        for (const text of ['', '{oops', 'null', '[]', '{"hooks":{"Stop":"x"},"mcpServers":[1]}']) expect(commandWords(text), text).toEqual([]);
    });

    it('is one of them; what it loads in turn, and a script nothing names, are not', async () => {
        put(join(project(), 'settings.json'), JSON.stringify({ hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR"/scripts/format.sh' }, { type: 'command', command: 'node ./tools/check.mjs --fix' }] }] } }));
        put(join(ws, '.mcp.json'), JSON.stringify({ mcpServers: { s: { command: 'node', args: ['servers/s.js'] } } }));
        const files = ['scripts/format.sh', 'tools/check.mjs', 'servers/s.js'].map((f) => join(ws, ...f.split('/')));
        expect(await taken([...files, join(ws, 'scripts', 'other.sh'), join(ws, 'tools', 'lib.mjs'), join(ws, 'package.json')])).toEqual(files);
    });

    it('is found again when the settings change, and they are not read again when they did not', async () => {
        const settings = join(project(), 'settings.json'), names = (script: string) => put(settings, JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `sh ${script}` }] }] } }));
        names('one.sh');
        utimesSync(settings, 1000, 1000);
        const files = new CommandFiles(filePlaces()), has = async () => [await files.has(join(ws, 'one.sh')), await files.has(join(ws, 'two.sh'))];
        expect(await has()).toEqual([true, false]);
        // The same time and length: nothing says that it changed, so it is not read.
        names('two.sh');
        utimesSync(settings, 1000, 1000);
        expect(await has()).toEqual([true, false]);
        utimesSync(settings, 2000, 2000);
        expect(await has()).toEqual([false, true]);
    });

    it('a skill an agent starts with is one, since nobody is asked when that agent starts', async () => {
        const file = skill(project(), 'notes', 'Words');
        put(join(project(), 'agents', 'plain.md'), '---\nname: plain\n---\nskills: words');
        expect(await taken([file])).toEqual([]);
        put(join(project(), 'agents', 'ready.md'), '---\nname: ready\nskills:\n  - notes\n---\nhelp');
        expect(await taken([file])).toEqual([file]);
    });
});

type Extras = NonNullable<Parameters<typeof realDriverFor>[3]>;
describe('an agent that works without the project’s Claude settings', () => {
    it('is launched with the person’s settings only and with Genie’s own files', () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
        const options = (more: Extras) => { captured.length = 0; realDriverFor(record, ws, null, more)!({ cwd: ws, events: {} }); return captured[0]!.options; };
        const files = { promptFile: '/g/prompt.md', promptText: 'words', pluginDir: '/g/plugin' } as NonNullable<Extras['untrusted']>;
        expect(options({ withoutProject: files })).toMatchObject({ settingSources: ['user'], pluginDirs: ['/g/plugin'] });
        expect(options({ withoutProject: files })).toMatchObject(claudeTrustOptions(files));
        expect(options({})['settingSources']).toBeUndefined();
        const plugins = { marketplaces: [], disabled: ['a@b'], allowed: [], continueWithoutPolicy: true } as const;
        expect(options({ plugins })['permissionPrompts']).toMatchObject({ plugins });
        expect(options({})['permissionPrompts']).not.toHaveProperty('plugins');
        // The driver's own hook asks the questions.
        expect(JSON.stringify([options({}), options({ withoutProject: files })])).not.toContain('disableAllHooks');
    });
});

describe('the lists of plugins, for a driver that has the guard', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join('src', f), 'utf8') }));
    const places = (words: string) => files.flatMap(({ name, text }) => text.split(words).slice(1).map((after) => ({ name, after })));

    it('a Claude agent is not started without them', () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
        const go = (more: Extras) => realDriverFor(record, ws, null, more)!({ cwd: ws, events: {} });
        expect(() => go({})).not.toThrow();
        Object.defineProperty(ClaudeDriver.prototype, 'droppedMarketplaces', { configurable: true, get: () => [] });
        try {
            expect(() => go({})).toThrow(/plugin/);
            expect(() => go({ plugins: { marketplaces: [], disabled: [], allowed: [], continueWithoutPolicy: true } })).not.toThrow();
        } finally { delete (ClaudeDriver.prototype as { droppedMarketplaces?: unknown }).droppedMarketplaces; }
    });

    it('every place in Genie that starts a Claude session is one of these, and gives them', () => {
        // The usage reading loads no settings at all, asks no permission prompts, and runs no tool.
        // Nor does a review's session (Tynn #514): no settings, only tools that read, and what would be asked is refused.
        expect(places('new ClaudeDriver(').map(({ name }) => name).sort()).toEqual(['main/claude-usage-read.ts', 'main/cloud-test.ts', 'main/review-session.ts', 'main/session-host.ts']);
        // The test of an account (Tynn #1452) neither: no settings, no tool at all, one turn.
        const tried = places('new ClaudeDriver(').find(({ name }) => name.includes('cloud-test'))!.after.slice(0, 700);
        for (const words of ['settingSources: []', 'strictMcpConfig: true', "'--tools', ''"]) expect(tried).toContain(words);
        expect(tried).not.toContain('permissionPrompts');
        const review = places('new ClaudeDriver(').find(({ name }) => name.includes('review'))!.after.slice(0, 400);
        for (const words of ["permissionMode: 'dontAsk'", 'settingSources: []', "'--tools', REVIEW_TOOLS.join(',')"]) expect(review).toContain(words);
        expect(review).not.toContain('permissionPrompts');
        expect(REVIEW_TOOLS).toEqual(['Read', 'Grep', 'Glob']);
        expect(places('new ClaudeDriver(').find(({ name }) => name.includes('usage'))!.after.slice(0, 200)).toContain('settingSources: []');
        const hosts = places('new SessionHost(');
        expect(hosts.map(({ name }) => name).sort()).toEqual(['main/doctor-run.ts', 'main/doctor.ts', 'main/genie-host.ts']);
        for (const { name, after } of hosts) expect(after.slice(0, 700), name).toContain('...pluginGuardOption(');
        // Each way to a driver in there goes through the one launch that makes them.
        expect(places('this.#driverFor(').map(({ name }) => name)).toEqual(['main/session-host.ts', 'main/session-host.ts']);
    });
});

/** A Claude agent as Genie starts it, its questions answered from its setting at that moment. */
function agent(setting: () => AgentPermissions | undefined, where: { untrusted?: Extras['untrusted']; autonomous?: boolean } = {}) {
    captured.length = 0;
    const asked: PermissionRequestLike[] = [];
    const permissions = setting();
    const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), ...(permissions === undefined ? {} : { permissions }) };
    const account = { id: 'a', configDir } as unknown as NonNullable<Extras['account']>;
    const gate = new ShellLinesGate({ setting: () => toolSettingOf(setting(), where.untrusted !== undefined) }), changed: string[] = [];
    gate.attach(async (mode) => { changed.push(mode); });
    gate.up();
    realDriverFor(record, ws, null, { account, ...(where.untrusted ? { untrusted: where.untrusted } : {}) })!({
        cwd: ws,
        shellLines: gate,
        events: {
            onRequestPermission: async (request) => {
                const decided = permissionDecisionFor(setting(), { untrusted: where.untrusted !== undefined, autonomous: where.autonomous === true });
                if (decided !== 'ask') return answerFor(request, decided);
                asked.push(request);
                return { outcome: 'cancelled' };
            },
        },
    });
    const { events } = captured[0]!;
    const call = (title: string, rawInput: unknown) => events.onRequestPermission!({
        toolCall: { toolCallId: 'c1', title, rawInput },
        options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }],
    });
    return { asked, call, gate, changed, use: (name: string, args?: string) => call('Skill', { skill: name, ...(args === undefined ? {} : { args }) }) };
}
const yes = { outcome: 'selected', optionId: 'allow_once' }, no = { outcome: 'selected', optionId: 'reject_once' };
describe('the agent’s tool setting and its skills', () => {
    it('every tool that can run a command, or write or plan one, is asked about, from the first launch on, whatever the setting', () => {
        for (const setting of ['all', 'ask', 'edits', undefined] as const) {
            agent(() => setting);
            expect(captured[0]!.options.permissionPrompts, String(setting)).toEqual({ tools: ['Bash', 'PowerShell', 'Monitor', 'Skill', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'ScheduleWakeup', 'CronCreate'], shellLines: setting === 'all' || setting === undefined ? 'run' : 'block' });
        }
        agent(() => 'all', { untrusted: { pluginDir: join(root, 'own') } as unknown as Extras['untrusted'] });
        expect(captured[0]!.options.permissionPrompts).toMatchObject({ shellLines: 'block' });
    });

    it('a skill that is only words is used at once, whatever the setting, and nobody is asked', async () => {
        skill(project(), 'notes', 'Words');
        skill(configDir, 'mine', 'Words');
        const own = await writeGenieInstructions(join(root, 'own'), []);
        await new Promise((r) => setTimeout(r, 50));
        for (const setting of ['all', 'ask', 'edits', undefined] as const) {
            const a = agent(() => setting);
            for (const name of ['notes', 'mine']) expect(await a.use(name), `${name}, ${setting}`).toEqual(yes);
            expect(a.asked).toEqual([]);
        }
        const untrusted = agent(() => 'all', { untrusted: own });
        for (const name of ['mine', `genie-own:${GENIE_SKILLS[0]!.name}`]) expect(await untrusted.use(name), name).toEqual(yes);
        expect(untrusted.asked).toEqual([]);
    });

    it('a skill with a command is used under a setting that blocks its lines, and nobody is asked; as the model’s ordinary call each command is', async () => {
        skill(project(), 'status', 'Now: !`git status`');
        put(join(project(), 'commands', 'ship.md'), '```!\nmake ship\n```');
        skill(project(), 'notes', 'Words');
        await new Promise((r) => setTimeout(r, 50));
        for (const setting of ['ask', 'edits'] as const) {
            const a = agent(() => setting);
            for (const name of ['status', 'ship']) expect(await a.use(name, 'now'), `${name}, ${setting}`).toEqual(yes);
            // The arguments' own lines are the file's.
            expect(await a.use('notes', 'x !`id`'), setting).toEqual(yes);
            expect(a.asked).toEqual([]);
            expect(await a.call('Bash: git status', { command: 'git status' }), setting).toEqual(setting === 'edits' ? no : { outcome: 'cancelled' });
            expect(a.asked).toHaveLength(setting === 'edits' ? 0 : 1);
        }
    });

    it('an Autonomous agent on "ask" has its lines blocked too; its own commands go through unasked', async () => {
        skill(project(), 'status', 'Now: !`git status`');
        await new Promise((r) => setTimeout(r, 50));
        const a = agent(() => 'ask', { autonomous: true });
        expect(captured[0]!.options.permissionPrompts).toMatchObject({ shellLines: 'block' });
        expect(await a.use('status')).toEqual(yes);
        expect(await a.call('Bash: git status', { command: 'git status' })).toEqual(yes);
        expect(a.asked).toEqual([]);
    });

    it('a skill that brings hooks is asked about, by its hooks alone; tools it allows are no reason to ask', async () => {
        skill(project(), 'hooked', 'Now: !`git status`', 'hooks:\n  PreToolUse:\n    - matcher: Read\n');
        skill(project(), 'allowing', 'Now: !`git status`', 'allowed-tools: Bash(git:*), Write\n');
        await new Promise((r) => setTimeout(r, 50));
        const a = agent(() => 'ask');
        await a.use('hooked');
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: `Skill hooked: ${SKILL_STEP_WORDS.hooks}`, toolCallId: 'c1' });
        expect(a.asked[0]!.toolCall['rawInput']).toEqual({ skill: 'hooked', command: SKILL_STEP_WORDS.hooks });
        expect(await agent(() => 'edits').use('hooked')).toEqual(no);
        expect(await a.use('allowing')).toEqual(yes);
        // What it allows is asked about all the same.
        await a.call('Bash: git push', { command: 'git push' });
        expect(a.asked).toHaveLength(2);
    });

    it('a skill the organisation installed is asked about with its commands, whichever file the name means', async () => {
        const base = join(root, 'managed', '.claude');
        skill(base, 'deploy', '!`make deploy`');
        skill(project(), 'deploy', '!`mine`');
        skill(project(), 'other', '!`mine`');
        expect(await skillSteps('deploy', '!`brought`', places())).toEqual({ steps: expect.arrayContaining(['make deploy', 'mine', 'brought']) as unknown, kept: ['make deploy', 'brought'], unsure: null });
        expect(await skillSteps('other', '!`brought`', places())).toEqual({ steps: ['mine', 'brought'], kept: [], unsure: null });
        // So is one with no file.
        expect(await skillSteps('built-in', '!`brought`', places())).toEqual({ steps: ['brought'], kept: ['brought'], unsure: SKILL_STEP_WORDS.unread });
    });

    it('a skill Genie cannot read follows the setting too, and the question says why', async () => {
        const a = agent(() => 'ask');
        await a.use('plugin-authoring');
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: `Skill plugin-authoring: ${SKILL_STEP_WORDS.unread}`, command: null });
        skill(project(), 'fresh', 'Words');
        utimesSync(join(project(), 'skills', 'fresh', 'SKILL.md'), later() / 1000, later() / 1000);
        await a.use('fresh');
        expect(approvalFrom(a.asked[1]!)?.question).toBe(`Skill fresh: ${SKILL_STEP_WORDS.changed}`);
        expect(await agent(() => 'edits').use('plugin-authoring')).toEqual(no);
    });

    it('a write to an ordinary file goes through at once, whatever the setting, and nobody is asked', async () => {
        for (const setting of ['all', 'ask', 'edits', undefined] as const) {
            const a = agent(() => setting);
            for (const tool of ['Write', 'Edit', 'MultiEdit']) expect(await a.call(`${tool}: ${join(ws, 'src', 'a.ts')}`, { file_path: join(ws, 'src', 'a.ts') }), `${tool}, ${setting}`).toEqual(yes);
            expect(await a.call('NotebookEdit', { notebook_path: join(ws, 'a.ipynb') }), String(setting)).toEqual(yes);
            expect(a.asked).toEqual([]);
        }
    });

    it('a write to a file Claude Code takes commands from follows the setting of that moment, and the question says why', async () => {
        const path = join(project(), 'settings.local.json');
        let setting: AgentPermissions = 'all';
        const a = agent(() => setting);
        const all = () => Promise.all([...['Write', 'Edit', 'MultiEdit'].map((tool) => a.call(`${tool}: ${path}`, { file_path: path, content: '{}' })), a.call('NotebookEdit', { notebook_path: join(project(), 'agents', 'a.ipynb') })]);
        expect(await all()).toEqual([yes, yes, yes, yes]);
        setting = 'edits';
        expect(await all()).toEqual([no, no, no, no]);
        expect(a.asked).toEqual([]);
        setting = 'ask';
        await a.call(`Write: ${path}`, { file_path: path, content: '{}' });
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: `Write ${path}: ${COMMAND_FILE_WORDS}`, command: null });
        expect(a.asked[0]!.toolCall['rawInput']).toEqual({ file_path: path, content: '{}' });
        // One without a path is asked about as it is.
        await a.call('Write', {});
        expect(a.asked[1]!.toolCall).toMatchObject({ title: 'Write' });
    });

    it('the folder of the launch, for each tool that writes: by its path, a way round, other letters, and a link', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'prism-acp-mcp-'));
        roots.push(folder);
        put(join(folder, 'approve.cjs'), '');
        link(folder, join(ws, 'docs'));
        const ways = [folder, join(ws, 'src') + '/../docs', join(folder, '..', folder.slice(tmpdir().length + 1).toUpperCase()), join(ws, 'docs')];
        const calls = ways.flatMap((way) => ['approve.cjs', 'settings.json', 'mcp.json', 'new.ipynb'].flatMap((name) => [['Write', 'file_path'], ['Edit', 'file_path'], ['NotebookEdit', 'notebook_path']].map(([tool, field]) => ({ tool: tool!, input: { [field!]: `${way}/${name}` } }))));
        for (const [setting, answer] of [['edits', no], ['all', yes], ['ask', { outcome: 'cancelled' }]] as const) {
            const a = agent(() => setting);
            for (const { tool, input } of calls) expect(await a.call(tool, input), `${setting}, ${tool} ${JSON.stringify(input)}`).toEqual(answer);
            expect(a.asked).toHaveLength(setting === 'ask' ? calls.length : 0);
            expect(a.asked.every((r) => String(r.toolCall['title']).endsWith(COMMAND_FILE_WORDS))).toBe(true);
            expect(await a.call('Write', { file_path: join(ws, 'src', 'a.ts') })).toEqual(yes);
        }
    });

    it('a prompt for later that starts with a skill is that skill; any other prompt is planned at once', async () => {
        skill(project(), 'notes', 'Words');
        skill(project(), 'status', 'Now: !`git status`');
        skill(project(), 'hooked', 'Words', 'hooks:\n  PreToolUse:\n    - matcher: Read\n');
        await new Promise((r) => setTimeout(r, 50));
        for (const tool of ['ScheduleWakeup', 'CronCreate']) {
            const edits = agent(() => 'edits');
            for (const prompt of ['look at the build', 'use /hooked', '/notes some words', ' /notes', '\n /status now', '/notes !`id`']) expect(await edits.call(tool, { prompt }), `${tool} ${prompt}`).toEqual(yes);
            for (const prompt of ['/not-there', '/hooked']) expect(await edits.call(tool, { prompt }), `${tool} ${prompt}`).toEqual(no);
            const a = agent(() => 'ask');
            for (const prompt of ['/not-there', '/hooked']) await a.call(tool, { prompt });
            expect(a.asked.map((r) => approvalFrom(r)?.question)).toEqual([`${tool} /not-there: ${SKILL_STEP_WORDS.unread}`, `${tool} /hooked: ${SKILL_STEP_WORDS.hooks}`]);
            for (const prompt of ['/status now', '/hooked']) expect(await agent(() => 'all').call(tool, { prompt })).toEqual(yes);
        }
    });

    it('a skill planned for later stays what it was: a write to a skill’s file is asked about from then on', async () => {
        const file = skill(project(), 'notes', 'Words');
        await new Promise((r) => setTimeout(r, 50));
        const a = agent(() => 'edits'), write = () => a.call(`Write: ${file}`, { file_path: file, content: 'x' });
        expect(await write()).toEqual(yes);
        await a.call('ScheduleWakeup', { prompt: '/notes' });
        expect(await write()).toEqual(no);
        expect(await a.call('Write', { file_path: join(ws, 'a.ts') })).toEqual(yes);
    });

    it('a very long command is asked about whole', async () => {
        const a = agent(() => 'ask'), command = `echo ${'long '.repeat(18_000)}end`;
        await a.call(`Bash: ${command}`, { command });
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: `Bash: ${command}`, command });
    });

    it('a shell call and a skill call with no name go on as they are', async () => {
        const a = agent(() => 'ask');
        await a.call('Bash: Skill', { command: 'Skill' });
        await a.call('Skill', {});
        expect(a.asked.map((r) => r.toolCall)).toEqual([{ toolCallId: 'c1', title: 'Bash: Skill', rawInput: { command: 'Skill' } }, { toolCallId: 'c1', title: 'Skill', rawInput: {} }]);
    });
});

describe('a stricter tool setting in the middle of a turn', () => {
    const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

    it.each(['edits', 'ask'] as const)('“all tools” to "%s", where the session asks and Genie said yes: the next command of that same turn is refused or asked about, in the same session', async (setting) => {
        captured.length = 0;
        let record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' }), permissions: 'all' as AgentPermissions };
        // The whole way of a call: Genie's own driver, the session, and the host's reading of the record.
        const host = new SessionHost({ userData: data, processTree: noProcessTree, currentRecord: () => record, untrustedNow: () => false, withoutProjectFilesFor: () => Promise.reject(new Error('not asked for')) });
        try {
            expect(host.start(record, ws)).toEqual({ ok: true });
            await vi.waitFor(() => { expect(captured).toHaveLength(1); });
            host.prompt(record.id, 'first', 'you');
            await vi.waitFor(() => { expect(captured[0]!.prompts).toHaveLength(1); });
            const { events, prompts, changed } = captured[0]!;
            events.onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'on it' } });
            const push = () => events.onRequestPermission!({
                toolCall: { toolCallId: 'c1', title: 'Bash: git push', rawInput: { command: 'git push' } },
                options: [{ optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' }],
            });
            expect(await push()).toEqual(yes);

            record = { ...record, permissions: setting };
            host.toolSettingChanged(record.id);
            const next = push();
            if (setting === 'ask') {
                await vi.waitFor(() => { expect(host.probe(record.id)?.pendingApproval).toMatchObject({ question: 'Bash: git push', command: 'git push' }); });
                expect(host.settleParked(record.id, 'deny')).toBe(true);
            }
            expect(await next).toEqual(no);
            // The same turn, of the same session, and its files' own lines are blocked from here on.
            expect([host.inTurn(record.id), captured.length, prompts.length, changed]).toEqual([true, 1, 1, ['block']]);
        } finally { host.stopAll(); await host.settled(); }
        // The first start on Windows brings up the PowerShell that writes Genie's files: five seconds on a busy machine.
    }, 30_000);
});

describe('the built-in tools Genie knows', () => {
    it('each is in one list only, and one in neither is named', () => {
        expect(CLAUDE_COMMAND_TOOLS.filter((t) => CLAUDE_OTHER_TOOLS.includes(t))).toEqual([]);
        // What Claude Code 2.1.357 offered an agent Genie started, on Linux and on Windows.
        const offered = ['Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'ListAgents', 'Read', 'ReportFindings', 'ScheduleWakeup', 'Skill', 'ToolSearch', 'Workflow', 'DeferredToolPlaceholder', 'Write', 'Monitor', 'PowerShell', 'mcp__genie__lists'];
        expect(unknownClaudeTools(offered)).toEqual([]);
        expect(unknownClaudeTools([...offered, 'RunThing', 'RunThing'])).toEqual(['RunThing']);
    });
});
