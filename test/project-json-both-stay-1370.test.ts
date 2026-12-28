import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveAgentFrontmatter, nodeAgentConfigFs } from '../src/main/agent-config-host.js';
import { createAgent } from '../src/main/agent-create-host.js';
import { EnvelopeSites, nodeEnvelopeFs } from '../src/main/envelope-sites-host.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import { addRepoTo, removeRepoFrom } from '../src/main/repo-ops-host.js';
import { SiteManager } from '../src/main/site-manager.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { WorkspaceColors } from '../src/main/workspace-color-host.js';
import { repoOpsPorts } from '../src/main/workspace-reads-api.js';
import { WorkspaceSave, type SaveGit } from '../src/main/workspace-save-host.js';

/**
 * TWO CHANGES TO A project.json AT ONCE BOTH STAY, AND A HAND EDIT IS NEVER OVERWRITTEN (Tynn #1370). Genie's parts each read the file,
 * made their change and wrote it back whole: of two at once the later took the earlier's away, and what the person saved in between
 * went the same way. On a real folder, through what genie-host calls for each.
 */
/** Done once, right after the next read of project.json, before whoever read it has it: the person saves it meanwhile. */
const person = vi.hoisted(() => ({ meanwhile: null as (() => void) | null }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const over = { readFile: async (path: never, ...rest: never[]) => {
        const got = await real.readFile(path, ...rest);
        if (person.meanwhile && String(path).endsWith('project.json')) { const now = person.meanwhile; person.meanwhile = null; now(); }
        return got;
    } };
    return { ...real, ...over, default: { ...real, ...over } };
});

const SCHEMA = 'https://raw.githubusercontent.com/Civicognita/shared-schemas/v0.5.0/schemas/workspace/project.schema.json';
const START = { $schema: SCHEMA, name: 'Shop', mine: { keep: [1, 2] }, repos: [{ name: 'app', slug: 'app', path: 'repos/app' }], sites: {}, last: 'one' };
let ws: string;
const at = () => join(ws, 'project.json');
const text = () => readFileSync(at(), 'utf8');
const json = () => JSON.parse(text()) as Record<string, any>;
/** In a layout that is not Genie's own: tabs, and no new line at the end. */
const put = (value: unknown = START) => writeFileSync(at(), JSON.stringify(value, null, '\t'));
beforeEach(async () => {
    person.meanwhile = null;
    ws = await mkdtemp(join(tmpdir(), 'genie-pj-1370-'));
    for (const name of ['app', 'web', 'api']) mkdirSync(join(ws, 'repos', name), { recursive: true });
    put();
});
afterEach(async () => { chmodSync(at(), 0o644); await rm(ws, { recursive: true, force: true }); });

const handEdit = () => writeFileSync(at(), text().replace('"one"', '"by hand"'));
const pty: PtyPort = { open: () => { throw new Error('no site starts here'); }, write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {} };

/** `looked`: done each time a save has read project.json. */
async function genie(looked: () => void = () => {}) {
    const files = nodeEnvelopeFs(), agentFiles = nodeAgentConfigFs();
    const colors = new WorkspaceColors({ fs: files, ...('changeProjectJson' in files ? { change: files.changeProjectJson } : {}), onChanged: () => {} });
    const sites = new EnvelopeSites(new SiteManager({ supervisor: new ProcessSupervisor(pty, { now: () => 0, schedule: () => () => {} }), allocatePort: () => 4100, caddyBin: '/caddy', configDir: '/cfg', writeConfig: () => {}, phpWorkers: 1 }),
        { fs: files, runState: { load: async () => [], save: async () => {} }, trust: { load: async () => null, save: async () => {} }, envFor: () => ({}) });
    await sites.sync([{ id: 'shop', path: ws }]);
    const repos = repoOpsPorts((id) => ({ id, path: ws }));
    const git: SaveGit = { fetchUpstream: async () => ({ ok: true }), upstream: async () => null, mergeBase: async () => null, show: async () => null };
    const save = new WorkspaceSave({ fs: files, git, liveModel: async () => { const manifestText = await files.readText(at()); looked(); return { manifest: { ...JSON.parse(manifestText!) as object, services: [{ engine: 'redis' }] }, manifestText: manifestText!, files: [] }; } });
    return {
        colour: () => colors.set(ws, '#123456'),
        agent: (name = 'scout') => createAgent({ ...agentFiles, workspace: () => ({ path: ws }) as never, agentsOf: () => [], exists: async () => true, mkdirp: async () => {}, register: async (i) => ({ id: 'agent_1', name: i.name }) }, 'shop', { name, purpose: 'Reads issues', provider: 'claude' }),
        site: (name = 'web') => sites.create({ name, workspaceId: 'shop', repoPath: join(ws, 'repos', 'app'), serve: { mode: 'proxy' }, hostPort: 7001 }),
        unsite: (name = 'web') => sites.remove(`site_${name}`),
        renamed: (from: string, name: string) => sites.update(`site_${from}`, { name, workspaceId: 'shop', repoPath: join(ws, 'repos', 'app'), serve: { mode: 'proxy' }, hostPort: 7001 }, { person: true }),
        repo: (name = 'web') => addRepoTo(repos, 'shop', { name, path: `repos/${name}` }),
        unrepo: (slug = 'app') => removeRepoFrom(repos, 'shop', slug),
        save: () => save.save(ws),
        move: () => moveAgentFrontmatter(agentFiles, ws),
    };
}

describe('two changes at once', () => {
    it('a colour, two agents, a site and two repos at the same moment: each is in the file, and so is everything of the person’s', async () => {
        for (let round = 0; round < 5; round += 1) {
            put();
            const g = await genie();
            const did = await Promise.all([g.colour(), g.agent('scout'), g.agent('lift'), g.site(), g.repo('web'), g.repo('api')]);
            expect(did.map((d) => ('ok' in d ? d.ok : true))).toEqual([true, true, true, true, true, true]);
            const now = json();
            expect(now.appearance).toEqual({ color: '#123456' });
            expect(Object.keys(now.agents).sort()).toEqual(['lift', 'scout']);
            expect(Object.values(now.sites as Record<string, { genName: string }>).map((s) => s.genName)).toEqual(['web.gen']);
            expect(now.repos.map((r: { slug: string }) => r.slug).sort()).toEqual(['api', 'app', 'web']);
            expect([now.mine, now.last, now.name]).toEqual([START.mine, 'one', 'Shop']);
        }
    });

    it('a site taken away while an agent is added: both hold', async () => {
        const g = await genie();
        await g.site();
        await Promise.all([g.unsite(), g.agent()]);
        expect([json().sites, Object.keys(json().agents)]).toEqual([{}, ['scout']]);
    });

    it('a save to the repo beside a colour: both are there', async () => {
        for (let round = 0; round < 5; round += 1) {
            put();
            const g = await genie();
            const [saved, colour] = await Promise.all([g.save(), g.colour()]);
            expect([saved.ok, colour.ok]).toEqual([true, true]);
            expect([json().services, json().appearance]).toEqual([[{ engine: 'redis' }], { color: '#123456' }]);
        }
    });
});

describe('the person saves the file while Genie works out its change', () => {
    const FRONT = '---\nname: atlas\npurpose: Keeps the maps\ntuis: [claude]\n---\n\n# Atlas\n';
    const atlas = () => { mkdirSync(join(ws, '.agents', 'atlas'), { recursive: true }); writeFileSync(join(ws, '.agents', 'atlas', 'AGENT.md'), FRONT); };
    it.each<[string, (g: Awaited<ReturnType<typeof genie>>) => Promise<unknown>, (now: Record<string, any>) => unknown, unknown]>([
        ['a colour', (g) => g.colour(), (now) => now.appearance.color, '#123456'],
        ['an agent', (g) => g.agent(), (now) => now.agents.scout.purpose, 'Reads issues'],
        ['a repo added', (g) => g.repo(), (now) => now.repos.length, 2],
        ['a repo removed', (g) => g.unrepo(), (now) => now.repos.length, 0],
        ['a save to the repo', (g) => g.save(), (now) => now.services.length, 1],
        ['old agent settings moved', (g) => { atlas(); return g.move(); }, (now) => now.agents.atlas.purpose, 'Keeps the maps'],
    ])('%s: both are there', async (_what, act, read, is) => {
        const g = await genie();
        person.meanwhile = handEdit;
        await act(g);
        expect(person.meanwhile).toBeNull();
        expect(json().last).toBe('by hand');
        expect(read(json())).toEqual(is);
    });

    it('a save while it never stops changing: nothing is saved, and the person is only asked to save again', async () => {
        let n = 0;
        const g = await genie(() => { put({ ...START, last: `edit ${n += 1}` }); });
        expect(await g.save()).toEqual({ ok: false, written: [], reason: 'Nothing was saved. project.json kept changing while Genie saved. Save again.' });
        expect(json()).toEqual({ ...START, last: `edit ${n}` });
    });

    it('a site made, changed and taken away: each time the edit stays', async () => {
        const g = await genie();
        for (const [act, count] of [[() => g.site('web'), 1], [() => g.renamed('web', 'shop'), 1], [() => g.unsite('shop'), 0]] as const) {
            writeFileSync(at(), text().replace('"by hand"', '"one"'));
            person.meanwhile = handEdit;
            await act();
            expect([person.meanwhile, json().last, Object.keys(json().sites).length]).toEqual([null, 'by hand', count]);
        }
    });
});

describe('the file as the person left it', () => {
    it('its layout, its order and what Genie does not know stay: only the change is a difference', async () => {
        const g = await genie();
        await g.repo('web');
        expect(text()).toBe(JSON.stringify({ ...START, repos: [...START.repos, json().repos[1]] }, null, '\t'));
        await g.colour();
        expect(text()).toBe(JSON.stringify({ ...START, repos: json().repos, appearance: { color: '#123456' } }, null, '\t'));
    });

    it('the mark some editors put at its start stays, and is no reason to refuse', async () => {
        const mark = String.fromCharCode(0xfeff);
        writeFileSync(at(), mark + text());
        expect(await (await genie()).colour()).toEqual({ ok: true });
        expect(text().startsWith(`${mark}{`)).toBe(true);
        expect(JSON.parse(text().slice(1)).appearance).toEqual({ color: '#123456' });
    });

    it('not JSON at that moment: nothing is written, and each says what was not saved', async () => {
        const g = await genie();
        await g.site('web');
        const broken = `${text().slice(0, -1)},`;
        writeFileSync(at(), broken);
        expect(await g.colour()).toMatchObject({ ok: false, reason: expect.stringMatching(/^The colour was not saved: project\.json is not valid JSON/) });
        expect(await g.agent()).toMatchObject({ ok: false, reason: expect.stringMatching(/^the agent was not created: .*not valid JSON/) });
        expect(await g.repo()).toMatchObject({ ok: false, reason: expect.stringMatching(/project\.json is not valid JSON/) });
        expect(await g.save()).toMatchObject({ ok: false });
        await expect(g.site('other')).rejects.toThrow(/not valid JSON/);
        await expect(g.unsite('web')).rejects.toThrow(/not valid JSON/);
        expect(text()).toBe(broken);
    });

    it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('one the person made read-only is left as it is, and that is said', async () => {
        const before = text();
        const g = await genie();
        chmodSync(at(), 0o444);
        expect(await g.colour()).toEqual({ ok: false, reason: 'The colour was not saved: project.json is read-only. Genie left it as it is.' });
        expect(await g.agent()).toMatchObject({ ok: false, reason: expect.stringMatching(/read-only/) });
        expect(text()).toBe(before);
    });
});
