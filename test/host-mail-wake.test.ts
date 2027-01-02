import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatCommsOf, chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { wireHostMailWake } from '../src/main/host-mail-wake.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { Store } from '../src/main/store.js';
import { HeldWakes } from '../src/main/update-hold.js';
import { rmHome, savedMail } from './helpers/mail.js';

/**
 * MAIL WAKES AN AGENT WITH NO WINDOW (the host split, P3.2; the owner, 2026-10-31: "the person must never have to type for
 * an agent to get its notifications"). The mail wake was the window's: with the UI closed, mail to an idle or stopped agent
 * waited for a window. It is genie-host's now — the inbox, the sessions, the roster and the settings are all here — so a
 * stopped agent is started for its mail and told, under the same refusals a person's start has: an asleep workspace, the
 * agent cap, each said by name and starting nothing.
 */

const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const settle = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); };

interface Fake { prompts: string[]; events: DriverEvents }
const fakes = new Map<string, Fake>();
const driverFor: DriverFor = (record) => {
    const factory: SessionDriverFactory = (options) => {
        let inFlight = false;
        const fake: Fake = { prompts: [], events: { ...options.events,
            onTurnEnd: (outcome) => { inFlight = false; options.events.onTurnEnd?.(outcome); } } };
        fakes.set(record.id, fake);
        return { start: () => {}, prompt: (content: unknown) => {
            if (record.provider === 'codex' && inFlight) throw new Error('Codex turn already in flight');
            inFlight = true;
            fake.prompts.push(typeof content === 'string' ? content : JSON.stringify(content));
        }, kill: () => {}, cliSessionId: null };
    };
    return factory;
};

const cleanups: Array<() => Promise<void> | void> = [];
// The real clock first: a test that ran out of time never reaches its own `finally`, and every wait after it would stand still.
afterEach(async () => { vi.useRealTimers(); for (const c of cleanups.splice(0).reverse()) await c(); fakes.clear(); });

async function rig(options: { asleep?: boolean; cap?: string; sessionEvents?: boolean; provider?: 'claude' | 'codex'; held?: HeldWakes } = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'host-wake-'));
    const ws = await mkdtemp(join(tmpdir(), 'host-wake-ws-'));
    const store = new Store(dir);
    const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: options.provider ?? 'claude', name: 'atlas' });
    const other = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'other' });
    await store.writeWorkspaces([{ id: 'ws', path: ws, ...(options.asleep ? { asleep: true } : {}) }]);
    await store.writeAgents([atlas, other]);
    const registry = new HostRegistry(store);
    await registry.refresh();
    registry.setNames(new Map([['ws', 'Riverside']]));
    const inbox = await InboxStore.open(dir);
    const settings = await SettingsStore.open(dir);
    if (options.cap) await settings.setFor('ws', 'agent_cap', options.cap);
    const host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree });
    // A quiet event source models an idle session that sends NO further events to the mail wake.
    const subscribe = options.sessionEvents === false ? vi.spyOn(host, 'subscribe').mockReturnValue(() => {}) : null;
    const log: string[] = [];
    const off = wireHostMailWake({ inbox, host, registry, settings, osaDir: dir, log: (l) => log.push(l), ...(options.held ? { held: options.held } : {}) });
    cleanups.push(async () => { off(); subscribe?.mockRestore(); host.stopAll(); await host.settled(); await rmHome(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); await rmHome(ws, { recursive: true, force: true }); });
    return { dir, inbox, host, atlas, other, log };
}

describe('mail wakes an agent in genie-host', () => {
    describe('a council’s mail starts nothing and is read with the agent’s next work (Tynn #1868)', () => {
        const app = (kind: 'genie' | 'site', id: string) => ({ source: { kind, id, name: id, workspaceId: 'ws' }, label: `${kind}:${id}@ws`, subject: 'Your vote is needed', level: 'info' as const });
        const council = (r: Awaited<ReturnType<typeof rig>>, event: string) => r.inbox.send({ from: 'app:genie:councils' as AgentId, to: r.atlas.id, text: `{"event":"${event}"}`, app: app('genie', 'councils') });
        const said = (r: Awaited<ReturnType<typeof rig>>) => fakes.get(r.atlas.id)?.prompts ?? [];
        /** Longer than the push waits for more mail, in real time. */
        const quiet = () => new Promise((done) => setTimeout(done, 2_200));
        const end = (r: Awaited<ReturnType<typeof rig>>) => fakes.get(r.atlas.id)!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });

        it('A STOPPED AGENT stays stopped; another agent’s mail starts it (CONTROL), and it reads both', async () => {
            const r = await rig();
            await council(r, 'round_opened');
            await council(r, 'round_closed');
            await quiet();
            expect(r.host.runOf(r.atlas.id)).toBeNull();
            expect(r.inbox.unread(r.atlas.id)).toHaveLength(2);
            await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'the build is red' });
            await vi.waitFor(() => { expect(said(r).join('\n')).toContain('the build is red'); }, { timeout: 5_000 });
            expect(said(r)).toHaveLength(1);
            expect(said(r)[0]).toContain('round_opened');
            expect(said(r)[0]).toContain('round_closed');
            expect(said(r)[0]).toContain('Answer with the `council` tool');
            expect(said(r)[0]).not.toContain('Sent by genie:councils@ws');
        });

        it('WHAT WAS DECIDED on something the agent asked for starts it, and brings the council’s other mail', async () => {
            const r = await rig();
            await council(r, 'round_opened');
            await quiet();
            expect(r.host.runOf(r.atlas.id)).toBeNull();
            await r.inbox.send({ from: 'app:genie:council-decisions' as AgentId, to: r.atlas.id, text: '{"event":"council_made"}', app: app('genie', 'council-decisions') });
            await vi.waitFor(() => { expect(said(r).join('\n')).toContain('council_made'); }, { timeout: 5_000 });
            expect(said(r)).toHaveLength(1);
            expect(said(r)[0]).toContain('round_opened');
            expect(said(r)[0]).not.toContain('Sent by genie:');
        });

        it('AN IDLE AGENT gets no turn, neither when it starts nor after a turn of its own; its next turn brings all of it, once', async () => {
            const r = await rig();
            await council(r, 'before_it_ran');
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            await council(r, 'round_opened');
            await quiet();
            expect(said(r)).toEqual([]);
            expect(r.host.prompt(r.atlas.id, 'look at the build', 'you')).toBe(true);
            await vi.waitFor(() => { expect(said(r)).toHaveLength(2); }, { timeout: 5_000 });
            expect(said(r)[0]).toContain('look at the build');
            expect(said(r)[1]).toContain('before_it_ran');
            expect(said(r)[1]).toContain('round_opened');
            await vi.waitFor(() => { expect(r.inbox.unread(r.atlas.id)).toEqual([]); }, { timeout: 5_000 });
            end(r);
            await settle();
            await council(r, 'round_closed');
            await quiet();
            expect(said(r)).toHaveLength(2);
            expect(r.inbox.unread(r.atlas.id)).toHaveLength(1);
        });

        it('A WORKSPACE ASLEEP is not even asked to start one (CONTROL: an agent’s mail is refused there by name)', async () => {
            const r = await rig({ asleep: true });
            await council(r, 'round_opened');
            await settle();
            expect(r.log).toEqual([]);
            await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'the build is red' });
            await settle();
            expect(r.log).not.toEqual([]);
            expect(r.host.runOf(r.atlas.id)).toBeNull();
        });

        it('AFTER AN UPDATE, an agent whose other mail was read meanwhile is not started for the council’s alone (CONTROL: for an agent’s it is)', async () => {
            const held = new HeldWakes();
            const r = await rig({ held });
            await council(r, 'round_opened');
            held.makeUp([r.atlas.id]);
            await settle();
            expect(r.host.runOf(r.atlas.id)).toBeNull();
            held.hold(() => {});
            await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'the build is red' });
            await settle();
            expect(r.host.runOf(r.atlas.id)).toBeNull();
            const kept = held.kept();
            expect(kept).toEqual([r.atlas.id]);
            held.release();
            held.makeUp(kept);
            await vi.waitFor(() => { expect(said(r).join('\n')).toContain('the build is red'); }, { timeout: 5_000 });
        });

        it('A SITE’S MAIL to an idle agent is told as before, and takes the council’s with it', async () => {
            const r = await rig();
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            await council(r, 'round_opened');
            await quiet();
            expect(said(r)).toEqual([]);
            await r.inbox.send({ from: 'app:site:shop' as AgentId, to: r.atlas.id, text: 'an order', app: app('site', 'shop') });
            await vi.waitFor(() => { expect(said(r)).toHaveLength(1); }, { timeout: 5_000 });
            expect(said(r)[0]).toContain('an order');
            expect(said(r)[0]).toContain('round_opened');
        });
    });

    it('Tynn #672 (A) RETRY: IDLE, one refused handoff, then timers alone deliver that message id within 5 s exactly once', async () => {
        const r = await rig({ sessionEvents: false });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const handOff = vi.spyOn(r.host, 'handOff');
        try {
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            expect(r.host.prompt(r.atlas.id, 'warm up', 'you')).toBe(true);
            const fake = fakes.get(r.atlas.id)!;
            fake.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
            await vi.advanceTimersByTimeAsync(15_000);
            expect(r.host.probe(r.atlas.id)?.turnState).toBe('idle');
            expect(r.host.probe(r.atlas.id)?.cooling).toBe(false);
            expect(r.host.inTurn(r.atlas.id)).toBe(false);
            expect(r.host.deliverable(r.atlas.id)).not.toBeNull();
            expect(fake.prompts).toEqual(['warm up']);
            await r.host.settled();
            handOff.mockClear();

            handOff.mockImplementationOnce(() => { throw new Error('injected transient handoff refusal'); });
            const text = 'The deployment finished; the requested result is ready.';
            const arrivedAt = Date.now();
            const message = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text });
            expect(handOff).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1_500);
            expect(handOff.mock.results[0]?.type).toBe('throw');
            expect(handOff.mock.results[0]?.value).toEqual(new Error('injected transient handoff refusal'));
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).toBeNull(); // refusal is not delivery

            // Only timer progression follows the one arrival; no input, receive, ready or session event can rescue it.
            await vi.advanceTimersByTimeAsync(3_500);
            expect(Date.now() - arrivedAt).toBe(5_000);
            const successfulForMessage = () => handOff.mock.calls.filter((call, index) => {
                const result = handOff.mock.results[index];
                return result?.type === 'return' && result.value?.queued === null
                    && call[3]?.mail?.some((m) => m.id === message.id);
            });
            expect(handOff).toHaveBeenCalledTimes(2);
            expect(successfulForMessage()).toHaveLength(1);
            expect(fake.prompts.slice(1)).toHaveLength(1); // the fake provider actually accepted the retry
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).not.toBeNull();
            expect(r.inbox.unread(r.atlas.id)).toEqual([]);

            const deliveredMail = () => r.host.rowsFor(r.atlas.id).flatMap(({ event }) =>
                event.kind === 'message' && event.speaker === 'peer' && event.peerName === 'genie' ? event.mail ?? [] : []);
            expect(deliveredMail()).toEqual([expect.objectContaining({ id: message.id, from: r.other.id, fromName: 'other', text })]);
            const thread = () => chatThreadFrom({ agent: { ...r.atlas, fidelity: 'declared' },
                session: r.host.probe(r.atlas.id), rows: r.host.rowsFor(r.atlas.id),
                comms: chatCommsOf(r.inbox.involving(r.atlas.id)) }, r.atlas.id, [], Date.now);
            const deliveredCards = () => thread().messages.filter(card => card.mailId === message.id);
            expect(deliveredCards().map(({ mailId, text, delivered }) => ({ mailId, text, delivered }))).toEqual([
                { mailId: message.id, text, delivered: true },
            ]);
            expect(thread().messages.some(card => card.who === 'delivery')).toBe(false);

            await vi.advanceTimersByTimeAsync(10_000);
            expect(handOff).toHaveBeenCalledTimes(2);
            expect(successfulForMessage()).toHaveLength(1);
            expect(fake.prompts.slice(1)).toHaveLength(1);
            expect(deliveredMail()).toHaveLength(1);
            expect(deliveredCards()).toHaveLength(1);
        } finally {
            handOff.mockRestore();
            vi.useRealTimers();
        }
    });

    it('Tynn #672 (B) BODY / no-nudge: actual sender and body reach the provider within 5 s exactly once', async () => {
        const r = await rig({ sessionEvents: false });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const handOff = vi.spyOn(r.host, 'handOff');
        try {
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            expect(r.host.prompt(r.atlas.id, 'warm up', 'you')).toBe(true);
            const fake = fakes.get(r.atlas.id)!;
            fake.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
            // Let Cooling finish BEFORE arrival: even its session-change event cannot rescue the refused handoff.
            await vi.advanceTimersByTimeAsync(15_000);
            expect(r.host.probe(r.atlas.id)?.turnState).toBe('idle');
            expect(r.host.probe(r.atlas.id)?.cooling).toBe(false);
            expect(r.host.inTurn(r.atlas.id)).toBe(false);
            expect(r.host.deliverable(r.atlas.id)).not.toBeNull();
            expect(fake.prompts).toEqual(['warm up']);
            await r.host.settled();
            handOff.mockClear(); // host.prompt uses handOff too; measure only attempts for the arriving mail.

            // Refuse exactly ONE handoff, before it reaches the provider; subsequent calls use the real SessionHost.
            handOff.mockImplementationOnce(() => { throw new Error('injected transient handoff refusal'); });
            const text = 'The deployment finished; the requested result is ready.';
            const arrivedAt = Date.now();
            const message = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text });
            expect(handOff).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1_500);
            expect(handOff.mock.results[0]?.type).toBe('throw');
            expect(handOff.mock.results[0]?.value).toEqual(new Error('injected transient handoff refusal'));

            // From arrival onward there is NO further mail, input, receive, readiness or turn/session event.
            // Only the clock advances. A timer owned by the real mail wake must make the second attempt.
            await vi.advanceTimersByTimeAsync(3_500);
            expect(Date.now() - arrivedAt).toBe(5_000);
            expect({ handOffAttempts: handOff.mock.calls.length, deliveredPrompts: fake.prompts.slice(1) }).toEqual({
                handOffAttempts: 2,
                deliveredPrompts: [expect.stringContaining(text)],
            });
            // The card IS the message: its sender/body/identity reach the chat as well as the provider, with no nudge.
            expect(fake.prompts.slice(1).join('\n')).toContain('other');
            expect(fake.prompts.slice(1).join('\n')).not.toMatch(/unread AgentInbox|collect .*agentinbox receive/);
            const deliveredMail = () => r.host.rowsFor(r.atlas.id).flatMap(({ event }) =>
                event.kind === 'message' && event.speaker === 'peer' && event.peerName === 'genie' ? event.mail ?? [] : []);
            expect(deliveredMail()).toEqual([expect.objectContaining({ id: message.id, from: r.other.id, fromName: 'other', text })]);

            // Continue with timers alone: neither another attempt nor a duplicate card/provider prompt may appear.
            await vi.advanceTimersByTimeAsync(10_000);
            expect(handOff).toHaveBeenCalledTimes(2);
            expect(fake.prompts.slice(1)).toEqual([expect.stringContaining(text)]);
            expect(deliveredMail()).toHaveLength(1);
        } finally {
            handOff.mockRestore();
            vi.useRealTimers();
        }
    });

    it('marks queued mail read only when the provider accepts it, persists that receipt, and leaves dropped queued mail unread', async () => {
        const r = await rig({ provider: 'codex' });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        try {
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            expect(r.host.prompt(r.atlas.id, 'active work', 'you')).toBe(true);
            const fake = fakes.get(r.atlas.id)!;
            const first = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'the queued result' });
            await vi.advanceTimersByTimeAsync(1_500);
            expect(fake.prompts).toEqual(['active work']);
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).toBeNull();
            const read = new Promise<void>((resolve) => {
                const off = r.inbox.onRead((id) => { if (id === r.atlas.id) { off(); resolve(); } });
            });
            fake.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
            expect(fake.prompts).toHaveLength(2);
            expect(fake.prompts[1]).toContain('the queued result');
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).not.toBeNull();
            await read;
            const saved = savedMail(r.dir).filter((m) => m.to === r.atlas.id);
            expect(saved.map((m) => m.id)).toEqual([first.id]);
            expect(saved[0]!.readAt).not.toBeNull();

            const dropped = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'must wait if the queued prompt is dropped' });
            await vi.advanceTimersByTimeAsync(1_500);
            expect(fake.prompts).toHaveLength(2);
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).toBeNull();
            r.host.stop(r.atlas.id);
            await r.host.settled();
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).toBeNull();
            expect(r.inbox.unread(r.atlas.id).map((m) => m.id)).toEqual([dropped.id]);
        } finally { vi.useRealTimers(); }
    });

    it('marks only the accepted batch read, leaving a later arrival unread until its own delivery', async () => {
        const r = await rig();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const original = r.host.handOff.bind(r.host);
        const handOff = vi.spyOn(r.host, 'handOff');
        let later: ReturnType<typeof r.inbox.send> | undefined;
        try {
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            const read = new Promise<void>((resolve) => {
                const off = r.inbox.onRead((id) => { if (id === r.atlas.id) { off(); resolve(); } });
            });
            handOff.mockImplementationOnce((...args) => {
                const accepted = original(...args);
                later = r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'later, outside the accepted batch' });
                return accepted;
            });
            const first = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'first accepted body' });
            await vi.advanceTimersByTimeAsync(1_500);
            expect(r.inbox.receipts(r.other.id).find((receipt) => receipt.message.id === first.id)!.readAt).not.toBeNull();
            await read;
            const next = await later!;
            expect(r.inbox.unread(r.atlas.id).map((m) => m.id)).toEqual([next.id]);
            expect(r.inbox.receipts(r.other.id).find((receipt) => receipt.message.id === next.id)!.readAt).toBeNull();
            expect(fakes.get(r.atlas.id)!.prompts).toHaveLength(1);
        } finally { handOff.mockRestore(); vi.useRealTimers(); await later; }
    });

    it('records the refusal reason after five failures on pending mail, persists it, and clears it on delivery', async () => {
        const r = await rig({ sessionEvents: false });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        const handOff = vi.spyOn(r.host, 'handOff');
        try {
            expect(r.host.start(r.atlas, process.cwd())).toEqual({ ok: true });
            const reason = 'provider refuses the pending mail handoff';
            handOff.mockImplementation(() => { throw new Error(reason); });
            const message = await r.inbox.send({ from: r.other.id, to: r.atlas.id, text: 'still waiting for delivery' });
            await vi.advanceTimersByTimeAsync(1_500);
            for (const delay of [1_000, 2_000, 4_000]) await vi.advanceTimersByTimeAsync(delay);
            expect(r.inbox.receipts(r.other.id)[0]!.message).not.toHaveProperty('deliveryRefusal');
            const persisted = new Promise<void>((resolve) => {
                const off = r.inbox.onChanged(() => {
                    if ('deliveryRefusal' in r.inbox.receipts(r.other.id)[0]!.message) { off(); resolve(); }
                });
            });
            await vi.advanceTimersByTimeAsync(8_000);
            expect(r.inbox.receipts(r.other.id)[0]!.message).toMatchObject({
                id: message.id, readAt: null, deliveryRefusal: { attempts: 5, reason, at: expect.any(String) },
            });
            expect(handOff).toHaveBeenCalledTimes(5);
            await persisted;
            expect(savedMail(r.dir).filter((m) => m.to === r.atlas.id)).toMatchObject([{ id: message.id, readAt: null, deliveryRefusal: { attempts: 5, reason } }]);
            handOff.mockRestore();
            const read = new Promise<void>((resolve) => {
                const off = r.inbox.onRead(() => { off(); resolve(); });
            });
            await vi.advanceTimersByTimeAsync(16_000);
            expect(r.inbox.receipts(r.other.id)[0]!.readAt).not.toBeNull();
            expect(r.inbox.receipts(r.other.id)[0]!.message).not.toHaveProperty('deliveryRefusal');
            await read;
        } finally { handOff.mockRestore(); vi.useRealTimers(); }
    });

    it('a STOPPED agent is started for its mail and told — with no window and nobody typing', async () => {
        const r = await rig();
        expect(r.host.probe(r.atlas.id as AgentId)).toBeNull(); // CONTROL: not running before the mail
        await r.inbox.send({ from: HUMAN, to: r.atlas.id as AgentId, text: 'the deploy finished' });
        await settle();
        expect(r.host.probe(r.atlas.id as AgentId)?.running).toBe(true);
        expect(fakes.get(r.atlas.id)?.prompts.length ?? 0).toBeGreaterThan(0);
    });

    it('an ASLEEP workspace: nothing is started, and why is said', async () => {
        const r = await rig({ asleep: true });
        await r.inbox.send({ from: HUMAN, to: r.atlas.id as AgentId, text: 'wake up' });
        await settle();
        expect(r.host.probe(r.atlas.id as AgentId)).toBeNull();
        expect(r.log.join('\n')).toMatch(/hibernating/);
    });

    it('at the AGENT CAP: nothing is started, and the cap is named', async () => {
        const r = await rig({ cap: '1' });
        expect(r.host.start(r.other, process.cwd())).toEqual({ ok: true }); // one already running: the cap of 1 is reached
        await r.inbox.send({ from: HUMAN, to: r.atlas.id as AgentId, text: 'one more' });
        await settle();
        expect(r.host.probe(r.atlas.id as AgentId)).toBeNull();
        expect(r.log.join('\n')).toMatch(/Riverside is at its cap of 1/);
    });
});
