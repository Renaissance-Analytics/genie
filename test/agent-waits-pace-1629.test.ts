import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { wireHostPlanKeepalive } from '../src/main/host-plan-keepalive.js';

/** How often the host looks at who waits for whom while agents work (Tynn #1629): a look that takes long is not taken every second. The clock is the test's, and a look takes as long as `cost` says. */
const START = Date.parse('2026-12-30T12:00:00Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

function host(cost: number) {
    const record = (name: string) => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name }), mode: 'automated' as const });
    const driver = record('driver'), crank = record('crank'), other = record('other');
    const turn = new Set<string>([other.id]), heard = new Set<(id: AgentId) => void>(), mailHeard = new Set<() => void>(), sent: Array<{ at: number; text: string }> = [], looks: Array<{ from: number; to: number }> = [];
    let mail: object[] = [];
    const plan = { step: 1, of: 3, doing: 'Merge the work' }, now = (): number => Date.now() - START;
    const emit = (id: AgentId): void => { for (const l of heard) l(id); };
    const h = {
        cost, sent, looks, driver, crank,
        /** Any event of an agent at work, as each piece of its text is one. */
        event: () => { emit(other.id); },
        write: () => { const at = new Date().toISOString(); mail = [{ id: 'm1', seq: 1, from: driver.id, to: crank.id, text: 'x', sentAt: at, readAt: at }]; for (const l of mailHeard) l(); },
        begins: (id: AgentId) => { turn.add(id); emit(id); },
        ends: (id: AgentId) => { turn.delete(id); emit(id); keepalive.turnEnded(id, 'replied'); },
        pass: (ms: number) => vi.advanceTimersByTimeAsync(ms),
        /** An agent writes for `ms`, ten events a second. */
        writes: async (ms: number) => { for (const end = now() + ms; now() < end;) { h.event(); await h.pass(100); } },
        now, stop: () => { keepalive.stop(); },
    };
    const keepalive = wireHostPlanKeepalive({
        host: {
            probe: (id: AgentId) => ({ running: true, plan: id === driver.id ? plan : null, planSteps: null, pendingApproval: null, background: 0, call: null }), lastTurnEnd: () => 'replied', stoppedByYou: () => false,
            promptable: (id: AgentId) => (turn.has(id) ? null : 1), inTurn: (id: AgentId) => turn.has(id), subscribe: (l: (id: AgentId) => void) => { heard.add(l); return () => heard.delete(l); },
            prompt: (id: AgentId, text: string) => { sent.push({ at: now(), text }); turn.add(id); emit(id); return true; }, notice: () => {},
        } as never,
        registry: {
            find: (id: string) => [driver, crank, other].find((a) => a.id === id) ?? null,
            // Read once in each look; the other reader of it comes on the full minute.
            listAgents: () => { if (now() % 60_000 !== 0) { const from = now(); vi.setSystemTime(Date.now() + h.cost); looks.push({ from, to: now() }); } return [driver, crank, other]; },
        } as never,
        inbox: { get stored() { return mail; }, unread: () => [], onMessagesChanged: (l: () => void) => { mailHeard.add(l); return () => mailHeard.delete(l); }, markWaitTold: async () => undefined } as never,
        waitingChanged: () => {}, asked: () => false, settings: { snapshot: () => ({}) } as never, log: () => {},
    });
    return h;
}
const pauses = (looks: ReadonlyArray<{ from: number; to: number }>): number[] => looks.slice(1).map((l, i) => l.from - looks[i]!.to);

describe('looks that events ask for', () => {
    it('come once a second while they are quick', async () => {
        const h = host(2); await h.pass(50); await h.writes(20_000); h.stop();
        expect(h.looks.length).toBeGreaterThanOrEqual(17);
        expect(Math.min(...pauses(h.looks))).toBeGreaterThanOrEqual(1_000);
        expect(Math.max(...pauses(h.looks))).toBeLessThanOrEqual(1_100);
    });
    it('take no more than a twentieth of the time when each takes long', async () => {
        const h = host(92); await h.pass(50); await h.writes(40_000); h.stop();
        expect(h.looks.length).toBeGreaterThan(15);
        expect(Math.min(...pauses(h.looks))).toBeGreaterThanOrEqual(20 * 92);
        expect(Math.max(...pauses(h.looks))).toBeLessThanOrEqual(20 * 92 + 100);
    });
    it('are ten seconds apart at most, however long one took', async () => {
        const h = host(30_000); await h.pass(50); h.event(); await h.pass(1_000);
        expect(h.looks).toHaveLength(1);
        h.cost = 2; await h.writes(10_500);
        expect(h.looks).toHaveLength(2);
        expect(pauses(h.looks)[0]).toBe(10_000);
        await h.writes(1_200); h.stop();
        expect(h.looks, 'one slow look is not remembered after the next').toHaveLength(3);
    });
    it('are not forgotten in the pause: one comes at its end, and only one', async () => {
        const h = host(200); await h.pass(50); h.event(); await h.pass(1_000);
        expect(h.looks).toHaveLength(1);
        h.event(); await h.pass(300); h.event(); h.event(); await h.pass(3_000);
        expect(h.looks).toHaveLength(1);
        await h.pass(20_000); h.stop();
        expect(h.looks).toHaveLength(2);
        expect(pauses(h.looks)[0]).toBe(4_000);
    });
    it('wait no longer once the pause is over: the time since the last look counts', async () => {
        const h = host(400); await h.pass(50); h.event(); await h.pass(1_000); await h.pass(9_000);
        const asked = h.now(); h.event(); await h.pass(1_500); h.stop();
        expect(h.looks).toHaveLength(2);
        expect(h.looks[1]!.from - asked).toBe(1_000);
    });
});

it('a look that is due because a time has come does not wait for the pause to end', async () => {
    const h = host(400); await h.pass(50);
    h.write(); h.begins(h.crank.id); h.ends(h.driver.id); await h.pass(10_000);
    h.ends(h.crank.id); await h.pass(1_000);
    // From this look on it is at rest, and two minutes later the one that waits for it is told.
    const due = h.looks.at(-1)!.from + 2 * 60_000;
    await h.pass(due - 2_000 - h.now());
    expect(h.sent).toEqual([]);
    h.event(); await h.pass(1_000); h.event();
    const last = h.looks.at(-1)!;
    expect(last.to, 'a look just before').toBeGreaterThan(due - 1_500);
    await h.pass(25_000); h.stop();
    expect(h.sent.map((s) => s.text)).toEqual([expect.stringContaining('crank has stopped working and has not answered you')]);
    expect(h.sent[0]!.at - last.to, 'long before the eight seconds are over').toBeLessThan(2_000);
    const at = h.looks.findLastIndex((l) => l.from <= h.sent[0]!.at);
    expect(h.looks[at + 1]!.from - h.looks[at]!.to, 'what events asked for before it and in it comes after its pause').toBeGreaterThanOrEqual(8_000);
    expect(h.looks).toHaveLength(at + 2);
});
it('a clock that is set back leaves nobody without a look', async () => {
    const h = host(400); await h.pass(50); h.event(); await h.pass(1_000);
    expect(h.looks).toHaveLength(1);
    vi.setSystemTime(Date.now() - 3_600_000);
    h.event(); await h.pass(1_100); h.stop();
    expect(h.looks).toHaveLength(2);
});
