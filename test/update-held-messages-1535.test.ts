import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost } from '../src/main/session-host.js';
import { ledgerRow } from '../src/core/stream-view.js';
import { recordShutdown } from '../src/main/shutdown-record.js';
import { Store } from '../src/main/store.js';

/**
 * WHAT IS SENT DURING AN UPDATE ARRIVES AFTER IT, ONCE AND IN ORDER (Tynn #1535). Before: what waited in a session at the update's stop
 * was written down as "not delivered", and the restore after the update never sent it: only the person's own Restart did.
 */
const noTree: ProcessTree = { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) };
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
let dir: string, record: AgentRecord, hosts: SessionHost[];
function genie() {
    const prompts: string[] = [], events: DriverEvents[] = [];
    let starts = 0;
    const host = new SessionHost({ userData: dir, processTree: noTree, driverFor: () => (options) => {
        events.push(options.events); starts += 1;
        return { start: () => {}, prompt: (text) => { prompts.push(typeof text === 'string' ? text : JSON.stringify(text)); }, kill: () => {}, cancel: () => {}, cliSessionId: null };
    } });
    hosts.push(host);
    return { host, prompts, end: () => events.at(-1)!.onTurnEnd?.(END), get starts() { return starts; } };
}
const at = (text: string, all: string) => all.indexOf(text);
/** Everything the provider was given, in order, whatever turns it came in; each turn ended so that the next can go. */
async function given(g: ReturnType<typeof genie>): Promise<string> {
    for (let i = 0; i < 6; i += 1) { g.end(); await g.host.settled(); }
    return g.prompts.join('\n');
}
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1535-')); hosts = []; record = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' }); });
afterEach(async () => { for (const h of hosts) { h.stopAll(); await h.settled(); } await rm(dir, { recursive: true, force: true }); });

async function update(old: ReturnType<typeof genie>) { await old.host.stopAll(); await old.host.drained(1_000); }

describe('an agent that was stopped because it is ready', () => {
    it('is not started by anything until the update is over; what is sent is kept, the person\'s first, each once', async () => {
        const old = genie();
        old.host.start(record, dir);
        old.host.prompt(record.id, 'the work'); old.end();
        old.host.holdForShutdown();
        old.host.endForShutdown(record.id);
        await old.host.ended(record.id);
        const starts = old.starts;
        // Mail, a nudge, a message of the person: each asks for a start first. None comes, and the answer is no failure.
        expect(old.host.start(record, dir)).toEqual({ ok: true });
        expect(old.starts).toBe(starts);
        expect(old.host.deliver(record.id, 'nudge: look at the build', 'nightly build')).toBe(true);
        expect(await old.host.promptWith(record.id, 'and please keep the old name', [])).toEqual({ ok: true });
        expect(old.host.prompt(record.id, 'second thought: rename it', 'you')).toBe(true);
        // A notice its sender tells again by itself is not kept: it would come twice.
        expect(old.host.handOff(record.id, 'You have 2 new messages', 'genie', { retold: true })).toBeNull();
        expect(old.prompts).toEqual(['the work']);
        await old.host.drained(1_000);
        const said = () => chatMessages({ agent: { id: record.id, name: 'atlas' }, session: null, rows: old.host.ledgerFor(record.id) } as never).filter((m) => m.text.includes('keep the old name'));
        await expect.poll(() => said()).toMatchObject([{ queued: true, queuedForReturn: true }]);
        await update(old);

        const next = genie();
        expect(next.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true });
        expect(await next.host.deliverKept(record.id, { text: 'GO ON', by: 'genie' })).toBe(3);
        const all = await given(next);
        const order = ['keep the old name', 'second thought', 'nudge: look at the build', 'GO ON'].map((t) => at(t, all));
        expect(order.every((n) => n >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        for (const t of ['keep the old name', 'second thought', 'nudge: look at the build', 'GO ON']) expect(all.split(t)).toHaveLength(2);
        expect(await next.host.deliverKept(record.id)).toBe(0);
    });

    it('a slash command is refused with its reason, so it stays in the composer', async () => {
        const old = genie();
        old.host.start(record, dir);
        old.host.holdForShutdown(); old.host.endForShutdown(record.id);
        expect(await old.host.promptWith(record.id, '/compact', [])).toMatchObject({ ok: false, reason: expect.stringMatching(/about to stop/) });
    });

    it('the update called off: it starts again, and gets what was kept', async () => {
        const old = genie();
        old.host.start(record, dir);
        old.host.holdForShutdown(); old.host.endForShutdown(record.id); await old.host.ended(record.id);
        await old.host.promptWith(record.id, 'kept meanwhile', []);
        old.host.releaseAfterShutdown();
        const starts = old.starts;
        expect(old.host.start(record, dir)).toEqual({ ok: true });
        expect(old.starts).toBe(starts + 1);
        expect(await old.host.deliverKept(record.id)).toBe(1);
        expect(old.prompts.join('\n')).toContain('kept meanwhile');
    });
});

describe('an idle agent that stays until the common stop', () => {
    it('gets what waited in its session after the restart, once; an older message that was not delivered stays the person\'s to send', async () => {
        await genie().host.recordOwed(record.id, 'an old draft', 'you');
        const old = genie();
        old.host.start(record, dir);
        old.host.holdForShutdown();
        old.host.promptWith(record.id, 'typed during the update', []);
        old.host.deliver(record.id, 'mail during the update', 'bolt');
        expect(old.prompts).toEqual([]);
        await update(old);
        const next = genie();
        next.host.start(record, dir, { why: 'boot-restore' });
        expect(await next.host.deliverKept(record.id)).toBe(2);
        const all = await given(next);
        expect(at('typed during the update', all)).toBeGreaterThanOrEqual(0);
        expect(at('mail during the update', all)).toBeGreaterThan(at('typed during the update', all));
        expect(all).not.toContain('an old draft');
    });
});

describe('who comes back after the restart', () => {
    it('an agent stopped before the others is on the lists at once, and whoever records the shutdown keeps it', async () => {
        const store = new Store(dir);
        await store.addToAtQuit('ready', false);
        await store.addToAtQuit('cut', true);
        await store.addToAtQuit('ready', false);
        const roster = ['idle', 'ready', 'cut', 'stopped-by-you'].map((id) => ({ id }));
        await recordShutdown({
            agents: () => roster,
            probe: (id) => ((id as string) === 'idle' ? { running: true, turnState: 'idle', inTurn: false } : null),
            pending: async () => ({ running: await store.readRunningAtQuit(), interrupted: await store.readInterruptedAtQuit() }),
            markRunningAtQuit: (ids) => store.writeRunningAtQuit(ids), markInterruptedAtQuit: (ids) => store.writeInterruptedAtQuit(ids),
        });
        expect([await store.readRunningAtQuit(), await store.readInterruptedAtQuit()]).toEqual([['idle', 'ready', 'cut'], ['cut']]);
        await store.dropFromAtQuit('cut');
        expect([await store.readRunningAtQuit(), await store.readInterruptedAtQuit()]).toEqual([['idle', 'ready'], []]);
    });
});

describe('the stream of an agent whose message was kept', () => {
    it('says that it waits and is sent, not that it is an unsent draft', () => {
        const says = (status: 'carried' | 'undelivered') => ledgerRow({ id: 'r', at: 0, event: { kind: 'prompt_delivery', id: 'p', status } }).main;
        expect(says('carried')).toBe('Queued input waits · sent when the agent can take it');
        expect(says('undelivered'), 'CONTROL: one that was not delivered is a draft').toBe('Queued input kept as an unsent draft');
    });
});
