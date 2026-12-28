import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DockerKeeper, type DockerView } from '../src/core/docker-keeper.js';
import { dockerHow, setupWords, type GenieMailSetup } from '../src/core/genie-mail-inbox.js';
import { mailpitRoutes } from '../src/core/mailpit-name.js';
import { PortAllocator } from '../src/core/port-allocator.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import type { ServiceInstance } from '../src/core/services.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { PersonMail, personMailPort, type PersonMailPort } from '../src/main/feature-mail.js';
import { HostFeatures } from '../src/main/features-host.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import { DOCKER_ASKS, MailSetup, type MailSetupPorts } from '../src/main/mail-setup.js';
import { hostingTools } from '../src/main/mcp-tools-hosting.js';
import { runtimeDir } from '../src/main/paths.js';
import { ServiceDriver, type DockerRunner } from '../src/main/service-driver.js';
import { ServiceRegistry } from '../src/main/service-registry.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { hostingRig, type HostingRig } from './helpers/hosting-rig.js';
import { until } from './helpers/until.js';
import { fakeMailpit, fullMessage, INBOXES, settle } from './inbox-genie-mail-1135.fixtures.js';
import { rmHome } from './helpers/mail.js';

/**
 * GENIE MAIL WORKS BY ITSELF (Tynn #1242). On a workstation whose only shared Mailpit came from Genie 1, the Inbox said its
 * Mailpit was missing, and nothing made one: Genie reads only its own, and only an agent's or the person's `add` made that.
 *
 * Held here (the host; the drawer is genie-mail-own-1242.test.tsx):
 *  1. Genie makes and starts its own, once, on ports nothing else has;
 *  2. NO WORKSPACE'S MAIL CHANGES by it: not one on Genie 1's, not one on its own, not one with none. Genie 1's is untouched;
 *  3. with Docker down nothing is started: it says so, and goes on by itself once Docker answers;
 *  4. the Inbox is told each step, and lists once it is ready.
 *
 * Fixtures name no person, and every credential is invented.
 */
const OWN = 'genie-shared-mailpit-1.30';
const GENIE1 = 'genie-svc-mailpit-1.30';
const PULLED = 'axllent/mailpit:v1.30';

/** `docker create`'s own arguments, as `docker container inspect` gives them back. */
function inspected(args: readonly string[]) {
    const all = (flag: string) => args.flatMap((a, i) => (a === flag ? [args[i + 1]!] : []));
    const PortBindings: Record<string, { HostIp: string; HostPort: string }[]> = {};
    for (const spec of all('-p')) { const [HostIp, HostPort, inner] = spec.split(':'); PortBindings[`${inner}/tcp`] = [{ HostIp: HostIp!, HostPort: HostPort! }]; }
    return {
        Config: { Image: args.find((a) => a.includes('mailpit:'))!, Env: all('-e'), Labels: Object.fromEntries(all('--label').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])) },
        HostConfig: { PortBindings },
    };
}

function fakeDocker(options: { image?: boolean } = {}) {
    const calls: (readonly string[])[] = [];
    const containers = new Map<string, string>([[GENIE1, 'running']]);
    /** What Docker holds of a container beside its state, as `docker container inspect` answers it. */
    const made = new Map<string, Record<string, unknown>>();
    const w = { calls, containers, made, up: true, image: options.image ?? true, pullFails: null as string | null };
    const run: DockerRunner = async (args) => {
        calls.push(args);
        const [cmd, sub] = args;
        if (!w.up) return { stdout: 'Cannot connect to the Docker daemon', exitCode: 1 };
        if (cmd === 'version') return { stdout: '29.0.0', exitCode: 0 };
        if (cmd === 'image' && sub === 'inspect') return w.image ? { stdout: '[{}]', exitCode: 0 } : { stdout: 'No such image', exitCode: 1 };
        if (cmd === 'pull') { if (w.pullFails) return { stdout: w.pullFails, exitCode: 1 }; w.image = true; return { stdout: '', exitCode: 0 }; }
        if (cmd === 'container' && sub === 'inspect') {
            const st = containers.get(args[2]!);
            return st ? { stdout: JSON.stringify([{ Id: `id-of-${args[2]}`, State: { Status: st, StartedAt: 't' }, ...made.get(args[2]!) }]), exitCode: 0 } : { stdout: `Error: No such container: ${args[2]}`, exitCode: 1 };
        }
        if (cmd === 'create') { containers.set(args[2]!, 'created'); made.set(args[2]!, inspected(args)); return { stdout: '', exitCode: 0 }; }
        if (cmd === 'rm') { const name = args.at(-1)!.replace(/^id-of-/, ''); containers.delete(name); made.delete(name); return { stdout: '', exitCode: 0 }; }
        if (cmd === 'start') { containers.set(args[1]!, 'running'); return { stdout: '', exitCode: 0 }; }
        if (cmd === 'stop') { containers.set(args[1]!, 'exited'); return { stdout: '', exitCode: 0 }; }
        return { stdout: '', exitCode: 0 };
    };
    return Object.assign(w, { run, creates: () => calls.filter((c) => c[0] === 'create') });
}

/** Genie 1's shared Mailpit, taken over: ws-alpha is on it. */
const genie1: ServiceInstance = {
    id: 'svc_v1_mailpit-1.30', engine: 'mailpit', version: '1.30', scope: { kind: 'shared' }, publishedPort: 31025, credentials: {}, active: true, adopted: 'v1',
    containerName: GENIE1, slices: { 'ws-alpha': { identifier: 'ws_ws_alpha', password: 'invented-alpha', active: true } }, publishedPorts: { mailpit: 31025, ui: 31026 },
};
/** A workspace's own Mailpit from before Genie Mail: ws-beta's. */
const beta: ServiceInstance = {
    id: 'svc_beta_mailpit', engine: 'mailpit', version: '1.30', scope: { kind: 'dedicated', workspaceId: 'ws-beta' }, publishedPort: 31027,
    credentials: { user: 'genie', password: 'invented-beta', database: 'ws-beta' }, active: true, publishedPorts: { ui: 31028 },
};
const WORKSPACES = ['ws-alpha', 'ws-beta', 'ws-gamma'];
const isOwn = (i: ServiceInstance) => i.engine === 'mailpit' && i.scope.kind === 'shared' && i.adopted !== 'v1';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mail-1242-')); });
afterEach(async () => { await rmHome(dir, { recursive: true, force: true }); });

async function seed(home: string, instances: readonly ServiceInstance[]) {
    await mkdir(runtimeDir(home), { recursive: true });
    await writeFile(join(runtimeDir(home), 'services.json'), JSON.stringify({ instances }), 'utf8');
}
async function registryOver(docker: ReturnType<typeof fakeDocker>, instances: readonly ServiceInstance[] = [genie1, beta], allocatePort?: () => number, password = 'invented-000001') {
    await seed(dir, instances);
    let port = 40_000;
    return ServiceRegistry.open(dir, new ServiceDriver(docker.run), {
        allocatePort: allocatePort ?? (() => ++port), randomPassword: () => password, sleep: async () => {}, now: () => 0,
        mail: { authDir: join(dir, 'auth'), credentialsFor: () => null },
    });
}

describe('1. Genie makes and starts its own', () => {
    it('beside Genie 1’s, which it neither reads nor touches', async () => {
        const docker = fakeDocker();
        const registry = await registryOver(docker);
        expect(registry.mailApiUrl()).toBeNull();
        await registry.ensureMail();
        expect(docker.containers.get(OWN)).toBe('running');
        expect(registry.mailApiUrl()).toMatch(/^http:\/\/127\.0\.0\.1:4000\d$/);
        expect(docker.calls.filter((c) => c.includes(GENIE1))).toEqual([]);
        expect(registry.list().find((i) => i.id === genie1.id)).toEqual(genie1);
        // mail.gen, which Genie 1's apps are given, still leads to Genie 1's.
        expect(mailpitRoutes(registry.list()).filter((r) => r.host === 'mail.gen')).toEqual([{ host: 'mail.gen', target: '127.0.0.1:31026' }]);
    });

    it('once, however often and however many ask', async () => {
        const docker = fakeDocker();
        const registry = await registryOver(docker);
        await Promise.all([registry.ensureMail(), registry.ensureMail()]);
        await registry.ensureMail();
        expect(docker.creates()).toHaveLength(1);
        expect(registry.list().filter(isOwn)).toHaveLength(1);
    });

    it('its ports are none that another engine holds', async () => {
        const docker = fakeDocker();
        let registry: ServiceRegistry | null = null;
        // The real allocator, starting right on Genie 1's ports; the machine itself says they are free (its container is stopped).
        const ports = new PortAllocator({ first: 31025, reserved: () => registry?.reservedPorts() ?? [], isFree: async () => true });
        registry = await registryOver(docker, [genie1, beta], () => ports.next());
        await registry.ensureMail();
        const own = registry.list().find(isOwn)!;
        const mine = [own.publishedPort, own.publishedPorts!.ui!];
        expect(new Set(mine).size).toBe(2);
        for (const taken of [31025, 31026, 31027, 31028]) expect(mine).not.toContain(taken);
        await ports.settled();
    });

    it('stopped: started. Its container gone from Docker: made again, on its ports and its kept data', async () => {
        const docker = fakeDocker();
        const registry = await registryOver(docker);
        await registry.ensureMail();
        const before = registry.list().find(isOwn)!;
        docker.containers.set(OWN, 'exited');
        await registry.ensureMail();
        expect([docker.containers.get(OWN), docker.creates().length]).toEqual(['running', 1]);
        docker.containers.delete(OWN);
        await registry.ensureMail();
        expect([docker.containers.get(OWN), docker.creates().length]).toEqual(['running', 2]);
        expect(docker.creates()[1]).toEqual(docker.creates()[0]);
        expect(registry.list().find(isOwn)).toEqual(before);
    });

    it('says when it downloads and when it starts; an image already here is not downloaded', async () => {
        const steps: string[] = [];
        const docker = fakeDocker({ image: false });
        await (await registryOver(docker)).ensureMail((s) => steps.push(s));
        expect(steps).toEqual(['download', 'start']);
        expect(docker.calls.filter((c) => c[0] === 'pull').map((c) => c[1])).toEqual([PULLED]);
        const again: string[] = [];
        await rmHome(dir, { recursive: true, force: true });
        await (await registryOver(fakeDocker())).ensureMail((s) => again.push(s));
        expect(again).toEqual(['start']);
    });
});

describe('1b. a set-up cut off between making the container and recording it', () => {
    /** Genie made its Mailpit and ended before it was written down: the container is there, and services.json has none of it. */
    async function cutOff(state: 'running' | 'exited' | 'created') {
        const docker = fakeDocker();
        const first = await registryOver(docker);
        await first.ensureMail();
        const was = first.list().find(isOwn)!;
        docker.containers.set(OWN, state);
        docker.calls.length = 0;
        return { docker, was };
    }
    /** The next Genie: other ports and another password come first to hand. */
    const next = (docker: ReturnType<typeof fakeDocker>, instances?: readonly ServiceInstance[]) => { let port = 50_000; return registryOver(docker, instances, () => ++port, 'invented-000002'); };
    /** What was done to a container, reads aside. */
    const changes = (docker: ReturnType<typeof fakeDocker>) => docker.calls.filter((c) => ['create', 'start', 'stop', 'rm', 'rename'].includes(c[0]!)).map((c) => c.join(' '));

    it.each(['running', 'exited'] as const)('%s, it may hold mail: taken up as it is, on its own ports and password, and recorded', async (state) => {
        const { docker, was } = await cutOff(state);
        const registry = await next(docker);
        await registry.ensureMail();
        const own = registry.list().filter(isOwn);
        expect(own).toHaveLength(1);
        expect(own[0]).toMatchObject({ publishedPort: was.publishedPort, publishedPorts: was.publishedPorts, credentials: was.credentials, active: false, slices: {}, mailAuth: true });
        expect(changes(docker)).toEqual([`start ${OWN}`]);
        expect(docker.containers.get(OWN)).toBe('running');
    });

    it('never started, so it never held mail: removed with its volume left, and made anew', async () => {
        const { docker } = await cutOff('created');
        const registry = await next(docker);
        await registry.ensureMail();
        expect(registry.list().find(isOwn)).toMatchObject({ publishedPort: 50_001, publishedPorts: { ui: 50_002 }, credentials: { password: 'invented-000002' } });
        expect(changes(docker).map((c) => c.split(' ').slice(0, 1)[0])).toEqual(['rm', 'create', 'start']);
        expect(changes(docker)[0]).toBe(`rm -f id-of-${OWN}`);
        expect(docker.calls.some((c) => c[0] === 'volume')).toBe(false);
    });

    it('one of that name that is not this Genie’s is never touched, and the refusal names it', async () => {
        type Made = { Config: { Image: string; Labels: Record<string, string> } };
        const others: [string, (m: Made) => void][] = [
            ['no label', (m) => { m.Config.Labels = {}; }],
            ['another Genie’s label', (m) => { for (const k of Object.keys(m.Config.Labels)) m.Config.Labels[k] = 'another'; }],
            ['another image', (m) => { m.Config.Image = 'example/other:1'; }],
        ];
        for (const state of ['running', 'exited', 'created'] as const) for (const [what, change] of others) {
            const { docker } = await cutOff(state);
            change(docker.made.get(OWN) as Made);
            const registry = await next(docker);
            await expect(registry.ensureMail(), `${what}, ${state}`).rejects.toThrow(OWN);
            expect(changes(docker), `${what}, ${state}`).toEqual([]);
            expect(docker.containers.get(OWN)).toBe(state);
            expect(registry.list().filter(isOwn)).toEqual([]);
        }
    });

    it('removed once with its data kept, then cut off while it was made again: the ports it is remembered by are its own, and it is taken up', async () => {
        const docker = fakeDocker();
        const first = await registryOver(docker);
        await first.ensureMail();
        const was = first.list().find(isOwn)!;
        await first.remove(was.id, { deleteData: false });
        // What was written before the second making: no record of the engine, and what is remembered of it.
        const before = await readFile(join(runtimeDir(dir), 'services.json'), 'utf8');
        await first.ensureMail();
        await writeFile(join(runtimeDir(dir), 'services.json'), before, 'utf8');
        docker.calls.length = 0;
        let port = 50_000;
        const registry = await ServiceRegistry.open(dir, new ServiceDriver(docker.run), {
            allocatePort: () => ++port, randomPassword: () => 'invented-000002', sleep: async () => {}, now: () => 0, mail: { authDir: join(dir, 'auth'), credentialsFor: () => null },
            // It runs, so its ports are not free: it holds them itself.
            portFree: async () => false,
        });
        await registry.ensureMail();
        expect(registry.list().find(isOwn)).toMatchObject({ publishedPort: was.publishedPort, publishedPorts: was.publishedPorts, credentials: was.credentials });
        expect(changes(docker)).toEqual([`start ${OWN}`]);
    });

    it('it ran, and another engine has its port since: left as it is, and said', async () => {
        const { docker, was } = await cutOff('exited');
        const registry = await next(docker, [genie1, { ...beta, publishedPort: was.publishedPort }]);
        await expect(registry.ensureMail()).rejects.toThrow(OWN);
        expect(changes(docker)).toEqual([]);
    });
});

describe('2. no workspace’s mail changes', () => {
    it('on Genie 1’s, on its own, or on none: the same env, and the same engine chosen, before and after', async () => {
        const registry = await registryOver(fakeDocker());
        const look = () => WORKSPACES.map((ws) => ({ ws, env: registry.envFor(ws), chosen: registry.choices(ws).map((c) => c.chosen?.id ?? null), candidates: registry.choices(ws).flatMap((c) => c.candidates.map((x) => x.instance.id)) }));
        const before = look();
        // CONTROL: the gauge sees mail where there is some.
        expect([before[0]!.env.MAIL_PORT, before[1]!.env.MAIL_PORT, before[2]!.env.MAIL_PORT]).toEqual(['31025', '31027', undefined]);
        await registry.ensureMail();
        expect(registry.list().filter(isOwn)).toHaveLength(1);
        expect(look()).toEqual(before);
        expect(WORKSPACES.filter((ws) => registry.usesSharedMail(ws))).toEqual([]);
    });

    it('a workspace that ASKS for mail gets Genie’s own, and no other does; one on Genie 1’s stays there', async () => {
        const registry = await registryOver(fakeDocker());
        await registry.ensureMail();
        const own = registry.list().find(isOwn)!;
        const ask = (workspaceId: string) => registry.add({ engine: 'mailpit', major: '1.30', scope: { kind: 'shared' }, consent: true, workspaceId });
        expect(await ask('ws-gamma')).toMatchObject({ kind: 'exists', instance: { id: own.id } });
        expect(registry.envFor('ws-gamma').MAIL_PORT).toBe(String(own.publishedPort));
        expect(await ask('ws-alpha')).toMatchObject({ kind: 'exists', instance: { id: genie1.id } });
        expect(registry.envFor('ws-alpha').MAIL_PORT).toBe('31025');
        expect(registry.envFor('ws-beta').MAIL_PORT).toBe('31027');
        expect(WORKSPACES.filter((ws) => registry.usesSharedMail(ws))).toEqual(['ws-gamma']);
    });
});

/** Whatever was under way has gone as far as it goes without a clock. */
const calm = async () => { await settle(); await settle(); };
/** The set-up over a fake Docker and a fake engine, on a clock of its own. */
function setupWorld(over: { docker?: DockerView | null; stopped?: boolean } = {}) {
    const listeners = new Set<() => void>();
    const w = {
        view: over.docker ?? null as DockerView | null, stopped: over.stopped ?? false, clock: 1_000, ensured: 0, looks: 0, answers: true, fails: null as string | null,
        naps: [] as { ms: number; go: () => void }[],
        docker: (v: DockerView | null) => { w.view = v; for (const l of [...listeners]) l(); },
        /** Every sleep under way ends. */
        wake: async () => { for (const n of w.naps.splice(0)) { w.clock += n.ms; n.go(); } await calm(); },
    };
    const ports: MailSetupPorts = {
        personStopped: () => w.stopped, forgetStopped: async () => { w.stopped = false; },
        ensureMail: async (onStep) => { w.ensured += 1; onStep('download'); await settle(); if (w.fails) throw new Error(w.fails); onStep('start'); },
        answers: async () => w.answers,
        docker: {
            look: async () => { w.looks += 1; return w.view === null ? { ok: true, version: '29' } : { ok: false, reason: 'the daemon is not running' }; },
            view: () => w.view, onChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
            how: ({ canStart }) => (canStart ? 'start' : 'install'),
        },
        now: () => w.clock, sleep: (ms) => new Promise((go) => { w.naps.push({ ms, go }); }), log: () => {},
    };
    const setup = new MailSetup(ports);
    const seen: (GenieMailSetup | null)[] = [];
    setup.onChange(() => { seen.push(setup.view()); });
    return { w, setup, seen, said: () => seen.map((v) => (v === null ? 'ready' : v.state === 'working' ? v.step : v.state)) };
}
const DOWN: DockerView = { state: 'down', why: 'down', canStart: true, reason: 'the daemon is not running' };

describe('3. the set-up', () => {
    it('Docker up: each step is said, one run however many ask, and nothing is in the way once it answers', async () => {
        const { w, setup, said } = setupWorld();
        w.answers = false;
        await Promise.all([setup.open('inbox'), setup.open('inbox')]);
        await calm();
        await setup.open('inbox');
        expect(setup.view()).toMatchObject({ state: 'working', step: 'start' });
        w.answers = true;
        await w.wake();
        expect(setup.view()).toBeNull();
        expect(w.ensured).toBe(1);
        expect(said()).toEqual(['start', 'download', 'start', 'ready']);
    });

    it('Docker down: it says so with what the button does, starts nothing, and goes on by itself once Docker answers', async () => {
        const { w, setup, said } = setupWorld({ docker: DOWN });
        await setup.open('inbox');
        expect(setup.view()).toEqual({ state: 'docker', how: 'start', reason: 'the daemon is not running' });
        expect(w.ensured).toBe(0);
        w.docker({ state: 'starting', since: 7 });
        expect(setup.view()).toEqual({ state: 'working', step: 'docker', since: 7 });
        w.docker(null);
        await calm();
        expect(setup.view()).toBeNull();
        expect([w.ensured, said()]).toEqual([1, ['docker', 'docker', 'start', 'download', 'start', 'ready']]);
    });

    it('a Docker started elsewhere, told by nobody: found by asking, a bounded number of times', async () => {
        const found = setupWorld({ docker: DOWN });
        await found.setup.open('inbox');
        found.w.view = null;
        await found.w.wake();
        expect([found.setup.view(), found.w.ensured]).toEqual([null, 1]);

        const never = setupWorld({ docker: DOWN });
        await never.setup.open('inbox');
        for (let i = 0; i < DOCKER_ASKS + 20; i += 1) await never.w.wake();
        expect(never.w.looks).toBe(1 + DOCKER_ASKS);
        expect(never.setup.view()).toMatchObject({ state: 'docker' });
    });

    it('stopped by the person: opening the Inbox leaves it stopped; their press starts it', async () => {
        const { w, setup } = setupWorld({ stopped: true });
        await setup.open('inbox');
        expect([setup.view(), w.ensured]).toEqual([{ state: 'stopped' }, 0]);
        await setup.open('person');
        await calm();
        expect([setup.view(), w.ensured, w.stopped]).toEqual([null, 1, false]);
    });

    it('it fails: why, and the next try starts again; with Docker gone under it, Docker is what is said', async () => {
        const { w, setup } = setupWorld();
        w.fails = 'no space left on device';
        await setup.open('inbox');
        await calm();
        expect(setup.view()).toEqual({ state: 'failed', reason: 'no space left on device' });
        w.fails = null;
        await setup.open('person');
        await calm();
        expect(setup.view()).toBeNull();

        const gone = setupWorld();
        gone.w.fails = 'Cannot connect to the Docker daemon';
        const opened = gone.setup.open('inbox');
        await opened;
        gone.w.view = DOWN;
        await calm();
        expect(gone.setup.view()).toMatchObject({ state: 'docker' });
    });

    it('it never answers: said after its bound, not waited for for ever', async () => {
        const { w, setup } = setupWorld();
        w.answers = false;
        await setup.open('inbox');
        await calm();
        for (let i = 0; i < 200 && setup.view()?.state === 'working'; i += 1) await w.wake();
        expect(setup.view()).toMatchObject({ state: 'failed', reason: expect.stringContaining('60 seconds') });
    });

    it('what the button does about Docker: Genie starts it, Linux’s own engine asks for the password, none here is got', () => {
        expect(dockerHow({ canStart: true, installed: true, platform: 'win32' })).toBe('start');
        expect(dockerHow({ canStart: false, installed: true, platform: 'linux' })).toBe('password');
        expect(dockerHow({ canStart: false, installed: false, platform: 'linux' })).toBe('install');
        expect(dockerHow({ canStart: false, installed: true, platform: 'win32' })).toBe('install');
    });

    it('looking at Docker never starts it; a down one is said, and `cameUp` follows once it is up', async () => {
        const d = { up: false, starts: 0, cameUp: 0 };
        const keeper = new DockerKeeper({
            available: async () => (d.up ? { ok: true, version: '29' } : { ok: false, reason: 'the daemon is not running' }), canStart: async () => true,
            start: async () => { d.starts += 1; }, safeMode: () => false, cameUp: () => { d.cameUp += 1; }, now: () => 0, sleep: async () => {}, log: () => {},
        });
        expect(await keeper.look()).toEqual({ ok: false, reason: 'the daemon is not running' });
        expect(keeper.view()).toEqual(DOWN);
        d.up = true;
        expect(await keeper.look()).toEqual({ ok: true, version: '29' });
        expect([keeper.view(), d.starts, d.cameUp]).toEqual([null, 0, 1]);
    });
});

describe('4. the person’s Inbox', () => {
    /** No Mailpit until the set-up is ready. */
    function inbox() {
        const f = fakeMailpit({ messages: [] });
        const listeners = new Set<() => void>();
        const s = { view: null as GenieMailSetup | null, ready: false, opened: [] as string[], move: (v: GenieMailSetup | null) => { s.view = v; for (const l of [...listeners]) l(); } };
        const port: PersonMailPort = {
            ...f.port, reader: () => (s.ready ? f.reader : null), inboxes: () => INBOXES,
            setup: { view: () => s.view, open: async (by) => { s.opened.push(by); s.move({ state: 'working', step: 'start', since: 1 }); }, onChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; } },
        };
        let told = 0;
        const mail = new PersonMail(port, () => { told += 1; });
        return { mail, s, told: () => told };
    }

    it('none to read: it is set up, each step is told, and an open drawer lists once it is ready', async () => {
        const { mail, s, told } = inbox();
        const first = await mail.list();
        expect(first).toMatchObject({ items: [], total: 0, setup: { state: 'working', step: 'start' }, problem: expect.stringContaining('Setting up Genie Mail') });
        expect(s.opened).toEqual(['inbox']);
        expect(mail.section().setup).toEqual({ state: 'working', step: 'start', since: 1 });
        const before = { told: told(), changed: mail.section().changed };
        s.move({ state: 'docker', how: 'start', reason: 'down' });
        expect(told()).toBe(before.told + 1);
        expect(mail.section().changed).toBe(before.changed);
        s.ready = true;
        s.move(null);
        await settle();
        expect(mail.section()).toMatchObject({ available: true, unread: 0, changed: before.changed + 1 });
        expect(mail.section().setup).toBeUndefined();
        const list = await mail.list();
        expect(list).toEqual({ items: [], total: 0 });
        expect(s.opened).toEqual(['inbox']);
        mail.close();
    });

    it('one that is there and does not answer is set up too; the person’s press says it is theirs', async () => {
        const f = fakeMailpit();
        const opened: string[] = [];
        const down = new PersonMail({ ...f.port, reader: () => ({ ...f.reader, page: async () => { throw new Error('connect ECONNREFUSED'); } }), setup: { view: () => ({ state: 'stopped' }), open: async (by) => { opened.push(by); }, onChange: () => () => {} } }, () => {});
        expect(await down.list()).toMatchObject({ setup: { state: 'stopped' } });
        await down.setUp();
        expect(opened).toEqual(['inbox', 'person']);
        down.close();
    });

    it('a caller who may not have it done is told how it stands, and nothing is made for them', async () => {
        const { mail, s } = inbox();
        expect(await mail.list(100, { setUp: false })).toMatchObject({ items: [], problem: expect.stringMatching(/Genie Mail/) });
        expect(s.opened).toEqual([]);
        mail.close();
    });

    it('no words anywhere say Mailpit is “not there to read”', async () => {
        const files = async (d: string): Promise<string[]> => (await Promise.all((await readdir(d, { withFileTypes: true })).map((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : [])))).flat();
        const all = await files(join(process.cwd(), 'src'));
        expect(all.length).toBeGreaterThan(300);
        const bad: string[] = [];
        for (const f of all) if (/Mailpit is not there/i.test(await readFile(f, 'utf8'))) bad.push(f);
        expect(bad).toEqual([]);
        for (const s of [{ state: 'working', step: 'docker', since: 0 }, { state: 'docker', how: 'start', reason: 'x' }, { state: 'stopped' }, { state: 'failed', reason: 'x' }] as const) expect(setupWords(s)).toContain('Genie Mail');
    });
});

describe('the host’s own hosting, end to end over a fake Docker', () => {
    let rig: HostingRig | null = null;
    let api: Server | null = null;
    afterEach(async () => { await rig?.close(); rig = null; await new Promise<void>((r) => { if (api) api.close(() => r()); else r(); }); api = null; });
    /** A Mailpit's API on loopback, with nothing caught; answers its port. */
    async function mailpitApi(): Promise<number> {
        api = createServer((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ messages: [], total: 0, messages_count: 0, unread: 0 })); });
        await new Promise<void>((r) => api!.listen(0, '127.0.0.1', r));
        return (api.address() as AddressInfo).port;
    }
    const secrets = { get: async () => null, set: async () => true };

    it('a workstation with only Genie 1’s: opening the Inbox ends in a working, empty one, and no env has changed', async () => {
        const ui = await mailpitApi();
        const docker = fakeDocker({ image: false });
        await seed(dir, [genie1, beta]);
        const ports = [40_101, ui];
        rig = await hostingRig({ home: dir, docker: docker.run, workspaces: (ws) => WORKSPACES.map((id) => ({ id, path: ws })), hosting: { mailSecrets: secrets, allocatePort: () => ports.shift() ?? 40_200, portFree: async () => true, engineAnswers: async () => true } });
        await rig.stack.engineReconcile;
        const envs = () => WORKSPACES.map((ws) => rig!.stack.engines.envFor(ws));
        const before = envs();
        const mail = new PersonMail({ reader: () => rig!.stack.mail!.reader(), inboxes: () => [], workspaceName: () => null, setup: rig.stack.mailSetup! }, () => {});
        expect((await mail.list()).setup).toMatchObject({ state: 'working' });
        await until(() => rig!.stack.mailSetup!.view() === null);
        expect(await mail.list()).toEqual({ items: [], total: 0 });
        expect(envs()).toEqual(before);
        expect(docker.containers.get(GENIE1)).toBe('running');
        mail.close();
    });

    /** Genie's own Mailpit as recorded, and what each reader is told of `mail.gen` beside the others. */
    async function toldOfMailGen(before: readonly ServiceInstance[], after: readonly ServiceInstance[] = []) {
        const html = { ...fullMessage('m4'), Text: '' };
        api = createServer((req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(req.url?.includes('/message/') ? html : { messages: [], total: 0, messages_count: 0, unread: 0 })); });
        await new Promise<void>((r) => api!.listen(0, '127.0.0.1', r));
        const ui = (api.address() as AddressInfo).port;
        const own: ServiceInstance = { id: 'svc_own', engine: 'mailpit', version: '1.30', scope: { kind: 'shared' }, publishedPort: 40_101, credentials: { user: 'genie', password: 'invented-own' }, active: false, slices: {}, publishedPorts: { ui }, mailAuth: true };
        const docker = fakeDocker();
        docker.containers.set(OWN, 'running');
        await seed(dir, [...before, own, ...after]);
        rig = await hostingRig({ home: dir, docker: docker.run, workspaces: (ws) => WORKSPACES.map((id) => ({ id, path: ws })), hosting: { mailSecrets: secrets, engineAnswers: async () => true } });
        await rig.stack.engineReconcile;
        const mail = new PersonMail(personMailPort(rig.stack.mail!, () => []), () => {});
        const message = await mail.read('m4');
        mail.close();
        const tool = hostingTools({ trusted: () => true, resolveCaller: () => ({ agentId: 'agent-1242', agentName: 'sample', workspaceId: 'ws-alpha', workspacePath: dir }) as never, approve: async () => 'denied', services: rig.stack as never })
            .find((t) => t.definition.name === 'services')!;
        const listed = JSON.parse((await tool.handler({ action: 'list', terminalId: 't' }, { server: 'genie', tool: 'services', headers: {} })).text) as { services: Array<Record<string, unknown>> };
        const row = (id: string) => listed.services.find((s) => s.id === id);
        return { message, own: row('svc_own')!, genie1: row(genie1.id), route: mailpitRoutes(rig.stack.engines.list()).find((r) => r.host === 'mail.gen')?.target, ui };
    }

    it('mail.gen is Genie 1’s: neither the drawer nor an agent is sent there for Genie’s own mail; the agent is told what reads it', async () => {
        const t = await toldOfMailGen([genie1]);
        expect(t.route).toBe('127.0.0.1:31026');
        expect(t.message).toMatchObject({ id: 'm4', htmlOnly: true });
        expect(t.message.webInbox).toBeUndefined();
        expect(t.own).not.toHaveProperty('inbox');
        expect(JSON.stringify(t.own)).not.toContain('mail.gen');
        expect(t.own.readMail).toBe('its mail is read with the `mail` tool');
        // Genie 1's own row leads where it always did.
        expect(t.genie1).toMatchObject({ inbox: 'https://mail.gen/' });
        expect(t.genie1).not.toHaveProperty('readMail');
    });

    it.each([
        { what: 'no other Mailpit', before: [], after: [] },
        { what: 'only a workspace’s own beside it', before: [beta], after: [] },
        { what: 'Genie 1’s, which publishes no web inbox', before: [{ ...genie1, publishedPorts: { mailpit: 31025 } }], after: [] },
        { what: 'Genie 1’s, taken over after it', before: [], after: [genie1] },
    ])('mail.gen is Genie’s own ($what): both name it, as before', async ({ before, after }) => {
        const t = await toldOfMailGen(before, after);
        expect(t.route).toBe(`127.0.0.1:${t.ui}`);
        expect(t.message).toMatchObject({ htmlOnly: true, webInbox: true });
        expect(t.own).toMatchObject({ inbox: 'https://mail.gen/' });
        expect(t.own).not.toHaveProperty('readMail');
    });

    it('Docker down: the Inbox says so and nothing starts Docker; up again, it goes on', async () => {
        const ui = await mailpitApi();
        const docker = fakeDocker();
        docker.up = false;
        let starts = 0;
        const ports = [40_101, ui];
        rig = await hostingRig({ home: dir, docker: docker.run, hosting: { mailSecrets: secrets, allocatePort: () => ports.shift() ?? 40_200, portFree: async () => true, dockerApp: { canStart: async () => true, start: async () => { starts += 1; docker.up = true; } } } });
        await rig.stack.engineReconcile;
        const setup = rig.stack.mailSetup!;
        await setup.open('inbox');
        expect(setup.view()).toMatchObject({ state: 'docker', how: 'start' });
        expect(starts).toBe(0);
        // The person's one button.
        await rig.stack.startDocker('person');
        await until(() => setup.view() === null);
        expect(starts).toBe(1);
        expect(docker.containers.get(OWN)).toBe('running');
    });

    it('made for the Inbox alone, it is no reason to open Docker when Genie starts; with a workspace on it, it is', async () => {
        const own: ServiceInstance = { id: 'svc_own', engine: 'mailpit', version: '1.30', scope: { kind: 'shared' }, publishedPort: 40_101, credentials: { user: 'genie', password: 'invented-own' }, active: false, slices: {}, publishedPorts: { ui: 40_102 }, mailAuth: true };
        const startsWith = async (i: ServiceInstance): Promise<number> => {
            const docker = fakeDocker();
            docker.up = false;
            docker.containers.set(OWN, 'exited');
            let starts = 0;
            const home = await mkdtemp(join(tmpdir(), 'genie-mail-1242-boot-'));
            await seed(home, [i]);
            const r = await hostingRig({ home, docker: docker.run, hosting: { mailSecrets: secrets, engineAnswers: async () => true, dockerApp: { canStart: async () => true, start: async () => { starts += 1; docker.up = true; } } } });
            await r.stack.engineReconcile;
            await r.close();
            return starts;
        };
        expect(await startsWith(own)).toBe(0);
        expect(await startsWith({ ...own, slices: { 'ws-gamma': { identifier: 'ws_ws_gamma', password: 'invented-gamma', active: true } } })).toBe(1);
    });

    it('through the window’s own actions: a guest’s look makes nothing, the owner’s does', async () => {
        const opened: string[] = [];
        const settings = await SettingsStore.open(dir), knowledge = KnowledgeStore.open(dir), inbox = await InboxStore.open(dir);
        const service = new HostFeatures({ settings, knowledge, flows: await FlowStore.open(dir), inbox, attention: await AttentionStore.open(dir, inbox), roster: () => [],
            resolveAddress: () => ({ kind: 'none' }) as never, mailRefusal: () => null, workspaceIds: () => [], runFlow: async () => {}, refreshPlugins: async () => {}, applyRemote: async () => {},
            mail: { reader: () => null, inboxes: () => [], workspaceName: () => null, setup: { view: () => null, open: async (by) => { opened.push(by); }, onChange: () => () => {} } } });
        const owner: CallContext = Object.freeze({ connectionId: 'owner-1242', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
        const guest: CallContext = Object.freeze({ ...owner, connectionId: 'guest-1242', isOwner: false, workspaceId: 'shared' });
        const full: CallContext = Object.freeze({ ...owner, connectionId: 'full-1242', isOwner: false });
        try {
            await service.act({ kind: 'mail.list' }, guest);
            await expect(service.act({ kind: 'mail.setUp' }, guest)).rejects.toThrow('only someone with full control of this machine');
            expect(opened).toEqual([]);
            await service.act({ kind: 'mail.list' }, owner);
            await service.act({ kind: 'mail.setUp' }, owner);
            expect(opened).toEqual(['inbox', 'person']);
            await service.act({ kind: 'mail.setUp' }, full);
            expect(opened).toEqual(['inbox', 'person', 'person']);
        } finally {
            service.close();
            knowledge.close();
        }
    });
});
