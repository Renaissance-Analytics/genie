import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { composeServices } from './helpers/compose-alone.js';
import { type ComposedServices } from '../src/main/compose.js';
import { featureSnapshot, type FeatureState } from '../src/main/feature-ipc.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import type { EngineStatusView } from '../src/core/engine-reconcile.js';

/**
 * A SITE'S STATE REACHES THE WINDOW PROMPTLY (genie#1393). The owner, after clicking Retry: "after a minute or so the ui
 * refreshed to show me it was running". The site had answered within seconds of the restart.
 *
 * Measured cause, in this file:
 *
 * 1. EVERY snapshot, the click's own answer and every push, waited for Docker: `docker version`, then one `docker
 *    container inspect` per engine, each allowed 20 s (DOCKER_QUERY_TIMEOUT_MS). The Hosting tab's state was hostage to
 *    Docker, which is slowest exactly when Genie has just started a dozen sites.
 * 2. The snapshots raced. The click's answer (built when the site was `starting`) could land AFTER the push built when
 *    it answered (`running`), and the window kept whichever came last, so it showed `starting` until something else
 *    happened to push. Every supervisor transition started another snapshot, each spawning its own Docker reads, so at
 *    boot there were dozens at once.
 */

const pty: PtyPort = {
    open: (o) => ({ id: `term_${Math.random()}`, pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
    write: () => true, resize: () => true, kill: () => true, scrollback: () => '',
    onData: () => () => {}, onExit: () => () => {},
};

let dir: string;
let services: ComposedServices;
const state = (): FeatureState => ({ toolStatuses: null, knowledgeQuery: '' });

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-feature-push-'));
    await mkdir(join(dir, 'acme'), { recursive: true });
    await writeFile(join(dir, 'acme', 'project.json'), `${JSON.stringify({ name: 'acme', repos: [] }, null, 2)}\n`, 'utf8');
    services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0, docker: async () => ({ stdout: '', exitCode: 0 }), workspaces: () => [{ id: 'acme', path: join(dir, 'acme') }], portFree: async () => true });
});

afterEach(async () => {
    await services.shutdown();
    await rm(dir, { recursive: true, force: true });
});

const PG = { id: 'pg', engine: 'postgres' } as unknown as EngineStatusView['instance'];
/** The one service there is, which nobody changes. */
const ONLY_PG = { list: () => [PG], changeMark: () => 0 } as unknown as ComposedServices['engines'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a snapshot never waits on a slow Docker for long (genie#1393)', () => {
    it('MEASURED: with Docker taking 4 s, a snapshot after the first comes back within the wait (not 4 s), carrying the last read', async () => {
        let slow = false;
        const reads: string[] = [];
        const s = { ...services, engines: ONLY_PG, engineStatuses: async (): Promise<EngineStatusView[]> => {
            reads.push(slow ? 'slow' : 'fast');
            if (slow) await sleep(4_000);
            return [{ instance: PG, status: slow ? 'exited' : 'running' }];
        } } as ComposedServices;
        const late: number[] = [];
        const ports = { engineStatusWaitMs: 300, onEngineStatusesLate: () => { late.push(Date.now()); } };
        const first = await featureSnapshot(s, state(), ports);
        expect(first.services!.instances).toEqual([{ instance: PG, status: 'running' }]);
        slow = true;
        const t0 = Date.now();
        const second = await featureSnapshot(s, state(), ports);
        const took = Date.now() - t0;
        expect(took).toBeLessThan(1_500);
        // The last read Docker gave, not a made-up status.
        expect(second.services!.instances).toEqual([{ instance: PG, status: 'running' }]);
        // When Docker does answer, a fresh push is asked for, so the Services tab catches up.
        await sleep(4_300);
        expect(late).toHaveLength(1);
        const third = await featureSnapshot({ ...s, engineStatuses: async () => [{ instance: PG, status: 'exited' as const }] } as ComposedServices, state(), ports);
        expect(third.services!.instances).toEqual([{ instance: PG, status: 'exited' }]);
    }, 15_000);

    it('as Genie runs it: a Docker that takes well over a second does not make every picture take as long (Tynn #1629)', async () => {
        let slow = false;
        const s = { ...services, engines: ONLY_PG, engineStatuses: async (): Promise<EngineStatusView[]> => {
            if (slow) await sleep(1_400);
            return [{ instance: PG, status: slow ? 'exited' : 'running' }];
        } } as ComposedServices;
        let late = 0;
        const ports = { onEngineStatusesLate: () => { late += 1; } };
        await featureSnapshot(s, state(), ports);
        slow = true;
        const at = performance.now();
        await featureSnapshot(s, state(), ports);
        expect(performance.now() - at).toBeLessThan(1_000);
        await sleep(1_600);
        expect(late).toBe(1);
    });

    describe('what stands on the page until a slow Docker has answered (Tynn #1629)', () => {
        const DOWN = { state: 'down', why: 'down', reason: 'Docker is not running', canStart: true } as never;
        const rig = (): { s: ComposedServices; set: (p: { view?: unknown; status?: EngineStatusView['status']; ms?: number }) => void; late: () => number; ports: object } => {
            let view: unknown = null, status: EngineStatusView['status'] = 'running', ms = 0, late = 0;
            const s = { ...services, engines: ONLY_PG, dockerView: () => view, engineStatuses: async (): Promise<EngineStatusView[]> => {
                const now = status;
                if (ms > 0) await sleep(ms);
                return [{ instance: PG, status: now, ...(now === 'docker-not-running' ? { note: 'Docker is not running' } : {}) }];
            } } as unknown as ComposedServices;
            return { s, set: (p) => { if ('view' in p) view = p.view; status = p.status ?? status; ms = p.ms ?? ms; }, late: () => late, ports: { engineStatusWaitMs: 50, onEngineStatusesLate: () => { late += 1; } } };
        };
        const shown = async (r: ReturnType<typeof rig>) => (await featureSnapshot(r.s, state(), r.ports)).services!;

        it('the last known state: a service that runs is not said to be down while it is asked again', async () => {
            const r = rig();
            await shown(r);
            r.set({ ms: 400 });
            const now = await shown(r);
            expect(now.instances).toEqual([{ instance: PG, status: 'running' }]);
            expect(now.docker).toBeUndefined();
        });

        it('once Docker has started, no service still says that it is not running: its state is being read', async () => {
            const r = rig();
            r.set({ view: DOWN, status: 'docker-not-running' });
            expect((await shown(r)).instances[0]!.status).toBe('docker-not-running');
            r.set({ view: null, status: 'running', ms: 400 });
            expect((await shown(r)).instances).toEqual([{ instance: PG, status: 'reading', note: 'Docker has started. Genie is reading this service’s state.' }]);
            await sleep(600);
            expect(r.late()).toBe(1);
            r.set({ ms: 0 });
            expect((await shown(r)).instances).toEqual([{ instance: PG, status: 'running' }]);
        });

        it('and when Docker was gone again by then, the page is told so, not left at reading', async () => {
            const r = rig();
            r.set({ view: DOWN, status: 'docker-not-running' });
            await shown(r);
            r.set({ view: null, ms: 400 });
            await shown(r);
            await sleep(600);
            expect(r.late()).toBe(1);
        });

        it('Docker started while it was still being asked: what it was asked before that does not count as its state now', async () => {
            const r = rig();
            r.set({ view: DOWN, status: 'docker-not-running' });
            await shown(r);
            r.set({ ms: 200 });
            await shown(r);
            r.set({ view: null });
            await sleep(400);
            r.set({ status: 'running', ms: 300 });
            expect((await shown(r)).instances[0]!.status).toBe('reading');
            await sleep(500);
            expect(r.late()).toBeGreaterThan(0);
            r.set({ ms: 0 });
            expect((await shown(r)).instances).toEqual([{ instance: PG, status: 'running' }]);
        });

        it('while Docker is still down, it says so', async () => {
            const r = rig();
            r.set({ view: DOWN, status: 'docker-not-running' });
            await shown(r);
            r.set({ ms: 400 });
            expect((await shown(r)).instances[0]!.status).toBe('docker-not-running');
        });
    });

    it('a late answer that changes NOTHING asks for no push: a Docker that is merely slow must not push forever (each push reads it again)', async () => {
        let slow = false;
        const s = { ...services, engines: ONLY_PG, engineStatuses: async (): Promise<EngineStatusView[]> => {
            if (slow) await sleep(800);
            return [{ instance: PG, status: 'running' }];
        } } as ComposedServices;
        const late: number[] = [];
        const ports = { engineStatusWaitMs: 100, onEngineStatusesLate: () => { late.push(Date.now()); } };
        await featureSnapshot(s, state(), ports);
        slow = true;
        await featureSnapshot(s, state(), ports);
        await sleep(1_000);
        expect(late).toEqual([]);
    });

    it('POSITIVE CONTROL: a Docker that answers within the wait is read fresh, every snapshot', async () => {
        let n = 0;
        const s = { ...services, engines: ONLY_PG, engineStatuses: async (): Promise<EngineStatusView[]> => [{ instance: PG, status: ++n % 2 ? 'running' : 'exited' }] } as ComposedServices;
        const ports = { engineStatusWaitMs: 300 };
        expect((await featureSnapshot(s, state(), ports)).services!.instances[0]!.status).toBe('running');
        expect((await featureSnapshot(s, state(), ports)).services!.instances[0]!.status).toBe('exited');
    });
});

describe('snapshots are ordered (genie#1393)', () => {
    it('every snapshot carries a sequence number taken when it STARTED, so the window can drop one older than what it shows', async () => {
        // The older one is held on its Docker read; the newer one, started after it, finishes FIRST. A number taken at the
        // end would order them backwards.
        let release: () => void = () => {};
        const held = { ...services, engineStatuses: () => new Promise<EngineStatusView[]>((r) => { release = () => r([]); }) } as ComposedServices;
        const quick = { ...services, engineStatuses: async (): Promise<EngineStatusView[]> => [] } as ComposedServices;
        const older = featureSnapshot(held, state(), { engineStatusWaitMs: 60_000 });
        const newer = await featureSnapshot(quick, state(), { engineStatusWaitMs: 60_000 });
        release();
        const old = await older;
        expect(typeof old.seq).toBe('number');
        expect(newer.seq!).toBeGreaterThan(old.seq!);
    });

    it('the window keeps the NEWER snapshot whichever lands last (renderer newestSnapshot)', async () => {
        const { newestSnapshot } = await import('../src/renderer/features.js');
        const a = { seq: 5 } as never;
        const b = { seq: 7 } as never;
        expect(newestSnapshot(a, b)).toBe(b);
        expect(newestSnapshot(b, a)).toBe(b);
        // A snapshot with no number (a remote host on an older Genie) is taken as it comes.
        expect(newestSnapshot(b, { seq: undefined } as never)).toEqual({ seq: undefined });
    });

    it('the window applies pushes AND the click\'s own answer through newestSnapshot (App.tsx)', () => {
        const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
        const hook = readFileSync(new URL('../src/renderer/use-features.ts', import.meta.url), 'utf8');
        expect(hook).toMatch(/features\.subscribe\(\(d\) => \{ if \(live\) setData\(\(cur\) => newestSnapshot\(cur, d\)\)/);
        expect(app).toMatch(/onFeature=\{\(action\) =>[\s\S]{0,400}?shownHost\.act\(action\)/);
        expect(hook).toMatch(/setData\(\(cur\) => withAnswer\(cur, answer\)\)/);
    });
});

describe('pushes are one at a time, the latest state always last (core/latest-push.ts)', () => {
    it('pushes during a build coalesce into ONE more build, deliveries keep order, and the last delivered is the newest state', async () => {
        const { LatestPush } = await import('../src/core/latest-push.js');
        let version = 0;
        const builds: number[] = [];
        const delivered: number[] = [];
        const push = new LatestPush<number>({
            build: async () => { const v = version; builds.push(v); await sleep(50); return v; },
            deliver: (v) => { delivered.push(v); },
        });
        version = 1; push.request();
        version = 2; push.request();
        version = 3; push.request();
        version = 4; push.request();
        await sleep(250);
        expect(builds).toEqual([1, 4]);
        expect(delivered).toEqual([1, 4]);
        // Idle again: the next request builds at once.
        version = 5; push.request();
        await sleep(100);
        expect(delivered).toEqual([1, 4, 5]);
    });

    it('a build that throws does not stop later pushes', async () => {
        const { LatestPush } = await import('../src/core/latest-push.js');
        let fail = true;
        const delivered: string[] = [];
        const push = new LatestPush<string>({ build: async () => { if (fail) throw new Error('boom'); return 'ok'; }, deliver: (v) => { delivered.push(v); }, onError: () => {} });
        push.request();
        await sleep(20);
        fail = false;
        push.request();
        await sleep(20);
        expect(delivered).toEqual(['ok']);
    });

    it('the host owner pushes through LatestPush, and asks again when Docker answers late', () => {
        const owner = readFileSync(new URL('../src/main/features-host.ts', import.meta.url), 'utf8');
        expect(owner).toContain('readonly #push: LatestPush<FeatureData>;');
        expect(owner).toContain('this.#push = new LatestPush({ build: () => this.#snapshot(emptyState()), deliver: data => {');
        expect(owner).toContain('if (!this.#closed) for (const listener of this.#listeners) listener(data);');
        expect(owner).toContain('#changed(): void { if (this.#closed) return; this.#lookOnce(); if (this.#listeners.size > 0) this.#push.request(); }');
        expect(owner).toMatch(/onEngineStatusesLate: \(\) => this\.#changed\(\)/);
        // Every client hears the push through RemoteHost, from genie-host's HostFeatures; the engine link's own
        // features.invalidated event is retired with the engine.features route (Tynn #898 step 2e-2).
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/phoneApi = hostAloneApi\(\{\s*hostName: hostname\(\),\s*features: hostFeatures,/);
        expect(host).not.toContain('engine.featuresChanged(');
    });
});
