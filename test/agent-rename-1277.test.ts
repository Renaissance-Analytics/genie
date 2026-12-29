import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId, AgentRecord } from '../src/core/identity.js';
import type { SyncAnswer } from '../src/core/agent-sync-state.js';
import { SCHEMA_REVISION } from '../src/core/workspace-model.js';
import { Registry } from '../src/main/registry.js';
import { runtimeDir } from '../src/main/paths.js';
import { Store } from '../src/main/store.js';

/*
 * RENAMING AN AGENT ON THE COMPUTER WHERE THE PERSON DOES IT (Tynn #1277): the real registry and a real folder. Its folder, its
 * handoff, its entry in project.json and its record change together, or nothing does; a Genie that ended halfway goes on.
 */
/** One for each next read of project.json, done before whoever read it has it: somebody saves it meanwhile. */
const meanwhile = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const over = { readFile: async (path: never, ...rest: never[]) => {
        const got = await real.readFile(path, ...rest);
        if (String(path).endsWith('project.json')) await meanwhile.shift()?.();
        return got;
    } };
    return { ...real, ...over, default: { ...real, ...over } };
});
const { agentRenaming } = await import('../src/main/agent-rename.js').catch(() => ({}) as any);
let dir: string, ws: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-rename-1277-')); ws = join(dir, 'ws'); });
afterEach(async () => { meanwhile.length = 0; await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const at = (...parts: string[]) => join(ws, ...parts);
const manifest = async () => JSON.parse(await readFile(at('project.json'), 'utf8'));
type Named = AgentRecord & { readonly formerNames?: readonly string[]; readonly renaming?: string };

async function computer() {
    for (const name of ['atlas', 'bolt']) { await mkdir(at('.agents', name, 'notes'), { recursive: true }); await writeFile(at('.agents', name, 'AGENT.md'), `${name} keeps the maps.\n`); await writeFile(at('.agents', name, 'notes', 'one.md'), 'Not committed.\n'); }
    await mkdir(at('.ai', 'handoff'), { recursive: true });
    await writeFile(at('.ai', 'handoff', 'atlas.md'), 'Half way.\n');
    await writeFile(at('project.json'), JSON.stringify({ name: 'ws', agents: { atlas: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: 'Bolts.' } }, workspace: { defaultAgent: 'atlas' } }, null, 2));
    const store = new Store(join(dir, 'home'));
    const registry = new Registry(store);
    await registry.load({ name: 'fixture', healthy: true });
    await registry.addWorkspace({ id: 'ws', path: ws });
    for (const name of ['atlas', 'bolt']) await registry.register({ workspaceId: 'ws', name, provider: 'claude', instructions: `.agents/${name}/AGENT.md` });
    const say = { busy: false, open: [] as { path: string; by: string }[], takeOver: false, leaving: null as string | null, sacred: null as string | null, failAt: null as string | null, at: {} as { [step: string]: () => unknown }, gate: null as Promise<void> | null };
    const tynn = { answer: null as SyncAnswer | null, later: false, asked: [] as string[], files: [] as (string | null)[], meanwhile: () => {} };
    const restarted: string[] = [], vault: string[] = [], log: string[] = [];
    const breaks = (step: string) => { say.at[step]?.(); if (say.failAt === step) throw Object.assign(new Error('in use'), { code: 'EBUSY' }); };
    const find = (name: string): Named => registry.agentsOf('ws').find((a) => a.name === name) as Named;
    const renaming = agentRenaming({
        registry: () => registry,
        busy: () => say.busy, takenOver: () => say.takeOver, inUse: () => say.open,
        isLeaving: (_ws: string, name: string) => say.leaving === name, sacredName: async () => say.sacred,
        answers: async () => { await say.gate; },
        tynn: { rename: async (_a: AgentRecord, to: string, file: string | null, apply: () => Promise<SyncAnswer>) => { tynn.asked.push(to); tynn.files.push(file); if (tynn.answer) return tynn.answer; tynn.meanwhile(); const done = await apply(); return done.ok && tynn.later ? { ok: true, later: true } : done; } },
        vaultName: async (id: string, name: string) => { vault.push(`${id === find(name)?.id}:${name}`); },
        applyOnStart: (id: string) => { restarted.push(registry.find(id as AgentId)!.name); },
        log: (line: string) => { log.push(line); }, step: breaks,
    });
    return { registry, renaming, say, tynn, restarted, vault, log, find, id: find('atlas').id, rename: (to: string, name = 'atlas') => renaming.rename(find(name).id, to) };
}
/** Nothing of it changed. */
async function untouched(c: Awaited<ReturnType<typeof computer>>) {
    expect(c.find('atlas')).toMatchObject({ id: c.id, instructions: '.agents/atlas/AGENT.md' });
    expect(c.find('atlas').renaming).toBeUndefined();
    expect([existsSync(at('.agents', 'atlas', 'notes', 'one.md')), existsSync(at('.ai', 'handoff', 'atlas.md')), existsSync(at('.agents', 'nova'))]).toEqual([true, true, false]);
    expect(Object.keys((await manifest()).agents)).toEqual(['atlas', 'bolt']);
}

describe('a rename', () => {
    it('moves its folder with what is not committed, its handoff and its entry; it is the same agent, and it restarts when free', async () => {
        const c = await computer();
        expect(await c.rename('Nova')).toEqual({ ok: true, name: 'nova' });
        expect(c.find('nova')).toMatchObject({ id: c.id, instructions: '.agents/nova/AGENT.md', formerNames: ['atlas'] });
        expect(c.find('nova').renaming).toBeUndefined();
        expect(await readFile(at('.agents', 'nova', 'notes', 'one.md'), 'utf8')).toBe('Not committed.\n');
        expect(await readFile(at('.ai', 'handoff', 'nova.md'), 'utf8')).toBe('Half way.\n');
        expect([existsSync(at('.agents', 'atlas')), existsSync(at('.ai', 'handoff', 'atlas.md'))]).toEqual([false, false]);
        expect(await manifest()).toMatchObject({ agents: { nova: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: 'Bolts.' } }, workspace: { defaultAgent: 'nova' } });
        expect([c.tynn.asked, c.restarted, c.vault]).toEqual([['nova'], ['nova'], ['true:nova']]);
        expect(c.tynn.files, 'Tynn is asked with where its file will be').toEqual(['.agents/nova/AGENT.md']);
    });
    it('is kept over a restart of Genie', async () => {
        const c = await computer(); await c.rename('nova');
        const again = new Registry(new Store(join(dir, 'home'))); await again.load({ name: 'fixture', healthy: true });
        expect(again.find(c.id)).toMatchObject({ name: 'nova', formerNames: ['atlas'] });
    });
    it('not in Tynn yet: it says so', async () => { const c = await computer(); c.tynn.later = true; expect(await c.rename('nova')).toEqual({ ok: true, name: 'nova', later: true }); });
    it('a new agent of the old name ends what the old name reached', async () => {
        const c = await computer(); await c.rename('nova');
        await c.registry.register({ workspaceId: 'ws', name: 'atlas', provider: 'claude', instructions: '.agents/atlas/AGENT.md' });
        expect(c.find('nova').formerNames ?? []).toEqual([]);
    });
    it('a note left under the new name is not lost: it is in .trash', async () => {
        const c = await computer(); await writeFile(at('.ai', 'handoff', 'nova.md'), 'An old one.\n');
        expect(await c.rename('nova')).toMatchObject({ ok: true });
        expect(await readFile(at('.ai', 'handoff', 'nova.md'), 'utf8')).toBe('Half way.\n');
        const [entry] = (await readdir(at('.trash'))).filter((name) => name.startsWith('genie-'));
        expect(JSON.parse(await readFile(at('.trash', entry!, 'genie-trash.json'), 'utf8')).origin.rel).toBe('.ai/handoff/nova.md');
    });
    it('an agent with no project.json and no folder of its own is renamed all the same', async () => {
        const c = await computer(); await rm(at('project.json')); await rm(at('.agents', 'atlas'), { recursive: true });
        expect(await c.rename('nova')).toMatchObject({ ok: true });
        expect(existsSync(at('.agents', 'nova'))).toBe(false);
    });
});

describe('refused, and nothing has changed', () => {
    it('it began a turn while Tynn was asked: it keeps its name, and nothing is moved', async () => {
        const c = await computer(); c.tynn.meanwhile = () => { c.say.busy = true; };
        expect(await c.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/in the middle of something/) });
        expect([c.tynn.asked, c.restarted]).toEqual([['nova'], []]);
        await untouched(c);
    });
    it.each<[string, (c: Awaited<ReturnType<typeof computer>>) => unknown, string, RegExp]>([
        ['Tynn says the name is taken', (c) => { c.tynn.answer = { ok: false, reason: 'Tynn already has an agent called nova in this project.' }; }, 'nova', /Tynn already has an agent called nova/],
        ['another agent here has it', () => {}, 'bolt', /already has an agent named bolt/],
        ['a reserved name', () => {}, 'genie', /reserved/],
        ['no name', () => {}, ' - ', /needs a name/],
        ['the name it has', () => {}, 'Atlas', /already called atlas/],
        ['one deleted here that Tynn has not archived yet', (c) => { c.say.leaving = 'nova'; }, 'nova', /nova was deleted/],
        ['a folder of that name is there', () => mkdir(at('.agents', 'nova')), 'nova', /\.agents\/nova is already there/],
        ['project.json has an entry of that name', async () => { const m = await manifest(); m.agents.nova = { purpose: 'x' }; await writeFile(at('project.json'), JSON.stringify(m)); }, 'nova', /already has an entry for nova/],
        ['project.json is damaged', () => writeFile(at('project.json'), '{'), 'nova', /not valid JSON/],
        ['it is in a turn', (c) => { c.say.busy = true; }, 'nova', /in the middle of something/],
        ['a Take Over of it is open', (c) => { c.say.takeOver = true; }, 'nova', /Take Over/],
        ['a terminal is in its folder', (c) => { c.say.open = [{ path: at('.agents', 'atlas', 'notes'), by: 'a terminal (bash)' }]; }, 'nova', /a terminal \(bash\) is open in its folder/],
    ])('%s', async (what, set, to, why) => {
        const c = await computer(); await set(c);
        expect(await c.rename(to)).toMatchObject({ ok: false, reason: expect.stringMatching(why) });
        expect(c.find('atlas')).toMatchObject({ id: c.id, instructions: '.agents/atlas/AGENT.md' });
        expect([existsSync(at('.agents', 'atlas', 'notes', 'one.md')), existsSync(at('.ai', 'handoff', 'atlas.md')), c.restarted]).toEqual([true, true, []]);
        if (!what.startsWith('Tynn')) expect(c.tynn.asked, 'and Tynn was not asked').toEqual([]);
    });
    it('a terminal somewhere else in the workspace is in nobody’s way, nor one in a folder whose name only begins alike', async () => {
        const c = await computer(); c.say.open = [{ path: ws, by: 'a terminal (bash)' }, { path: at('.agents', 'atlas-2'), by: 'a terminal (bash)' }];
        expect(await c.rename('nova')).toMatchObject({ ok: true });
    });
    it.each(['handoff', 'folder', 'config', 'record'])('a file is in use at the %s: all is put back, in a plain sentence', async (step) => {
        const c = await computer(); c.say.failAt = step;
        expect(await c.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas keeps its name.*in use/) });
        await untouched(c);
        c.say.failAt = null;
        expect(await c.rename('nova'), 'and it works the next time').toMatchObject({ ok: true });
    });
});

describe('somebody saves project.json while an agent is renamed (Tynn #1370)', () => {
    /** Written without a read, so it is not in its own way. */
    const saved = (n: number) => async () => { await writeFile(at('project.json'), JSON.stringify({ name: 'ws', mine: n, agents: { atlas: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: `By hand ${n}.` } }, workspace: { defaultAgent: 'atlas' } }, null, 2)); };
    it('both stay: what they saved, and the new name', async () => {
        const c = await computer(); c.say.at.config = () => { meanwhile.push(saved(1), saved(2)); };
        expect(await c.rename('nova')).toEqual({ ok: true, name: 'nova' });
        expect(await manifest(), 'and it says its form, as every write of Genie does').toEqual({ $schema: `https://raw.githubusercontent.com/Civicognita/shared-schemas/v${SCHEMA_REVISION}/schemas/workspace/project.schema.json`, name: 'ws', mine: 2, agents: { nova: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: 'By hand 2.' } }, workspace: { defaultAgent: 'nova' } });
    });
    it('and when the rename is taken back after it, what they saved stays', async () => {
        const c = await computer(); c.say.at.config = () => { meanwhile.push(saved(1), saved(2)); }; c.say.failAt = 'record';
        expect(await c.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas keeps its name/) });
        expect(await manifest()).toEqual({ name: 'ws', mine: 2, agents: { atlas: { purpose: 'Maps.', provider: 'claude' }, bolt: { purpose: 'By hand 2.' } }, workspace: { defaultAgent: 'atlas' } });
        expect([c.find('atlas').renaming, existsSync(at('.agents', 'atlas', 'notes', 'one.md'))]).toEqual([undefined, true]);
    });
    it('saved after the new name was in it, and then the rename is taken back: what they saved is not written over', async () => {
        const c = await computer(), theirs = '{ "name": "ws", "mine": 3 }'; c.say.at.record = () => { writeFileSync(at('project.json'), theirs); }; c.say.failAt = 'record';
        expect(await c.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas keeps its name/) });
        expect(await readFile(at('project.json'), 'utf8')).toBe(theirs);
    });
    it('it never stops changing: it is left as it is, all else is put back, and why is said', async () => {
        const c = await computer(); c.say.at.config = () => { for (let n = 1; n < 30; n += 1) meanwhile.push(saved(n)); };
        expect(await c.rename('nova')).toMatchObject({ ok: false, reason: expect.stringMatching(/^atlas keeps its name.*project[.]json kept changing/) });
        meanwhile.length = 0;
        await untouched(c);
        expect((await manifest()).mine).toBeGreaterThan(0);
    });
});

describe('Genie ended in the middle', () => {
    /** As a Genie that stopped dead after `step` leaves it. */
    const halfway = async (c: Awaited<ReturnType<typeof computer>>, step: number) => {
        await (c.registry as any).setRenaming(c.id, 'nova');
        const { rename } = await import('node:fs/promises');
        if (step > 0) await rename(at('.ai', 'handoff', 'atlas.md'), at('.ai', 'handoff', 'nova.md'));
        if (step > 1) await rename(at('.agents', 'atlas'), at('.agents', 'nova'));
        if (step > 2) { const m = await manifest(); await writeFile(at('project.json'), JSON.stringify({ ...m, agents: { nova: m.agents.atlas, bolt: m.agents.bolt }, workspace: { defaultAgent: 'nova' } })); }
    };
    it('what is about to happen is on the disk before the first file is moved', async () => {
        const c = await computer(), seen: unknown[] = [];
        c.say.at.handoff = () => {
            seen.push(JSON.parse(readFileSync(join(runtimeDir(join(dir, 'home')), 'agents.json'), 'utf8')).find((a: Named) => a.id === c.id)?.renaming, existsSync(at('.agents', 'atlas')));
        };
        expect(await c.rename('nova')).toMatchObject({ ok: true });
        expect(seen).toEqual(['nova', true]);
    });
    it.each([0, 1, 2, 3])('after %i of its steps: the next start finishes it', async (step) => {
        const c = await computer(); await halfway(c, step);
        await c.renaming.finish();
        expect(c.find('nova')).toMatchObject({ id: c.id, instructions: '.agents/nova/AGENT.md', formerNames: ['atlas'] });
        expect(c.find('nova').renaming).toBeUndefined();
        expect([existsSync(at('.agents', 'nova', 'notes', 'one.md')), existsSync(at('.agents', 'atlas')), Object.keys((await manifest()).agents), await readFile(at('.ai', 'handoff', 'nova.md'), 'utf8')]).toEqual([true, false, ['nova', 'bolt'], 'Half way.\n']);
    });
    it('it still cannot: it stays as it is, says so, and the person can press again', async () => {
        const c = await computer(); await halfway(c, 1); c.say.failAt = 'folder';
        await c.renaming.finish();
        expect(c.find('atlas').renaming).toBe('nova');
        expect(await c.rename('vega')).toMatchObject({ ok: false, reason: expect.stringMatching(/nova.*not finished/) });
        c.say.failAt = null;
        expect(await c.rename('nova')).toMatchObject({ ok: true });
        expect(c.tynn.asked, 'Tynn was asked already').toEqual([]);
        expect(c.find('nova').renaming).toBeUndefined();
    });
    /** Its workspace's drive does not answer until `answer`. */
    const silent = async () => {
        const c = await computer(); await halfway(c, 1);
        let answer = () => {}; const gate = new Promise<void>((done) => { answer = done; });
        c.say.gate = gate;
        return { c, answer };
    };
    it('a drive that does not answer holds the host for the time given and no longer; that agent alone waits, and the log says so', async () => {
        const { c, answer } = await silent(), began = Date.now();
        await c.renaming.finish(50);
        expect(Date.now() - began).toBeLessThan(5_000);
        const wait = c.renaming.unfinished(c.id);
        expect(wait?.words).toMatch(/atlas.*nova.*starts by itself when that is done/);
        expect(c.renaming.unfinished(c.find('bolt').id)).toBeNull();
        expect(c.log.join('|')).toMatch(new RegExp(`still not finished.*agent=${c.id}`));
        expect(await c.rename('comet', 'bolt'), 'nobody waits behind it').toMatchObject({ ok: false, reason: expect.stringMatching(/still finishing/) });
        answer(); await wait!.over;
        expect(c.renaming.unfinished(c.id)).toBeNull();
        expect(c.find('nova')).toMatchObject({ id: c.id, formerNames: ['atlas'] });
        expect(await c.rename('comet', 'bolt')).toMatchObject({ ok: true });
    });
    it('it answers late, and it still cannot: nothing waits for it any more, and the page says that it is not finished', async () => {
        const { c, answer } = await silent(); c.say.failAt = 'folder';
        await c.renaming.finish(50);
        const wait = c.renaming.unfinished(c.id); answer(); await wait!.over;
        expect([c.renaming.unfinished(c.id), c.find('atlas').renaming]).toEqual([null, 'nova']);
    });
    it('done in time: nothing waits, and no timer is left', async () => {
        const c = await computer(); await halfway(c, 1);
        const began = Date.now(); await c.renaming.finish(60_000);
        expect(Date.now() - began).toBeLessThan(30_000);
        expect([c.renaming.unfinished(c.id), c.find('nova').id]).toEqual([null, c.id]);
    });
    it('with nothing to finish it does nothing', async () => { const c = await computer(); await c.renaming.finish(); await untouched(c); });
});

describe('a name given on another computer', () => {
    it('a drive that does not answer does not hold a start: its folder is looked for a moment only', async () => {
        const c = await computer(); await c.renaming.take(c.id, 'nova');
        c.say.gate = new Promise(() => {});
        const began = Date.now(); await c.renaming.follow(c.id);
        expect(Date.now() - began).toBeLessThan(10_000);
    });
    it('that look given up, it writes nothing any more when the drive answers after all: a session may have started; the next look finds the new folder', async () => {
        const c = await computer(); await c.renaming.take(c.id, 'nova');
        await mkdir(at('.agents', 'nova')); await writeFile(at('.agents', 'nova', 'AGENT.md'), 'atlas keeps the maps.');
        let answer = () => {}; c.say.gate = new Promise<void>((done) => { answer = done; });
        await c.renaming.follow(c.id);
        answer(); await new Promise((done) => setTimeout(done, 300));
        expect(c.find('nova').instructions).toBe('.agents/atlas/AGENT.md');
        await c.renaming.follow(c.id);
        expect(c.find('nova').instructions).toBe('.agents/nova/AGENT.md');
    });
    it('it has the new name and moves no file; its folder and entry are found under the old name', async () => {
        const c = await computer();
        expect(await c.renaming.take(c.id, 'nova')).toEqual({ ok: true });
        expect(c.find('nova')).toMatchObject({ id: c.id, instructions: '.agents/atlas/AGENT.md', formerNames: ['atlas'] });
        expect([existsSync(at('.agents', 'atlas')), existsSync(at('.agents', 'nova')), Object.keys((await manifest()).agents)]).toEqual([true, false, ['atlas', 'bolt']]);
        expect(c.restarted).toEqual(['nova']);
    });
    it('git brought the new folder first: with the name it goes over to that one at once', async () => {
        const c = await computer(), { rename } = await import('node:fs/promises');
        await rename(at('.agents', 'atlas'), at('.agents', 'nova'));
        expect(await c.renaming.take(c.id, 'nova')).toEqual({ ok: true });
        expect(c.find('nova').instructions).toBe('.agents/nova/AGENT.md');
    });
    it('git brings the new folder: it goes over to that one, and back when the old branch is checked out', async () => {
        const c = await computer(); await c.renaming.take(c.id, 'nova');
        const { rename } = await import('node:fs/promises');
        await c.renaming.follow(c.id);
        expect(c.find('nova').instructions).toBe('.agents/atlas/AGENT.md');
        await rename(at('.agents', 'atlas'), at('.agents', 'nova')); await c.renaming.follow(c.id);
        expect(c.find('nova').instructions).toBe('.agents/nova/AGENT.md');
        await rename(at('.agents', 'nova'), at('.agents', 'atlas')); await c.renaming.follow(c.id);
        expect(c.find('nova').instructions).toBe('.agents/atlas/AGENT.md');
    });
    it('an agent nobody renamed is not looked at', async () => { const c = await computer(); await rm(at('.agents', 'atlas'), { recursive: true }); await c.renaming.follow(c.id); expect(c.find('atlas').instructions).toBe('.agents/atlas/AGENT.md'); });
    it.each([['Nova Prime', /cannot be an agent’s name here/], ['bolt', /another agent here has that name/], ['genie', /cannot be an agent’s name here/]])('%s: it keeps its own, and says why', async (name, why) => {
        const c = await computer();
        expect(c.renaming.nameHere(c.id, name)).toMatch(why);
        expect(c.renaming.nameHere(c.id, name)).toMatch(/atlas keeps its own/);
        expect(await c.renaming.take(c.id, name)).toMatchObject({ ok: false });
        await untouched(c);
    });
    it('a free one is taken', async () => { const c = await computer(); expect(c.renaming.nameHere(c.id, 'nova')).toBeNull(); });
    it('renamed here after that, its files follow at last', async () => {
        const c = await computer(); await c.renaming.take(c.id, 'nova');
        expect(await c.rename('vega', 'nova')).toMatchObject({ ok: true });
        expect(c.find('vega')).toMatchObject({ instructions: '.agents/vega/AGENT.md', formerNames: ['nova', 'atlas'] });
        expect([existsSync(at('.agents', 'vega')), existsSync(at('.agents', 'atlas')), Object.keys((await manifest()).agents), existsSync(at('.ai', 'handoff', 'vega.md'))]).toEqual([true, false, ['vega', 'bolt'], true]);
    });
});
