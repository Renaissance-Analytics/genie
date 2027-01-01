import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureAction } from '../src/renderer/features.js';
import { EnvelopeSites } from '../src/main/envelope-sites-host.js';
import { ProcessBook } from '../src/main/process-book.js';
import { ProcessSupervisor } from '../src/main/process-supervisor.js';
import { SiteManager } from '../src/main/site-manager.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { CALLER_A, CALLER_B, deferred, workspaceCallerFixture, type WorkspaceCallerFixture } from './helpers/features-host-workspace-caller.js';

/**
 * STOP AND START OF THE SAME THING (Tynn #1285). A Stop waits for nothing, so what is asked of the same thing after it waits for it; and
 * what was asked before it, and has not started yet, does not start a moment later. The supervisor, the books and the engines are real.
 */
const steps = async () => { for (let i = 0; i < 40; i += 1) await new Promise<void>((done) => { setImmediate(done); }); };

describe('asked of the host', () => {
    let f: WorkspaceCallerFixture; let id: string;
    beforeEach(async () => { f = await workspaceCallerFixture(); id = (await f.seedEngine()).id; });
    afterEach(async () => { f.docker.holding.clear(); await f.settle(); vi.restoreAllMocks(); await f.close(); });
    const docker = (command: string) => f.dockerCalls.filter((c) => c[0] === command).length;
    const engine = async () => (await f.hosting.engines.status(id)).state;
    /** `docker stop` and `docker start` take their time until they are let. */
    const hold = (command: 'start' | 'stop') => { const wait = deferred(); f.docker.holding.set(command, wait.promise); return () => { f.docker.holding.delete(command); wait.resolve(); }; };
    const START = (): FeatureAction => ({ kind: 'services.start', serviceId: id }), STOP = (): FeatureAction => ({ kind: 'services.stop', serviceId: id });

    it.each([['the same window', CALLER_A], ['another window', CALLER_B]])('Start pressed in %s while a slow Stop is under way begins after it, and it ends running', async (_where, caller) => {
        const starts = docker('start'), release = hold('stop'), stopping = f.act(STOP());
        await vi.waitFor(() => { expect(docker('stop')).toBe(1); });
        const starting = f.act(START(), caller); await steps();
        expect([docker('start') - starts, await engine()]).toEqual([0, 'running']);
        release(); await Promise.all([stopping, starting]);
        expect([docker('start') - starts, await engine()]).toEqual([1, 'running']);
    });
    it('a site too: Start pressed while its slow Stop is under way begins after it, and it ends running (Tynn #1530)', async () => {
        const site = await f.seedManagedSite(), stop = f.hosting.envelopeSites.stop.bind(f.hosting.envelopeSites), slow = deferred(), order: string[] = [];
        vi.spyOn(f.hosting.envelopeSites, 'stop').mockImplementation(async (...args) => { order.push('stop'); await slow.promise; const done = await stop(...args); order.push('stopped'); return done; });
        const start = f.hosting.envelopeSites.start.bind(f.hosting.envelopeSites);
        vi.spyOn(f.hosting.envelopeSites, 'start').mockImplementation((...args) => { order.push('start'); return start(...args); });
        const stopping = f.act({ kind: 'hosting.stopSite', siteId: site.id }), starting = f.act({ kind: 'hosting.startSite', siteId: site.id }, CALLER_B);
        await steps();
        expect(order).toEqual(['stop']);
        slow.resolve(); await Promise.all([stopping, starting]);
        expect([order, f.hosting.sites.get(site.id)?.state]).toEqual([['stop', 'stopped', 'start'], 'running']);
    });
    it('nothing else waits for that Stop, not even what the same window asks after its Start', async () => {
        const release = hold('stop'), stopping = f.act(STOP()), starting = f.act(START());
        await f.act({ kind: 'settings.set', key: 'publisher_checks_off', value: true });
        expect(f.settings.get('publisher_checks_off')).toBe(true);
        release(); await Promise.all([stopping, starting]);
        expect(await engine()).toBe('running');
    });
    it('a Stop that fails holds nothing: the Start after it goes on', async () => {
        const release = hold('stop'), stopping = f.act(STOP()).catch((error: Error) => error.message), starting = f.act(START());
        f.docker.down = true; release(); expect(await stopping).toContain('unavailable'); f.docker.down = false;
        await starting.catch(() => undefined); await f.act(START());
        expect(await engine()).toBe('running');
    });
    it('a Start that still waits its turn when Stop is pressed does not start later', async () => {
        await f.act(STOP());
        // It waits for what another window asked of the same engine, and for nothing else (Tynn #1369).
        const starts = docker('start'), release = hold('start'), first = f.act(START()).catch(() => undefined);
        await vi.waitFor(() => { expect(docker('start') - starts).toBe(1); });
        const starting = f.act(START(), CALLER_B).then(() => 'started', (error: Error) => error.message); await steps();
        await f.act(STOP()); release(); await first;
        expect([await starting, docker('start') - starts, await engine()]).toEqual(['It was stopped before it had started', 1, 'exited']);
    });
    it('a kept process: Start and Stop pressed at once end stopped, and it stays stopped', async () => {
        const { id: processId } = await f.seedProcess(); await f.act({ kind: 'hosting.stopProcess', processId });
        const starting = f.act({ kind: 'hosting.startProcess', processId }).catch(() => undefined);
        await f.act({ kind: 'hosting.stopProcess', processId }); await starting; await steps();
        expect([f.supervisor.status(processId)?.state, (await f.bookFile()).processes.map((p) => p.wanted)]).toEqual(['stopped', [false]]);
    });
    it('an engine stopped while it starts ends stopped', async () => {
        await f.act(STOP());
        const starts = docker('start'), release = hold('start'), starting = f.act(START()).then(() => 'started', (error: Error) => error.message);
        await vi.waitFor(() => { expect(docker('start') - starts).toBe(1); });
        await f.act(STOP()); release();
        expect(await starting).toMatch(/was stopped before it had started/);
        expect(await engine()).toBe('exited');
    });
    it('CONTROL: started again in another window meanwhile, it keeps running', async () => {
        await f.act(STOP());
        const starts = docker('start'), release = hold('start'), starting = f.act(START()).catch(() => undefined);
        await vi.waitFor(() => { expect(docker('start') - starts).toBe(1); });
        await f.act(STOP()); const again = f.act(START(), CALLER_B); await steps();
        // The same engine's first Start is still at it: this one waits for its end (Tynn #1369), then starts it.
        expect(docker('start') - starts).toBe(1);
        release(); await Promise.all([starting, again]);
        expect([docker('start') - starts, await engine()]).toEqual([2, 'running']);
    });
});

describe('with the real supervisor', () => {
    function pty() {
        const opened: string[] = [], live = new Set<string>();
        const port: PtyPort = { open: (o) => { opened.push(o.command ?? ''); const id = `t${opened.length}`; live.add(id); return { id, pid: 1, shell: 'sh', scrollback: '' }; },
            write: () => true, resize: () => true, kill: (id) => live.delete(id), scrollback: () => '', onData: () => () => {}, onExit: () => () => {} };
        return { opened, live, supervisor: new ProcessSupervisor(port, { now: () => 0, schedule: () => () => {} }) };
    }
    async function site() {
        const p = pty(), file = join('/ws', 'project.json'); let gate: Promise<void> | null = null, next = 4100, stops: string[] = [], record: unknown = null;
        const manifest = JSON.stringify({ name: 'Acme', sites: { k1: { repo: '', runMode: 'host', kind: 'http', enabled: true, name: 'web', genName: 'web.gen', command: ['serve-it', '--port=9000'] } } });
        const sites = new SiteManager({ supervisor: p.supervisor, allocatePort: () => ++next, caddyBin: '/opt/caddy', configDir: '/cfg', writeConfig: () => {}, phpWorkers: 1 });
        const envelope = new EnvelopeSites(sites, {
            fs: { readText: async (path) => (path === file ? manifest : null), changeProjectJson: () => Promise.reject(new Error('not asked')), exists: async () => true },
            runState: { load: async () => stops, save: async (s) => { stops = [...s]; } },
            trust: { load: async () => record, save: async (book) => { if (gate) await gate; record = JSON.parse(JSON.stringify(book)); } }, envFor: () => ({}), log: () => {},
        });
        await envelope.sync([]); await envelope.sync([{ id: 'acme', path: '/ws' }]);
        const id = sites.list()[0]!.id;
        return { ...p, envelope, id, state: () => sites.get(id)?.state, stops: () => stops, slowly: () => { const wait = deferred(); gate = wait.promise; return () => { gate = null; wait.resolve(); }; } };
    }
    it.each(['start', 'restart'] as const)('a site stopped in the middle of its %s ends stopped, runs nothing, and is remembered as stopped', async (verb) => {
        const s = await site(), release = s.slowly();
        const starting = s.envelope[verb](s.id, { person: true }).then(() => 'started', (error: Error) => error.message); await steps();
        await s.envelope.stop(s.id); release();
        expect(await starting).toBe('web.gen was stopped before it had started');
        await steps();
        expect([s.state(), s.opened, s.stops()]).toEqual(['stopped', [], ['acme/k1']]);
    });
    it('CONTROL: with no Stop the same start runs it', async () => {
        const s = await site(), release = s.slowly(), starting = s.envelope.start(s.id, { person: true }); await steps();
        expect(s.opened).toEqual([]);
        release(); await starting;
        expect([s.opened.length, s.live.size, s.stops()]).toEqual([1, 1, []]);
    });
    it('and it can be started again after', async () => {
        const s = await site(), release = s.slowly(), starting = s.envelope.start(s.id, { person: true }).catch(() => undefined); await steps();
        await s.envelope.stop(s.id); release(); await starting;
        await s.envelope.start(s.id, { person: true });
        expect([s.opened.length, s.live.size, s.stops()]).toEqual([1, 1, []]);
    });
    it.each(['start', 'restart'] as const)('a kept process stopped in the middle of its %s runs nothing', async (verb) => {
        const dir = await mkdtemp(join(tmpdir(), 'stop-and-start-')), p = pty();
        try {
            const book = await ProcessBook.open(dir, { supervisor: p.supervisor, envFor: () => ({}), asleep: () => false });
            const { id } = await book.create({ workspaceId: 'work', workspacePath: dir, name: 'queue', command: 'worker', restart: 'always' });
            await book.stop(id); const before = p.opened.length;
            const starting = book[verb](id).then(() => 'started', (error: Error) => error.message);
            await book.stop(id);
            expect(await starting).toBe('queue was stopped before it had started');
            expect([p.supervisor.status(id)?.state, p.opened.length - before, p.live.size]).toEqual(['stopped', 0, 0]);
        } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }); }
    });
});
