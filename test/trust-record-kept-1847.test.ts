import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComposedServices } from '../src/main/compose.js';
import { featureSnapshot, handleFeatureAction, type FeatureState } from '../src/main/feature-ipc.js';
import { runtimeDir } from '../src/main/paths.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import type { composeServices } from './helpers/compose-alone.js';
import { composeTracker } from './support/compose-tracker.js';

/*
 * THE RECORD OF THE WORKSPACES THE PERSON TRUSTED LASTS (Tynn #1847): one that cannot be read for the moment, or is damaged, is not
 * written over. Through the real composition and a real folder; only what another program does to the file is the test's.
 */
const held = vi.hoisted(() => ({ reads: 0, move: false, stat: false, real: null as unknown as typeof import('node:fs/promises') }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    held.real = real;
    const mine = (path: unknown): boolean => String(path).endsWith('workspace-trust.json');
    const refuse = (): never => { throw Object.assign(new Error('EBUSY: held by the test'), { code: 'EBUSY' }); };
    const over = {
        readFile: async (path: never, ...rest: never[]) => { if (mine(path) && held.reads > 0) { held.reads -= 1; refuse(); } return real.readFile(path, ...rest); },
        stat: async (path: never, ...rest: never[]) => { if (held.stat && String(path).includes('workspace-trust.json.')) refuse(); return real.stat(path, ...rest); },
        rename: async (from: never, to: never) => { if (held.move && mine(from)) refuse(); return real.rename(from, to); },
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

const opened: string[] = [];
const pty: PtyPort = {
    open: (o) => { opened.push(o.command ?? ''); return { id: `term_${opened.length}`, pid: 1, shell: 'sh', scrollback: '' }; },
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
};
const composed = composeTracker();
let dir: string, home: string, services: ComposedServices, workspaces: Array<{ id: string; path: string }>;
async function launch(): Promise<void> {
    opened.length = 0;
    services = await composed.compose({
        userData: home, pty, v1Settings: () => null, caddyBin: '/opt/genie/runtime/caddy', frontDoorPort: 0, phpWorkers: 1,
        hostsIo: { read: async () => '', write: async () => {}, stage: async () => ({ command: 'cp', args: [] }) },
        elevate: async () => ({ ok: true }), hostsDebounceMs: 1, frontDoorPorts: { probe: async () => 'free', holder: async () => null },
        workspaces: () => workspaces,
        mcpEndpoint: () => ({ url: 'http://127.0.0.1:43127/mcp', token: 'abc' }), mcpTools: () => [{ name: 'imDone', description: 'x' }],
    } as Parameters<typeof composeServices>[0]);
    await new Promise<void>((done) => setTimeout(done, 25));
}
const relaunch = async () => { await services.shutdown(); await launch(); };
const ran = () => opened.some((c) => c.includes('serve-it'));
const site = async () => (await featureSnapshot(services, { toolStatuses: null, knowledgeQuery: '' } as FeatureState)).hosting!.sites[0]!;
const startIt = async () => { await handleFeatureAction(services, { kind: 'hosting.startSite', siteId: (await site()).id }, { toolStatuses: null, knowledgeQuery: '' } as FeatureState); };
const trustIt = () => handleFeatureAction(services, { kind: 'workspace.trust', workspaceId: 'acme', workspacePath: join(dir, 'acme') }, { toolStatuses: null, knowledgeQuery: '' } as FeatureState);
const record = () => join(runtimeDir(home), 'workspace-trust.json');
const text = async () => held.real.readFile(record(), 'utf8');
const asides = () => readdirSync(runtimeDir(home)).filter((name) => name.startsWith('workspace-trust.json.') && !name.endsWith('.tmp'));
const ALWAYS = 1_000_000;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1847t-'));
    home = join(dir, 'home');
    await mkdir(join(dir, 'acme'), { recursive: true });
    await writeFile(join(dir, 'acme', 'project.json'), JSON.stringify({ name: 'Acme', sites: { k1: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'web', genName: 'web.gen', command: ['serve-it', '--port=9000'] } } }), 'utf8');
    workspaces = [{ id: 'acme', path: join(dir, 'acme') }];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The first launch with a record: this workspace is trusted in it.
    await launch();
});
afterEach(async () => {
    held.reads = 0; held.move = false; held.stat = false;
    await composed.shutdownAll();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
});

describe('the record of what is trusted here', { timeout: 60_000 }, () => {
    it('held by another program for a moment at the start: nothing is asked again', async () => {
        expect(ran(), 'CONTROL').toBe(true);
        held.reads = 2;
        await relaunch();
        expect([ran(), (await site()).firstStart, asides()]).toEqual([true, undefined, []]);
    });

    it('held for as long as Genie starts: nothing is trusted for now, the record stays as it is, and a save once it is free keeps all of it', async () => {
        const was = await text();
        held.reads = ALWAYS;
        await relaunch();
        expect([ran(), (await site()).firstStart !== undefined]).toEqual([false, true]);
        expect([await text(), asides()]).toEqual([was, []]);
        await startIt();
        expect([ran(), await text()], 'it runs, and the record is not written over').toEqual([true, was]);
        held.reads = 0;
        await trustIt();
        await services.shutdown();
        const now = JSON.parse(await text()) as { carried: string[]; sites: object; workspaces: object };
        expect([now.carried, Object.keys(now.sites), Object.keys(now.workspaces)]).toEqual([['acme'], ['acme/k1'], ['acme']]);
        await launch();
        expect(ran()).toBe(true);
    });

    it('a yes the person gives while it cannot be read is refused, not half kept', async () => {
        const was = await text();
        held.reads = ALWAYS;
        await relaunch();
        await expect(trustIt()).rejects.toThrow(/could not be read/);
        expect(await text()).toBe(was);
    });

    it('damaged, and it cannot be set aside: it is not written over; once it can be, it is beside its place', async () => {
        await services.shutdown();
        await writeFile(record(), '{ not json');
        held.move = true;
        await launch();
        expect(await text()).toBe('{ not json');
        await startIt();
        expect(await text()).toBe('{ not json');
        held.move = false;
        await trustIt();
        await services.shutdown();
        expect(asides()).toHaveLength(1);
        expect(await held.real.readFile(join(runtimeDir(home), asides()[0]!), 'utf8')).toBe('{ not json');
        expect(Object.keys((JSON.parse(await text()) as { sites: object }).sites)).toEqual(['acme/k1']);
        await launch();
    });

    it('there is none, and an earlier one was set aside beside its place: each site waits', async () => {
        for (const name of ['workspace-trust.json.unreadable', 'workspace-trust.json.corrupt-1']) {
            await services.shutdown();
            await held.real.rename(record(), join(runtimeDir(home), name));
            await launch();
            expect([ran(), (await site()).firstStart !== undefined], name).toEqual([false, true]);
            expect((JSON.parse(await text()) as { carried: string[] }).carried, name).toEqual([]);
            await services.shutdown();
            await held.real.rm(join(runtimeDir(home), name));
            await launch();
        }
    });

    it('whether the first place is taken cannot be told for the moment: the one that may be there keeps it', async () => {
        await services.shutdown();
        await writeFile(`${record()}.unreadable`, 'the first');
        await writeFile(record(), '{ not json');
        held.stat = true;
        await launch();
        expect(await held.real.readFile(`${record()}.unreadable`, 'utf8')).toBe('the first');
        expect(asides()).toHaveLength(2);
    });

    it('read again with something the person did: what it says of the workspace is shown, and its site starts', async () => {
        held.reads = ALWAYS;
        await relaunch();
        const trusted = () => services.workspaceTrust.entries().find((w) => w.workspaceId === 'acme')?.trusted;
        await expect.poll(trusted).toBe(false);
        expect(ran()).toBe(false);
        held.reads = 0;
        await startIt();
        await expect.poll(trusted, { timeout: 10_000 }).toBe(true);
        await expect.poll(ran).toBe(true);
    });

    it('whole, and not one this Genie knows: set aside too, and a second one does not take the first one’s place', async () => {
        for (const version of [2, 3]) {
            await services.shutdown();
            await writeFile(record(), JSON.stringify({ version, carried: ['acme'] }));
            await launch();
        }
        const kept = await Promise.all(asides().map(async (name) => (JSON.parse(await held.real.readFile(join(runtimeDir(home), name), 'utf8')) as { version: number }).version));
        expect(kept.sort()).toEqual([2, 3]);
        expect(existsSync(record())).toBe(true);
    });
});
