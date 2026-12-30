import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRING_BACK_MS } from '../src/core/bring-back.js';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * WHAT WAS KEPT OVER AN UPDATE, FOR AN AGENT WHOSE HELPER THE UPDATE CUT (Tynn #1535 with #1119). Genie's request to start the helper again
 * goes first; then the person's message, then everybody else's. The person's goes a minute after the request at the latest, whatever the
 * agent does with it, and the chat shows it as waiting until then.
 */
const noTree: ProcessTree = { snapshot: () => [], killTree: () => ({ killed: 0, refused: false }) };
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const HELPER = 'a336841d170a4a15b', YOURS = 'please keep the old name', THEIRS = 'nudge: look at the build';
const helper = () => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': { event: 'started', taskId: HELPER, toolUseId: `toolu_${HELPER}`, taskType: 'local_agent', description: 'Fix the links', isBackgrounded: true } } });
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
let dir: string, record: AgentRecord, hosts: SessionHost[];
/** `read`: the workspace is trusted by a read, as most are, not by the person's own yes: each turn needs a new one (Tynn #364). */
function genie(read: boolean) {
    const trust = { trusted: true, reads: 0 };
    const prompts: string[] = [], events: DriverEvents[] = [], timers: { ms: number; fire: () => void }[] = [];
    const host = new SessionHost({ userData: dir, processTree: noTree, ...(read ? { untrustedFilesFor: async () => null, untrustedNow: () => false, verdictNow: { durable: () => false, read: async () => { trust.reads += 1; return trust.trusted; } } } : {}), driverFor: () => (options) => {
        events.push(options.events);
        return { start: () => {}, prompt: (text) => { prompts.push(typeof text === 'string' ? text : JSON.stringify(text)); }, kill: () => {}, cancel: () => {}, cliSessionId: THREAD };
    }, readLater: (ms, fire) => { const t = { ms, fire }; timers.push(t); return () => { const at = timers.indexOf(t); if (at >= 0) timers.splice(at, 1); }; } });
    hosts.push(host);
    return {
        host, prompts, trust,
        say: (u: Record<string, unknown>) => events.at(-1)!.onUpdate?.(u),
        end: () => events.at(-1)!.onTurnEnd?.(END),
        minute: () => { for (const t of timers.filter((x) => x.ms === BRING_BACK_MS)) { timers.splice(timers.indexOf(t), 1); t.fire(); } },
        asked: async (n: number) => { await vi.waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(n), { timeout: 10_000 }); return prompts[n - 1]!; },
        yours: () => chatMessages({ agent: { ...record, fidelity: 'declared' }, session: host.probe(record.id), rows: host.ledgerFor(record.id) } as never).find((m) => m.text === YOURS),
    };
}
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1535-')); hosts = []; record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' }), threadId: THREAD }; });
afterEach(async () => { for (const h of hosts) { h.stopAll(); await h.settled(); } await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** An agent whose reply is over while its helper works, stopped for an update, written to meanwhile, and up again in the new host. */
async function updated(read = false) {
    const old = genie(false);
    old.host.start(record, dir);
    old.host.prompt(record.id, 'the work', 'you'); old.say(helper()); old.say(says('It works on it.')); old.end();
    old.host.holdForShutdown();
    old.host.endForShutdown(record.id);
    await old.host.ended(record.id);
    // The other one came first: the person's still goes before it.
    expect(old.host.deliver(record.id, THEIRS, 'nightly build')).toBe(true);
    expect(old.host.prompt(record.id, YOURS, 'you')).toBe(true);
    await old.host.stopAll();
    await old.host.drained(1_000);
    const next = genie(read);
    expect(next.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true });
    await next.host.deliverKept(record.id);
    const request = await next.asked(1);
    expect(request).toContain(HELPER);
    expect(request).not.toContain(YOURS);
    return next;
}
/** The chat's rows of the run before are read as it opens, so it is looked at until they are there. */
const showsAsWaiting = (g: ReturnType<typeof genie>) => vi.waitFor(() => { expect(g.yours()).toMatchObject({ queued: true, queuedForBackground: true }); });
/** The person's went, once, and before the other's, which went once too. */
async function wentInOrder(g: ReturnType<typeof genie>, turn: number) {
    expect(await g.asked(turn)).toContain(YOURS);
    await vi.waitFor(() => expect(g.yours()).toMatchObject({ delivered: true }));
    for (let i = 0; i < 4; i += 1) { g.end(); await g.host.settled(); }
    const all = g.prompts.join('|');
    expect([all.split(YOURS).length, all.split(THEIRS).length]).toEqual([2, 2]);
    expect(all.indexOf(YOURS)).toBeLessThan(all.indexOf(THEIRS));
}

describe('the person\'s message kept over an update, behind the request to start a helper again', { timeout: 30_000 }, () => {
    it('the helper runs again: the message is the very next turn', async () => {
        const g = await updated();
        await showsAsWaiting(g);
        g.say(helper()); g.say(says('It runs again.')); g.end();
        await wentInOrder(g, 2);
    });

    it('the agent never starts it: it is asked once more, and the message is the next turn after that', async () => {
        const g = await updated();
        g.say(says('On it.')); g.end();
        expect(await g.asked(2)).toContain(HELPER);
        expect(g.prompts.join()).not.toContain(YOURS);
        await showsAsWaiting(g);
        g.say(says('Yes.')); g.end();
        await wentInOrder(g, 3);
    });

    it.each([['', false], [', also when that takes a new read of the trust', true]])('a minute after the first request it goes, also when the agent is at the second one then%s', async (_, read) => {
        const g = await updated(read);
        g.say(says('On it.')); g.end();
        await g.asked(2);
        g.say(says('Still on it.'));
        await showsAsWaiting(g);
        g.minute();
        await wentInOrder(g, 3);
    });

    it.each([['', false], [', also when that takes a new read of the trust', true]])('a minute after the request it goes, also when the agent does nothing at all%s', async (_, read) => {
        const g = await updated(read);
        await showsAsWaiting(g);
        g.minute();
        await wentInOrder(g, 2);
    });

    it('a minute after the request nothing goes into the turn that runs when the new read says untrusted, nor when that turn ends', async () => {
        const g = await updated(true);
        g.say(says('On it.'));
        await showsAsWaiting(g);
        const before = g.trust.reads;
        g.trust.trusted = false;
        g.minute();
        // CONTROL: the minute asked for a new read, and its answer is in.
        await vi.waitFor(() => expect(g.trust.reads).toBeGreaterThan(before));
        await g.host.settled(); await new Promise((r) => { setTimeout(r, 50); });
        expect(g.prompts).toHaveLength(1);
        g.end(); await g.host.settled(); await new Promise((r) => { setTimeout(r, 50); });
        expect(g.prompts.filter((p) => p.includes(YOURS) || p.includes(THEIRS))).toEqual([]);
        expect(g.host.workWaiting(record.id)).toBe(true);
    });
});
