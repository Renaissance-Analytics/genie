import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DockerRunner } from '../src/main/service-driver.js';
import type { FeatureData } from '../src/renderer/features.js';
import { hostingRig, type HostingRig } from './helpers/hosting-rig.js';

/**
 * AFTER A CHANGE GENIE MADE ITSELF, NO PICTURE SHOWS THE STATE FROM BEFORE IT (Tynn #1629), over genie-host's real hosting: Docker
 * is a fake that can take as long as a test wants to answer what a container is doing. What it answers late is what was true
 * when it was asked, as with the real one.
 */

const rigs: HostingRig[] = [];
afterEach(async () => { for (const r of rigs.splice(0).reverse()) await r.close(); });

const PG = 'genie-ws-postgres-17';

function docker() {
    const containers = new Map<string, 'running' | 'exited'>(), slow = new Set<string>(), held: Array<() => void> = [];
    let line: ((text: string) => void) | null = null, stopping: () => Promise<void> = async () => {};
    const run: DockerRunner = async (args) => {
        const name = args.at(-1)!;
        if (args[0] === 'version') return { stdout: '29.0.0', exitCode: 0 };
        if (args[0] === 'container') {
            const now = containers.get(name);
            const answer = now ? { stdout: JSON.stringify([{ State: { Status: now, StartedAt: 't' } }]), exitCode: 0 } : { stdout: `Error: No such container: ${name}`, exitCode: 1 };
            if (slow.has(name)) await new Promise<void>((r) => held.push(r));
            return answer;
        }
        if (args[0] === 'create') containers.set(args[args.indexOf('--name') + 1]!, 'exited');
        if (args[0] === 'start') containers.set(name, 'running');
        if (args[0] === 'stop') { await stopping(); containers.set(name, 'exited'); }
        if (args[0] === 'rm') containers.delete(name);
        return { stdout: '', exitCode: 0 };
    };
    return {
        run,
        hosting: { engineAnswers: async () => true, dockerEvents: (_a: readonly string[], onLine: (l: string) => void) => { line = onLine; return { stop: () => {} }; } },
        /** What Genie kept of it is over: the next look asks Docker. */
        event: (name: string) => line!(JSON.stringify({ Actor: { Attributes: { name } } })),
        /** From now on, asking after this container waits; what was asked already goes on waiting when that is over. */
        slow: (name: string, on: boolean) => { if (on) slow.add(name); else slow.delete(name); },
        land: () => { for (const r of held.splice(0)) r(); },
        asked: () => held.length,
        /** Docker has done it already, and its command has not come back. */
        is: (name: string, state: 'running' | 'exited') => { containers.set(name, state); },
        stopTakes: (wait: () => Promise<void>) => { stopping = wait; },
    };
}

const add = (r: HostingRig, engine: 'postgres' | 'redis') => r.stack.engines.add({ engine, major: engine === 'redis' ? '7' : '17', scope: { kind: 'dedicated', workspaceId: 'ws' }, consent: true });

async function host(engines: readonly ('postgres' | 'redis')[] = ['postgres']) {
    const d = docker();
    const r = await hostingRig({ docker: d.run, hosting: d.hosting });
    rigs.push(r);
    for (const engine of engines) await add(r, engine);
    const features = await r.features();
    const pushed: FeatureData[] = [];
    features.onChange((data) => pushed.push(data));
    return { d, r, features, pushed };
}
const said = (data: FeatureData | undefined): Record<string, string> => Object.fromEntries((data?.services?.instances ?? []).map((v) => [v.instance.engine, v.status]));
const settled = () => new Promise((r) => setTimeout(r, 120));

/** A picture was asked for, and Docker has not answered its look at this container yet. */
async function lookUnderWay(x: Awaited<ReturnType<typeof host>>, name: string): Promise<void> {
    await x.features.snapshot();
    x.d.slow(name, true);
    x.d.event(name);
    await x.features.snapshot();
    await vi.waitFor(() => expect(x.d.asked()).toBeGreaterThan(0));
}

/**
 * Only what goes out from the moment Genie begins to change a service is kept. Between the press and that moment the service is still what it
 * was, and a picture that was on its way then says so, rightly.
 */
function onlyFromTheChange(x: Awaited<ReturnType<typeof host>>): void {
    const off = x.r.stack.engines.onChanging(() => { off(); x.pushed.length = 0; });
}

/** Each test builds genie-host's real hosting. Alone that takes under a second; with ten of these at once on Windows, 3.9 s and up to 4.7 s. */
const LIMIT = 20_000;

describe('a service changed in Genie while Docker is still answering an older question (Tynn #1629)', { timeout: LIMIT }, () => {
    it('Stop: the answer to the press does not say that it runs, and the last picture says that it has ended', async () => {
        const x = await host(), id = x.r.stack.engines.list()[0]!.id;
        await lookUnderWay(x, PG);
        onlyFromTheChange(x);
        const older = x.d.asked();
        const answer = await x.features.act({ kind: 'services.stop', serviceId: id });
        expect(said(answer)).toEqual({ postgres: 'reading' });
        // Docker is asked anew at once, while the older question is still open: a picture never waits for that one first.
        await vi.waitFor(() => expect(x.d.asked()).toBeGreaterThan(older));
        x.d.slow(PG, false);
        x.d.land();
        await settled();
        expect(x.pushed.length).toBeGreaterThan(0);
        expect(x.pushed.map((p) => said(p)['postgres'])).not.toContain('running');
        expect(said(x.pushed.at(-1))).toEqual({ postgres: 'exited' });
    });

    it('while the Stop is still under way, no picture says that it runs', async () => {
        const x = await host(), id = x.r.stack.engines.list()[0]!.id;
        expect(said(await x.features.snapshot())).toEqual({ postgres: 'running' });
        await settled();
        let over = (): void => {};
        const wait = new Promise<void>((r) => { over = r; });
        x.d.stopTakes(() => wait);
        onlyFromTheChange(x);
        const pressed = x.features.act({ kind: 'services.stop', serviceId: id });
        try {
            // Everyone who looks is told, without anything else happening.
            await vi.waitFor(() => expect(said(x.pushed.at(-1))).toEqual({ postgres: 'reading' }));
            await settled();
            expect(said(await x.features.snapshot())).toEqual({ postgres: 'reading' });
            // Docker has stopped it, and its command goes on: the row's button is still the Stop that was pressed.
            x.d.is(PG, 'exited'); x.d.event(PG);
            await x.features.snapshot(); await settled();
            expect((await x.features.snapshot()).services?.instances[0]).toMatchObject({ status: 'reading', before: 'running' });
        } finally { over(); }
        await pressed;
        await settled();
        expect(x.pushed.map((p) => said(p)['postgres'])).not.toContain('running');
        expect(said(x.pushed.at(-1))).toEqual({ postgres: 'exited' });
    });

    it('Start: the same, the other way round', async () => {
        const x = await host(), id = x.r.stack.engines.list()[0]!.id;
        await x.features.act({ kind: 'services.stop', serviceId: id });
        await settled();
        await lookUnderWay(x, PG);
        onlyFromTheChange(x);
        expect(said(await x.features.act({ kind: 'services.start', serviceId: id }))).toEqual({ postgres: 'reading' });
        x.d.slow(PG, false);
        x.d.land();
        await settled();
        expect(x.pushed.length).toBeGreaterThan(0);
        expect(x.pushed.map((p) => said(p)['postgres'])).not.toContain('exited');
        expect(said(x.pushed.at(-1))).toEqual({ postgres: 'running' });
    });

    it('Add: the new one is there at once, and the others keep what they are', async () => {
        const x = await host();
        await lookUnderWay(x, PG);
        x.pushed.length = 0;
        await add(x.r, 'redis');
        expect(said(await x.features.snapshot())).toEqual({ postgres: 'running', redis: 'reading' });
        x.d.slow(PG, false);
        x.d.land();
        await settled();
        expect(said(x.pushed.at(-1))).toEqual({ postgres: 'running', redis: 'running' });
    });

    it('Remove: it is gone at once, and an older answer does not bring it back', async () => {
        const x = await host(['postgres', 'redis']), id = x.r.stack.engines.list().find((i) => i.engine === 'postgres')!.id;
        await lookUnderWay(x, PG);
        x.pushed.length = 0;
        expect(Object.keys(said(await x.features.act({ kind: 'services.remove', serviceId: id, deleteData: false })))).toEqual(['redis']);
        x.d.slow(PG, false);
        x.d.land();
        await settled();
        expect(said(x.pushed.at(-1))).toEqual({ redis: 'running' });
    });

    it('a Stop that Docker refused: the row goes back to what the service is', async () => {
        const x = await host(), id = x.r.stack.engines.list()[0]!.id;
        await x.features.snapshot();
        x.d.stopTakes(async () => { await settled(); throw new Error('refused'); });
        x.pushed.length = 0;
        await expect(x.features.act({ kind: 'services.stop', serviceId: id })).rejects.toThrow('refused');
        await settled();
        expect(said(x.pushed.at(-1))).toEqual({ postgres: 'running' });
    });
});
