import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HOST_MIN_BUILD } from '../src/core/host-version.js';
import { relayConnectView } from '../src/core/relay-connect.js';
import { inMemoryPair, type ClientTransport } from '../src/core/remote-protocol.js';
import { reconnectDelay } from '../src/core/mobile.js';
import { hostReconnect, HOLDS_MS, HOST_GIVE_UP_MS, type HostHold } from '../src/renderer/host-reconnect.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { redialer } from '../src/renderer/remote-redial.js';

/*
 * A DRONE THAT RESTARTS IS RECONNECTED BY ITSELF (Tynn #651; the owner, 2026-11-12: "updating drone machines need to
 * reconnect after they upgrade"). A Tynn workstation's window said the drop with Retry and stayed there, so a Pilot whose
 * drone upgraded needed a click. The window keeps the connection's intent: "The connection to aion was lost. Connecting again…", dials
 * again with backoff, and resumes when aion's new Genie answers. Past ~5 min it shows the failure with Retry. A drone that
 * comes back on a build still too old says so, and is dialled again until it has been updated.
 */

/**
 * A manual clock: `schedule` queues, `advance` runs what is due, in order, letting each dial settle.
 *
 * Two things it must get right (the first VM run of #1888 failed on both, in this clock, not in the code under test):
 * - What is already in flight settles BEFORE the time moves. A drop the in-memory pair delivers on the microtask queue
 *   happened "now"; with the clock jumped first it was heard at the end of the advance, so `dropped()` stamped its start
 *   4 min late (no give-up at 6 min) and scheduled its first dial past the end (still `lost`, never `skew`).
 * - Settling uses setImmediate, not setTimeout(0): Windows clamps a 0 ms timer to its ~15.6 ms tick, so 20 of them per
 *   fired timer took the two-hour backoff test past vitest's 5 s. Everything the fakes do is microtasks, which one
 *   macrotask turn drains; a few turns are margin.
 */
function manualClock() {
    let at = 0;
    let timers: Array<{ due: number; fn: () => void; live: boolean }> = [];
    const settle = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setImmediate(r)); };
    return {
        now: () => at,
        schedule: (ms: number, fn: () => void) => { const t = { due: at + ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
        pending: () => timers.filter((t) => t.live).length,
        async advance(ms: number) {
            const end = at + ms;
            await settle();
            for (;;) {
                const next = timers.filter((t) => t.live && t.due <= end).sort((a, b) => a.due - b.due)[0];
                if (!next) break;
                at = next.due;
                next.live = false;
                timers = timers.filter((t) => t.live);
                next.fn();
                await settle();
            }
            at = end;
            await settle();
        },
    };
}

/** The drone's machine: down (its Genie is restarting), or up on a build. Every dial reaches whatever is there now. */
function droneMachine() {
    let build: string | null = '2.0.0-beta.61.2+abc';
    let up = true;
    let live: ClientTransport | null = null;
    let dials = 0;
    const dial = (): ClientTransport => {
        dials += 1;
        const { client, server } = inMemoryPair();
        if (!up) { queueMicrotask(() => server.close()); return client; }
        live = server;
        const welcome = build === null ? {} : { protocol: 1, build };
        server.onMessage((text) => {
            const raw = JSON.parse(text) as { kind: string; id?: number; method?: string };
            if (raw.kind === 'hello') server.send(JSON.stringify({ kind: 'welcome', connectionId: `c${dials}`, host: 'aion', isOwner: true, workspaceId: null, ...welcome }));
            else if (raw.kind === 'call') server.send(JSON.stringify({ kind: 'result', id: raw.id, ok: true, value: { driver: null, mine: true, locked: false } }));
        });
        return client;
    };
    return {
        dial,
        dials: () => dials,
        /** The drone's Genie quits (an upgrade's restart): the live link drops, and nothing answers until `start`. */
        stop: () => { up = false; live?.close(); live = null; },
        start: (next: string | null) => { build = next; up = true; },
    };
}

/** The window's side: dial with connectRemote and the minimum build, outcome as the reconnect wants it. */
function pilotWindow(machine: ReturnType<typeof droneMachine>, clock: ReturnType<typeof manualClock>) {
    let client: RemoteClient | null = null;
    const holds: HostHold[] = [];
    let gaveUp = 0;
    const dial = async (): Promise<'connected' | 'skew' | 'failed'> => {
        const next = connectRemote(machine.dial(), { kind: 'relay', label: 'pilot' }, 'pilot', { minBuild: HOST_MIN_BUILD });
        client = next;
        const r = await next.ready;
        if (r.ok) { next.onState((s) => { if (!s.connected) keep.dropped(); }); return 'connected'; }
        return r.skew ? 'skew' : 'failed';
    };
    const keep = hostReconnect({ dial, schedule: clock.schedule, now: clock.now, onHold: (h) => holds.push(h), onGiveUp: () => { gaveUp += 1; } });
    return { keep, dial, client: () => client, holds, gaveUp: () => gaveUp };
}

describe('a connected Pilot whose drone restarts on a newer build', () => {
    it('says the connection was lost, dials again with backoff, and resumes with no click', async () => {
        const clock = manualClock();
        const machine = droneMachine();
        const pilot = pilotWindow(machine, clock);
        expect(await pilot.dial()).toBe('connected');

        machine.stop();
        await clock.advance(0);
        expect(pilot.holds.at(-1)).toBe('lost');
        expect(pilot.client()!.state().connected).toBe(false);

        // Down for a minute: every dial fails, the hold stays, nothing asks for Retry.
        await clock.advance(60_000);
        const triedWhileDown = machine.dials();
        expect(triedWhileDown).toBeGreaterThan(2);
        expect(pilot.holds.at(-1)).toBe('lost');

        // Its new Genie answers: connected again within 30 s, the hold lifted.
        machine.start('2.0.0-beta.62+def');
        await clock.advance(30_000);
        expect(pilot.client()!.state()).toMatchObject({ connected: true, host: 'aion', hostBuild: '2.0.0-beta.62+def' });
        expect(pilot.holds.at(-1)).toBeNull();
        expect(pilot.gaveUp()).toBe(0);
        // Connected: nothing more is dialled.
        const after = machine.dials();
        await clock.advance(120_000);
        expect(machine.dials()).toBe(after);
        pilot.keep.stop();
    });

    it('backs off: the gaps between dials grow, and never exceed 15 s', () => {
        const clock = manualClock();
        const delays: number[] = [];
        const keep = hostReconnect({ dial: async () => 'failed', schedule: (ms, fn) => { delays.push(ms); return clock.schedule(ms, fn); }, now: clock.now, onHold: () => {} });
        keep.dropped();
        return clock.advance(120_000).then(() => {
            expect(delays.length).toBeGreaterThan(3);
            expect(delays[0]).toBeLessThan(delays[3]!);
            expect(Math.max(...delays)).toBeLessThanOrEqual(15_000);
            keep.stop();
        });
    });

    it('a drone gone longer than ~5 min shows the failure with Retry, and dialling stops', async () => {
        const clock = manualClock();
        const machine = droneMachine();
        const pilot = pilotWindow(machine, clock);
        expect(await pilot.dial()).toBe('connected');
        machine.stop();
        await clock.advance(4 * 60_000);
        expect(pilot.holds.at(-1)).toBe('lost');
        expect(pilot.gaveUp()).toBe(0);
        await clock.advance(2 * 60_000);
        expect(pilot.holds.at(-1)).toBeNull();
        expect(pilot.gaveUp()).toBe(1);
        const stopped = machine.dials();
        await clock.advance(10 * 60_000);
        expect(machine.dials()).toBe(stopped);
        expect(clock.pending()).toBe(0);
    });

    it('a drone that comes back still too old says so, and is dialled until it has been updated', async () => {
        const clock = manualClock();
        const machine = droneMachine();
        const pilot = pilotWindow(machine, clock);
        expect(await pilot.dial()).toBe('connected');
        machine.stop();
        machine.start(null); // a restart into an older Genie that says no build at all
        await clock.advance(5_000);
        expect(pilot.holds.at(-1)).toBe('skew');
        // Still too old ten minutes on: still said, never given up on, never a raw error.
        await clock.advance(10 * 60_000);
        expect(pilot.holds.at(-1)).toBe('skew');
        expect(pilot.gaveUp()).toBe(0);
        // Updated: connected by the next older-drone dial, at most 5 min after its new Genie answers.
        machine.start('2.0.0-beta.61.2+abc');
        await clock.advance(5 * 60_000);
        expect(pilot.client()!.state().connected).toBe(true);
        expect(pilot.holds.at(-1)).toBeNull();
        pilot.keep.stop();
    });
});

describe('a first connect that finds an older drone', () => {
    it('skewed() keeps dialling until the drone has been updated', async () => {
        const clock = manualClock();
        const machine = droneMachine();
        machine.start('2.0.0-beta.60+aaa');
        const pilot = pilotWindow(machine, clock);
        expect(await pilot.dial()).toBe('skew');
        pilot.keep.skewed();
        expect(pilot.holds.at(-1)).toBe('skew');
        await clock.advance(5 * 60_000);
        expect(pilot.client()!.state().connected).toBe(false);
        machine.start('2.0.0-beta.61.2+abc');
        await clock.advance(5 * 60_000);
        expect(pilot.client()!.state().connected).toBe(true);
        expect(pilot.holds.at(-1)).toBeNull();
        pilot.keep.stop();
    });

    it('Retry dials now and starts over; stop() ends every dial', async () => {
        const clock = manualClock();
        let dials = 0;
        const keep = hostReconnect({ dial: async () => { dials += 1; return 'failed'; }, schedule: clock.schedule, now: clock.now, onHold: () => {} });
        keep.dropped();
        await clock.advance(2_000);
        const before = dials;
        keep.retryNow();
        await clock.advance(0);
        expect(dials).toBe(before + 1);
        keep.stop();
        await clock.advance(10 * 60_000);
        expect(dials).toBe(before + 1);
        expect(clock.pending()).toBe(0);
    });
});

describe('a machine whose way in is over (Tynn #1320)', () => {
    it('is not said to be restarting, and not dialled again, once Tynn says the share link is over', async () => {
        const clock = manualClock();
        const holds: HostHold[] = [];
        let dials = 0, gaveUp = 0;
        const keep = hostReconnect({ dial: async () => { dials += 1; return dials < 3 ? 'failed' : 'over'; }, schedule: clock.schedule, now: clock.now, onHold: (h) => holds.push(h), onGiveUp: () => { gaveUp += 1; } });
        keep.dropped();
        await clock.advance(10 * 60_000);
        expect([dials, holds, clock.pending(), gaveUp]).toEqual([3, ['lost', null], 0, 0]);
        // Retry still asks once: the person may hold a new link by then.
        keep.retryNow();
        await clock.advance(10 * 60_000);
        expect([dials, holds.at(-1), clock.pending()]).toEqual([4, null, 0]);
        keep.stop();
    });
});

describe('an older drone is not asked every 20 s forever', () => {
    /*
     * Each dial asks Tynn for a way in: every 20 s, a window left open on an older drone was ~4,300 Tynn calls a day (the
     * coordinator's review of #1888). The older-drone dial backs off, 20 s doubling to a 5 min cap, never given up on.
     */
    it('backs off 20 s, 40 s, 80 s, 160 s, then every 5 min, and never gives up', async () => {
        const clock = manualClock();
        const delays: number[] = [];
        let gaveUp = 0;
        const holds: HostHold[] = [];
        const keep = hostReconnect({ dial: async () => 'skew', schedule: (ms, fn) => { delays.push(ms); return clock.schedule(ms, fn); }, now: clock.now, onHold: (h) => holds.push(h), onGiveUp: () => { gaveUp += 1; } });
        keep.skewed();
        await clock.advance(2 * 60 * 60_000);
        expect(delays.slice(0, 6)).toEqual([20_000, 40_000, 80_000, 160_000, 300_000, 300_000]);
        expect(Math.max(...delays)).toBe(300_000);
        // Two hours on: about 28 dials, not 360; still dialling, still saying the update sentence.
        expect(delays.length).toBeLessThan(30);
        expect(clock.pending()).toBe(1);
        expect(holds.at(-1)).toBe('skew');
        expect(gaveUp).toBe(0);
        keep.stop();
    });

    it('Retry starts the backoff over at 20 s', async () => {
        const clock = manualClock();
        const delays: number[] = [];
        const keep = hostReconnect({ dial: async () => 'skew', schedule: (ms, fn) => { delays.push(ms); return clock.schedule(ms, fn); }, now: clock.now, onHold: () => {} });
        keep.skewed();
        await clock.advance(30 * 60_000);
        expect(delays.at(-1)).toBe(300_000);
        keep.retryNow();
        await clock.advance(0);
        expect(delays.at(-1)).toBe(20_000);
        keep.stop();
    });
});

describe('Tynn took the access back (Tynn #1587)', () => {
    const asked = (outcome: 'connected' | 'failed' | 'over') => {
        const clock = manualClock();
        const holds: HostHold[] = [];
        let dials = 0;
        const keep = hostReconnect({ dial: async () => { dials += 1; return outcome; }, schedule: clock.schedule, now: clock.now, onHold: (h) => holds.push(h) });
        return { clock, holds, keep, dials: () => dials };
    };
    it.each(['failed', 'over'] as const)('one dial at once, and none after it (%s)', async (outcome) => {
        const c = asked(outcome);
        c.keep.accessChanged();
        await c.clock.advance(0);
        expect([c.dials(), c.holds]).toEqual([1, ['changed', null]]);
        await c.clock.advance(60 * 60_000);
        expect([c.dials(), c.clock.pending()]).toEqual([1, 0]);
    });
    it('within a minute of the connection that ask gave, not again; later, once more', async () => {
        const c = asked('connected');
        c.keep.accessChanged();
        await c.clock.advance(59_000);
        c.keep.accessChanged();
        await c.clock.advance(1_000);
        expect([c.dials(), c.holds]).toEqual([1, ['changed', null]]);
        c.keep.accessChanged();
        await c.clock.advance(0);
        expect(c.dials()).toBe(2);
    });
    it('a restart in between does not start that minute over', async () => {
        const c = asked('connected');
        c.keep.accessChanged();
        await c.clock.advance(20_000);
        c.keep.dropped();
        await c.clock.advance(20_000);
        c.keep.accessChanged();
        await c.clock.advance(60 * 60_000);
        expect(c.dials()).toBe(2);
    });
    it('the person who disconnects ends it, and a closed window asks nothing', async () => {
        const left = asked('connected');
        left.keep.accessChanged();
        left.keep.cancel();
        await left.clock.advance(60_000);
        expect([left.dials(), left.holds]).toEqual([1, ['changed', null]]);
        const closed = asked('connected');
        closed.keep.stop();
        closed.keep.accessChanged();
        await closed.clock.advance(60_000);
        expect([closed.dials(), closed.holds]).toEqual([0, []]);
    });
});

/**
 * THE CONNECTION IS LOST JUST AS IT CAME BACK (Tynn #1736). The dial says "connected" first, and the loss comes after it, as in a window.
 * A connection is good only once it has held (`HOLDS_MS`): one lost before that goes on where the tries stood, with their waiting time
 * and their five minutes, or a machine that lets in and drops is dialled about every half second for ever, and each dial asks Tynn.
 */
describe('a connection lost soon after its dial said that it connected (Tynn #1736)', () => {
    /** Each dial brings a connection; the first `lost` of them are lost `held` after it, in the way `how` tells. */
    const flaky = (lost: number, how: (keep: ReturnType<typeof hostReconnect>) => void, held = 50) => {
        const clock = manualClock(), holds: HostHold[] = [], at: number[] = [];
        let gaveUp = 0;
        const keep = hostReconnect({
            dial: async () => { at.push(clock.now()); if (at.length <= lost) clock.schedule(held, () => how(keep)); return 'connected'; },
            schedule: clock.schedule, now: clock.now, onHold: (h) => holds.push(h), onGiveUp: () => { gaveUp += 1; },
        });
        return { clock, holds, keep, at, dials: () => at.length, gaveUp: () => gaveUp, waits: () => at.slice(1).map((t, i) => t - at[i]! - held) };
    };
    it('after a drop: it is dialled again, and not once more when that one holds', async () => {
        const c = flaky(1, (k) => k.dropped());
        c.keep.dropped();
        await c.clock.advance(120_000);
        expect([c.at, c.holds, c.clock.pending()]).toEqual([[500, 1_550], ['lost', null, 'lost', null], 0]);
    });
    it('again and again: slower each time, and given up five minutes after the first', async () => {
        const c = flaky(Infinity, (k) => k.dropped());
        c.keep.dropped();
        await c.clock.advance(60 * 60_000);
        expect(c.waits().slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
        // A try is planned only while the five minutes last, and the last one planned is still made: the loss before it came within them, the one after it did not.
        expect(c.at.at(-2)! + 50).toBeLessThan(HOST_GIVE_UP_MS);
        expect(c.at.at(-1)! + 50).toBeGreaterThanOrEqual(HOST_GIVE_UP_MS);
        expect([c.holds.at(-1), c.gaveUp(), c.clock.pending()]).toEqual([null, 1, 0]);
    });
    it('one that held: the tries and the five minutes start over', async () => {
        const c = flaky(20, (k) => k.dropped(), HOLDS_MS);
        c.keep.dropped();
        await c.clock.advance(60 * 60_000);
        expect(new Set(c.waits())).toEqual(new Set([500]));
        expect([c.dials(), c.gaveUp()]).toEqual([21, 0]);
    });
    it('after an end with a reason: the same', async () => {
        const c = flaky(3, (k) => k.ended());
        c.keep.ended();
        await c.clock.advance(60_000);
        expect([c.waits(), c.holds.at(-2)]).toEqual([[1_000, 2_000, 4_000], 'ended']);
    });
    it('after an end with a reason, again and again: given up five minutes after the first connection that did not hold', async () => {
        const c = flaky(Infinity, (k) => k.ended()), first = 550;
        c.keep.ended();
        await c.clock.advance(60 * 60_000);
        expect(c.waits().slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
        expect(c.at.at(-2)! + 50).toBeLessThan(first + HOST_GIVE_UP_MS);
        expect(c.at.at(-1)! + 50).toBeGreaterThanOrEqual(first + HOST_GIVE_UP_MS);
        expect([c.holds.at(-1), c.gaveUp(), c.clock.pending()]).toEqual([null, 1, 0]);
    });
    it('each loss says its own reason', async () => {
        const c = flaky(1, (k) => k.ended());
        c.keep.dropped();
        await c.clock.advance(60_000);
        expect([c.waits(), c.holds]).toEqual([[1_000], ['lost', null, 'ended', null]]);
    });
    it('after hours on an older Genie, its update let the window in and dropped it: the five minutes count from there', async () => {
        const clock = manualClock(), at: number[] = [];
        let old = true, gaveUp = 0;
        const keep = hostReconnect({ dial: async () => { if (old) return 'skew'; at.push(clock.now()); clock.schedule(50, () => keep.dropped()); return 'connected'; }, schedule: clock.schedule, now: clock.now, onHold: () => {}, onGiveUp: () => { gaveUp += 1; } });
        keep.skewed();
        await clock.advance(3 * 60 * 60_000);
        old = false;
        await clock.advance(4 * 60_000 + 5 * 60_000);
        expect(at.length).toBeGreaterThan(5);
        await clock.advance(10 * 60_000);
        expect(gaveUp).toBe(1);
    });
    it('the person presses Retry: the waiting starts over', async () => {
        const c = flaky(Infinity, (k) => k.dropped());
        c.keep.dropped();
        await c.clock.advance(60_000);
        const before = c.dials();
        c.keep.retryNow();
        await c.clock.advance(3_000);
        expect(c.waits().slice(before, before + 2)).toEqual([500, 1_000]);
    });
    it('somebody else brought the connection: the run is over, and its next try never comes', async () => {
        const clock = manualClock(), holds: HostHold[] = [];
        let dials = 0;
        const keep = hostReconnect({ dial: async () => { dials += 1; return 'failed'; }, schedule: clock.schedule, now: clock.now, onHold: (h) => holds.push(h) });
        keep.dropped();
        await clock.advance(10_000);
        const before = dials;
        keep.up();
        await clock.advance(60 * 60_000);
        expect([dials, holds, clock.pending()]).toEqual([before, ['lost', null], 0]);
    });
    it('GUARD, so before as well: a way in that asking again gave and that is taken back at once is not asked about a second time (Tynn #1587)', async () => {
        const c = flaky(Infinity, (k) => k.accessChanged());
        c.keep.accessChanged();
        await c.clock.advance(60 * 60_000);
        expect([c.dials(), c.holds.at(-1), c.clock.pending()]).toEqual([1, null, 0]);
    });
    it('GUARD, so before as well: Disconnect and a closed window end it, also just then', async () => {
        for (const leave of ['cancel', 'stop'] as const) {
            const c = flaky(1, (k) => { k.dropped(); k[leave](); });
            c.keep.dropped();
            await c.clock.advance(60 * 60_000);
            expect([leave, c.dials(), c.clock.pending()]).toEqual([leave, 1, 0]);
        }
    });
});
describe('the same for a machine reached without Tynn (remote-redial.ts)', () => {
    const redials = (dial: (n: number, keep: ReturnType<typeof redialer>) => boolean) => {
        const clock = manualClock(), at: number[] = [], lifted: number[] = [];
        const keep: ReturnType<typeof redialer> = redialer({ dial: async () => { at.push(clock.now()); return dial(at.length, keep); }, schedule: clock.schedule, now: clock.now, delay: reconnectDelay, onLift: () => { lifted.push(clock.now()); } });
        return { clock, at, lifted, keep, waits: () => at.slice(1).map((t, i) => t - at[i]! - 50) };
    };
    it('let in and dropped again and again: slower each time, and after five minutes the form is there', async () => {
        const c = redials((_n, keep) => { c.clock.schedule(50, () => keep.dropped()); return true; });
        c.keep.dropped();
        await c.clock.advance(4 * 60_000);
        expect(c.waits().slice(0, 6)).toEqual([1_000, 2_000, 4_000, 8_000, 15_000, 15_000]);
        await c.clock.advance(2 * 60_000);
        const dials = c.at.length, lifts = c.lifted.length;
        expect(c.lifted.at(-1)!).toBeGreaterThanOrEqual(5 * 60_000);
        await c.clock.advance(60_000);
        expect(c.at.length, 'a machine that comes back late is found').toBeGreaterThan(dials);
        expect(c.lifted.length).toBeGreaterThan(lifts);
    });
    it('somebody else brought the connection, or the person disconnected: its next try never comes; a later drop is dialled', async () => {
        for (const how of ['up', 'cancel'] as const) {
            const c = redials((n) => n > 4);
            c.keep.dropped();
            await c.clock.advance(5_000);
            const before = c.at.length;
            c.keep[how]();
            await c.clock.advance(60 * 60_000);
            expect([how, c.at.length, c.clock.pending(), c.lifted.length]).toEqual([how, before, 0, 1]);
            c.keep.dropped();
            await c.clock.advance(60_000);
            expect(c.at.length, 'CONTROL').toBeGreaterThan(before);
        }
    });
});

describe('the connect screen while it reconnects', () => {
    it('says that the access changed while it asks Tynn again, with the step it is at, and speaks of no restart', () => {
        const view = relayConnectView('aion', { kind: 'reconnecting', because: 'access', step: 'relay' });
        expect([view.notice, view.problem]).toEqual(['Your access changed, connecting again…', null]);
        expect(view.steps.map((s) => s.status)).toEqual(['done', 'working', 'waiting']);
    });
    it('says that the connection was lost and is made again, with no failure and no Retry; that it restarts only where that is known', () => {
        const view = relayConnectView('aion', { kind: 'reconnecting' });
        expect(view.notice).toBe('The connection to aion was lost. Connecting again…');
        expect(relayConnectView('aion', { kind: 'reconnecting', restarts: true }).notice).toBe('aion is restarting, reconnecting…');
        expect(view.problem).toBeNull();
        expect(view.steps.some((s) => s.status === 'failed')).toBe(false);
    });
});

describe('the window wires it', () => {
    const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
    it('a Tynn workstation’s window that dropped reconnects through hostReconnect, not a Retry', () => {
        // The redial is the object hostReconnect returns (hostRedial); reconnectHost() is the window's Reconnect (#2249).
        expect(app).toMatch(/const \[hostRedial\] = useState\(\(\) => hostReconnect\(\{/);
        expect(app).toMatch(/hostRedial\.dropped\(\)/);
        expect(app).toMatch(/hostRedial\.skewed\(\)/);
        expect(app).toMatch(/kind: 'reconnecting'/);
        // Tynn's word that the way in is over (Tynn #1320) is this dial's own: forgotten when the next one starts.
        expect(app).toMatch(/wayInOver\.current = false;\s*setRelayConnect\(\{ kind: 'working', step: 'tynn' \}\);/);
        expect(app).toMatch(/if \(!opened\.ok\) \{\s*const reason = [^;]*;\s*tynnSilent\.current = noAnswer\(opened\);\s*wayInOver\.current = opened\.over === true;/);
        expect(app).toMatch(/ok [?] 'connected' : wayInOver[.]current [?] 'over' : hostHoldNow[.]current === 'skew' [?] 'skew' : tynnSilent[.]current [?] 'unanswered' : 'failed';/);
    });
});
