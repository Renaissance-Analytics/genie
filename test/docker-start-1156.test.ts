import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceInstance } from '../src/core/services.js';
import { DOCKER_QUIT } from '../src/core/docker-keeper.js';
import { dockerApp } from '../src/main/docker-desktop.js';
import { hostingTools } from '../src/main/mcp-tools-hosting.js';
import type { DockerRunner } from '../src/main/service-driver.js';
import { hostingRig, type HostingRig } from './helpers/hosting-rig.js';

/**
 * GENIE STARTS DOCKER WHEN AN ENGINE NEEDS IT (Tynn #1156, issue #843), over genie-host's real hosting: Docker and the app that
 * starts it are fakes that count. What keeps Docker alive when an agent ends is docker-survives-agent-stop-1156.test.ts.
 */

const rigs: HostingRig[] = [];
afterEach(async () => { for (const r of rigs.splice(0).reverse()) await r.close(); });

const PG = 'genie-ws-postgres-17';
const pg: ServiceInstance = { id: 'svc_pg', engine: 'postgres', version: '17', scope: { kind: 'dedicated', workspaceId: 'ws' }, publishedPort: 45123, credentials: { user: 'u', password: 'kept-secret', database: 'd' }, active: true, containerName: PG, volume: 'pg-data', image: 'postgres:17' };

function machine(over: { canStart?: boolean } = {}) {
    const m = { up: true, container: 'running' as 'running' | 'exited', appStarts: 0, containerStarts: 0, ends: [] as Array<(why: string) => void> };
    const run: DockerRunner = async (args) => {
        if (!m.up) return { stdout: 'Cannot connect to the Docker daemon. Is the docker daemon running?', exitCode: 1 };
        if (args[0] === 'version') return { stdout: '29.0.0', exitCode: 0 };
        if (args[0] === 'container' && args[1] === 'inspect') return { stdout: JSON.stringify([{ State: { Status: m.container, StartedAt: 't' } }]), exitCode: 0 };
        if (args[0] === 'start') { m.containerStarts += 1; m.container = 'running'; }
        return { stdout: '', exitCode: 0 };
    };
    const hosting = {
        docker: run,
        engineAnswers: async () => true,
        dockerEvents: (_args: readonly string[], _line: (l: string) => void, onEnd: (why: string) => void) => { m.ends.push(onEnd); return { stop: () => {} }; },
        dockerApp: { canStart: async () => over.canStart ?? true, start: async () => { m.appStarts += 1; m.up = true; }, sleep: () => new Promise<void>((r) => setTimeout(r, 1)) },
    };
    /** Docker is gone, and its event stream with it. */
    const gone = () => { m.up = false; m.container = 'exited'; m.ends.at(-1)!('the connection closed'); };
    return { m, hosting, gone };
}
async function host(x: ReturnType<typeof machine>, more: Record<string, unknown> = {}, home?: string, rig: Pick<NonNullable<Parameters<typeof hostingRig>[0]>, 'toolchain'> = {}) {
    const r = await hostingRig({ ...rig, ...(home ? { home } : {}), docker: x.hosting.docker, hosting: { ...x.hosting, ...more } });
    rigs.push(r);
    return r;
}
/** A home with one engine in it, and the machine it is on. */
async function homeWithEngine(over: { canStart?: boolean } = {}) {
    const x = machine(over);
    const first = await host(x);
    await first.stack.engines.adoptFromV1({ instances: [{ ...pg, adopted: 'v1', slices: { ws: { identifier: 'ws_ws', password: 'slice-pass' } } } as ServiceInstance], record: { at: 'before', sawV1: true, sawDocker: true } });
    return { x, home: first.home, first };
}

describe('a host starts with Docker installed and not running', () => {
    it('it starts Docker once, waits for it, and then starts the engine', async () => {
        const { x, home } = await homeWithEngine();
        x.m.up = false; x.m.container = 'exited';
        const next = await host(x, {}, home);
        const report = await next.stack.engineReconcile;
        expect(x.m.appStarts).toBe(1);
        expect(report.engines).toEqual([{ id: 'svc_pg', outcome: 'started' }]);
    });
    it('SAFE MODE: nothing is started and the tab says so; the person’s Start Docker opens it', async () => {
        const { x, home } = await homeWithEngine();
        x.m.up = false; x.m.container = 'exited';
        const next = await host(x, { safeMode: () => true }, home);
        await next.stack.engineReconcile;
        expect([x.m.appStarts, x.m.containerStarts]).toEqual([0, 0]);
        const features = await next.features();
        expect((await features.snapshot()).services?.docker).toMatchObject({ state: 'down', why: 'held', canStart: true });
        await features.act({ kind: 'services.startDocker' });
        await vi.waitFor(async () => expect((await features.snapshot()).services?.docker ?? null).toBeNull());
        expect([x.m.appStarts, x.m.containerStarts]).toEqual([1, 0]);
    });
    it('no engine wants to run (the person stopped the only one): Docker is left alone', async () => {
        const { x, home, first } = await homeWithEngine();
        await first.stack.stopEngine('svc_pg');
        x.m.up = false; x.m.container = 'exited';
        const next = await host(x, {}, home);
        await next.stack.engineReconcile;
        expect(x.m.appStarts).toBe(0);
    });
    it('Genie cannot start it here (a Linux engine still coming up): it waits, and starts the engine when Docker answers', async () => {
        const { x, home } = await homeWithEngine({ canStart: false });
        x.m.up = false; x.m.container = 'exited';
        const next = await host(x, {}, home);
        expect((await next.stack.engineReconcile).engines).toMatchObject([{ outcome: 'docker-not-running' }]);
        x.m.ends.at(-1)!('no daemon');
        x.m.up = true;
        await vi.waitFor(() => expect(x.m.containerStarts).toBe(1), { timeout: 12_000 });
        expect(x.m.appStarts).toBe(0);
    }, 20_000);
});

describe('Start Docker pressed in the Toolchain or the Inbox, on Linux (Tynn #1629)', () => {
    it('the Services tab says it is starting while the password is asked and Docker comes up, and the engine starts at once after', async () => {
        const { x, home } = await homeWithEngine({ canStart: false });
        x.m.up = false; x.m.container = 'exited';
        let allow!: () => void;
        const allowed = new Promise<void>((r) => { allow = r; });
        const startDocker = vi.fn(async () => { await allowed; x.m.up = true; return { kind: 'started' as const }; });
        const next = await host(x, {}, home, { toolchain: { probe: async () => [], update: async () => ({ kind: 'refused', reason: 'no' }), now: () => 1, startDocker } as never });
        await next.stack.engineReconcile;
        expect(next.stack.dockerView()).toMatchObject({ state: 'down' });
        const features = await next.features();
        const press = features.act({ kind: 'toolchain.startDocker' });
        await vi.waitFor(() => expect(startDocker).toHaveBeenCalledTimes(1));
        expect(next.stack.dockerView()).toMatchObject({ state: 'starting' });
        allow();
        await press;
        expect(next.stack.dockerView()).toBeNull();
        // No event stream said that Docker is back: the press itself did.
        await vi.waitFor(() => expect(x.m.containerStarts).toBe(1), { timeout: 1_000 });
    });
});

describe('Docker goes away while Genie runs', () => {
    /** A host that started beside a Docker already running, with an engine in it. */
    const running = async () => {
        const { x, home } = await homeWithEngine();
        const first = await host(x, {}, home);
        await first.stack.engineReconcile;
        return { x, first };
    };
    it('the person quit it: left closed, an agent’s Start is refused in words, the person’s own Start opens it', async () => {
        const { x, first } = await running();
        x.gone();
        await vi.waitFor(() => expect(first.stack.dockerView()).toMatchObject({ why: 'quit' }));
        await expect(first.stack.startEngine('svc_pg', 'work')).rejects.toThrow(DOCKER_QUIT);
        expect(x.m.appStarts).toBe(0);
        await first.stack.startEngine('svc_pg');
        expect(x.m.appStarts).toBe(1);
        expect(x.m.container).toBe('running');
    });
    it('it went with something Genie ended: started again, and the engine with it', async () => {
        const { x, first } = await running();
        first.stack.processEnded();
        x.gone();
        await vi.waitFor(() => expect([x.m.appStarts, x.m.containerStarts]).toEqual([1, 1]));
    });
    it('no engine when the host started, one taken over since: its Docker going away is heard too', async () => {
        const { x, first } = await homeWithEngine();
        await first.stack.engineReconcile;
        await new Promise((r) => setTimeout(r, 2_500)); // the event stream has stayed open: Docker answers
        x.gone();
        await vi.waitFor(() => expect(first.stack.dockerView()).toMatchObject({ why: 'quit' }));
    });
    it('no engine wants to run: Docker going away starts nothing and says nothing, whatever ended', async () => {
        const { x, first } = await running();
        await first.stack.stopEngine('svc_pg');
        first.stack.processEnded();
        x.gone();
        await new Promise((r) => setTimeout(r, 200));
        expect([x.m.appStarts, first.stack.dockerView()]).toEqual([0, null]);
    });
});

describe('an agent that needs Docker asks Genie', () => {
    const call = async (startDocker: () => Promise<{ ok: true; version: string } | { ok: false; reason: string }>) => {
        const tool = hostingTools({ resolveCaller: () => ({ agentId: 'a', agentName: 'a', workspaceId: 'ws', workspacePath: '/w' }) as never, approve: async () => 'allowed', services: { startDocker } as never, trusted: () => true }).find((t) => t.definition.name === 'services')!;
        return tool.handler({ action: 'startDocker', terminalId: 't' }, { headers: {} } as never);
    };
    it('`services startDocker` starts it and answers once it is up; a refusal is an error with its reason', async () => {
        const good = await call(async () => ({ ok: true, version: '29' }));
        expect(good.isError).toBe(false);
        expect(JSON.parse(good.text)).toMatchObject({ ok: true, docker: 'running' });
        const bad = await call(async () => ({ ok: false, reason: DOCKER_QUIT }));
        expect(bad.isError).toBe(true);
        expect(bad.text).toContain('Genie leaves it closed');
    });
});

describe('how Docker is started, per system', () => {
    const ports = (platform: NodeJS.Platform, files: string[], unit = false) => {
        const ran: string[][] = [];
        return { ran, app: dockerApp({ platform, env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\U\\Local' }, dockerCli: () => null, isFile: (p) => files.includes(p), run: async (b, a) => { ran.push([b, ...a]); return { exitCode: a.includes('cat') ? (unit ? 0 : 1) : 0, stdout: '' }; } }) };
    };
    const EXE = 'C:\\Program Files\\Docker\\Docker\\Docker Desktop.exe';
    it('Windows: handed to the person’s own desktop shell, never a child of Genie’s', async () => {
        const w = ports('win32', [EXE]);
        expect(await w.app.canStart()).toBe(true);
        await w.app.start();
        expect(w.ran).toEqual([['C:\\Windows\\explorer.exe', EXE]]);
    });
    it('Windows without Docker Desktop: not startable, and nothing runs', async () => {
        const w = ports('win32', []);
        expect(await w.app.canStart()).toBe(false);
        await expect(w.app.start()).rejects.toThrow('Docker Desktop was not found');
        expect(w.ran).toEqual([]);
    });
    it('Linux: Docker Desktop’s own user service where there is one; the distro’s engine needs a password, so it is not started by itself', async () => {
        const desktop = ports('linux', [], true);
        expect(await desktop.app.canStart()).toBe(true);
        await desktop.app.start();
        expect(desktop.ran.at(-1)).toEqual(['systemctl', '--user', 'start', 'docker-desktop']);
        expect(await ports('linux', []).app.canStart()).toBe(false);
    });
});
