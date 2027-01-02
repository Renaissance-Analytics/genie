import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ASSIGNED_RECHECK_MS, besideAddress, BUSY_RETRY_MS, CLONE_RETRY_MS, fitMessage, gitAccess, githubOwnerIn, MESSAGE_MAX, type AssignedWorkspaces } from '../src/main/assigned-workspaces.js';
import { openAssignedWorkspaces, startAssignedWorkspaces } from '../src/main/assigned-workspaces-host.js';
import { markedChildRunning } from './helpers/marked-children.js';
import { gitCheckoutSubmodules, gitCloneAlone, gitSubmodulesIn, GIT_STALL, type GitAuth } from '../src/main/git-ports.js';
import { GIT_NEEDS_TRUST, setGitReadPolicy, trustAwarePolicy, whileItIsCloned } from '../src/main/git-read-policy.js';

/**
 * WHAT TYNN ASSIGNS TO A CLOUD WORKSTATION IS THERE (Tynn #1569): cloned with its repositories and listed, each step told to
 * Tynn, found again after this machine was off, and put away without touching its folder. The disk is real; Tynn and GitHub are not.
 */
const HOST = 'https://tynn.example';
const HARBOUR = { workspaceId: 'p-harbour', projectId: 'p-harbour', name: 'Harbour', slug: 'harbour', cloneUrl: 'https://github.com/Quay/harbour.agi.git', reason: null, ownerSlug: 'quay' };
const ORCHARD = { ...HARBOUR, workspaceId: 'p-orchard', projectId: 'p-orchard', name: 'Orchard', slug: 'orchard', cloneUrl: 'https://github.com/Quay/orchard.agi.git' };
const TOKEN = 'ghs_exampletoken00000000000000000000000';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-assigned-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** A cloud workstation, and the Tynn it asks. `restart` is the same machine started again. */
function machine(real = false) {
    const tynn = {
        assigned: [HARBOUR] as unknown[],
        list: null as null | { status: number; body: unknown },
        credentials: [{ owner: 'quay', token: TOKEN }] as unknown[],
        /** What it says when asked for access; 0 = no answer. */
        access: 200,
        takes: () => 200,
        ticks: [] as Array<{ workspaceId: string; step: string; status: string; seq: number; message?: string }>,
        lists: 0,
    };
    const listed: Array<{ id: string; path: string; asleep?: boolean }> = [];
    const git = {
        cloned: [] as Array<{ url: string; into: string; auth: GitAuth }>,
        withRepos: [] as GitAuth[],
        /** The repositories each folder of the clone names, by that folder. */
        repos: { '': [{ path: 'repos/api', url: 'git@github.com:Pier/api.git' }] } as Record<string, Array<{ path: string; url: string }>>,
        fails: null as null | { at: 'clone' | 'submodules'; error: Error },
        during: null as null | (() => void | Promise<void>),
    };
    const menu: string[] = [];
    const log: string[] = [];
    let refuses: string | null = null, keepsList: string | null = null, sleeps: string | null = null;
    let timers: Array<{ fn: () => void; ms: number }> = [];
    let it: AssignedWorkspaces | null = null;
    const heard = new Map<string, (data: unknown) => void>();
    let live: () => void = () => {};
    const m = {
        tynn, listed, git, menu, log, dir: join(dir, 'workspaces'),
        refuse: (why: string | null) => { refuses = why; },
        /** Asleep, and then not taken off the list. */
        refuseRemove: (why: string | null) => { keepsList = why; },
        refuseWake: (why: string | null) => { sleeps = why; },
        steps: (id = 'p-harbour') => tynn.ticks.filter((t) => t.workspaceId === id).map((t) => `${t.step} ${t.status}`),
        async start() {
            it?.stop();
            timers = [];
            it = await openAssignedWorkspaces({
                home: join(dir, 'genie'), tynnHost: HOST, parent: m.dir,
                call: async (method, path, body) => {
                    if (method === 'GET' && path === '/workspaces') { tynn.lists += 1; return tynn.list ?? { status: 200, body: { workspaces: tynn.assigned } }; }
                    if (method === 'GET' && path === '/git-credential') {
                        if (tynn.access === 0) throw new Error('no answer');
                        return tynn.access === 200 ? { status: 200, body: { credentials: tynn.credentials } } : { status: tynn.access, body: null };
                    }
                    if (method === 'POST' && path === '/provision-progress') {
                        const status = tynn.takes();
                        if (status === 0) throw new Error('no answer');
                        if (status === 200) tynn.ticks.push(body as (typeof tynn.ticks)[number]);
                        return { status, body: null };
                    }
                    throw new Error(`not asked for: ${method} ${path}`);
                },
                registry: { listWorkspaces: () => listed, addWorkspace: async (w) => { listed.push({ id: w.id, path: w.path }); } },
                defaultEnvFile: () => '',
                hibernate: async (id) => { menu.push(`hibernate ${id}`); if (refuses !== null) return { ok: false, reason: refuses }; listed.find((w) => w.id === id)!.asleep = true; return { ok: true }; },
                remove: async (id) => { menu.push(`remove ${id}`); if (keepsList !== null) return { ok: false, reason: keepsList }; listed.splice(listed.findIndex((w) => w.id === id), 1); return { ok: true }; },
                wake: async (id) => { menu.push(`wake ${id}`); if (sleeps !== null) return { ok: false, reason: sleeps }; delete listed.find((w) => w.id === id)!.asleep; return { ok: true }; },
                schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; },
                log: (line) => { log.push(line); },
                ...(real ? {} : { git: {
                    clone: async (url, into, auth) => {
                        git.cloned.push({ url, into, auth });
                        await mkdir(into, { recursive: true });
                        await git.during?.();
                        if (git.fails?.at === 'clone') throw git.fails.error;
                        await writeFile(join(into, 'project.json'), '{"name":"As cloned","kept":1}');
                    },
                    submodulesIn: async (path) => git.repos[relative(git.cloned.at(-1)!.into, path).replaceAll('\\', '/')] ?? [],
                    checkoutSubmodules: async (path, auth) => {
                        git.withRepos.push(auth);
                        if (git.fails?.at === 'submodules') throw git.fails.error;
                        for (const sub of git.repos[relative(git.cloned.at(-1)!.into, path).replaceAll('\\', '/')] ?? []) {
                            await mkdir(join(path, sub.path), { recursive: true });
                            await writeFile(join(path, sub.path, 'index.ts'), 'export {};');
                        }
                    },
                } }),
            });
            it.listen({ on: (event, listener) => heard.set(event, listener), onLive: (listener) => { live = listener; } });
        },
        look: () => it!.look(),
        stop: () => it!.stop(),
        connect: () => { live(); return it!.look(); },
        ring: (event: string, data: unknown = {}) => { heard.get(event)!(data); return it!.look(); },
        timers: () => timers.map((t) => t.ms),
    };
    return m;
}
const manifest = async (path: string) => JSON.parse(await readFile(join(path, 'project.json'), 'utf8')) as Record<string, unknown>;

describe('a workspace assigned to this machine', () => {
    it('is cloned with its repositories and listed, and Tynn hears each step in order', async () => {
        const m = machine();
        await m.start();
        await m.look();
        const path = join(m.dir, 'harbour.agi');
        expect(m.listed).toEqual([{ id: 'harbour', path }]);
        expect(m.git.cloned.map((c) => c.url)).toEqual([HARBOUR.cloneUrl]);
        expect(existsSync(join(path, 'repos', 'api', 'index.ts'))).toBe(true);
        expect(await manifest(path)).toEqual({ name: 'As cloned', kept: 1, tynn: { host: HOST, project: 'harbour', projectId: 'p-harbour' } });
        expect(m.steps()).toEqual(['received done', 'cloning running', 'cloning done', 'submodules running', 'submodules done', 'agent_config running', 'agent_config done', 'ready done']);
        const seqs = m.tynn.ticks.map((t) => t.seq);
        expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
        expect(await readdir(m.dir)).toEqual(['harbour.agi']);
    });

    it('while the machine runs: at the push, and not again', async () => {
        const m = machine();
        m.tynn.assigned = [];
        await m.start();
        await m.look();
        expect(m.listed).toEqual([]);
        m.tynn.assigned = [HARBOUR];
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        await m.connect();
        await m.look();
        expect(m.git.cloned).toHaveLength(1);
        expect(m.steps().filter((s) => s === 'ready done')).toHaveLength(1);
    });

    it('while the machine was off: at its next connect', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.stop();
        m.tynn.assigned = [HARBOUR, ORCHARD];
        await m.start();
        await m.connect();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour', 'orchard']);
        expect(m.git.cloned).toHaveLength(2);
    });

    it('assigned during another’s clone: follows it', async () => {
        const m = machine();
        await m.start();
        m.git.during = () => { m.git.during = null; m.tynn.assigned = [HARBOUR, ORCHARD]; void m.ring('workspace.assigned', { projectId: 'p-orchard' }); };
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour', 'orchard']);
    });

    it('is looked for again without a push, and no more once this Genie ends', async () => {
        const m = machine();
        await m.start();
        await m.look();
        expect(m.timers()).toEqual([ASSIGNED_RECHECK_MS]);
        m.stop();
        expect(m.timers()).toEqual([]);
        const asked = m.tynn.lists;
        await m.look();
        expect(m.tynn.lists).toBe(asked);
    });

    it('that is here already, added by hand, is taken as it is', async () => {
        const m = machine();
        const path = join(dir, 'mine');
        await mkdir(path, { recursive: true });
        await writeFile(join(path, 'project.json'), JSON.stringify({ tynn: { projectId: 'p-harbour' } }));
        m.listed.push({ id: 'mine', path });
        await m.start();
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['mine']);
        expect(m.git.cloned).toEqual([]);
        expect(m.steps()).toEqual(['ready done']);
    });

    it('removed from Genie’s list on the machine itself: stays off until it is assigned again', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.listed.length = 0;
        await m.look();
        expect(m.listed).toEqual([]);
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.git.cloned).toHaveLength(1);
    });
});

describe('its folder', () => {
    it('of another project with that name: the owner’s name goes in front, and the other is left alone', async () => {
        const m = machine();
        await mkdir(join(m.dir, 'harbour.agi'), { recursive: true });
        await writeFile(join(m.dir, 'harbour.agi', 'notes.txt'), 'someone else’s');
        await m.start();
        await m.look();
        expect(m.listed).toEqual([{ id: 'quay-harbour', path: join(m.dir, 'quay-harbour.agi') }]);
        expect(await readdir(join(m.dir, 'harbour.agi'))).toEqual(['notes.txt']);
    });

    it('with both names taken: refused in words, and nothing is touched', async () => {
        const m = machine();
        for (const name of ['harbour.agi', 'quay-harbour.agi']) await mkdir(join(m.dir, name), { recursive: true });
        await m.start();
        await m.look();
        expect(m.listed).toEqual([]);
        expect(m.git.cloned).toEqual([]);
        expect(m.tynn.ticks.at(-1)).toMatchObject({ step: 'cloning', status: 'error', message: expect.stringContaining('already there and holds something else') });
    });

    it('cloned when this Genie ended before it was listed: used, not cloned again', async () => {
        const m = machine();
        const path = join(m.dir, 'harbour.agi');
        await mkdir(path, { recursive: true });
        await writeFile(join(path, 'project.json'), JSON.stringify({ tynn: { projectId: 'p-harbour' } }));
        await m.start();
        await m.look();
        expect(m.listed).toEqual([{ id: 'harbour', path }]);
        expect(m.git.cloned).toEqual([]);
    });

    it('half cloned when this Genie ended: cloned anew', async () => {
        const m = machine();
        await mkdir(join(m.dir, '.genie-clone-harbour.agi', 'half'), { recursive: true });
        await m.start();
        await m.look();
        expect(await readdir(m.dir)).toEqual(['harbour.agi']);
        expect(existsSync(join(m.dir, 'harbour.agi', 'half'))).toBe(false);
    });

    it('while someone has a folder there that only looks like a half made one: that is left alone, also when the clone fails', async () => {
        const m = machine();
        await mkdir(join(m.dir, 'harbour.agi.part'), { recursive: true });
        await writeFile(join(m.dir, 'harbour.agi.part', 'notes.txt'), 'someone else’s');
        m.git.fails = { at: 'clone', error: new Error('fatal: early EOF') };
        await m.start();
        await m.look();
        m.git.fails = null;
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect((await readdir(m.dir)).sort()).toEqual(['harbour.agi', 'harbour.agi.part']);
        expect(await readFile(join(m.dir, 'harbour.agi.part', 'notes.txt'), 'utf8')).toBe('someone else’s');
    });

    it.each([
        ['a/..', 'quay', ['a.agi', 'quay-a.agi']],
        ['../../etc', 'quay', ['etc.agi', 'quay-..-..-etc.agi']],
        ['..\\harbour', '..', ['harbour.agi', 'harbour.agi']],
        ['con', '../x', ['con.agi', 'x-con.agi']],
        ['harbour.agi', 'quay', ['harbour.agi', 'quay-harbour.agi']],
        ['harbour.agi.part', 'quay', ['harbour.agi.part.agi', 'quay-harbour.agi.part.agi']],
    ] as const)('whatever its name in Tynn is, stays inside the folder for workspaces: %s of %s', async (slug, ownerSlug, folders) => {
        const names: string[] = [];
        for (const first of [true, false]) {
            const m = machine();
            await rm(m.dir, { recursive: true, force: true });
            m.tynn.assigned = [{ ...HARBOUR, slug, ownerSlug }];
            // The first name is taken: the second is used.
            if (!first) await mkdir(join(m.dir, folders[0]), { recursive: true });
            await m.start();
            await m.look();
            names.push(...m.listed.map((w) => w.path));
            // Nothing beside that folder, and nothing else in it.
            expect((await readdir(dir)).filter((name) => name !== 'genie')).toEqual(['workspaces']);
            expect((await readdir(m.dir)).sort()).toEqual([...new Set(first ? [folders[0]] : folders)].sort());
            await rm(join(dir, 'genie'), { recursive: true, force: true });
        }
        expect(names).toEqual([...new Set(folders)].map((f) => join(dir, 'workspaces', f)));
    });

    it.each(['..', '.', '/', '...', '   '])('with a name no folder can be made of (%j): nothing is made, and nothing here is put away', async (slug) => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [{ ...ORCHARD, slug }];
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(await readdir(m.dir)).toEqual(['harbour.agi']);
        expect(m.menu).toEqual([]);
    });
});

/** Which folder is whose is read from the folder each time, never from what was written down about it. */
describe('whose folder it is', () => {
    const OTHER = { ...HARBOUR, workspaceId: 'p-other', projectId: 'p-other', name: 'Other harbour', ownerSlug: 'mast', cloneUrl: 'https://github.com/Mast/harbour.agi.git' };
    const project = async (path: string) => ((await manifest(path)).tynn as { projectId: string }).projectId;

    it('its folder gone and the place taken by another project of that name: it gets one of its own, and the other keeps its', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        await m.look();
        await rm(join(m.dir, 'harbour.agi'), { recursive: true, force: true });
        m.tynn.assigned = [OTHER];
        await m.look();
        expect(m.listed).toEqual([{ id: 'harbour', path: join(m.dir, 'harbour.agi') }]);

        m.tynn.assigned = [OTHER, HARBOUR];
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.listed.map((w) => w.id)).toEqual(['harbour', 'quay-harbour']);
        expect(await project(join(m.dir, 'harbour.agi'))).toBe('p-other');
        expect(await project(join(m.dir, 'quay-harbour.agi'))).toBe('p-harbour');
        await m.look();

        // Taking it off puts away its own, and not the other.
        m.tynn.assigned = [OTHER];
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.menu.slice(2)).toEqual(['hibernate quay-harbour', 'remove quay-harbour']);
    });

    it('its folder gone and replaced while it was still assigned: not called ready in the other’s, nor is the other put away', async () => {
        const m = machine();
        await m.start();
        await m.look();
        const path = join(m.dir, 'harbour.agi');
        await writeFile(join(path, 'project.json'), JSON.stringify({ tynn: { projectId: 'p-other' } }));
        const told = m.steps().length;
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.listed.map((w) => w.id)).toEqual(['harbour', 'quay-harbour']);
        expect(await project(path)).toBe('p-other');
        expect(m.steps().slice(told)).toContain('cloning running');
        m.tynn.assigned = [];
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
    });

    it('a folder that names no project but is another workspace of Genie’s: left as it is, not even named', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        await m.look();
        const path = join(m.dir, 'harbour.agi');
        await writeFile(join(path, 'project.json'), '{"name":"Mine"}');
        m.listed.push({ id: 'mine', path });
        m.tynn.assigned = [HARBOUR];
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(await manifest(path)).toEqual({ name: 'Mine' });
        expect(m.listed.map((w) => w.id)).toEqual(['mine', 'quay-harbour']);
    });

    it('its own folder, which names no project any more: used, and named again', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        await m.look();
        const path = join(m.dir, 'harbour.agi');
        await writeFile(join(path, 'project.json'), '{"name":"As cloned"}');
        m.tynn.assigned = [HARBOUR];
        await m.look();
        expect(m.listed).toEqual([{ id: 'harbour', path }]);
        expect(await project(path)).toBe('p-harbour');
        expect(m.git.cloned).toHaveLength(1);
    });

    it('a workspace elsewhere has its name: seen before anything is cloned or named', async () => {
        const m = machine();
        m.listed.push({ id: 'harbour', path: join(dir, 'elsewhere', 'harbour') });
        await m.start();
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour', 'quay-harbour']);
        m.listed.push({ id: 'orchard', path: join(dir, 'elsewhere', 'orchard') }, { id: 'quay-orchard', path: join(dir, 'elsewhere', 'quay-orchard') });
        m.tynn.assigned = [HARBOUR, ORCHARD];
        await m.look();
        expect(m.git.cloned).toHaveLength(1);
        expect(m.tynn.ticks.at(-1)).toMatchObject({ workspaceId: 'p-orchard', status: 'error', message: 'There is already a workspace named orchard on this machine.' });
        expect(await readdir(m.dir)).toEqual(['quay-harbour.agi']);
    });
});

describe('one that sleeps when it is assigned again', () => {
    it('put to sleep and not taken off the list: woken before it is called ready', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        m.refuseRemove('its list is busy');
        await m.look();
        expect(m.listed[0]!.asleep).toBe(true);
        const told = m.steps().length;
        // Also when this Genie was started again in between.
        await m.start();
        m.tynn.assigned = [HARBOUR];
        m.refuseRemove(null);
        await m.look();
        expect(m.menu.at(-1)).toBe('wake harbour');
        expect(m.listed).toEqual([{ id: 'harbour', path: join(m.dir, 'harbour.agi') }]);
        expect(m.steps().slice(told)).toEqual(['ready done']);
    });

    it('that cannot be woken: not called ready, says why, and is tried again', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        m.refuseRemove('its list is busy');
        await m.look();
        const told = m.steps().length;
        m.tynn.assigned = [HARBOUR];
        m.refuseWake('its folder is locked');
        await m.look();
        expect(m.steps().slice(told)).toEqual(['agent_config error']);
        expect(m.tynn.ticks.at(-1)!.message).toContain('its folder is locked');
        m.refuseWake(null);
        await m.look();
        expect(m.steps().slice(told)).toEqual(['agent_config error', 'ready done']);
    });

    it('put away and half taken off when this Genie ended: brought back without a push', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        m.refuseRemove('its list is busy');
        await m.look();
        m.listed.length = 0;
        m.tynn.assigned = [HARBOUR];
        await m.start();
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.git.cloned).toHaveLength(1);
    });

    it('that its person put to sleep here, still assigned: is left asleep', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.listed[0]!.asleep = true;
        await m.look();
        await m.connect();
        expect(m.menu).toEqual([]);
        expect(m.listed[0]!.asleep).toBe(true);
    });
});

describe('one that cannot be cloned', () => {
    it.each(['clone', 'submodules'] as const)('at its %s: Tynn hears which step and why, and nothing half made stays', async (at) => {
        const m = machine();
        m.git.fails = { at, error: new Error('fatal: early EOF') };
        await m.start();
        await m.look();
        expect(m.listed).toEqual([]);
        expect(await readdir(m.dir)).toEqual([]);
        expect(m.tynn.ticks.at(-1)).toMatchObject({ step: at === 'clone' ? 'cloning' : 'submodules', status: 'error', message: expect.stringContaining('fatal: early EOF') });
    });

    it('is not tried at every look, but again after a while, and at once when it is assigned again', async () => {
        const m = machine();
        m.git.fails = { at: 'clone', error: new Error('fatal: early EOF') };
        await m.start();
        await m.look();
        await m.connect();
        expect(m.git.cloned).toHaveLength(1);
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.git.cloned).toHaveLength(2);
        m.git.fails = null;
        const now = Date.now;
        try {
            Date.now = () => now() + CLONE_RETRY_MS[1] + 1_000;
            await m.look();
        } finally { Date.now = now; }
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.steps().at(-1)).toBe('ready done');
    });

    it('does not keep the next one waiting', async () => {
        const m = machine();
        m.tynn.assigned = [{ ...HARBOUR, cloneUrl: null, reason: 'no_envelope_repository' }, ORCHARD];
        await m.start();
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['orchard']);
        expect(m.tynn.ticks.find((t) => t.status === 'error')).toMatchObject({ workspaceId: 'p-harbour', message: expect.stringContaining('no workspace repository') });
    });

    it('for an address that is no repository on the network: not given to git', async () => {
        const m = machine();
        m.tynn.assigned = [{ ...HARBOUR, cloneUrl: 'ext::sh -c id' }];
        await m.start();
        await m.look();
        expect(m.git.cloned).toEqual([]);
        expect(m.steps().at(-1)).toBe('cloning error');
    });

    it('without access to its owner’s repositories: says whose, and what to do', async () => {
        const m = machine();
        m.git.fails = { at: 'submodules', error: new Error('fatal: could not read Username') };
        await m.start();
        await m.look();
        expect(m.tynn.ticks.at(-1)!.message).toBe('fatal: could not read Username Tynn gave no access to Pier’s repositories. Install Tynn’s GitHub app there. If it is installed already, Genie tries again by itself.');
    });

    it.each([429, 503, 0])('while Tynn is too busy to give the access (%s): waits a minute and is not called a failure', async (status) => {
        const m = machine();
        m.tynn.access = status;
        await m.start();
        await m.look();
        expect(m.git.cloned).toEqual([]);
        expect(m.tynn.ticks.filter((t) => t.status === 'error')).toEqual([]);
        expect(m.timers()).toEqual([BUSY_RETRY_MS]);

        m.tynn.access = 200;
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.git.cloned[0]!.auth.config).not.toEqual([]);
        expect(m.timers()).toEqual([ASSIGNED_RECHECK_MS]);
    });

    it('assigned again while Tynn is too busy: still comes back', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.listed.length = 0;
        await rm(join(m.dir, 'harbour.agi'), { recursive: true, force: true });
        m.tynn.access = 429;
        await m.ring('workspace.assigned', { projectId: 'p-harbour' });
        expect(m.listed).toEqual([]);
        m.tynn.access = 200;
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
    });

    it('for which Tynn answered without the access: says only that, and it is tried again by itself', async () => {
        const m = machine();
        m.tynn.credentials = [{ owner: 'quay', token: null, error: 'could_not_mint' }];
        m.git.fails = { at: 'clone', error: new Error('fatal: could not read Username') };
        await m.start();
        await m.look();
        expect(m.tynn.ticks.at(-1)!.message).toContain('Tynn gave no access to Quay’s repositories. Install Tynn’s GitHub app there. If it is installed already, Genie tries again by itself.');
        expect(m.tynn.ticks.at(-1)!.message).not.toMatch(/must be installed/);
        m.git.fails = null;
        const now = Date.now;
        try { Date.now = () => now() + CLONE_RETRY_MS[0] + 1_000; await m.look(); } finally { Date.now = now; }
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
    });

    it('that Tynn refuses the access to: tried without, and the reason said', async () => {
        const m = machine();
        m.tynn.access = 403;
        m.git.fails = { at: 'clone', error: new Error('fatal: could not read Username') };
        await m.start();
        await m.look();
        expect(m.git.cloned).toHaveLength(1);
        expect(m.tynn.ticks.at(-1)!.message).toContain('Tynn gave no access to Quay’s repositories. Install Tynn’s GitHub app there. If it is installed already');
    });
});

describe('what Tynn hears', () => {
    it('how it ended, again until Tynn takes it', async () => {
        const m = machine();
        let up = false;
        m.tynn.takes = () => (up ? 200 : 0);
        await m.start();
        await m.look();
        expect(m.listed).toHaveLength(1);
        expect(m.steps()).toEqual([]);
        up = true;
        await m.look();
        expect(m.steps()).toEqual(['ready done']);
        await m.look();
        expect(m.steps()).toEqual(['ready done']);
    });

    it('that it failed, again until Tynn takes it, also while the next try is not due', async () => {
        const m = machine();
        let up = false;
        m.tynn.takes = () => (up ? 200 : 503);
        m.git.fails = { at: 'clone', error: new Error('fatal: early EOF') };
        await m.start();
        await m.look();
        expect(m.steps()).toEqual([]);
        up = true;
        await m.look();
        expect(m.git.cloned).toHaveLength(1);
        expect(m.steps()).toEqual(['cloning error']);
        await m.look();
        expect(m.steps()).toEqual(['cloning error']);
    });

    it('no more than it takes, and the end of it', () => {
        expect(fitMessage('short')).toBe('short');
        const fitted = fitMessage(`${'🌊'.repeat(700)}fatal: the reason`);
        expect(Array.from(fitted)).toHaveLength(MESSAGE_MAX);
        expect(fitted.endsWith('fatal: the reason')).toBe(true);
    });
});

describe('taken off this machine', () => {
    it('is put away, its folder untouched, and used again when it is assigned again', async () => {
        const m = machine();
        await m.start();
        await m.look();
        const path = join(m.dir, 'harbour.agi');
        await writeFile(join(path, 'not-pushed.md'), 'work');
        m.tynn.assigned = [];
        await m.ring('workspace.unassigned', { projectId: 'p-harbour' });
        expect(m.menu).toEqual(['hibernate harbour', 'remove harbour']);
        expect(m.listed).toEqual([]);
        expect(await readFile(join(path, 'not-pushed.md'), 'utf8')).toBe('work');
        await m.start();
        await m.look();
        expect(m.menu).toHaveLength(2);
        m.tynn.assigned = [HARBOUR];
        await m.connect();
        expect(m.listed).toEqual([{ id: 'harbour', path }]);
        expect(m.git.cloned).toHaveLength(1);
        expect(await readFile(join(path, 'not-pushed.md'), 'utf8')).toBe('work');
        expect(m.steps().at(-1)).toBe('ready done');
    });

    it('while it was off: at its next connect', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        await m.start();
        await m.connect();
        expect(m.listed).toEqual([]);
    });

    it('with an agent that does not end: stays, and is tried again', async () => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.assigned = [];
        m.refuse('Mira is still running');
        await m.look();
        expect(m.listed).toHaveLength(1);
        expect(m.log.at(-1)).toContain('Mira is still running');
        m.refuse(null);
        await m.look();
        expect(m.listed).toEqual([]);
    });

    it('leaves alone what was never assigned here', async () => {
        const m = machine();
        m.listed.push({ id: 'own', path: join(dir, 'own') });
        m.tynn.assigned = [];
        await m.start();
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['own']);
        expect(m.menu).toEqual([]);
    });

    it.each([
        ['no list', { status: 503, body: null }],
        ['another answer', { status: 200, body: { workspaces: 'none' } }],
        ['a row it does not understand', { status: 200, body: { workspaces: [{ id: 7 }] } }],
    ])('is not read from %s', async (_what, list) => {
        const m = machine();
        await m.start();
        await m.look();
        m.tynn.list = list;
        await m.look();
        expect(m.listed.map((w) => w.id)).toEqual(['harbour']);
        expect(m.menu).toEqual([]);
    });
});

describe('the access to its repositories', () => {
    it('is only for the account it is for, as each address names it, and in no file or line of the log', async () => {
        const m = machine();
        m.tynn.credentials = [{ owner: 'quay', token: TOKEN }, { owner: 'pier', token: 'ghs_second' }, { owner: 'nobody', token: 'ghs_unused' }];
        await m.start();
        await m.look();
        const keys = (auth: GitAuth) => auth.config.map(([k]) => k);
        expect(keys(m.git.cloned[0]!.auth).filter((k) => k.startsWith('http.'))).toEqual(['http.https://github.com/Quay/.extraheader']);
        expect(keys(m.git.withRepos[0]!).filter((k) => k.startsWith('http.'))).toEqual(['http.https://github.com/Pier/.extraheader']);
        expect(m.git.withRepos[0]!.config).toContainEqual(['url.https://github.com/Pier/.insteadOf', 'git@github.com:Pier/']);
        expect(JSON.stringify(m.git.withRepos[0]!.config)).not.toContain(Buffer.from('x-access-token:ghs_unused').toString('base64'));
        const basic = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
        expect(m.git.cloned[0]!.auth.secrets).toEqual([TOKEN, basic]);
        const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
        expect(files.length).toBeGreaterThan(2);
        for (const text of [...await Promise.all(files.map((f) => readFile(join(f.parentPath, f.name), 'utf8'))), m.log.join('\n'), JSON.stringify(m.tynn.ticks)]) {
            expect(text).not.toContain(TOKEN);
            expect(text).not.toContain(basic);
        }
    });

    it('reaches the repositories in a repository in it: each level is read, and gets the access for the accounts it names', async () => {
        const m = machine();
        m.tynn.credentials = [{ owner: 'quay', token: TOKEN }, { owner: 'pier', token: 'ghs_second' }, { owner: 'mast', token: 'ghs_third' }];
        m.git.repos = {
            '': [{ path: 'repos/api', url: 'git@github.com:Pier/api.git' }, { path: 'repos/docs', url: '../docs.git' }],
            'repos/api': [{ path: 'vendor/sail', url: 'https://github.com/Mast/sail.git' }, { path: 'vendor/own', url: '../own.git' }],
            'repos/api/vendor/sail': [{ path: 'rope', url: '../../Pier/rope.git' }],
        };
        await m.start();
        await m.look();
        const owners = m.git.withRepos.map((a) => a.config.map(([k]) => /^http[.]https:\/\/github[.]com\/([^/]+)\//.exec(k)?.[1]).filter((o) => o !== undefined).sort());
        expect(owners).toEqual([['Pier', 'Quay'], ['Mast', 'Pier'], ['Pier']]);
        expect(existsSync(join(m.dir, 'harbour.agi', 'repos', 'api', 'vendor', 'sail', 'rope', 'index.ts'))).toBe(true);
        expect(m.steps().at(-1)).toBe('ready done');
    });

    it('one deeper down without it: says whose', async () => {
        const m = machine();
        m.git.repos['repos/api'] = [{ path: 'vendor/sail', url: 'https://github.com/Mast/sail.git' }];
        m.tynn.credentials = [{ owner: 'quay', token: TOKEN }, { owner: 'pier', token: 'ghs_second' }];
        const push = m.git.withRepos.push.bind(m.git.withRepos);
        m.git.withRepos.push = (...a) => { const n = push(...a); if (n === 2) m.git.fails = { at: 'submodules', error: new Error('fatal: could not read Username') }; return n; };
        await m.start();
        await m.look();
        expect(m.tynn.ticks.at(-1)!.message).toContain('Tynn gave no access to Mast’s repositories.');
        expect(m.listed).toEqual([]);
    });

    it('a repository named beside another is the one git means', () => {
        expect(besideAddress('https://github.com/Quay/a.git', '../b.git')).toBe('https://github.com/Quay/b.git');
        expect(besideAddress('https://github.com/Quay/a.git', '../../Pier/b.git')).toBe('https://github.com/Pier/b.git');
        expect(besideAddress('https://github.com/Quay/a', './b')).toBe('https://github.com/Quay/a/b');
        expect(besideAddress('git@github.com:Quay/a.git', '../b.git')).toBe('git@github.com:Quay/b.git');
        expect(besideAddress('git@github.com:Quay/a.git', '../../Pier/b.git')).toBe('git@github.com:Pier/b.git');
        expect(besideAddress('https://github.com/Quay/a.git', 'git@github.com:Pier/b.git')).toBe('git@github.com:Pier/b.git');
    });

    it('goes to GitHub and nowhere that only looks like it', () => {
        expect(['https://github.com/Quay/a.git', 'git@github.com:Quay/a.git', 'ssh://git@github.com/Quay/a', 'https://github.com.example/Quay/a', 'https://github.example.com/Quay/a', 'https://githubxcom/Quay/a', 'https://example.com/github.com/Quay/a', '../a.git'].map(githubOwnerIn))
            .toEqual(['Quay', 'Quay', 'Quay', null, null, null, null, null]);
        expect(gitAccess([{ owner: 'quay', token: TOKEN }], ['https://github.com.example/quay/a']).config).toEqual([]);
        expect(gitAccess(null, [HARBOUR.cloneUrl]).covers('Quay')).toBe(false);
    });
});

describe('with git itself', () => {
    // As genie-host has it: nobody has said yes to a workspace that is still arriving.
    beforeEach(() => { setGitReadPolicy(trustAwarePolicy(() => false)); });
    afterEach(() => { setGitReadPolicy(null); });
    const git = (cwd: string, args: readonly string[]) => { execFileSync('git', args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); };
    const commit = ['-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', 'commit', '--quiet', '-m', 'x'];
    const slash = (p: string) => p.replaceAll('\\', '/');

    /** GitHub's addresses lead to folders of this test. */
    const github = async (...repos: ReadonlyArray<readonly [name: string, inside: Readonly<Record<string, string>>]>) => {
        const made = async (name: string) => { const at = join(dir, 'github', 'Quay', name); await mkdir(at, { recursive: true }); return at; };
        await writeFile(join(dir, 'config'), `[url "${slash(join(dir, 'github'))}/"]\n\tinsteadOf = https://github.com/\n[protocol "file"]\n\tallow = always\n`);
        for (const [name, inside] of repos) {
            const at = await made(name);
            git(at, ['init', '--quiet', '--initial-branch=main']);
            await writeFile(join(at, 'project.json'), `{"name":"${name}"}`);
            for (const [to, from] of Object.entries(inside)) { git(at, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', slash(join(dir, 'github', 'Quay', from)), to]); git(at, ['config', '-f', '.gitmodules', `submodule.${to}.url`, `https://github.com/Quay/${from}`]); }
            git(at, ['add', '.']); git(at, commit);
        }
    };
    const own = process.env.GIT_CONFIG_GLOBAL;
    afterEach(() => { if (own === undefined) delete process.env.GIT_CONFIG_GLOBAL; else process.env.GIT_CONFIG_GLOBAL = own; });

    it.each([['nobody has said yes', false], ['the yes is there', true]] as const)('a whole workspace comes by Genie’s own way, with a repository in a repository: %s', async (_when, yes) => {
        await github(['parts.git', {}], ['api.git', { 'lib/parts': 'parts.git' }], ['harbour.agi.git', { 'repos/api': 'api.git', 'repos/parts': 'parts.git' }]);
        process.env.GIT_CONFIG_GLOBAL = join(dir, 'config'); setGitReadPolicy(trustAwarePolicy(() => yes));
        const m = machine(true);
        await m.start(); await m.look();
        const path = join(m.dir, 'harbour.agi');
        expect([m.steps().at(-1), m.tynn.ticks.at(-1)?.message]).toEqual(['ready done', undefined]);
        expect(m.listed).toEqual([{ id: 'harbour', path }]);
        expect(['repos/api', 'repos/parts', 'repos/api/lib/parts'].map((r) => existsSync(join(path, r, 'project.json')))).toEqual([true, true, true]);
        expect(await readdir(m.dir)).toEqual(['harbour.agi']);
        // It is there now, and a repository in it waits for the yes as in any workspace.
        const inside = gitSubmodulesIn(join(path, 'repos', 'api'));
        if (yes) expect((await inside).map((x) => x.path)).toEqual(['lib/parts']); else await expect(inside).rejects.toThrow(GIT_NEEDS_TRUST);
    }, 120_000);

    it('one that cannot be brought whole leaves nothing, and says which step', async () => {
        await github(['parts.git', {}], ['api.git', { 'lib/parts': 'parts.git' }], ['harbour.agi.git', { 'repos/api': 'api.git' }]);
        await rm(join(dir, 'github', 'Quay', 'parts.git'), { recursive: true, force: true, maxRetries: 5 });
        process.env.GIT_CONFIG_GLOBAL = join(dir, 'config');
        const m = machine(true);
        await m.start(); await m.look();
        expect(m.steps().at(-1)).toBe('submodules error');
        expect([m.listed, await readdir(m.dir)]).toEqual([[], []]);
    }, 120_000);

    it('the repository and then the ones in it, with nothing of the access left behind', async () => {
        const sub = join(dir, 'sub'), whole = join(dir, 'whole'), into = join(dir, 'into');
        for (const p of [sub, whole]) { await mkdir(p); git(p, ['init', '--quiet', '--initial-branch=main']); }
        await writeFile(join(sub, 'sub.txt'), 'from the submodule');
        git(sub, ['add', '.']);
        git(sub, commit);
        git(whole, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', slash(sub), 'repos/sub']);
        git(whole, ['config', '-f', '.gitmodules', 'submodule.repos/sub.url', 'https://example.invalid/ada/sub.git']);
        git(whole, ['add', '.']);
        git(whole, commit);
        const auth: GitAuth = { config: [[`url.${slash(whole)}.insteadOf`, 'https://example.invalid/ada/whole.git'], [`url.${slash(sub)}.insteadOf`, 'https://example.invalid/ada/sub.git'], ['protocol.file.allow', 'always'], ['http.https://example.invalid/.extraheader', `AUTHORIZATION: basic ${TOKEN}`]], secrets: [TOKEN] };
        await gitCloneAlone('https://example.invalid/ada/whole.git', into, auth);
        expect(await readdir(join(into, 'repos', 'sub'))).toEqual([]);
        expect(await gitSubmodulesIn(into)).toEqual([{ path: 'repos/sub', url: 'https://example.invalid/ada/sub.git' }]);
        await gitCheckoutSubmodules(into, auth);
        expect(await readFile(join(into, 'repos', 'sub', 'sub.txt'), 'utf8')).toBe('from the submodule');
        for (const config of [join(into, '.git', 'config'), join(into, '.git', 'modules', 'repos', 'sub', 'config')]) {
            const text = await readFile(config, 'utf8');
            expect(text).toContain('example.invalid');
            expect(text).not.toContain(TOKEN);
            expect(text).not.toContain('insteadOf');
        }
        expect(await gitSubmodulesIn(sub)).toEqual([]);
        // One that `.gitmodules` names and the repository does not hold is none: only what git itself has there is gone into.
        git(into, ['config', '-f', '.gitmodules', 'submodule.out.path', '../whole']);
        git(into, ['config', '-f', '.gitmodules', 'submodule.out.url', 'https://example.invalid/ada/out.git']);
        expect((await gitSubmodulesIn(into)).map((x) => x.path)).toEqual(['repos/sub']);
    }, 60_000);

    it('a private one without access fails in words, and waits for nobody', async () => {
        const secret = 'ghs_scrubbed';
        const error = await gitCloneAlone(slash(join(dir, `${secret}.git`)), join(dir, 'nope'), { config: [], secrets: [secret] }).then(() => null, (e: Error) => e);
        expect(error!.message).toContain('***');
        expect(error!.message).not.toContain(secret);
    }, 30_000);

    describe('a connection that stands still', () => {
        const limit = { ...GIT_STALL };
        beforeEach(() => { GIT_STALL.ms = 3_000; GIT_STALL.everyMs = 200; });
        afterEach(() => { Object.assign(GIT_STALL, limit); });
        /** What git runs for an SSH address: a program of ours. It gets its folders as arguments, never as code. */
        const ssh = async (body: string, writes = dir): Promise<GitAuth> => {
            const file = join(dir, 'ssh.mjs');
            await writeFile(file, `import { appendFileSync, writeFileSync } from 'node:fs';\nimport { join } from 'node:path';\nconst [, , dir, writes] = process.argv;\nwriteFileSync(join(dir, 'pid'), String(process.pid));\n${body}\n`);
            return { config: [['core.sshCommand', `"${slash(process.execPath)}" "${slash(file)}" "${slash(dir)}" "${slash(writes)}"`], ['ssh.variant', 'simple']], secrets: [] };
        };
        /** Something arrives every 300 ms, for more than twice as long as a connection may stand still. */
        const SLOWLY = 'let n = 0; const t = setInterval(() => { appendFileSync(join(writes, "arriving"), "x".repeat(1000)); if (++n > 24) { clearInterval(t); console.error("the end of it"); process.exit(1); } }, 300);';
        /** That very ssh: on Windows its number soon belongs to another program, so the number alone says nothing. `null`: the machine could not be read. */
        const sshRuns = async () => { const mark = join(dir, 'pid'); return markedChildRunning(Number(await readFile(mark, 'utf8')), mark); };

        it('is ended with all it started, in words, and does not hold up the next', async () => {
            const from = Date.now();
            const error = await gitCloneAlone('ssh://git@example.invalid/ada/a.git', join(dir, 'still'), await ssh('setInterval(() => {}, 1000);')).then(() => null, (e: Error) => e);
            expect(error!.message).toMatch(/nothing arrived for .*so Genie ended it/);
            expect(Date.now() - from).toBeGreaterThanOrEqual(3_000);
            expect(Date.now() - from).toBeLessThan(25_000);
            await expect.poll(sshRuns, { timeout: 15_000, interval: 250 }).toBe(false);
            await rm(join(dir, 'still'), { recursive: true, force: true, maxRetries: 5 });
        }, 60_000);

        it('one that goes on arriving is not cut, however long it takes', async () => {
            const into = join(dir, 'slow');
            const from = Date.now();
            const error = await gitCloneAlone('ssh://git@example.invalid/ada/a.git', into, await ssh(SLOWLY, join(into, '.git'))).then(() => null, (e: Error) => e);
            expect(Date.now() - from).toBeGreaterThan(6_000);
            expect(error!.message).toContain('the end of it');
        }, 60_000);

        /** A clone with one repository in it, `mid`, already here; `mid` has one in it, `leaf`, which is not. */
        async function twoLevels(): Promise<{ into: string; mid: string; leafGit: string }> {
            const leaf = join(dir, 'leaf'), mid = join(dir, 'mid'), whole = join(dir, 'top'), into = join(dir, 'deep');
            const local = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet'];
            for (const p of [leaf, mid, whole]) { await mkdir(p); git(p, ['init', '--quiet', '--initial-branch=main']); }
            await writeFile(join(leaf, 'leaf.txt'), 'leaf');
            git(leaf, ['add', '.']);
            git(leaf, commit);
            git(mid, [...local, slash(leaf), 'leaf']);
            git(mid, ['config', '-f', '.gitmodules', 'submodule.leaf.url', 'ssh://git@example.invalid/ada/leaf.git']);
            git(mid, ['add', '.']);
            git(mid, commit);
            git(whole, [...local, slash(mid), 'mid']);
            git(whole, commit);
            const auth: GitAuth = { config: [['protocol.file.allow', 'always']], secrets: [] };
            await gitCloneAlone(slash(whole), into, auth);
            await gitCheckoutSubmodules(into, auth);
            return { into, mid: join(into, 'mid'), leafGit: join(into, '.git', 'modules', 'mid', 'modules', 'leaf') };
        }

        it('a repository in a repository in it that goes on arriving is not cut either: git keeps it in the first one’s folder', async () => {
            const { into, mid, leafGit } = await twoLevels();
            const from = Date.now();
            const error = await whileItIsCloned(into, async () => gitCheckoutSubmodules(mid, await ssh(SLOWLY, leafGit))).then(() => null, (e: Error) => e);
            expect(error!.message).toContain('the end of it');
            expect(error!.message).not.toContain('nothing arrived');
            expect(Date.now() - from).toBeGreaterThan(6_000);
        }, 120_000);

        it('and one there that stands still is ended', async () => {
            const { into, mid } = await twoLevels();
            const from = Date.now();
            const error = await whileItIsCloned(into, async () => gitCheckoutSubmodules(mid, await ssh('setInterval(() => {}, 1000);'))).then(() => null, (e: Error) => e);
            expect(error!.message).toMatch(/nothing arrived for .*so Genie ended it/);
            expect(Date.now() - from).toBeLessThan(25_000);
            await expect.poll(sshRuns, { timeout: 15_000, interval: 250 }).toBe(false);
        }, 120_000);
    });
});

/** What genie-host does with it, over the contacts' line to Tynn and the menu its phone door answers. */
describe('in the running host', () => {
    function host(over: { invoke?: null } = {}) {
        const calls: string[] = [], heard: string[] = [], listed: Array<{ id: string; path: string; asleep?: boolean }> = [];
        let assigned: unknown[] = [];
        let open!: (contacts: never) => void;
        const contacts = new Promise<never>((done) => { open = done; });
        const it = startAssignedWorkspaces({
            home: join(dir, 'genie'), tynnHost: HOST, parent: join(dir, 'workspaces'), contacts,
            registry: { listWorkspaces: () => listed, addWorkspace: async (w) => { listed.push({ id: w.id, path: w.path }); } },
            defaultEnvFile: () => '',
            menu: () => (over.invoke === null ? null : { invoke: async (method: string, args: readonly unknown[]) => { calls.push(`${method} ${JSON.stringify(args)}`); if (method === 'workspaces.hibernate') listed[0]!.asleep = true; if (method === 'workspaces.wake') delete listed[0]!.asleep; if (method === 'workspaces.remove') listed.length = 0; return { ok: true }; } }),
            schedule: () => () => {}, log: () => {},
            git: { clone: async (_url, into) => { await mkdir(into, { recursive: true }); }, submodulesIn: async () => [], checkoutSubmodules: async () => {} },
        });
        return {
            it, calls, heard, listed, assign: (next: unknown[]) => { assigned = next; },
            open: () => open({ channel: { on: (event: string) => { heard.push(event); }, onLive: () => { heard.push('live'); } }, call: async (method: string, path: string) => { calls.push(`${method} ${path}`); return { status: 200, body: path === '/workspaces' ? { workspaces: assigned } : path === '/git-credential' ? { credentials: [] } : null }; } } as never),
            openNone: () => open(null as never),
        };
    }
    it('waits for the contacts, hears their channel, and uses the workspace’s own menu', async () => {
        const h = host();
        h.assign([HARBOUR]);
        expect(h.calls).toEqual([]);
        h.open();
        await h.it.opened;
        expect(h.heard.sort()).toEqual(['live', 'workspace.assigned', 'workspace.unassigned']);
        expect(h.listed.map((w) => w.id)).toEqual(['harbour']);
        h.assign([]);
        await h.it.look();
        expect(h.calls.filter((c) => c.startsWith('workspaces.'))).toEqual(['workspaces.hibernate ["harbour"]', 'workspaces.remove ["harbour"]']);
        h.assign([HARBOUR]);
        h.listed.push({ id: 'harbour', path: join(dir, 'workspaces', 'harbour.agi'), asleep: true });
        await h.it.look();
        expect(h.calls).toContain('workspaces.wake ["harbour"]');
        expect(h.calls.some((c) => c.includes('setup-status'))).toBe(false);
        h.it.stop();
    });
    it('while Genie is still starting its menu: nothing is put away, and it is tried again', async () => {
        const h = host({ invoke: null });
        h.assign([HARBOUR]);
        h.open();
        await h.it.opened;
        h.assign([]);
        await h.it.look();
        expect(h.listed.map((w) => w.id)).toEqual(['harbour']);
        h.it.stop();
    });
    it('that ends before the contacts are open, or has none: asks nothing', async () => {
        const ended = host();
        ended.it.stop();
        ended.open();
        await ended.it.opened;
        const none = host();
        none.openNone();
        await none.it.opened;
        expect([ended.calls, ended.heard, none.calls]).toEqual([[], [], []]);
    });
    it('is started by genie-host on a cloud workstation only, and ended with it', async () => {
        const source = await readFile(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(source).toMatch(/const assignedNow = managed \? startAssignedWorkspaces\(\{[^]*?contacts: contactsOpening[^]*?menu: \(\) => phoneApi/);
        expect(source).toMatch(/assignedNow\?\.stop\(\);/);
        expect(source).not.toContain('setup-status');
    });
});
