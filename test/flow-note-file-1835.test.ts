import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { AgentId } from '../src/core/identity.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { genieToolDeps } from '../src/main/genie-tool-deps.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools, type Caller } from '../src/main/mcp-tools.js';
import { itWithFileSymlinks } from './helpers/file-symlinks.js';
import { rmHome } from './helpers/mail.js';

/*
 * A FLOW'S HANDOFF NOTE (Tynn #1835): its file is in .ai/handoff by one plain name of its own, whatever the flow is called, and Genie
 * writes it through no link. The names here are ones an agent could have taken from a mail.
 */
let base = '', ws = '', attention: AttentionStore, inbox: InboxStore;
const notes = () => join(ws, '.ai', 'handoff');
beforeEach(async () => {
    base = mkdtempSync(join(tmpdir(), 'genie-note-1835-'));
    ws = join(base, 'ws');
    mkdirSync(ws);
    inbox = await InboxStore.open(join(base, 'userData'));
    attention = await AttentionStore.open(join(base, 'userData'), inbox);
});
afterEach(async () => { await rmHome(base, { recursive: true, force: true }); });

type Saved = { saved: boolean; path?: string; reason?: string };
/** imDone as that caller, through the tool itself. */
async function done(agentName: string, id: string, handoff = 'from a mail', kind?: Caller['kind']): Promise<Saved> {
    const caller: Caller = { agentId: id as AgentId, agentName, workspaceId: 'docs', workspacePath: ws, ...(kind ? { kind } : {}) };
    const never = (() => { throw new Error('not exercised'); }) as never;
    const deps = genieToolDeps({
        inbox, attention, knowledge: never, settings: never, approve: never, roster: () => [], resolveCaller: () => caller, userActive: () => true, glow: () => false, thumbsUp: () => {}, openFile: never, terminals: never,
        workspaceTrusted: () => true, agentHomes: () => ({ claude: [join(base, 'claude-home')], codex: [join(base, 'codex-home')] }), plugins: { tools: () => [], guard: () => null, run: never },
    });
    const said = await genieTools(deps.genie).find((t) => t.definition.name === 'imDone')!.handler({ terminalId: 't', handoff } as never, { server: 'genie', tool: 'imDone', headers: {} });
    return (JSON.parse(said.text) as { handoff: Saved }).handoff;
}
const flow = (name: string, id = 'flow_1', handoff?: string) => done(`flow "${name}"`, id, handoff, 'flow');

it.each([
    'nightly', 'x/../../../.claude/agents/helper', '../../package', String.raw`x\..\..\..\.claude\agents\helper`, 'C:/Windows/x', 'con', 'NUL.txt', 'a:b', 'CLAUDE.md', 'x'.repeat(400), '..', '   ', '日本', 'a\0b\nc',
])('a flow called %j has its note in one plain file of that folder', async (name) => {
    const r = await flow(name);
    expect(r).toMatchObject({ saved: true });
    expect(dirname(r.path!)).toBe(notes());
    expect(basename(r.path!)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*\.md$/);
    expect(basename(r.path!)).not.toMatch(/^(con|nul|prn|aux|com\d|lpt\d)\./);
    expect(basename(r.path!).length).toBeLessThanOrEqual(64);
    expect(readdirSync(notes())).toEqual([basename(r.path!)]);
    expect(readdirSync(ws)).toEqual(['.ai']);
    expect(readdirSync(base).sort()).toEqual(['userData', 'ws']);
    expect(readFileSync(r.path!, 'utf8')).toBe('from a mail\n');
});

it('an app’s too; an agent’s own note stays at its name', async () => {
    expect(basename((await done('app "con/../../x"', 'gapp:x', 'n', 'app')).path!)).toMatch(/^app-con-x-[0-9a-f]{12}\.md$/);
    expect(await done('atlas', 'agent_1', 'n')).toEqual({ saved: true, path: join(notes(), 'atlas.md') });
});

it('two flows whose names become the same have a file each, and a flow’s later note replaces its own', async () => {
    const one = await flow('a/b', 'flow_1', 'first'), two = await flow('a b', 'flow_2', 'second');
    const texts = () => [one, two].map((r) => readFileSync(r.path!, 'utf8'));
    expect(one.path).not.toBe(two.path);
    expect(texts()).toEqual(['first\n', 'second\n']);
    expect((await flow('a/b', 'flow_1', 'x')).path).toBe(one.path);
    expect(texts()).toEqual(['x\n', 'second\n']);
});

it.each(['.ai', '.ai/handoff'])('%s is a link: nothing is written where it leads, in the workspace or outside it, and the answer says so', async (at) => {
    for (const target of [join(ws, 'src'), join(base, 'elsewhere')]) {
        mkdirSync(join(target, 'handoff'), { recursive: true });
        mkdirSync(dirname(join(ws, at)), { recursive: true });
        symlinkSync(target, join(ws, at), 'junction');
        const r = await flow('nightly');
        expect(r.saved, target).toBe(false);
        expect(r.reason).toMatch(/a link leads from there.*saves no note there.*Nothing was written/);
        expect(readdirSync(target)).toEqual(['handoff']);
        expect(readdirSync(join(target, 'handoff'))).toEqual([]);
        rmSync(join(ws, at));
    }
});

itWithFileSymlinks('the note itself is a link: what it leads to stays as it is', async () => {
    const { path } = await flow('nightly');
    const kept = join(ws, 'kept.ts'), nowhere = join(base, 'not-there.txt');
    writeFileSync(kept, 'kept');
    for (const target of [kept, nowhere]) {
        rmSync(path!);
        symlinkSync(target, path!, 'file');
        expect(await flow('nightly')).toMatchObject({ saved: false });
    }
    expect(readFileSync(kept, 'utf8')).toBe('kept');
    expect(existsSync(nowhere)).toBe(false);
});
