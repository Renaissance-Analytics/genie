import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { wireHostPlanKeepalive } from '../src/main/host-plan-keepalive.js';

/** The host's own wiring (Tynn #1377), on a clock of the test's: what an agent that drives another one is sent. */
const MIN = 60_000;
beforeEach(() => { vi.useFakeTimers({ now: Date.parse('2026-12-27T12:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

function host() {
    const record = (name: string) => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name }), mode: 'automated' as const });
    const driver = record('driver'), crank = record('crank');
    const turn = new Set<string>(), sent: Array<[number, string]> = [], heard = new Set<(id: AgentId) => void>(), mailHeard = new Set<() => void>(), shown: string[] = [], asides: unknown[] = [], began = Date.now();
    let mail: object[] = [], n = 0;
    const plan = { step: 1, of: 3, doing: 'Merge the work' };
    const emit = (id: AgentId) => { for (const l of heard) l(id); };
    const keepalive = wireHostPlanKeepalive({
        host: {
            probe: (id: AgentId) => ({ running: true, plan: id === driver.id ? plan : null, planSteps: null, pendingApproval: null, background: 0, call: null }), lastTurnEnd: () => 'replied', stoppedByYou: () => false,
            promptable: (id: AgentId) => (turn.has(id) ? null : 1), inTurn: (id: AgentId) => turn.has(id), subscribe: (l: (id: AgentId) => void) => { heard.add(l); return () => heard.delete(l); },
            prompt: (id: AgentId, text: string, _by: string, context: { aside?: boolean } = {}) => { if (id === driver.id) { sent.push([Date.now() - began, text]); asides.push(context.aside === true); } turn.add(id); emit(id); return true; }, notice: () => {},
        } as never,
        registry: { find: (id: string) => [driver, crank].find((a) => a.id === id) ?? null, listAgents: () => [driver, crank] } as never,
        inbox: { get stored() { return mail; }, unread: () => [], onMessagesChanged: (l: () => void) => { mailHeard.add(l); return () => mailHeard.delete(l); }, markWaitTold: async (id: string) => { mail = mail.map((m) => ((m as { id: string }).id === id ? { ...m, waitTold: true } : m)); } } as never,
        waitingChanged: (id: AgentId) => { shown.push(id); },
        asked: () => false, settings: { snapshot: () => ({}) } as never, log: () => {},
    });
    const w = {
        driver, crank, sent, asides, shown, keepalive,
        write: (from: AgentId, to: AgentId) => { const at = new Date().toISOString(); mail = [...mail, { id: `m${++n}`, seq: n, from, to, text: 'x', sentAt: at, readAt: at }]; for (const l of mailHeard) l(); },
        begins: (id: AgentId) => { turn.add(id); emit(id); },
        ends: (id: AgentId) => { turn.delete(id); emit(id); keepalive.turnEnded(id, 'replied'); },
        pass: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    };
    return w;
}

describe('an automated agent with an open plan that gave work to another one', () => {
    it('gets no plan nudge while that one works, however often its turn ends', async () => {
        const h = host();
        h.write(h.driver.id, h.crank.id); h.begins(h.crank.id);
        for (let i = 0; i < 5; i++) { h.begins(h.driver.id); await h.pass(1_000); h.ends(h.driver.id); await h.pass(5 * MIN); }
        expect(h.sent).toEqual([]);
        expect(h.keepalive.waiting(h.driver.id)).toBe('Waiting for crank');
        expect(h.shown).toContain(h.driver.id);
        h.keepalive.stop();
    });
    it('is told once when that one comes to rest without an answer', async () => {
        const h = host();
        h.write(h.driver.id, h.crank.id); h.begins(h.crank.id); h.ends(h.driver.id); await h.pass(3 * MIN);
        h.ends(h.crank.id); await h.pass(MIN);
        expect(h.sent).toEqual([]);
        await h.pass(2 * MIN);
        expect(h.sent.map(([, text]) => text)).toEqual([expect.stringContaining('crank has stopped working and has not answered you')]);
        h.keepalive.stop();
    });
});

it('one that waits for nobody is nudged as before the first time, and then never twice within a minute', async () => {
    const h = host();
    h.ends(h.driver.id); await h.pass(5_000);
    expect(h.sent.map(([at]) => at)).toEqual([5_000]);
    for (let i = 0; i < 20; i++) { h.ends(h.driver.id); await h.pass(MIN); }
    const at = h.sent.map(([when]) => when);
    expect(at.slice(1).every((when, i) => when - at[i]! >= MIN)).toBe(true);
    expect(at).toHaveLength(3);
    h.keepalive.stop();
});

it('a turn silent for long is asked why, which is a word beside its work and no work; the nudge for its plan is work (Tynn #1537)', async () => {
    const h = host();
    h.begins(h.driver.id); await h.pass(3 * 60 * MIN);
    expect(h.sent.map(([, text]) => text)).toEqual([expect.stringMatching(/^Your turn has been silent for /)]);
    h.ends(h.driver.id); await h.pass(5 * MIN);
    expect(h.sent.length).toBeGreaterThan(1);
    expect(h.asides).toEqual([true, ...h.asides.slice(1).map(() => false)]);
    h.keepalive.stop();
});
