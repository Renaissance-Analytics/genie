import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissionDecisionFor } from '../src/core/agent-ops.js';
import { approvalFrom } from '../src/core/approval.js';
import { CLAUDE_COMMAND_TOOLS, CLAUDE_OTHER_TOOLS, unknownClaudeTools } from '../src/core/claude-tools.js';
import { agentRecord, mintAgentId, type AgentPermissions } from '../src/core/identity.js';
import { answerFor, type DriverEvents, type PermissionRequestLike } from '../src/core/session.js';

/**
 * TYNN #1192, THE TOOL SETTING AND SKILLS. A skill can hold commands Claude Code runs as it reads the skill. The setting
 * covers them like any shell command; a skill that is only words is used at once, as before.
 */
const captured = vi.hoisted(() => [] as Array<{ options: Record<string, unknown>; events: DriverEvents }>);
vi.mock('@particle-academy/prism-acp', async (original) => ({
    ...await original<typeof import('@particle-academy/prism-acp')>(),
    ClaudeDriver: class { constructor(options: Record<string, unknown>, events: DriverEvents) { captured.push({ options, events }); } },
}));
import { SKILL_STEP_WORDS, skillSteps, type SkillPlaces } from '../src/main/skill-steps.js';
import { writeGenieInstructions } from '../src/main/genie-instructions.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { realDriverFor } from '../src/main/session-host.js';

const roots: string[] = [];
afterAll(() => { for (const d of roots) rmSync(d, { recursive: true, force: true }); });
let root = '', ws = '', configDir = '';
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
});
const none = { steps: [], unsure: null };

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
        expect(await skillSteps('built-in', '', places())).toEqual({ steps: [], unsure: SKILL_STEP_WORDS.unread });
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

type Extras = NonNullable<Parameters<typeof realDriverFor>[3]>;
/** A Claude agent as Genie starts it, its questions answered from its setting at that moment. */
function agent(setting: () => AgentPermissions | undefined, where: { untrusted?: Extras['untrusted'] } = {}) {
    captured.length = 0;
    const asked: PermissionRequestLike[] = [];
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
    const account = { id: 'a', configDir } as unknown as NonNullable<Extras['account']>;
    realDriverFor(record, ws, null, { account, ...(where.untrusted ? { untrusted: where.untrusted } : {}) })!({
        cwd: ws,
        events: {
            onRequestPermission: async (request) => {
                const decided = permissionDecisionFor(setting(), { untrusted: where.untrusted !== undefined });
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
    return { asked, call, use: (name: string, args?: string) => call('Skill', { skill: name, ...(args === undefined ? {} : { args }) }) };
}
const yes = { outcome: 'selected', optionId: 'allow_once' }, no = { outcome: 'selected', optionId: 'reject_once' };

describe('the agent’s tool setting and its skills', () => {
    it('every tool that can run a command is asked about, from the first launch on', () => {
        agent(() => 'all');
        expect(captured[0]!.options.permissionPrompts).toEqual({ tools: ['Bash', 'PowerShell', 'Monitor', 'Skill'] });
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

    it('a skill with a command follows the setting of that moment, and the question shows the command', async () => {
        skill(project(), 'status', 'Now: !`git status`');
        await new Promise((r) => setTimeout(r, 50));
        let setting: AgentPermissions = 'all';
        const a = agent(() => setting);
        expect(await a.use('status')).toEqual(yes);
        setting = 'edits';
        expect(await a.use('status')).toEqual(no);
        expect(a.asked).toEqual([]);
        setting = 'ask';
        expect(await a.use('status', 'now')).toEqual({ outcome: 'cancelled' });
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: 'Skill status: git status', command: 'git status', toolCallId: 'c1' });
        expect(a.asked[0]!.toolCall['rawInput']).toEqual({ skill: 'status', args: 'now', command: 'git status' });
    });

    it('a skill Genie cannot read follows the setting too, and the question says why', async () => {
        const a = agent(() => 'ask');
        await a.use('built-in');
        expect(approvalFrom(a.asked[0]!)).toMatchObject({ question: `Skill built-in: ${SKILL_STEP_WORDS.unread}`, command: null });
        skill(project(), 'fresh', 'Words');
        utimesSync(join(project(), 'skills', 'fresh', 'SKILL.md'), later() / 1000, later() / 1000);
        await a.use('fresh');
        expect(approvalFrom(a.asked[1]!)?.question).toBe(`Skill fresh: ${SKILL_STEP_WORDS.changed}`);
        expect(await agent(() => 'edits').use('built-in')).toEqual(no);
    });

    it('a shell call and a skill call with no name go on as they are', async () => {
        const a = agent(() => 'ask');
        await a.call('Bash: Skill', { command: 'Skill' });
        await a.call('Skill', {});
        expect(a.asked.map((r) => r.toolCall)).toEqual([{ toolCallId: 'c1', title: 'Bash: Skill', rawInput: { command: 'Skill' } }, { toolCallId: 'c1', title: 'Skill', rawInput: {} }]);
    });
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
