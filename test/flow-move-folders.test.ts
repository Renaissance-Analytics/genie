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

describe('when the flow is saved, and when it runs', () => {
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
