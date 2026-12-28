import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionStore } from '@particle-academy/prism-harness';
import { describe, expect, it, vi } from 'vitest';
import { AgentDetailReceiver, heldRows, rowsPatch, type AgentPushPayload, type HeldRows } from '../src/core/agent-push-wire.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentPush } from '../src/main/agent-push.js';
import { applyPatch } from '../src/main/session-engine-client.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * A ROW THE WINDOW NEVER GOT, AND A REPLY DRAWN TWICE (Tynn #1235, found by its pictures: "Nothing new for you y" stood above
 * "Nothing new for you yet. The tests…", and the person's message before it was gone; the phone had all of it).
 *
 * The host grows an agent's ledger IN PLACE and builds a new one when its recorded history has been read. A push compares
 * the ledger with the one sent before. When rows had been added to the old array since, they were counted as sent: the
 * window never got them, every row after them was one place off, and a growing reply was put after itself.
 */
interface Row { readonly id: string; readonly text: string }
const row = (id: string, text = id): Row => ({ id, text });

/** A window that gets every patch, as `AgentDetailViews` applies it. */
function pushed() {
    const receiver = new AgentDetailReceiver<{ id: string }, Row>();
    let held: HeldRows<Row> | null = null, seq = 0;
    return (rows: readonly Row[]): readonly Row[] => {
        const patch = rowsPatch(held, rows);
        held = heldRows(seq += 1, rows);
        return receiver.apply({ seq, detail: { id: 'a' }, rows: patch })!.rows;
    };
}

describe('what a push sends when the ledger was built again', () => {
    it('rows added to the old one since the last push are sent: nothing is missing, and the reply is there once', () => {
        const push = pushed();
        const turn = row('turn'), asked = row('you', 'Anything new?');
        const old = [turn];
        push(old);
        old.push(asked);
        const built = [...old];
        expect(push(built)).toEqual([turn, asked]);
        built.push(row('reply', 'Nothing new for you y'));
        push(built);
        built[2] = row('reply', 'Nothing new for you yet.');
        expect(push(built).map((r) => r.text)).toEqual(['turn', 'Anything new?', 'Nothing new for you yet.']);
    });

    it('a reply that grew in the old one since the last push is sent as it is now', () => {
        const push = pushed();
        const old = [row('turn'), row('reply', 'half')];
        push(old);
        old[1] = row('reply', 'half and the rest');
        expect(push([...old]).map((r) => r.text)).toEqual(['turn', 'half and the rest']);
    });

    it('CONTROL: what did not change is not sent again', () => {
        const old = [row('one'), row('two'), row('three')];
        const held = heldRows(1, old);
        expect(rowsPatch(held, [...old, row('four')])).toMatchObject({ base: 1, keep: 3, append: [{ id: 'four' }] });
        expect(rowsPatch(held, [...old])).toMatchObject({ keep: 3, append: [] });
    });

    it('whatever the host does between two pushes, the window and the engine’s replica hold what it holds', () => {
        // A small repeatable generator: the same 400 runs every time.
        let s = 1235;
        const next = (n: number): number => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
        for (let run = 0; run < 400; run += 1) {
            const window = pushed();
            let held: HeldRows<Row> | null = null, replica: Parameters<typeof applyPatch>[0] = null, seq = 0, made = 0;
            let ledger: Row[] = [];
            for (let i = 0; i < 40; i += 1) {
                const what = next(10);
                if (what < 4) ledger.push(row(`r${made += 1}`));
                else if (what < 6 && ledger.length > 0) ledger[ledger.length - 1] = row(ledger.at(-1)!.id, `grown ${i}`);
                else if (what === 6) ledger = [...ledger];
                else if (what === 7) ledger = [row(`history ${made += 1}`), ...ledger];
                else {
                    expect(window(ledger)).toEqual(ledger);
                    const patch = rowsPatch(held, ledger);
                    held = heldRows(seq += 1, ledger);
                    replica = applyPatch(replica, patch as never, seq);
                    expect(replica.rows).toEqual(ledger);
                }
            }
        }
    });
});

const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

describe('an agent that starts while its chat is open', () => {
    it('has every row in the window though its history was read between two pushes, and its reply once', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-row-lost-'));
        // The recorded history, held back until the test lets it be read.
        let read = (): void => {};
        const waits = new Promise<void>((go) => { read = go; });
        const logs = new Map<string, Record<string, unknown>[]>();
        const store = {
            get: async () => null, put: async () => {}, forget: async () => {},
            withLock: async <T>(_k: string, cb: () => T | Promise<T>) => cb(),
            durability: () => 'durable' as const,
            appendLog: async (k: string, entries: readonly Record<string, unknown>[]) => { logs.set(k, [...(logs.get(k) ?? []), ...entries]); },
            readLog: async (k: string) => { await waits; return (logs.get(k)?.slice() ?? null) as never; },
            logLength: async (k: string) => logs.get(k)?.length ?? null,
            clearLog: async () => {},
        } as unknown as SessionStore;
        let events: DriverEvents = {};
        const driverFor: DriverFor = () => (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } }; };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, store: () => store });
        try {
            const agent = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'claude', name: 'atlas' });
            expect(host.start(agent, dir)).toEqual({ ok: true });
            const receiver = new AgentDetailReceiver<{ id: string }, TimedEvent>();
            let window: readonly TimedEvent[] = [], clock = 0, timers: (() => void)[] = [];
            const push = new AgentPush<{ id: string; rows: readonly TimedEvent[] }, TimedEvent>({
                detailFor: () => ({ id: agent.id, rows: host.ledgerFor(agent.id) }),
                send: (_id, payload: AgentPushPayload<{ id: string }, TimedEvent>) => { window = receiver.apply(payload)?.rows ?? window; },
                schedule: (_ms, fn) => { timers.push(fn); return () => { timers = timers.filter((t) => t !== fn); }; },
                now: () => clock,
            });
            host.subscribe((id) => push.changed(id));
            const interval = (): void => { clock += 1000; const due = timers; timers = []; for (const t of due) t(); };
            const shown = (): string[] => window.map((r) => (r.event.kind === 'message' ? r.event.text : r.event.kind));
            push.watch(agent.id, true);
            interval();
            const say = (text: string): void => { events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }); };
            // The chat is open; the agent takes steps, and only then has the history been read. One push says both.
            events.onUpdate?.({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'Bash', title: 'step', kind: 'execute', status: 'pending', rawInput: { command: 'ls' } });
            events.onUpdate?.({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [] });
            const unsent = host.ledgerFor(agent.id).length - window.length;
            // CONTROL: a row is waiting for the next push, or this run proves nothing.
            expect(unsent).toBeGreaterThan(0);
            read();
            await vi.waitFor(() => { host.ledgerFor(agent.id); expect(host.historyPending(agent.id)).toBe(false); });
            await new Promise((go) => setTimeout(go, 20));
            interval();
            expect(window).toEqual(host.ledgerFor(agent.id));
            say('Nothing new for you y');
            interval();
            say('et. The tests are still running;');
            interval();
            expect(window).toEqual(host.ledgerFor(agent.id));
            expect(shown().filter((t) => t.startsWith('Nothing new'))).toEqual(['Nothing new for you yet. The tests are still running;']);
        } finally {
            await host.stopAll();
            await host.settled();
            await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
        }
    });
});
