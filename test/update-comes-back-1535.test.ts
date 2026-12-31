import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { AgentShutdownDrain } from '../src/core/agent-shutdown-drain.js';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import type { StartRefused } from '../src/core/start-refused.js';
import { ComesBack } from '../src/main/comes-back.js';
import { Registry } from '../src/main/registry.js';
import { recordBeforeStop, recordShutdown } from '../src/main/shutdown-record.js';
import { SessionHost } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';

/**
 * BETWEEN ITS STOP FOR AN UPDATE AND ITS NEXT RUN (Tynn #1535) an agent has no session, and still belongs to the person: a message kept
 * for it can be taken back, a Stop holds, nothing written is lost without a word, and an update that is called off gives it everything
 * in the order it was written. The host, the wait, the lists and the chats are the real ones; only the provider's process is made up.
 */
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');

/** Windows' answer while another program has the chat's file: no row can be added to it. */
const file = { refusing: false, refused: 0, until: Infinity };
const fsp = createRequire(import.meta.url)('node:fs/promises') as Record<string, (...args: unknown[]) => Promise<unknown>>;
const open = fsp['open']!;

let dir: string, hosts: SessionHost[], drains: AgentShutdownDrain[], ends: (() => void)[], atlas: AgentRecord, busy: AgentRecord;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1535-back-')); hosts = []; drains = []; ends = [];
    atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
    busy = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'busy', provider: 'claude' });
    Object.assign(file, { refusing: false, refused: 0, until: Infinity });
    fsp['open'] = async (...args) => {
        if (file.refusing && args[1] === 'a' && String(args[0]).endsWith('.jsonl')) {
            file.refused += 1;
            if (file.refused >= file.until) file.refusing = false;
            throw Object.assign(new Error('EPERM: operation not permitted, open'), { code: 'EPERM' });
        }
        return open(...args);
    };
    syncBuiltinESMExports();
});
afterEach(async () => {
    file.refusing = false;
    for (const end of ends) end();
    for (const d of drains) d.force();
    for (const h of hosts) { await h.stopAll(); await h.drained(1_000); }
    fsp['open'] = open; syncBuiltinESMExports();
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** One Genie: its host, the wait before an update, and the lists of who comes back. `slow`: a stopped process takes until `let it end`. */
function genie(options: { slow?: boolean; refuse?: () => StartRefused | null; accounts?: { active: AccountRecord; free: () => Promise<void> } } = {}) {
    const runs: { id: AgentId; prompts: string[]; events: DriverEvents }[] = [];
    let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
    let endNow: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => { endNow = resolve; });
    ends.push(() => { endNow(); });
    const killed = (targets: readonly ProcessInfo[]) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; };
    const tree: ProcessTree = {
        snapshot: () => [...processes], killTree: killed,
        ...(options.slow ? { read: async () => { await ended; return [...processes]; }, reap: async (targets: readonly ProcessInfo[]) => killed(targets) } : {}),
    };
    let onRun: (id: AgentId) => void = () => undefined;
    const host = new SessionHost({
        userData: dir, processTree: tree, stopGraceMs: 0,
        ...(options.accounts ? { activeAccount: () => options.accounts!.active, threadInAccount: () => 'present' as const, folderFree: () => options.accounts!.free() } : {}),
        driverFor: (record) => ({ events }) => {
            const pid = process.pid + 7_000_000 + runs.length + 1, run = { id: record.id, prompts: [] as string[], events };
            let running = false;
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); onRun(record.id); },
                prompt: (content) => { run.prompts.push(typeof content === 'string' ? content : JSON.stringify(content)); }, cancel: () => Promise.resolve(),
                kill: () => { if (!running) return; running = false; setImmediate(() => { events.onExit?.(0, null); }); }, get running() { return running; }, get cliSessionId() { return null; },
            };
            return driver;
        },
    });
    hosts.push(host);
    const store = new Store(dir), said: string[] = [];
    const records = [atlas, busy];
    const drain: AgentShutdownDrain = new AgentShutdownDrain({
        agents: () => records.map(({ id, name }) => { const s = host.probe(id); return { id, name, running: s?.running === true, inTurn: s?.inTurn === true, ...host.drainFacts(id) }; }),
        notify: () => undefined, hold: () => host.holdForShutdown(), release: () => host.releaseAfterShutdown(),
        end: (id, interrupted) => back.end(id, interrupted), restart: (list) => back.restart(list),
    });
    drains.push(drain);
    const back = new ComesBack({
        host, lists: store, drain: () => drain, find: (id) => records.find((r) => r.id === id) ?? null, goOn: 'GO ON', say: (line) => { said.push(line); }, log: () => undefined, changed: () => undefined,
        start: async (record) => options.refuse?.() ?? host.start(record, dir, { why: 'called-off' }),
    });
    const of = (id: AgentId) => runs.filter((r) => r.id === id);
    const all = (id: AgentId) => of(id).flatMap((r) => r.prompts).join('\n');
    return {
        host, store, drain, back, said, runs, of, all, letItEnd: () => endNow(), onRun: (fn: (id: AgentId) => void) => { onRun = fn; },
        endTurn: (id: AgentId) => { of(id).at(-1)!.events.onTurnEnd?.(END); },
        /** atlas has finished its reply and is stopped for the update; the other one still works, so the update waits. */
        async waiting() {
            for (const r of records) { host.start(r, dir); host.prompt(r.id, 'the work'); }
            void drain.begin('upgrade', () => undefined);
            of(atlas.id)[0]!.events.onTurnEnd?.(END);
            await expect.poll(() => drain.ended().map((e) => e.id), { timeout: 5_000 }).toEqual([atlas.id]);
            await back.written();
            expect(await store.readRunningAtQuit()).toEqual([atlas.id]);
        },
        /** The update goes on: this Genie ends as it does for one. */
        async ends() { drain.force(); await host.stopAll(); await host.drained(5_000); },
    };
}
type Genie = ReturnType<typeof genie>;
const messages = (g: Genie, id = atlas.id) => chatMessages({ agent: { id, name: 'atlas' }, session: null, rows: g.host.ledgerFor(id) } as never);
const idOf = async (g: Genie, text: string): Promise<string> => {
    let found: string | undefined;
    await expect.poll(() => { found = g.host.ledgerFor(atlas.id).flatMap(({ event: e }) => (e.kind === 'message' && e.text === text && e.pending ? [e.pending.id] : []))[0]; return found; }).toBeTruthy();
    return found!;
};
/** The Genie the update brought: it starts who is on the list, and gives each what was kept. */
async function next(): Promise<Genie> {
    const g = genie();
    for (const id of await g.store.readRunningAtQuit()) if (id === atlas.id) { g.host.start(atlas, dir, { why: 'boot-restore' }); await g.host.deliverKept(atlas.id); }
    return g;
}
/** Everything atlas was given in this Genie, each turn ended so that the next can go. */
async function given(g: Genie): Promise<string> {
    for (let i = 0; i < 6; i += 1) { if (g.of(atlas.id).length > 0) g.endTurn(atlas.id); await g.host.settled(); await new Promise((r) => { setTimeout(r, 10); }); }
    return g.all(atlas.id);
}
const times = (text: string, all: string) => all.split(text).length - 1;

describe('a message kept over the update is the person\'s to take back', () => {
    for (const action of ['withdraw', 'edit'] as const) it(`${action}: the agent never gets it, and the others still do`, async () => {
        const old = genie();
        await old.waiting();
        await old.host.promptWith(atlas.id, 'rename the folder', []);
        await old.host.promptWith(atlas.id, 'keep the old name', []);
        old.host.deliver(atlas.id, 'the build is red', 'nightly build');
        expect(await old.host.resolvePrompt(atlas.id, await idOf(old, 'rename the folder'), action)).toEqual({ ok: true });
        const shown = expect.poll(() => messages(old).filter((m) => m.text === 'rename the folder'));
        if (action === 'withdraw') await shown.toMatchObject([{ withdrawn: true }]); else await shown.toEqual([]);
        // Not theirs: what a schedule or another agent sent is not taken back here, as before an update.
        const notYours = await old.host.resolvePrompt(atlas.id, await idOf(old, 'the build is red'), action);
        expect(notYours.ok ? '' : notYours.reason).toMatch(/only your own/i);
        await old.ends();
        const all = await given(await next());
        expect([times('rename the folder', all), times('keep the old name', all), times('the build is red', all)]).toEqual([0, 1, 1]);
    // The first of this file: on a slow Windows machine its start alone takes seconds.
    }, 20_000);

    it('also in the new Genie, as long as the agent was not given it; after that it is too late, and says so', async () => {
        const old = genie();
        await old.waiting();
        await old.host.promptWith(atlas.id, 'rename the folder', []);
        await old.host.promptWith(atlas.id, 'keep the old name', []);
        const taken = await idOf(old, 'rename the folder'), gone = await idOf(old, 'keep the old name');
        await old.ends();
        const g = genie();
        g.host.start(atlas, dir, { why: 'boot-restore' });
        expect(await g.host.resolvePrompt(atlas.id, taken, 'withdraw')).toEqual({ ok: true });
        await g.host.deliverKept(atlas.id);
        const all = await given(g);
        expect([times('rename the folder', all), times('keep the old name', all)]).toEqual([0, 1]);
        const late = await g.host.resolvePrompt(atlas.id, gone, 'withdraw');
        expect(late.ok ? '' : late.reason).toMatch(/too late/i);
    });

    for (const action of ['withdraw', 'edit'] as const) it(`${action} between the two runs of a move to another account`, async () => {
        let go!: () => void;
        const accounts = { active: A, free: () => Promise.resolve() };
        const g = genie({ accounts });
        g.host.start(atlas, dir); g.host.prompt(atlas.id, 'the work');
        accounts.active = B; accounts.free = () => new Promise<void>((resolve) => { go = resolve; });
        g.host.accountChanged('claude'); g.host.accountSwitched('claude', { account: B, headroom: null });
        g.endTurn(atlas.id);
        g.host.prompt(atlas.id, 'the next thing', 'you');
        await expect.poll(() => typeof go, { timeout: 20_000 }).toBe('function');
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        expect(await g.host.resolvePrompt(atlas.id, await idOf(g, 'rename the folder'), action)).toEqual({ ok: true });
        accounts.free = () => Promise.resolve(); go();
        await expect.poll(() => g.of(atlas.id).length, { timeout: 10_000 }).toBe(2);
        await expect.poll(async () => times('the next thing', await given(g)), { timeout: 10_000 }).toBe(1);
        expect(times('rename the folder', g.all(atlas.id))).toBe(0);
    }, 40_000);
});

describe('a Stop during the wait', () => {
    it('holds: it does not come back after the restart, and what was kept for it says that it was not sent', async () => {
        const old = genie();
        await old.waiting();
        await old.host.promptWith(atlas.id, 'rename the folder', []);
        expect(old.host.stop(atlas.id)).toBe(true);
        expect(old.host.endedForShutdown(atlas.id)).toBe(false);
        expect(old.drain.ended()).toEqual([]);
        await expect.poll(() => old.store.readRunningAtQuit()).toEqual([]);
        await expect.poll(() => messages(old).find((m) => m.text === 'rename the folder')).toMatchObject({ delivered: false, queued: false });
        await old.ends();
        const g = await next();
        expect(g.runs).toEqual([]);
        // The person starts it: it gets what waited, as after any Stop.
        g.host.start(atlas, dir); await g.host.deliverOwed(atlas.id);
        expect(times('rename the folder', await given(g))).toBe(1);
    });

    it('of one that still works: what waits in it says that it was not sent, and it does not come back (Tynn #1542)', async () => {
        const old = genie();
        await old.waiting();
        expect(await old.host.promptWith(busy.id, 'rename the folder', [])).toEqual({ ok: true });
        expect(old.host.stop(busy.id)).toBe(true);
        await expect.poll(() => messages(old, busy.id).find((m) => m.text === 'rename the folder')).toMatchObject({ delivered: false, queued: false });
        await old.ends();
        expect(await old.store.readRunningAtQuit()).toEqual([atlas.id]);
        expect(messages(old, busy.id).find((m) => m.text === 'rename the folder')).toMatchObject({ delivered: false, queued: false });
    });

    it('holds when the update is called off, also while its old process still ends', async () => {
        const g = genie({ slow: true });
        for (const r of [atlas, busy]) { g.host.start(r, dir); g.host.prompt(r.id, 'the work'); }
        void g.drain.begin('upgrade', () => undefined);
        g.endTurn(atlas.id);
        await expect.poll(() => g.drain.ended().length).toBe(1);
        g.drain.release();
        expect(g.host.stop(atlas.id)).toBe(true);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await new Promise((r) => { setTimeout(r, 100); });
        expect(g.of(atlas.id)).toHaveLength(1);
        // The list is written one change after the other; a slow disk takes longer than the moment above.
        await g.back.written();
        expect(await g.store.readRunningAtQuit()).toEqual([]);
        expect(g.said).toEqual([]);
        // And it can be started: nothing holds it any more.
        g.host.start(atlas, dir);
        expect(g.of(atlas.id)).toHaveLength(2);
    });

    it('a Restart, or a new message, brings it back after all, with everything that waited', async () => {
        const old = genie();
        await old.waiting();
        await old.host.promptWith(atlas.id, 'rename the folder', []);
        old.host.stop(atlas.id);
        await expect.poll(() => old.store.readRunningAtQuit()).toEqual([]);
        expect(old.host.start(atlas, dir)).toEqual({ ok: true });
        expect(await old.host.promptWith(atlas.id, 'keep the old name', [])).toEqual({ ok: true });
        expect(old.of(atlas.id)).toHaveLength(1);
        await expect.poll(() => old.store.readRunningAtQuit()).toEqual([atlas.id]);
        expect(old.drain.ended()).toEqual([{ id: atlas.id, interrupted: false }]);
        await old.ends();
        const all = await given(await next());
        expect([times('rename the folder', all), times('keep the old name', all)]).toEqual([1, 1]);
        expect(all.indexOf('rename the folder')).toBeLessThan(all.indexOf('keep the old name'));
    });
});

describe('one that Genie could not start again, and the person did (Tynn #1602)', () => {
    /** A Genie whose restart could not start atlas: it is still on both lists. */
    async function notStarted(): Promise<Genie> {
        const g = genie();
        await g.store.writeRunningAtQuit([atlas.id]); await g.store.writeInterruptedAtQuit([atlas.id]);
        return g;
    }
    const lists = async (g: Genie) => { await g.back.written(); return [await g.store.readRunningAtQuit(), await g.store.readInterruptedAtQuit()]; };
    const start = (g: Genie, why?: 'boot-restore' | 'tynn-recovery') => g.back.startedHere(atlas.id, why, () => g.host.start(atlas, dir, why ? { why } : {}));
    /** Each way Genie ends: its host's own stop, and Quit in the window, over the window's own list of agents. */
    const ENDS: Record<string, (g: Genie) => Promise<unknown>> = {
        "the host's stop": (g) => recordBeforeStop((givenUp) => g.store.atQuitStep((l) => recordShutdown({ agents: () => [atlas, busy], probe: (id) => g.host.probe(id), ...l, givenUp })), (error) => { throw error; }),
        'Quit in the window': async (g) => {
            const window = new Registry(g.store);
            await window.load({ name: 'window', healthy: true });
            await recordShutdown({ agents: () => [atlas, busy], probe: (id) => g.host.probe(id), pending: () => window.pendingRestore(), markRunningAtQuit: (ids) => g.store.writeRunningAtQuit(ids), markInterruptedAtQuit: (ids) => g.store.writeInterruptedAtQuit(ids) });
        },
    };
    for (const [how, ends] of Object.entries(ENDS)) {
        it(`stopped by the person, it stays stopped: ${how}`, async () => {
            const g = await notStarted();
            await g.store.changeAgents({ add: [atlas] });
            expect(start(g)).toEqual({ ok: true });
            expect(await lists(g)).toEqual([[], []]);
            expect(g.back.stopForPerson(atlas.id)).toBe(true);
            await g.host.ended(atlas.id);
            await ends(g);
            expect(await lists(g)).toEqual([[], []]);
        });

        it(`still running, it comes back: ${how}`, async () => {
            const g = await notStarted();
            await g.store.changeAgents({ add: [atlas] });
            start(g);
            await ends(g);
            expect((await lists(g))[0]).toEqual([atlas.id]);
        });
    }

    it('a Stop takes it off also when it does not run, and when Genie itself had started it', async () => {
        const g = await notStarted();
        g.back.stopForPerson(atlas.id);
        expect(await lists(g)).toEqual([[], []]);
        const other = await notStarted();
        start(other, 'tynn-recovery');
        other.back.stopForPerson(atlas.id);
        expect(await lists(other)).toEqual([[], []]);
    });

    it("a start of the restart's own leaves the lists to the restart", async () => {
        const g = await notStarted();
        start(g, 'boot-restore');
        expect(await lists(g)).toEqual([[atlas.id], [atlas.id]]);
    });

    it('started by hand while the record of a stop is being made: it is in the record', async () => {
        const g = await notStarted();
        await recordBeforeStop(() => g.store.atQuitStep((l) => recordShutdown({ agents: () => [atlas, busy], probe: (id) => g.host.probe(id), ...l, pending: async () => { await l.pending(); start(g); return { running: [], interrupted: [] }; } })), (error) => { throw error; });
        expect((await lists(g))[0]).toEqual([atlas.id]);
    });

    it('a message to one that runs already changes no list', async () => {
        const g = genie();
        start(g);
        await g.back.written();
        await g.store.writeRunningAtQuit([atlas.id]);
        start(g);
        expect((await lists(g))[0]).toEqual([atlas.id]);
    });

    it('while an update waits: a Stop holds, and a start brings it back with the others', async () => {
        const g = genie();
        await g.waiting();
        g.back.stopForPerson(atlas.id);
        expect((await lists(g))[0]).toEqual([]);
        expect(start(g)).toEqual({ ok: true });
        expect(g.of(atlas.id)).toHaveLength(1);
        expect((await lists(g))[0]).toEqual([atlas.id]);
    });
});

describe('what cannot be written down', () => {
    it('the person\'s message is refused with why, so it stays where it was written; never answered as sent', async () => {
        const old = genie();
        await old.waiting();
        file.refusing = true;
        const answer = await old.host.promptWith(atlas.id, 'rename the folder', []);
        expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/could not (keep|write)/i) });
        file.refusing = false;
        await old.ends();
        expect(times('rename the folder', await given(await next()))).toBe(0);
    }, 20_000);

    it('a file held for a moment refuses nothing: it is written a moment later, and arrives once', async () => {
        const old = genie();
        await old.waiting();
        Object.assign(file, { refusing: true, until: 1 });
        expect(await old.host.promptWith(atlas.id, 'rename the folder', [])).toEqual({ ok: true });
        expect(file.refused).toBe(1);
        await old.ends();
        expect(times('rename the folder', await given(await next()))).toBe(1);
    }, 20_000);

    it('a nudge that could not be written is tried again before Genie ends, and arrives once', async () => {
        const old = genie();
        await old.waiting();
        file.refusing = true;
        expect(old.host.deliver(atlas.id, 'the build is red', 'nightly build')).toBe(true);
        await expect.poll(() => file.refused, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
        await new Promise((r) => { setTimeout(r, 3_500); });
        file.refusing = false;
        await old.ends();
        expect(times('the build is red', await given(await next()))).toBe(1);
    }, 20_000);

    it('one that was written is not written again when Genie ends: the chat has it once', async () => {
        const old = genie();
        await old.waiting();
        old.host.deliver(atlas.id, 'the build is red', 'nightly build');
        await idOf(old, 'the build is red');
        await old.ends();
        const g = genie(), rows = () => g.host.ledgerFor(atlas.id).filter(({ event: e }) => e.kind === 'message' && e.text === 'the build is red').length;
        await expect.poll(rows).toBeGreaterThan(0);
        expect(rows()).toBe(1);
    });

    it('and with the update called off the agent gets it all the same, once', async () => {
        const g = genie();
        await g.waiting();
        file.refusing = true;
        g.host.deliver(atlas.id, 'the build is red', 'nightly build');
        await new Promise((r) => { setTimeout(r, 3_500); });
        file.refusing = false;
        g.drain.release();
        await expect.poll(async () => times('the build is red', await given(g)), { timeout: 5_000 }).toBe(1);
        expect(times('the build is red', await given(g))).toBe(1);
    }, 20_000);
});

describe('an update that is called off', () => {
    it('a message while the old process still ends is kept, not refused, and comes after the older one', async () => {
        const g = genie({ slow: true });
        for (const r of [atlas, busy]) { g.host.start(r, dir); g.host.prompt(r.id, 'the work'); }
        void g.drain.begin('upgrade', () => undefined);
        g.endTurn(atlas.id);
        await expect.poll(() => g.drain.ended().length).toBe(1);
        await g.host.promptWith(atlas.id, 'the older one', []);
        g.drain.release();
        // As the composer sends it: a start is asked for first.
        expect(g.host.start(atlas, dir)).toEqual({ ok: true });
        expect(await g.host.promptWith(atlas.id, 'the newer one', [])).toEqual({ ok: true });
        await expect.poll(() => messages(g).filter((m) => m.queued).map((m) => m.text)).toEqual(['the older one', 'the newer one']);
        expect(g.of(atlas.id)).toHaveLength(1);
        g.letItEnd();
        await expect.poll(() => g.of(atlas.id).length).toBe(2);
        await expect.poll(async () => times('the newer one', await given(g))).toBe(1);
        const all = g.all(atlas.id);
        expect(times('the older one', all)).toBe(1);
        expect(all.indexOf('the older one')).toBeLessThan(all.indexOf('the newer one'));
        expect(await g.store.readRunningAtQuit()).toEqual([]);
    });

    it('a message the moment its new run is there does not come before what was kept', async () => {
        const g = genie();
        await g.waiting();
        await g.host.promptWith(atlas.id, 'the older one', []);
        let sent: unknown = null;
        g.onRun((id) => { if (id === atlas.id) queueMicrotask(() => { sent = g.host.promptWith(id, 'the newer one', []); }); });
        g.drain.release();
        await expect.poll(() => sent).not.toBeNull();
        expect(await sent).toEqual({ ok: true });
        await expect.poll(async () => times('the newer one', await given(g))).toBe(1);
        const all = g.all(atlas.id);
        expect(times('the older one', all)).toBe(1);
        expect(all.indexOf('the older one')).toBeLessThan(all.indexOf('the newer one'));
        // From then on it goes straight to the agent.
        g.endTurn(atlas.id);
        expect(g.host.promptWith(atlas.id, 'one more', [])).toEqual({ ok: true });
        expect(times('one more', g.all(atlas.id))).toBe(1);
    });

    it('its new start refused: what was kept says that it was not sent, and nothing sent after it disappears', async () => {
        const g = genie({ refuse: () => ({ ok: false, reason: 'This provider has no active account' }) });
        await g.waiting();
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        g.drain.release();
        await expect.poll(() => messages(g).find((m) => m.text === 'rename the folder')).toMatchObject({ delivered: false, queued: false });
        expect(g.said.join('\n')).toContain('no active account');
        expect(await g.host.promptWith(atlas.id, 'the newer one', [])).toEqual({ ok: false, reason: null });
        g.host.start(atlas, dir);
        expect(g.of(atlas.id)).toHaveLength(2);
        await g.host.deliverOwed(atlas.id);
        expect(times('rename the folder', await given(g))).toBe(1);
    });

    it('and another one at once, before it has started again: it still comes back', async () => {
        const g = genie({ slow: true });
        for (const r of [atlas, busy]) { g.host.start(r, dir); g.host.prompt(r.id, 'the work'); }
        void g.drain.begin('upgrade', () => undefined);
        g.endTurn(atlas.id);
        await expect.poll(() => g.drain.ended().length).toBe(1);
        await g.host.promptWith(atlas.id, 'rename the folder', []);
        g.drain.release();
        void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await expect.poll(() => g.drain.ended().map((e) => e.id)).toEqual([atlas.id]);
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(await g.store.readRunningAtQuit()).toEqual([atlas.id]);
        g.drain.release();
        await expect.poll(() => g.of(atlas.id).length).toBe(2);
        await expect.poll(async () => times('rename the folder', await given(g))).toBe(1);
    });
});
