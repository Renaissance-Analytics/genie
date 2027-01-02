import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { validateFlowForm } from '../src/core/forms.js';
import { GENIE_SKILLS } from '../src/main/agent-skills.js';
import { fileMover } from '../src/main/flow-file-move.js';
import { importFlowDocument } from '../src/main/flow-kinds.js';
import { LinkedPlaces } from '../src/main/linked-places.js';
import { flowTools } from '../src/main/mcp-tools-flows.js';
import { PlacedFiles } from '../src/main/placed-file.js';

/**
 * THE PLACE "MOVE A FILE" PUTS A FILE IN, AS IT IS ON THE DISK (Tynn #1145), beyond the names of test/flow-move-folders.test.ts:
 * one file and no folder; where Codex, a repo of the workspace or an account's own folder points; and a name that is taken while
 * the move is looked at. Each refusal says what to do instead.
 */
const disk = vi.hoisted(() => ({ rename: null as null | ((from: string, to: string) => void) }));
vi.mock('node:fs', async (real) => {
    const fs = await real<typeof import('node:fs')>();
    return { ...fs, renameSync: (from: string, to: string) => { if (disk.rename) disk.rename(from, to); else fs.renameSync(from, to); } };
});

const WIN = process.platform === 'win32', CLOSED = WIN || process.getuid?.() === 0;
let dir = '', ws = '';
const at = (...parts: string[]) => join(ws, ...parts.flatMap((p) => p.split('/')));
function put(path: string, text = 'x'): string { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; }
const link = (target: string, path: string) => { mkdirSync(dirname(path), { recursive: true }); symlinkSync(target, path, 'junction'); };
const git = (cwd: string, ...args: string[]) => { mkdirSync(cwd, { recursive: true }); execFileSync('git', args, { cwd, stdio: 'pipe' }); };
const repo = (path: string) => git(at(path), 'init', '-q');
/** The accounts, in place of this computer's. */
let claude: string[] = [], codex: string[] = [];
const move = (from: string, to: string) => fileMover({ workspacePath: () => ws, expectArrival: () => {}, agentHomes: () => ({ claude, codex }) })('ws_docs', from, to);
/** Refused, in words that say what to do, with the file where it was and no folder made. */
async function refused(from: string, to: string, words: RegExp = /by itself/): Promise<void> {
    const there = existsSync(at(to)), said = await move(from, to).then(() => 'moved', (e: Error) => e.message);
    expect(said, `${from} > ${to}`).toMatch(words);
    expect(said, `${from} > ${to}`).toMatch(/[Cc]hoose |Try again|Put the file there yourself/);
    expect(said).toMatch(/Nothing was moved$/);
    expect(existsSync(at(from)), from).toBe(true);
    expect(existsSync(at(to)), to).toBe(there);
}
async function moved(from: string, to: string, name = from.split('/').at(-1)!): Promise<void> {
    put(at(from));
    await move(from, to);
    expect(existsSync(at(to, name)), `${from} > ${to}`).toBe(true);
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'flow-move-places-'));
    ws = join(dir, 'ws');
    claude = [join(dir, 'claude-home')]; codex = [join(dir, 'codex-home')];
    put(at('in/a.txt'));
});
afterEach(() => { disk.rename = null; vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

const doc = (to: string, from: string) => ({
    $schema: FLOW_SCHEMA_URL, version: 1,
    graph: { nodes: [{ id: 't', kind: 'schedule_trigger', position: { x: 0, y: 0 }, config: { cron: '0 3 * * *' } }, { id: 'm', kind: 'genie/file_move', position: { x: 240, y: 0 }, config: { workspace: 'ws_docs', from, to } }], edges: [{ id: 'e', source: 't', target: 'm' }] },
});
const saved = (to: string, from: string) => { const r = importFlowDocument(doc(to, from)); return r.ok ? '' : r.problems.join('; '); };
const onForm = (to: string, from: string) => validateFlowForm({ workspaceId: 'ws_docs', name: 'n', document: doc(to, from), armed: false }).map((p) => p.field);

describe('one file, and no folder', () => {
    it('a folder stays where it is, whatever it is called', async () => {
        put(at('in/.claude/settings.json'), '{}');
        put(at('in/.codex/config.toml'));
        put(at('in/tools/check.js'));
        for (const from of ['in/.claude', 'in/.codex']) for (const to of ['.', 'repos/app']) await refused(from, to);
        await refused('in/tools', '.', /a folder; this step moves one file/);
        await refused('in/tools', 'repos/app', /a folder/);
    });

    it.skipIf(WIN)('a link stays too, to a file or to nothing', async () => {
        put(at('in/real.txt'));
        symlinkSync(at('in/real.txt'), at('in/to-file')); symlinkSync(at('in/gone'), at('in/to-nothing'));
        await expect(move('in/to-file', 'docs')).rejects.toThrow(/a link; this step moves one file/);
        await expect(move('in/to-nothing', 'docs')).rejects.toThrow(/a link/);
        expect(existsSync(at('docs'))).toBe(false);
    });

    it('a file reached through a link that leads out of the workspace stays; through one that stays inside, it goes', async () => {
        put(join(dir, 'elsewhere', 'theirs.txt'), 'theirs'); put(at('kept/b.txt'));
        link(join(dir, 'elsewhere'), at('in/out')); link(at('kept'), at('in/shelf'));
        await refused('in/out/theirs.txt', 'docs', /^in\/out\/theirs\.txt is outside your workspace/);
        expect(readFileSync(join(dir, 'elsewhere', 'theirs.txt'), 'utf8')).toBe('theirs');
        await move('in/shelf/b.txt', 'docs');
        expect([existsSync(at('docs/b.txt')), existsSync(at('kept/b.txt'))]).toEqual([true, false]);
    });

    it('a name refused as a folder is refused as the file too, at save and on the setting it is in', () => {
        for (const from of ['in/.claude', 'in/.CODEX/', 'in/.claude-plugin/.', 'in/.claude/x/..', 'in/.mcp.json']) {
            expect(saved('docs', from), from).toMatch(/node m: .*by itself.*Choose another file/);
            expect(onForm('docs', from), from).toEqual(['moveFrom']);
        }
        for (const from of ['in/.git', 'in/.GIT/']) {
            expect(saved('docs', from), from).toMatch(/node m: .*Git.*Choose another file/);
            expect(onForm('docs', from), from).toEqual(['moveFrom']);
        }
        // A wrong folder is said on the folder; a file out of one of them may go.
        expect(onForm('.claude', 'in/a.txt')).toEqual(['moveTo']);
        expect(onForm('docs', 'in/.claude/notes.md')).toEqual([]);
    });
});

describe('the other places something is started or configured from', () => {
    const PLACES = [['in/a.txt', '.agents/skills'], ['in/a.txt', '.agents/skills/one'], ['in/a.txt', '.AGENTS/Skills/one'], ['in/a.txt', 'repos/app/.agents/skills'], ['in/operator.md', '.agents/_genie'], ['in/mcp.json', '.cursor'], ['in/mcp.json', 'repos/app/.cursor']] as const;
    it('Codex’s skills, what Genie tells each agent, and Cursor’s servers: at the move, at save and on the form', async () => {
        for (const [from, to] of PLACES) {
            put(at(from));
            await refused(from, to);
            expect(saved(to, from), to).toMatch(/node m: .*by itself.*Choose another folder/);
            expect(onForm(to, from), to).toEqual(['moveTo']);
        }
        for (const to of ['.agents', '.agents/atlas', '.cursor', 'skills', '_genie']) { expect(saved(to, 'in/a.txt'), to).toBe(''); await moved('in/a.txt', to); }
        await moved('in/mcp.json', 'docs');
    });

    it('through a link, either way', async () => {
        for (const kept of ['codex', 'skills', 'cursor']) mkdirSync(at('store', kept), { recursive: true });
        link(at('store/codex'), at('.codex')); link(at('store/skills'), at('.agents/skills')); link(at('store/cursor'), at('.cursor'));
        link(at('.codex'), at('plain'));
        put(at('in/config.toml')); put(at('in/mcp.json'));
        for (const [from, to] of [['in/config.toml', 'store/codex'], ['in/config.toml', 'plain'], ['in/a.txt', 'store/skills/one'], ['in/mcp.json', 'store/cursor']] as const) await refused(from, to);
        await moved('in/b.txt', 'store/cursor');
        await moved('in/config.toml', 'store');
    });

    it('a file Codex’s settings name, from the folder it is started in too; another file goes there', async () => {
        put(at('.codex/config.toml'), '[mcp_servers.one]\ncommand = "node"\nargs = ["tools/server.js"]\n[mcp_servers.two]\ncommand = "./run.sh"\ncwd = "kit"\n');
        put(at('.codex/hooks.json'), JSON.stringify({ hooks: { stop: [{ command: 'node "tools/stop.js"' }] } }));
        for (const name of ['server.js', 'stop.js', 'run.sh']) put(at('in', name));
        await refused('in/server.js', 'tools'); await refused('in/stop.js', 'tools'); await refused('in/run.sh', 'kit');
        await moved('in/other.js', 'tools');
    });
});

describe('where a repo of the workspace points', () => {
    beforeEach(() => { put(at('project.json'), JSON.stringify({ repos: [{ name: 'app', slug: 'app', path: 'repos/app' }] })); repo('repos/app'); });

    it('the hooks folder its git names, there or not', async () => {
        git(at('repos/app'), 'config', 'core.hooksPath', '../../tools/hooks');
        put(at('in/pre-commit'));
        await refused('in/pre-commit', 'tools/hooks', /Git/);
        mkdirSync(at('tools/hooks'), { recursive: true });
        await refused('in/pre-commit', 'tools/hooks', /Git/);
        await moved('in/b.txt', 'tools');
    });

    it('the hooks folder the workspace’s own git names', async () => {
        git(ws, 'init', '-q'); git(ws, 'config', 'core.hooksPath', '.husky');
        put(at('in/pre-commit'));
        await refused('in/pre-commit', '.husky', /Git/);
    });

    it('a folder its agents’ settings are a link to', async () => {
        mkdirSync(at('shared/claude'), { recursive: true });
        link(at('shared/claude'), at('repos/app/.claude'));
        put(at('in/settings.json'), '{}');
        await refused('in/settings.json', 'shared/claude');
    });

    it('a script its settings name, in the repo, and in a folder no list names', async () => {
        const settings = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node tools/check.js' }] }] } });
        put(at('repos/app/.claude/settings.json'), settings); put(at('work/deep/.claude/settings.json'), settings);
        put(at('in/check.js'));
        await refused('in/check.js', 'repos/app/tools'); await refused('in/check.js', 'work/deep/tools');
        await moved('in/check.js', 'tools');
    });

    it('a script Codex’s settings name there, in the repo, and not in the same folder elsewhere', async () => {
        put(at('repos/app/.codex/config.toml'), 'notify = ["node", "tools/notify.js"]\n');
        put(at('in/notify.js'));
        await refused('in/notify.js', 'repos/app/tools');
        await moved('in/notify.js', 'tools');
        // Started in a folder outside the repo.
        put(at('repos/app/.codex/config.toml'), '[mcp_servers.kit]\ncommand = "./go.sh"\ncwd = "../../kit"\n');
        put(at('in/go.sh'));
        await refused('in/go.sh', 'kit');
        await moved('in/go.sh', 'tools');
    });

    it('a script the workspace’s own settings or an account’s name: in every folder below', async () => {
        const hook = (script: string) => JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `node ${script}` }] }] } });
        put(at('.claude/settings.json'), hook('tools/ours.js')); put(at('.codex/config.toml'), 'notify = ["node", "tools/told.js"]\n');
        put(join(claude[0]!, 'settings.json'), hook('tools/mine.js')); put(join(codex[0]!, 'config.toml'), 'notify = ["node", "tools/rung.js"]\n');
        for (const name of ['ours.js', 'told.js', 'mine.js', 'rung.js']) { put(at('in', name)); for (const to of ['tools', 'repos/app/tools', 'work/deep/tools']) await refused(`in/${name}`, to); }
        await moved('in/b.txt', 'repos/app/tools');
    });

    it('a project.json that cannot be read stops no move', async () => {
        put(at('project.json'), '{ not json');
        await moved('in/b.txt', 'docs');
    });
});

describe('every account of this Genie', () => {
    it('a script one’s own settings name, and a folder one of its plugins is in', async () => {
        claude = [join(dir, 'one'), join(dir, 'two')]; codex = [join(dir, 'x1'), join(dir, 'x2')];
        put(join(dir, 'two', 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `node ${at('tools/line.js').replaceAll('\\', '/')}` } }));
        put(join(dir, 'two', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'kit@team': [{ installPath: at('kit') }] } }));
        put(join(dir, 'x2', 'config.toml'), `notify = ["node", '${at('tools/notify.js')}']\n`);
        for (const name of ['line.js', 'notify.js']) put(at('in', name));
        await refused('in/line.js', 'tools'); await refused('in/a.txt', 'kit'); await refused('in/a.txt', 'kit/deep'); await refused('in/notify.js', 'tools');
        claude = [join(dir, 'one')]; codex = [join(dir, 'x1')];
        for (const name of ['line.js', 'notify.js']) await moved(`in/${name}`, 'tools');
        await moved('in/b.txt', 'kit');
    });

    it('a Codex folder above the workspace: what Codex reads in it, and not its records or a worktree in it', async () => {
        codex = [join(dir, '.codex')];
        put(join(dir, '.codex', 'config.toml'), 'notify = ["node", "tools/rung.js"]\n');
        mkdirSync(at('docs'), { recursive: true }); mkdirSync(at('kit'), { recursive: true });
        link(at('docs'), join(dir, '.codex', 'sessions', '2026', 'kept')); link(at('kit'), join(dir, '.codex', 'skills', 'kit'));
        put(at('in/rung.js'));
        await refused('in/rung.js', 'tools'); await refused('in/a.txt', 'kit');
        await moved('in/b.txt', 'docs');
        ws = join(dir, '.codex', 'worktrees', 'one');
        put(at('in/rung.js'));
        await refused('in/rung.js', 'tools'); await refused('in/rung.js', '.codex');
        await moved('in/b.txt', 'docs');
    });

    it('a list of plugins that is no list stops no move', async () => {
        put(join(claude[0]!, 'plugins', 'installed_plugins.json'), '{ half');
        await moved('in/b.txt', 'docs');
    });

    it('Genie’s own folder, in a workspace', async () => {
        vi.stubEnv('GENIE_HOME', at('data'));
        put(at('in/settings.json'), '{}');
        await refused('in/settings.json', 'data/runtime', /Genie keeps this file for itself/);
        await moved('in/b.txt', 'docs');
    });
});

describe('what Genie could not look at', () => {
    it.skipIf(CLOSED)('a closed folder elsewhere stops no move; a move into it is refused', async () => {
        const closed = [join(claude[0]!, 'agents'), join(claude[0]!, 'plugins', 'kit'), at('.claude/agents'), at('.codex')];
        for (const folder of closed) { mkdirSync(folder, { recursive: true }); chmodSync(folder, 0o000); }
        try {
            await moved('in/b.txt', 'docs');
            for (const to of ['.claude/agents', '.codex']) await expect(move('in/a.txt', to), to).rejects.toThrow(/by itself/);
        } finally { for (const folder of closed) chmodSync(folder, 0o700); }
    });

    it('links past the most it follows: refused, with what to do', async () => {
        vi.spyOn(LinkedPlaces.prototype, 'of').mockResolvedValue({ places: [], all: false });
        await refused('in/a.txt', 'docs', /could not follow every link.*Put the file there yourself/);
    });
});

describe('nothing is overwritten, and nothing changes unseen', () => {
    /** Does something after the n-th look at the place, before the move. */
    function afterLook(n: number, what: () => void): void {
        const look = PlacedFiles.prototype.refusal;
        let looks = 0;
        vi.spyOn(PlacedFiles.prototype, 'refusal').mockImplementation(async function (this: PlacedFiles, dest: string) { const said = await look.call(this, dest); if (++looks === n) what(); return said; });
    }

    it('a name taken while the place is looked at: the next free one', async () => {
        afterLook(2, () => { put(at('docs/a.txt'), 'theirs'); });
        expect(await move('in/a.txt', 'docs')).toEqual({ from: at('in/a.txt'), to: at('docs/a (2).txt') });
        expect(readFileSync(at('docs/a.txt'), 'utf8')).toBe('theirs');
    });

    it('a place that becomes one of those once its folder is made is refused', async () => {
        afterLook(1, () => { put(at('.claude/settings.json'), JSON.stringify({ statusLine: 'node docs/a.txt' })); });
        await expect(move('in/a.txt', 'docs')).rejects.toThrow(/by itself/);
        expect(readdirSync(at('docs'))).toEqual([]);
    });

    it('a file that became a folder is not moved', async () => {
        afterLook(2, () => { rmSync(at('in/a.txt')); mkdirSync(at('in/a.txt')); });
        await expect(move('in/a.txt', 'docs')).rejects.toThrow(/a folder/);
        expect(readdirSync(at('docs'))).toEqual([]);
    });

    it.skipIf(WIN)('a link that leads nowhere is a name that is taken, and is not followed', async () => {
        mkdirSync(at('docs')); symlinkSync(join(dir, 'outside.txt'), at('docs/a.txt'));
        expect(await move('in/a.txt', 'docs')).toEqual({ from: at('in/a.txt'), to: at('docs/a (2).txt') });
        expect(existsSync(join(dir, 'outside.txt'))).toBe(false);
    });

    it('on another volume: copied under a free name, and a name taken meanwhile is left as it is', async () => {
        const other = () => { throw Object.assign(new Error('another volume'), { code: 'EXDEV' }); };
        disk.rename = other;
        expect((await move('in/a.txt', 'docs')).to).toBe(at('docs/a.txt'));
        expect([existsSync(at('in/a.txt')), readFileSync(at('docs/a.txt'), 'utf8')]).toEqual([false, 'x']);
        put(at('in/b.txt'), 'ours');
        disk.rename = (_from, to) => { if (to.endsWith('b.txt')) put(to, 'theirs'); other(); };
        expect((await move('in/b.txt', 'docs')).to).toBe(at('docs/b (2).txt'));
        expect([readFileSync(at('docs/b.txt'), 'utf8'), readFileSync(at('docs/b (2).txt'), 'utf8'), existsSync(at('in/b.txt'))]).toEqual(['theirs', 'ours', false]);
    });
});

it('what agents read says the same rule: in the flows skill and in the flows tool', () => {
    const [tool] = flowTools({ resolveCaller: () => null, flows: {} } as never);
    for (const text of [GENIE_SKILLS.map((s) => JSON.stringify(s)).join('\n'), JSON.stringify(tool!.definition)]) {
        expect(text).toMatch(/one file, not a folder or a link/);
        expect(text).toMatch(/started or configured from \(Git.s own folder, an agent.s settings, skills or plugins, or a file those name\)/);
    }
});
