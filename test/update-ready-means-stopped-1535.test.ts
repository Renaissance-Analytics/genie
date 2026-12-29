import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentShutdownDrain, type ShutdownAgent } from '../src/core/agent-shutdown-drain.js';

/**
 * READY MEANS STOPPED (Tynn #1535). Measured in the update of 2026-12-29: Claude starts replies by itself when a background task or
 * helper of its ends, also while Genie holds everything Genie sends; so an agent that was ready began again, until the host stopped it
 * in the middle. Its session is ended as soon as it is ready, and an agent with nothing in the background is left as it is.
 */
type Agent = { -readonly [K in keyof ShutdownAgent]: ShutdownAgent[K] };
const agent = (id: string, over: Partial<Agent> = {}): Agent => ({ id, name: id, running: true, inTurn: false, background: false, openCalls: 0, ...over });
let agents: Agent[], ended: string[], told: string[], restarted: { id: string; interrupted: boolean }[], drain: AgentShutdownDrain, waiting: string[], ready: number;
const the = (id: string) => agents.find((a) => a.id === id)!;
const begin = () => { let done = false; const result = drain.begin('upgrade', (s) => { waiting = s.waiting.map((a) => a.id); ready = s.ready ?? -1; }).then((r) => { done = true; return r; }); return { result, get done() { return done; } }; };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
    vi.useFakeTimers(); vi.setSystemTime(1_000);
    agents = []; ended = []; told = []; restarted = []; waiting = []; ready = -1;
    drain = new AgentShutdownDrain({
        agents: () => agents,
        notify: (id) => { told.push(id); },
        end: (id) => { ended.push(id); the(id).running = false; the(id).inTurn = false; },
        restart: (list) => { restarted.push(...list); },
    });
});
afterEach(() => vi.useRealTimers());

describe('an agent that is ready for the update is stopped then', () => {
    it('when its reply has ended, while another still works; an idle one is left alone and hears nothing', async () => {
        agents = [agent('writer', { inTurn: true }), agent('builder', { inTurn: true, openCalls: 1 }), agent('idle')];
        const run = begin();
        expect(told).toEqual(['writer', 'builder']);
        expect(waiting).toEqual(['writer', 'builder']);
        expect(ready).toBe(1);
        the('writer').inTurn = false;
        await wait(250);
        expect(ended).toEqual(['writer']);
        expect(waiting).toEqual(['builder']);
        expect(ready).toBe(2);
        expect(run.done).toBe(false);
        the('builder').inTurn = false; the('builder').openCalls = 0;
        await wait(250);
        expect(ended).toEqual(['writer', 'builder']);
        expect(await run.result).toMatchObject({ interrupted: [], timedOut: false });
        expect(drain.ended()).toEqual([{ id: 'writer', interrupted: false }, { id: 'builder', interrupted: false }]);
    });

    it('on its thumbsUp, once the call it gave it with is over; its turn was cut, and it goes on after the restart', async () => {
        agents = [agent('writer', { inTurn: true, openCalls: 1 }), agent('builder', { inTurn: true, openCalls: 1 })];
        begin();
        expect(drain.acknowledge('writer')).toBe(true);
        expect(ended).toEqual([]);
        the('writer').openCalls = 0;
        await wait(250);
        expect(ended).toEqual(['writer']);
        expect(drain.ended()).toEqual([{ id: 'writer', interrupted: true }]);
    });

    it('an agent with only background work gets no notice, is stopped between two calls, and does not hold the update', async () => {
        agents = [agent('watcher', { background: true, openCalls: 1 })];
        const run = begin();
        expect(told).toEqual([]);
        expect(waiting).toEqual(['watcher']);
        await wait(3_000);
        expect(ended).toEqual([]);
        the('watcher').openCalls = 0;
        await wait(250);
        expect(ended).toEqual(['watcher']);
        expect(await run.result).toMatchObject({ interrupted: [], timedOut: false });
    });

    it('a helper\'s call gets up to 20 seconds, then the agent is stopped all the same', async () => {
        agents = [agent('watcher', { background: true, openCalls: 1 })];
        const run = begin();
        await wait(19_500);
        expect(ended).toEqual([]);
        await wait(750);
        expect(ended).toEqual(['watcher']);
        await run.result;
    });

    it('a reply the provider starts by itself after the notice is stopped, and goes on after the restart', async () => {
        agents = [agent('builder', { inTurn: true, openCalls: 1 }), agent('idle')];
        begin();
        the('idle').inTurn = true;
        await wait(250);
        expect(ended).toEqual(['idle']);
        expect(drain.ended()).toEqual([{ id: 'idle', interrupted: true }]);
    });

    it('an update called off starts exactly the stopped ones again, once', async () => {
        agents = [agent('writer', { inTurn: true }), agent('builder', { inTurn: true, openCalls: 1 }), agent('idle')];
        begin();
        the('writer').inTurn = false;
        await wait(250);
        drain.release();
        expect(restarted).toEqual([{ id: 'writer', interrupted: false }]);
        expect(drain.ended()).toEqual([]);
        drain.release();
        expect(restarted).toHaveLength(1);
    });

    it('says whom it waits for now, and nothing once it is over', async () => {
        expect(drain.now()).toBeNull();
        agents = [agent('writer', { inTurn: true }), agent('idle')];
        const run = begin();
        expect(drain.now()).toEqual({ waiting: [{ id: 'writer', name: 'writer' }], ready: 1 });
        the('writer').inTurn = false;
        await wait(250);
        await run.result;
        expect(drain.now()).toBeNull();
    });
});
