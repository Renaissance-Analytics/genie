import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { HangWatchdog } from '../src/main/hang-watchdog.js';

/**
 * A LINE COSTS THE SAME LATE IN A LONG TURN AS AT ITS BEGINNING (Tynn #1748). Every picture of an agent asks which call runs, and that was
 * looked for among all the calls of the turn, the finished ones too: in a turn of 50,000 lines most of the host's work.
 */

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) };

function open() {
    const dir = mkdtempSync(join(tmpdir(), 'genie2-open-calls-'));
    dirs.push(dir);
    let events: DriverEvents = {}, now = 1_000;
    const factory: SessionDriverFactory = (o) => { events = o.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
    const session = new AgentSession({ agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), driverFactory: factory, processTree: noTree, clock: () => now });
    session.start();
    const tell = (update: object): void => { now += 1; events.onUpdate?.(update as never); };
    return {
        session,
        begins: (id: string, more: object = {}) => { tell({ sessionUpdate: 'tool_call', toolCallId: id, title: `call ${id}`, kind: 'execute', status: 'in_progress', rawInput: { command: `run ${id}` }, ...more }); },
        says: (id: string, status: string) => { tell({ sessionUpdate: 'tool_call_update', toolCallId: id, status }); },
        over: () => events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' } as never),
    };
}

/** How many entries of maps are walked while `work` runs. */
function walked(work: () => void): number {
    const it = Object.getPrototypeOf(new Map().entries()) as { next: () => unknown }, real = it.next;
    let n = 0;
    it.next = function next(this: unknown) { n += 1; return Reflect.apply(real, this, []) as unknown; };
    try { work(); } finally { it.next = real; }
    return n;
}
const pictureOf = (s: AgentSession): unknown[] => [s.runningCall, s.openCalls, s.callsUnderWay, s.editing];

describe('what runs now', () => {
    it('is found without walking the calls that are over', async () => {
        const costAfter = async (finished: number): Promise<number> => {
            const a = open();
            a.session.prompt('go', 'you');
            for (let i = 0; i < finished; i += 1) { a.begins(`t${i}`); a.says(`t${i}`, 'completed'); }
            a.begins('last');
            expect(a.session.runningCall?.toolCallId).toBe('last');
            const cost = walked(() => { pictureOf(a.session); });
            await a.session.settled();
            return cost;
        };
        const few = await costAfter(3), many = await costAfter(2_000);
        expect(few, 'CONTROL: the walk is counted').toBeGreaterThan(0);
        expect(many).toBe(few);
    });

    it('is the same as ever: the newest of those open, one that goes on again, none after the turn', () => {
        const a = open();
        a.session.prompt('go', 'you');
        a.begins('one'); a.begins('two', { kind: 'edit' });
        expect(a.session.runningCall?.toolCallId).toBe('two');
        expect(a.session.openCalls.map((c) => c.command)).toEqual(['run one', 'run two']);
        expect([a.session.callsUnderWay, a.session.editing]).toEqual([2, true]);
        a.says('two', 'completed');
        expect(a.session.runningCall).toMatchObject({ toolCallId: 'one', command: 'run one' });
        expect([a.session.callsUnderWay, a.session.editing]).toEqual([1, false]);
        a.begins('three');
        a.says('one', 'failed');
        // It began before three, and is listed before it although it was over in between.
        a.says('one', 'in_progress');
        expect(a.session.runningCall?.toolCallId).toBe('three');
        expect(a.session.openCalls.map((c) => c.command)).toEqual(['run one', 'run three']);
        a.over();
        expect(pictureOf(a.session)).toEqual([null, [], 0, false]);
    });
});

describe('a host whose loop was held for a minute', () => {
    function late(ms: number, cpu: number): string {
        let t = 1_700_000_000_000, spent = 0, tick: (() => void) | null = null;
        const lines: string[] = [];
        const dog = new HangWatchdog({
            now: () => t, every: (fn) => { tick = fn; return () => { tick = null; }; }, write: () => {}, kill: () => true, alive: () => false, hostRss: () => 1, agents: () => [], lifecycle: () => [],
            cpuMs: () => spent, log: (line) => lines.push(line), header: () => ({}) as never,
        });
        dog.start();
        t += 1_000; tick!();
        t += ms; spent += cpu; tick!();
        return lines.find((l) => l.includes('clock jumped')) ?? '';
    }
    it('is not said to have slept: it worked the whole time', () => {
        expect(late(70_350, 69_871)).toMatch(/this host's loop was held by its own work/);
        expect(late(70_350, 69_871)).not.toMatch(/slept|asleep/);
        expect(late(9_000, 8_500)).toMatch(/held by its own work/);
    });
    it('a machine that slept still is: nothing ran meanwhile', () => {
        expect(late(600_000, 40)).toMatch(/the machine slept/);
    });
});
