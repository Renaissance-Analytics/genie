import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as builtin from '../src/core/builtin-flow-nodes.js';
import { saveProblems } from '../src/core/flow-canvas.js';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { validateFlowForm } from '../src/core/forms.js';
import { fileMover } from '../src/main/flow-file-move.js';
import { importFlowDocument } from '../src/main/flow-kinds.js';
import { createFlowRunner } from '../src/main/flow-runner.js';

/**
 * WHERE "MOVE A FILE" MAY PUT A FILE (Tynn #832). A folder of the workspace, after links, and never Git's own folder: not a
 * repo's, a submodule's or a worktree's, whatever it is called on disk. A folder written out in the flow is checked when the
 * flow is saved and again when it runs; the folder on disk is checked at the move. In a flow a file or another workstation's
 * mail starts, the folder is written out: it holds no `{{…}}` value (the rule program steps have, declared with the steps).
 */

const WS = 'ws_docs';
let dir = '';
let ws = '';
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'pipe' });
const link = (target: string, at: string) => symlink(target, at, 'junction');
const move = (to: string, from = 'in/a.txt') => fileMover({ workspacePath: () => ws, expectArrival: () => {} })(WS, from, to);
/** Refused, in words, with the file where it was and nothing made. */
async function refused(to: string, words = /Git/): Promise<void> {
    const before = readdirSync(ws).sort();
    await expect(move(to), to).rejects.toThrow(words);
    expect(existsSync(join(ws, 'in', 'a.txt')), to).toBe(true);
    expect(readdirSync(ws).sort()).toEqual(before);
}

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'flow-move-folders-'));
    ws = join(dir, 'ws');
    await mkdir(join(ws, 'in'), { recursive: true });
    await writeFile(join(ws, 'in', 'a.txt'), 'x');
});
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

describe('at the move, on real folders', () => {
    it('the workspace’s own repo and one inside it: no folder of .git, there or not yet', async () => {
        git(ws, 'init', '-q');
        await mkdir(join(ws, 'repos', 'app'), { recursive: true });
        git(join(ws, 'repos', 'app'), 'init', '-q');
        for (const to of ['.git', '.git/hooks', '.git/new/deep', 'repos/app/.git', 'repos/app/.git/hooks', './in/../.git/hooks']) await refused(to);
        expect(existsSync(join(ws, '.git', 'new'))).toBe(false);
    });

    it('any way of writing the name: letter case, trailing dots and spaces, the short name, a stream', async () => {
        git(ws, 'init', '-q');
        for (const to of ['.GIT/hooks', '.Git', '.git./hooks', '.git /hooks', '.git. . /hooks', 'GIT~1/hooks', 'git~2', '.git::$INDEX_ALLOCATION/hooks', '.git\\hooks']) {
            if (to.includes('\\') && process.platform !== 'win32') continue;
            await refused(to);
        }
    });

    it('a submodule’s git folder, and a worktree’s', async () => {
        const lib = join(dir, 'lib');
        await mkdir(lib);
        git(lib, 'init', '-q');
        git(lib, 'commit', '-q', '--allow-empty', '-m', 'one');
        git(ws, 'init', '-q');
        git(ws, 'submodule', '--quiet', 'add', lib, 'repos/lib');
        git(ws, 'commit', '-q', '-m', 'one');
        git(ws, 'worktree', 'add', '-q', 'wt/two');
        expect(existsSync(join(ws, '.git', 'modules', 'repos', 'lib', 'HEAD')) && existsSync(join(ws, '.git', 'worktrees', 'two', 'HEAD'))).toBe(true);
        for (const to of ['.git/modules/repos/lib/hooks', '.git/worktrees/two', 'repos/lib/.git', 'wt/two/.git']) await refused(to);
    });

    it('a git folder by another name: a separate one, its worktree’s, a bare repo', async () => {
        await mkdir(join(ws, 'app'));
        await mkdir(join(ws, 'store'));
        git(join(ws, 'app'), 'init', '-q', '--separate-git-dir', join(ws, 'store', 'app-data'));
        git(join(ws, 'app'), 'commit', '-q', '--allow-empty', '-m', 'one');
        git(join(ws, 'app'), 'worktree', 'add', '-q', join(ws, 'app-two'));
        git(ws, 'init', '-q', '--bare', 'bare-repo');
        for (const to of ['store/app-data', 'store/app-data/hooks', 'store/app-data/worktrees/app-two', 'bare-repo/hooks']) await refused(to);
    });

    it('a folder that is a link leading into a git folder, or out of the workspace', async () => {
        git(ws, 'init', '-q');
        await mkdir(join(dir, 'elsewhere'));
        await link(join(ws, '.git'), join(ws, 'plain'));
        await link(join(ws, '.git', 'hooks'), join(ws, 'in', 'nested'));
        await link(join(dir, 'elsewhere'), join(ws, 'out'));
        await mkdir(join(ws, 'later', '.git'), { recursive: true }); // no repo in it yet: Git's by its name alone
        await link(join(ws, 'later', '.git'), join(ws, 'soon'));
        for (const to of ['plain', 'plain/hooks', 'in/nested', 'in/nested/new', 'soon']) await refused(to);
        for (const to of ['out', 'out/new']) await refused(to, /outside/);
        expect(readdirSync(join(dir, 'elsewhere'))).toEqual([]);
    });

    it('a file called .git goes nowhere: it would point Git at another folder', async () => {
        await writeFile(join(ws, 'in', '.git'), 'gitdir: x');
        await expect(move('docs', 'in/.git')).rejects.toThrow(/Git/);
        expect(existsSync(join(ws, 'docs'))).toBe(false);
    });

    it('ordinary folders still work: new ones, .untracked, ones named like it, the workspace itself, a link inside it', async () => {
        git(ws, 'init', '-q');
        await mkdir(join(ws, 'archive'));
        await link(join(ws, 'archive'), join(ws, 'shelf'));
        let at = 'in/a.txt';
        for (const [to, lands] of [['.untracked', '.untracked/a.txt'], ['docs/2026/new', 'docs/2026/new/a.txt'], ['.github/files', '.github/files/a.txt'], ['git', 'git/a.txt'], ['my.git.notes', 'my.git.notes/a.txt'], ['.', 'a.txt'], ['shelf', 'archive/a.txt']] as const) {
            await move(to, at);
            expect(existsSync(join(ws, lands)), to).toBe(true);
            at = lands;
        }
    });

    it('a workspace that is itself a worktree or a submodule takes ordinary moves', async () => {
        const main = join(dir, 'main');
        await mkdir(main);
        git(main, 'init', '-q');
        git(main, 'commit', '-q', '--allow-empty', '-m', 'one');
        git(main, 'worktree', 'add', '-q', join(dir, 'linked'));
        ws = join(dir, 'linked');
        await mkdir(join(ws, 'in'));
        await writeFile(join(ws, 'in', 'a.txt'), 'x');
        await move('.untracked');
        expect(existsSync(join(ws, '.untracked', 'a.txt'))).toBe(true);
    });
});

const node = (id: string, kind: string, config: Record<string, unknown> = {}, x = 0) => ({ id, kind, position: { x, y: 0 }, config });
const TRIGGERS = {
    file: node('t', 'genie/file_added', { workspace: WS }),
    mail: node('t', 'genie/outside_mail', { workspace: WS }),
    schedule: node('t', 'schedule_trigger', { cron: '0 3 * * *' }),
    manual: node('t', 'manual_trigger'),
} as const;
const doc = (trigger: keyof typeof TRIGGERS, to: string, from = '{{in.path}}') => ({
    $schema: FLOW_SCHEMA_URL, version: 1,
    graph: { nodes: [TRIGGERS[trigger], node('m', 'genie/file_move', { workspace: WS, from, to }, 240)], edges: [{ id: 'e', source: 't', target: 'm' }] },
});
const refusal = (d: unknown): string => { const r = importFlowDocument(d); return r.ok ? '' : r.problems.join('; '); };
const onForm = (document: unknown) => validateFlowForm({ workspaceId: WS, name: 'n', document, armed: false }).map((p) => p.field);
async function ran(document: unknown): Promise<{ outcome: string; moves: string[] }> {
    const moves: string[] = [];
    const run = createFlowRunner({ asleep: () => false, ports: () => ({ runCommand: async () => ({ exitCode: 0, output: '' }), promptAgent: async () => '', addKnowledge: async () => ({ id: 'k' }), moveFile: async (_w, from, to) => { moves.push(`${from} > ${to}`); return { from, to }; } }) });
    const file = { workspaceId: WS, path: '/w/in/a.txt', relPath: 'in/a.txt', name: 'a.txt', extension: 'txt', sizeBytes: 1 };
    return { outcome: (await run({ id: 'f', workspaceId: WS, name: 'n', armed: true, document } as never, { nodeId: 't', file })).outcome, moves };
}

/**
 * WHERE AN AGENT'S OWN SETTINGS ARE (Tynn #1145): no file is moved there, nor under the name of one, for the same list that
 * a write by an agent is looked up in (main/command-files.ts).
 */
const OWN = /by itself/;
const OWN_FOLDERS = ['.claude', '.claude/agents', '.claude/new/deep', 'repos/app/.claude/agents', './in/../.claude', '.claude-plugin', '.codex', 'repos/app/.codex'];
const OWN_SPELLED = ['.CLAUDE/agents', '.Claude', '.claude./agents', '.claude /agents', 'CLAUDE~1/agents', '.claude::$INDEX_ALLOCATION/agents', '.Codex'];

describe('an agent’s own settings, on real folders', () => {
    it('their folders, there or not yet, in the workspace and in a repo of it', async () => {
        for (const to of OWN_FOLDERS) await refused(to, OWN);
        await mkdir(join(ws, '.claude', 'agents'), { recursive: true });
        for (const to of ['.claude', '.claude/agents', '.claude/agents/more']) await refused(to, OWN);
        expect(readdirSync(join(ws, '.claude', 'agents'))).toEqual([]);
    });

    it('any way of writing the name', async () => {
        for (const to of OWN_SPELLED) await refused(to, OWN);
    });

    it('a folder that is a link leading there, and the folder one of theirs is a link to', async () => {
        await mkdir(join(ws, '.claude', 'agents'), { recursive: true });
        await mkdir(join(ws, 'store', 'plugins'), { recursive: true });
        await link(join(ws, '.claude'), join(ws, 'plain'));
        await link(join(ws, '.claude', 'agents'), join(ws, 'in', 'nested'));
        await mkdir(join(ws, 'store', 'skills'));
        await link(join(ws, 'store', 'plugins'), join(ws, '.claude', 'plugins'));
        await link(join(ws, 'store', 'skills'), join(ws, '.claude', 'skills'));
        for (const to of ['plain', 'plain/agents', 'plain/new', 'in/nested', 'in/nested/new', 'store/plugins', 'store/plugins/one', 'store/skills/one']) await refused(to, OWN);
        expect(readdirSync(join(ws, 'store', 'plugins'))).toEqual([]);
        await move('store');
        expect(existsSync(join(ws, 'store', 'a.txt'))).toBe(true);
    });

    it('a file whose own name makes it one, in the workspace’s root or below', async () => {
        for (const name of ['.mcp.json', '.MCP.json', '.lsp.json', '.claude.json']) {
            await writeFile(join(ws, 'in', name), '{}');
            for (const to of ['.', 'docs']) await expect(move(to, `in/${name}`), `${name} > ${to}`).rejects.toThrow(OWN);
            expect(existsSync(join(ws, 'in', name)), name).toBe(true);
            await rm(join(ws, 'in', name));
        }
        expect(readdirSync(ws)).toEqual(['in']);
    });

    it('a file their settings name; another file into the same folder goes', async () => {
        await mkdir(join(ws, '.claude'));
        await writeFile(join(ws, '.claude', 'settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node tools/check.js' }] }] } }));
        await writeFile(join(ws, 'in', 'check.js'), '1');
        await expect(move('tools', 'in/check.js')).rejects.toThrow(OWN);
        expect(existsSync(join(ws, 'tools'))).toBe(false);
        await move('tools');
        expect(readdirSync(join(ws, 'tools'))).toEqual(['a.txt']);
    });

    it('folders and files named like them still work', async () => {
        let at = 'in/a.txt';
        for (const to of ['claude', '.claude-notes', 'docs/claude/agents', 'codex', 'agents', 'plugins']) {
            await move(to, at);
            at = `${to}/a.txt`;
            expect(existsSync(join(ws, at)), to).toBe(true);
        }
        await writeFile(join(ws, 'in', 'mcp.json'), '{}');
        await move('docs', 'in/mcp.json');
        expect(existsSync(join(ws, 'docs', 'mcp.json'))).toBe(true);
    });
});

describe('when the flow is saved, and when it runs', () => {
    it.each(['file', 'mail', 'schedule', 'manual'] as const)('a folder of an agent’s own settings is refused on its step (%s)', async (trigger) => {
        for (const to of [...OWN_FOLDERS, ...OWN_SPELLED, '.claude/{{in.name}}']) {
            const document = doc(trigger, to, 'in/a.txt');
            expect(refusal(document), to).toMatch(/node m: .*by itself/);
            expect(saveProblems(document, { workspaces: [WS], agentProblem: () => null }).filter((p) => OWN.test(p.message)).map((p) => p.nodeId), to).toEqual(['m']);
            expect(onForm(document), to).toContain('moveTo');
        }
        if (trigger === 'file') expect(await ran(doc('file', '.claude/agents'))).toEqual({ outcome: 'failed', moves: [] });
    });

    it('a file written out by a name of theirs is refused on its step, whatever the folder', () => {
        for (const from of ['in/.mcp.json', '.MCP.json', 'in/.lsp.json']) expect(refusal(doc('schedule', 'docs', from)), from).toMatch(/node m: .*by itself/);
        for (const from of ['in/mcp.json', 'in/a.txt']) expect(refusal(doc('schedule', 'docs', from)), from).toBe('');
        for (const to of ['claude', '.claude-notes', 'docs/agents']) expect(refusal(doc('file', to)), to).toBe('');
    });

    it.each(['file', 'mail', 'schedule', 'manual'] as const)('a git folder written out is refused on its step (%s)', async (trigger) => {
        for (const to of ['.git/hooks', 'repos/app/.GIT', '.git./hooks', '.git/{{in.name}}']) {
            const document = doc(trigger, to, 'in/a.txt');
            expect(refusal(document), to).toMatch(/node m: .*Git/);
            expect(saveProblems(document, { workspaces: [WS], agentProblem: () => null }).filter((p) => /Git/.test(p.message)).map((p) => p.nodeId), to).toEqual(['m']);
            expect(onForm(document), to).toContain('moveTo');
        }
        if (trigger === 'file') expect(await ran(doc('file', '.git/hooks'))).toEqual({ outcome: 'failed', moves: [] });
    });

    it.each(['file', 'mail'] as const)('a flow the %s trigger starts: the folder holds no value; the file may', async (trigger) => {
        for (const to of ['{{in.name}}', 'sorted/{{in.extension}}']) {
            expect(refusal(doc(trigger, to)), to).toMatch(/node m: .*cannot put a value into the folder/);
            expect(onForm(doc(trigger, to)), to).toEqual(['moveTo']);
        }
        expect(refusal(doc(trigger, '.untracked'))).toBe('');
        expect(onForm(doc(trigger, '.untracked'))).toEqual([]);
        if (trigger === 'file') {
            expect(await ran(doc('file', 'sorted/{{in.extension}}'))).toEqual({ outcome: 'failed', moves: [] });
            expect(await ran(doc('file', '.untracked'))).toEqual({ outcome: 'ran', moves: ['/w/in/a.txt > .untracked'] });
        }
    });

    it('a flow on a schedule or run by hand may name the folder with a value, as before; the move checks where it leads', () => {
        for (const trigger of ['schedule', 'manual'] as const) expect(refusal(doc(trigger, 'days/{{in.firedAt}}', 'in/a.txt')), trigger).toBe('');
    });

    it('which settings are fixed is declared with the steps', () => {
        const fixed = (builtin as { fixedSettings?: (kind: string) => 'all' | readonly string[] }).fixedSettings!;
        expect(fixed('genie/file_move')).toEqual(['to']);
        expect(fixed('genie/terminal_run')).toBe('all');
        expect(fixed('@genie/somethingNew')).toBe('all');
        expect(fixed('genie/agent_prompt')).toEqual([]);
    });
});
