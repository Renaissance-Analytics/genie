import { execFileSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { validateFlowForm } from '../src/core/forms.js';
import { agentRecord, mintAgentId, type AgentPermissions, type AgentRecord } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { structuralProblems } from '../src/core/flow-canvas.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { importFlowDocument } from '../src/main/flow-kinds.js';
import { createFlowRunner } from '../src/main/flow-runner.js';
import { ensureFlowToolKinds } from '../src/main/flow-tools.js';
import { genieToolDeps } from '../src/main/genie-tool-deps.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { AGENTINBOX_TOOL, genieTools, type Caller } from '../src/main/mcp-tools.js';
import { PlacedFiles } from '../src/main/placed-file.js';
import { itWithFileSymlinks } from './helpers/file-symlinks.js';
import { rmHome } from './helpers/mail.js';

/**
 * WHERE A RECEIVED FILE IS SAVED (Tynn #1835): the places "Move a file" keeps free (Tynn #1145, test/flow-move-places.test.ts) are kept
 * free here too, for a flow and for an agent whose setting asks about such writes. An agent that is asked nothing saves as before.
 */
let base = '', ws = '', store: InboxStore, attId = '';
const a = mintAgentId(), b = mintAgentId();
const at = (...parts: string[]) => join(ws, ...parts.flatMap((p) => p.split('/')));
const put = (path: string, text = 'x'): string => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const link = (target: string, path: string) => { mkdirSync(dirname(path), { recursive: true }); symlinkSync(target, path, 'junction'); };
/** The accounts, in place of this computer's. */
const homes = () => ({ claude: [join(base, 'claude-home')], codex: [join(base, 'codex-home')] });
const save = (to: string, more: { overwrite?: boolean; unasked?: boolean } = {}) => store.saveAttachment(b, attId, to, { workspaceRoot: ws, homes: homes(), ...more });
/** Refused in words that say what to do, and nothing was written. */
async function refused(to: string, words: RegExp = /by itself/, more: { overwrite?: boolean } = {}): Promise<void> {
    const before = existsSync(at(to)) ? readFileSync(at(to), 'utf8') : null, folder = existsSync(dirname(at(to)));
    const said = await save(to, more).then(() => 'saved', (e: Error) => e.message);
    expect(said, to).toMatch(words);
    expect(said, to).toMatch(/Choose another|Try again|Put the file there yourself/);
    expect(said, to).toMatch(/Nothing was written$/);
    expect(existsSync(at(to)) ? readFileSync(at(to), 'utf8') : null, to).toBe(before);
    expect(existsSync(dirname(at(to))), to).toBe(folder);
}
const inside = (path: string) => readFileSync(at(path), 'utf8');

beforeEach(async () => {
    base = mkdtempSync(join(tmpdir(), 'genie-saved-1835-'));
    ws = join(base, 'ws');
    put(at('notes.md'), 'inside');
    store = await InboxStore.open(join(base, 'userData'));
    attId = (await store.send({ from: a, to: b, text: 'x', attachments: ['notes.md'], workspaceRoot: ws })).attachments[0]!.id;
});
afterEach(async () => { vi.restoreAllMocks(); await rmHome(base, { recursive: true, force: true }); });

describe('where it may go', () => {
    it('an ordinary save works as before: into a new folder, by either form of the path, and over a file only when asked to', async () => {
        expect(await save('in/deep/a.md')).toBe(at('in/deep/a.md'));
        expect(await save(at('b.md'))).toBe(at('b.md'));
        expect([inside('in/deep/a.md'), inside('b.md')]).toEqual(['inside', 'inside']);
        put(at('old.md'), 'a much longer text than the new one');
        await expect(save('old.md')).rejects.toThrow('old.md exists; pass overwrite to replace it');
        expect(inside('old.md')).toBe('a much longer text than the new one');
        await save('old.md', { overwrite: true });
        expect(inside('old.md')).toBe('inside');
        // Beside them, and by a name that only looks like one.
        for (const to of ['.agents/atlas/notes.md', '.claude-notes/a.md', 'docs/mcp.json']) { await save(to); expect(inside(to), to).toBe('inside'); }
    });

    it('not where something is started or configured from, whatever folder of the workspace it is in', async () => {
        const places = ['.mcp.json', 'apps/web/.mcp.json', '.claude/settings.json', '.claude/agents/one.md', 'repos/app/.claude/settings.local.json', '.codex/config.toml', '.agents/skills/one/SKILL.md', '.cursor/mcp.json', '.CLAUDE/Settings.json', 'docs/../.claude/settings.json'];
        for (const to of places) await refused(to);
        for (const to of ['.git/hooks/pre-commit', 'repos/app/.git/config']) await refused(to, /Git/);
        put(at('.mcp.json'), '{}');
        await refused('.mcp.json', /by itself/, { overwrite: true });
    });

    it('nor where those settings point: a script one names, the hooks folder git names, a folder one of them is a link to', async () => {
        put(at('.claude/settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node tools/check.js' }] }] } }));
        put(join(base, 'codex-home', 'config.toml'), 'notify = ["node", "tools/told.js"]\n');
        execFileSync('git', ['init', '-q'], { cwd: ws }); execFileSync('git', ['config', 'core.hooksPath', 'kept/hooks'], { cwd: ws });
        mkdirSync(at('shared'), { recursive: true }); link(at('shared'), at('.codex'));
        await refused('tools/check.js'); await refused('tools/told.js'); await refused('kept/hooks/pre-commit', /Git/); await refused('shared/config.toml');
        await save('tools/other.js');
        expect(inside('tools/other.js')).toBe('inside');
    });

    it.skipIf(process.platform === 'win32')('what is there and is no file is refused before it is opened: a pipe nobody reads would hold everything up', async () => {
        mkdirSync(at('in'));
        execFileSync('mkfifo', [at('in/pipe'), at('in/other')]);
        symlinkSync(at('in/other'), at('in/led.md'));
        for (const to of ['in/pipe', 'in/led.md']) await expect(save(to, { overwrite: true }), to).rejects.toThrow(/is no file.*Choose another name.*Nothing was written$/);
    });
    it('nor is a folder by that name replaced', async () => {
        mkdirSync(at('in/a.md'), { recursive: true });
        await expect(save('in/a.md', { overwrite: true })).rejects.toThrow(/is no file.*Choose another name.*Nothing was written$/);
    });
    it('a text in those settings that is for reading names no file', async () => {
        put(join(base, 'codex-home', 'config.toml'), 'developer_instructions = "See README.md and src/index.ts"\nnotify = ["node", "tools/told.js"]\n[agents.reviewer]\ndescription = "Reads docs/plan.md"\nconfig_file = "roles/reviewer.toml"\n');
        for (const to of ['README.md', 'src/index.ts', 'docs/plan.md']) expect(await save(to), to).toBe(at(to));
        for (const to of ['tools/told.js', 'roles/reviewer.toml']) await refused(to);
    });

    it('nor through a link that leads to one', async () => {
        mkdirSync(at('.claude'), { recursive: true }); link(at('.claude'), at('docs'));
        await refused('docs/settings.json');
        await refused('docs/agents/one.md');
    });

    itWithFileSymlinks('nor through a file that is a link to one; one that leads to an ordinary file is written through, as before', async () => {
        put(at('.claude/settings.json'), '{}'); put(at('kept/real.md'), 'old');
        symlinkSync(at('.claude/settings.json'), at('a.md'), 'file'); symlinkSync(at('kept/real.md'), at('b.md'), 'file');
        await refused('a.md', /by itself/, { overwrite: true });
        // What the settings beside the file it leads to name, in a repo nothing else leads to.
        put(at('work/app/.claude/settings.json'), JSON.stringify({ statusLine: { type: 'command', command: 'node tools/line.js' } })); put(at('work/app/tools/line.js'), 'line');
        symlinkSync(at('work/app/tools/line.js'), at('c.js'), 'file');
        await refused('c.js', /by itself/, { overwrite: true });
        expect(inside('.claude/settings.json')).toBe('{}');
        expect(await save('b.md', { overwrite: true })).toBe(at('b.md'));
        expect(inside('kept/real.md')).toBe('inside');
    });

    it('one who is asked nothing, and the person, save as before', async () => {
        await save('.claude/settings.json', { unasked: true });
        expect(inside('.claude/settings.json')).toBe('inside');
        const own = (await store.send({ from: b, to: HUMAN, text: 'x', attachments: ['notes.md'], workspaceRoot: ws })).attachments[0]!.id;
        await store.saveAttachment(HUMAN, own, at('.mcp.json'));
        expect(inside('.mcp.json')).toBe('inside');
    });
});

describe('what changes while it is looked at', () => {
    /** Does something after the n-th look at the place. */
    function afterLook(n: number, what: () => void): void {
        const look = PlacedFiles.prototype.refusal;
        let looks = 0;
        vi.spyOn(PlacedFiles.prototype, 'refusal').mockImplementation(async function (this: PlacedFiles, dest) { const said = await look.call(this, dest); if (++looks === n) what(); return said; });
    }

    it('a file that arrives is not replaced', async () => {
        for (const n of [1, 2]) {
            const to = `new${n}.md`;
            afterLook(n, () => put(at(to), 'theirs'));
            await expect(save(to)).rejects.toThrow(`${to} exists; pass overwrite to replace it`);
            expect(inside(to)).toBe('theirs');
            vi.restoreAllMocks();
        }
    });

    it('a folder that becomes one of those places is refused, before the last look and after it', async () => {
        mkdirSync(at('.claude'), { recursive: true });
        for (const n of [1, 2]) {
            mkdirSync(at(`docs${n}`), { recursive: true });
            afterLook(n, () => { renameSync(at(`docs${n}`), at(`was${n}`)); link(at('.claude'), at(`docs${n}`)); });
            await refused(`docs${n}/settings.json`, n === 1 ? /by itself/ : /changed while Genie looked at it|by itself/);
            expect(existsSync(at('.claude/settings.json'))).toBe(false);
            vi.restoreAllMocks();
        }
    });

    /** Does something in the last moment: after every look, right before the file is opened. */
    async function asItOpens(path: string, what: () => void, then: () => Promise<void>): Promise<void> {
        const open = fs.openSync;
        let opened = 0;
        fs.openSync = ((to: string, ...rest: [number]) => { if (to === path && ++opened === 1) what(); return open(to, ...rest); }) as typeof fs.openSync;
        syncBuiltinESMExports();
        try { await then(); } finally { fs.openSync = open; syncBuiltinESMExports(); }
        expect(opened, 'the file was opened by its real name').toBe(1);
    }
    const CHANGED = /changed while Genie looked at it\. Try again\. Nothing was written$/;

    it('in the last moment too: a folder that becomes a link, with a file by that name there, or none', async () => {
        put(at('kept/old.md'), 'kept');
        for (const [name, overwrite] of [['old.md', true], ['new.md', false]] as const) {
            const folder = at(`last-${name}`), real = join(fs.realpathSync.native(ws), `last-${name}`, name);
            mkdirSync(folder); if (overwrite) writeFileSync(join(folder, name), 'old');
            await asItOpens(real, () => { renameSync(folder, at(`was-${name}`)); link(at('kept'), folder); }, async () => {
                await expect(save(`last-${name}/${name}`, { overwrite })).rejects.toThrow(CHANGED);
            });
            expect(fs.readdirSync(at('kept'))).toEqual(['old.md']);
            expect(inside('kept/old.md')).toBe('kept');
        }
    });

    itWithFileSymlinks('in the last moment too: a file that becomes a link', async () => {
        put(at('kept/real.md'), 'kept'); put(at('old.md'), 'old');
        await asItOpens(join(fs.realpathSync.native(ws), 'old.md'), () => { rmSync(at('old.md')); symlinkSync(at('kept/real.md'), at('old.md'), 'file'); }, async () => {
            await expect(save('old.md', { overwrite: true })).rejects.toThrow(CHANGED);
        });
        expect(inside('kept/real.md')).toBe('kept');
    });

    it('in the last moment too: a file to be replaced that is gone is not made anew', async () => {
        put(at('old.md'), 'old');
        await asItOpens(join(fs.realpathSync.native(ws), 'old.md'), () => { rmSync(at('old.md')); }, async () => {
            await expect(save('old.md', { overwrite: true })).rejects.toThrow(/ENOENT/);
        });
        expect(existsSync(at('old.md'))).toBe(false);
    });

    itWithFileSymlinks('a file that becomes a link is not written through', async () => {
        put(at('kept/real.md'), 'kept'); put(at('old.md'), 'old');
        afterLook(2, () => { rmSync(at('old.md')); symlinkSync(at('kept/real.md'), at('old.md'), 'file'); });
        await expect(save('old.md', { overwrite: true })).rejects.toThrow(/changed while Genie looked at it\. Try again\. Nothing was written$/);
        expect(inside('kept/real.md')).toBe('kept');
    });
});

describe('who the rule is for', () => {
    const record = (permissions?: AgentPermissions, more: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: b, workspaceId: 'docs', provider: 'claude', name: 'kai' }), ...(permissions ? { permissions } : {}), ...more });
    async function through(agent: AgentRecord, kind?: Caller['kind'], trusted = true, path = '.claude/settings.json'): Promise<string> {
        const caller: Caller = { agentId: b, agentName: 'kai', workspaceId: 'docs', workspacePath: ws, ...(kind ? { kind } : {}) };
        const never = (() => { throw new Error('not exercised'); }) as never;
        const deps = genieToolDeps({
            inbox: store, attention: await AttentionStore.open(join(base, 'userData'), store), knowledge: never, settings: never, approve: never,
            roster: () => [agent], resolveCaller: () => caller, userActive: () => true, glow: () => false, thumbsUp: () => {}, openFile: never, terminals: never,
            workspaceTrusted: () => trusted, agentHomes: homes, plugins: { tools: () => [], guard: () => null, run: never },
        });
        const tool = genieTools(deps.genie).find((t) => t.definition.name === 'agentinbox')!;
        const said = await tool.handler({ terminalId: 't', action: 'saveAttachment', attachmentId: attId, path, overwrite: true } as never, { server: 'genie', tool: 'agentinbox', headers: {} });
        return said.isError ? String((JSON.parse(said.text) as { error: string }).error) : 'saved';
    }

    it('an agent whose setting asks or refuses, and any in a workspace that is not trusted', async () => {
        for (const agent of [record('edits'), record('ask'), record('edits', { autoApprove: true })]) expect(await through(agent), agent.permissions).toMatch(/by itself.*Nothing was written$/);
        expect(await through(record('all'), undefined, false)).toMatch(/by itself/);
        expect(existsSync(at('.claude'))).toBe(false);
        // Every account this Genie has is looked at.
        put(join(base, 'codex-home', 'config.toml'), 'notify = ["node", "tools/told.js"]\n');
        expect(await through(record('edits'), undefined, true, 'tools/told.js')).toMatch(/by itself/);
        expect(await through(record('edits'), undefined, true, 'tools/other.js')).toBe('saved');
    });

    it('not one on "all tools", nor one that is Autonomous and on "ask"', async () => {
        for (const agent of [record('all'), record(), record('ask', { autoApprove: true })]) expect(await through(agent), agent.permissions).toBe('saved');
    });

    it('a flow and an app, which are no agent of that setting', async () => {
        for (const kind of ['flow', 'app'] as const) expect(await through(record('all'), kind), kind).toMatch(/by itself.*Nothing was written$/);
    });
});

describe('a flow with such a step, when it is saved', () => {
    const doc = (config: Record<string, unknown>) => ({
        $schema: FLOW_SCHEMA_URL, version: 1,
        graph: { nodes: [{ id: 't', kind: 'manual_trigger', position: { x: 0, y: 0 }, config: {} }, { id: 's', kind: '@genie/agentinbox', position: { x: 240, y: 0 }, config: { attachmentId: '{{in.id}}', ...config } }], edges: [{ id: 'e', source: 't', target: 's' }] },
    });
    const saved = (config: Record<string, unknown>) => { ensureFlowToolKinds(); const r = importFlowDocument(doc(config)); return r.ok ? '' : r.problems.join('; '); };

    it('says it on the step where the path is written out, also behind a value', () => {
        for (const path of ['.mcp.json', '.claude/agents/one.md', '{{in.folder}}/.codex/config.toml']) expect(saved({ action: 'saveAttachment', path }), path).toMatch(/node s: .*by itself.*Choose another folder/);
        expect(saved({ action: 'saveAttachment', path: 'repos/app/.git/config' })).toMatch(/node s: .*Git.*Choose another folder/);
        expect(validateFlowForm({ workspaceId: 'docs', name: 'n', document: doc({ action: 'saveAttachment', path: '.mcp.json' }), armed: false })).toHaveLength(1);
    });

    const started = (trigger: string, config: Record<string, unknown>) => { const d = doc({ action: 'saveAttachment', ...config }); return { ...d, graph: { ...d.graph, nodes: [{ id: 't', kind: trigger, position: { x: 0, y: 0 }, config: { workspace: 'docs' } }, d.graph.nodes[1]!] } }; };
    const outside = ['genie/file_added', 'genie/outside_mail'] as const;
    const problems = (trigger: string, config: Record<string, unknown>): string => { ensureFlowToolKinds(); return structuralProblems(started(trigger, config)).map((p) => `${p.nodeId}: ${p.message}`).join('; '); };

    it.each(outside)('started by %s: the folder is written out, and a name from outside replaces nothing', (trigger) => {
        for (const path of ['{{in.folder}}/a.md', 'in/{{in.day}}/a.md', 'in/{{in.a}}{{in.b}}/{{in.name}}', '{{in.drive}}:/a.md', 'in{{in.more}}/a.md', String.raw`in\{{in.day}}\a.md`]) expect(problems(trigger, { path }), path).toMatch(/s: .*cannot put a value into the folder .*Write the folder out/);
        for (const overwrite of [true, '{{in.again}}']) for (const path of ['{{in.text}}', 'in/{{in.name}}']) expect(problems(trigger, { path, overwrite }), path).toMatch(/s: .*cannot replace a file .*name is a value/);
        // What it does is a value, so it could be this.
        expect(problems(trigger, { action: '{{in.what}}', path: '{{in.text}}', overwrite: true })).toMatch(/s: .*cannot put a value into what/);
        for (const config of [{ path: 'in/{{in.name}}' }, { path: '{{in.name}}', overwrite: false }, { path: 'in/a.md', overwrite: true }, { action: 'send', to: 'atlas', text: '{{in.text}}' }]) expect(problems(trigger, config), JSON.stringify(config)).toBe('');
        expect(validateFlowForm({ workspaceId: 'docs', name: 'n', document: started(trigger, { path: '{{in.folder}}/a.md' }), armed: false }).map((p) => p.message).join()).toMatch(/Write the folder out/);
    });

    it('run by hand or on a schedule it may be a value, as before', () => {
        for (const trigger of ['manual_trigger', 'schedule_trigger']) expect(problems(trigger, { path: '{{in.folder}}/a.md', overwrite: true }), trigger).not.toMatch(/value/);
    });

    /** What the tool was called with, or what the run ended with. */
    async function ran(name: string, path = 'in/{{in.name}}', trigger: 'file' | 'hand' = 'file', action = 'saveAttachment'): Promise<string> {
        ensureFlowToolKinds();
        const called: unknown[] = [], file = { path: '/w/in/x', name, folder: 'in', extension: 'md' };
        const document = trigger === 'file' ? started('genie/file_added', { attachmentId: 'a', path, action }) : started('manual_trigger', { attachmentId: 'a', path });
        const run = createFlowRunner({ asleep: () => false, ports: () => ({ promptAgent: async () => '', runCommand: async () => ({ exitCode: 0, output: '' }), addKnowledge: async () => ({ id: 'k' }), callTool: async (_tool: string, args: Record<string, unknown>) => { called.push(args['path']); return { ok: true as const, result: {} }; } }) } as never);
        const r = await run({ id: 'f', workspaceId: 'docs', name: 'n', document, armed: true } as never, (trigger === 'file' ? { file } : null) as never);
        return called.length > 0 ? String(called[0]) : `${r.outcome}: ${(r as { reason?: string }).reason}`;
    }
    it('when it runs, a name from outside is a name: one with a folder in it is refused before the tool is called', async () => {
        expect(await ran('a.md')).toBe('in/a.md');
        for (const name of ['../package.json', 'src/index.ts', String.raw`src\index.ts`, '..', '.', '']) expect(await ran(name), name).toMatch(/^failed: .*is no file name.*Nothing was written/);
        expect(await ran('a.md', 'in/day-{{in.name}}')).toBe('in/day-a.md');
    });

    it('a step that does something else and still holds such a path runs: nothing is saved by it', async () => {
        expect(await ran('src/index.ts', 'in/{{in.name}}', 'file', 'send')).toBe('in/src/index.ts');
        expect(await ran('src/index.ts')).toMatch(/is no file name/);
    });

    it('an ordinary path, a value, and another action are no problem', () => {
        for (const path of ['in/a.md', '{{in.path}}']) expect(saved({ action: 'saveAttachment', path }), path).toBe('');
        expect(saved({ action: 'send', to: 'atlas', text: 'x', path: '.mcp.json' })).toBe('');
    });
});

it('what agents read says the rule: in the tool and in its skill', () => {
    const path = (AGENTINBOX_TOOL.inputSchema as { properties: { path: { description: string } } }).properties.path.description;
    for (const text of [path, GENIE_SKILLS.find((s) => s.name === 'genie-agentinbox')!.body]) expect(text.replace(/\s+/g, ' ')).toMatch(/started or configured from/);
});
