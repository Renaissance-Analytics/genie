import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentId } from '../src/core/identity.js';
import { recordBeforeStop, recordShutdown, type AtQuitLists, type ShutdownRecordPorts } from '../src/main/shutdown-record.js';
import { Store } from '../src/main/store.js';

/**
 * WHO COMES BACK AFTER THE HOST'S OWN STOP (Tynn #1602): from the tray, by `genie shut-down`, by the launcher or the system. The host
 * makes the record itself, so every way of stopping has it. In the real app: scripts/stop-remembers-cdp.mjs.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-stop-1602-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const [idle, working, stopped] = ['agent_idle', 'agent_working', 'agent_stopped'] as unknown as [AgentId, AgentId, AgentId];
function genie() {
    const store = new Store(dir);
    const sessions = new Map<string, { inTurn: boolean }>([[idle, { inTurn: false }], [working, { inTurn: true }]]);
    const who: Pick<ShutdownRecordPorts, 'agents' | 'probe'> = {
        agents: () => [idle, working, stopped].map((id) => ({ id })),
        probe: (id) => { const s = sessions.get(id); return s ? { running: true, turnState: s.inTurn ? 'working' : 'idle', inTurn: s.inTurn } : null; },
    };
    /** The record as the host makes it; `other` is what one test has instead. */
    const record = (other: (lists: AtQuitLists) => Partial<AtQuitLists> = () => ({})) => () => store.atQuitStep((lists) => recordShutdown({ ...who, ...lists, ...other(lists) }));
    return { store, sessions, record };
}
const onDisk = async () => { const next = new Store(dir); return { running: await next.readRunningAtQuit(), interrupted: await next.readInterruptedAtQuit() }; };
const none = (error: unknown): void => { throw error; };

it('the check in the real app is a row on both systems, after the packages it starts Genie from', () => {
    for (const [file, named, limit] of [['scripts/ci/linux.sh', /^row_stop-remembers\(\) .*need_tracks.*node scripts\/stop-remembers-cdp\.mjs/m, /stop-remembers\) echo \d+ ;;/], ['scripts/ci/windows.ps1', /^function Row-stop-remembers .*Need-Tracks.*node scripts\/stop-remembers-cdp\.mjs/m, /'stop-remembers' \{ return \d+ \}/]] as const) {
        const text = readFileSync(file, 'utf8'), rows = text.slice(text.search(/^(?:ROWS=\(|\$Rows = @\()/m));
        expect(text).toMatch(named);
        expect(text).toMatch(limit);
        expect(rows.indexOf('stop-remembers')).toBeGreaterThan(rows.indexOf('package-tracks'));
        expect(rows.indexOf('stop-remembers')).toBeLessThan(rows.search(/^\)/m));
    }
});

describe("the host's own stop", () => {
    it('keeps who ran and who was cut off in a turn; whoever the person had stopped stays stopped', async () => {
        await recordBeforeStop(genie().record(), none);
        expect(await onDisk()).toEqual({ running: [idle, working], interrupted: [working] });
    });

    it('after a Quit or an update that made the record and stopped the agents: that record stands', async () => {
        const { record, sessions } = genie();
        await record()();
        sessions.clear();
        await recordBeforeStop(record(), none);
        expect(await onDisk()).toEqual({ running: [idle, working], interrupted: [working] });
    });

    it('an agent stopped just before because it was ready comes back, also when its place on the lists is still being written', async () => {
        const { store, record, sessions } = genie();
        const listed = store.addToAtQuit(working, true);
        sessions.delete(working);
        await recordBeforeStop(record(), none);
        await listed;
        expect(await onDisk()).toEqual({ running: [idle, working], interrupted: [working] });
    });

    it('an agent the person stopped just before stays stopped, also when it is still being taken off the lists', async () => {
        const { store, record, sessions } = genie();
        await store.addToAtQuit(working, true);
        sessions.delete(working);
        const off = store.dropFromAtQuit(working);
        await recordBeforeStop(record(), none);
        await off;
        expect(await onDisk()).toEqual({ running: [idle], interrupted: [] });
    });

    it('an agent stopped because it was ready while the record is being made comes back too', async () => {
        const { store, record, sessions } = genie();
        let listed: Promise<void> | undefined;
        await recordBeforeStop(record((lists) => ({ pending: async () => { const now = await lists.pending(); listed = store.addToAtQuit(working, true); sessions.delete(working); return now; } })), none);
        await listed;
        expect(await onDisk()).toEqual({ running: [idle, working], interrupted: [working] });
    });

    it('an agent the person stopped while the record is being made stays stopped', async () => {
        const { store, record, sessions } = genie();
        await store.addToAtQuit(working, true);
        sessions.delete(working);
        let off: Promise<void> | undefined;
        await recordBeforeStop(record((lists) => ({ pending: async () => { const now = await lists.pending(); off = store.dropFromAtQuit(working); return now; } })), none);
        await off;
        expect(await onDisk()).toEqual({ running: [idle], interrupted: [] });
    });

    it('a record that fails is said, and Genie stops', async () => {
        const said: string[] = [];
        await recordBeforeStop(genie().record(() => ({ markRunningAtQuit: () => Promise.reject(new Error('the disk is full')) })), (error) => { said.push(String(error)); });
        expect(said).toEqual(['Error: the disk is full']);
        // The other list is on disk by then: Genie ends right after this.
        expect((await onDisk()).interrupted).toEqual([working]);
    });

    it('a disk that does not answer is said, and Genie stops', async () => {
        const said: string[] = [];
        await recordBeforeStop(genie().record(() => ({ pending: () => new Promise(() => {}) })), (error) => { said.push(String(error)); }, 20);
        expect(said).toEqual(['Error: not written within 20 ms']);
    });

    it('makes it before anything of Genie ends, and an update makes the same one', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        const stop = host.slice(host.indexOf('async function shutdown(why: string)'));
        const at = stop.indexOf('await recordBeforeStop(recordAtStop,');
        expect(at).toBeGreaterThan(stop.indexOf('shuttingDown = true;'));
        for (const ends of ['mcpRecovery.dispose()', 'marketplaceHost.close()', 'host.stopAll()']) expect(stop.indexOf(ends)).toBeGreaterThan(at);
        expect(host).toMatch(/const recordAtStop = \(\) => registryStore\.atQuitStep\(\(lists\) => recordShutdown\(\{ agents: \(\) => hostRegistry\.listAgents\(\), probe: probeAtStop, \.\.\.lists \}\)\);/);
        expect(host).toMatch(/hostDrainAgents\(\{\s*agents: \(\) => hostRegistry\.listAgents\(\),\s*probe: probeAtStop,/);
        expect(host).toMatch(/record: recordAtStop,/);
    });
});
