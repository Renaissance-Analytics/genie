import { cpSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { AgentShutdownDrain } from '../src/core/agent-shutdown-drain.js';
import { chatMessages } from '../src/core/chat-view.js';
import { heldPrompts, promptDeliveries } from '../src/core/prompt-delivery.js';
import { drainedCliUpdate, resumeAfterCliUpdate } from '../src/core/cli-update-drain.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { CANCEL_STATE_UNCERTAIN, type DriverEvents, type SessionDriver } from '../src/core/session.js';
import { SETTING_CUT } from '../src/core/shell-lines.js';
import { ThreadStore } from '../src/core/thread-store.js';
import type { StartRefused } from '../src/core/start-refused.js';
import { orAboutToStart } from '../src/main/agent-start.js';
import { restartAgent, switchDriver, type AgentOpsPorts, type AgentRestartPorts } from '../src/main/agent-ops-host.js';
import { sessionHostPort } from '../src/main/agent-ops-host-port.js';
import { ComesBack } from '../src/main/comes-back.js';
import { hostTynnRecovery } from '../src/main/host-tynn-recovery.js';
import { RESUME_AFTER_SUDDEN_END } from '../src/core/upgrade-drain.js';
import { restoreAfterRelaunch } from '../src/main/relaunch-restore.js';
import { startBeat } from '../src/main/safe-mode-beat.js';
import { SafeMode } from '../src/main/safe-mode-host.js';
import { SessionHost } from '../src/main/session-host.js';
import { recordShutdown } from '../src/main/shutdown-record.js';
import { Store } from '../src/main/store.js';
import { comeBackAfterSuddenEnd, lifeOf } from '../src/main/sudden-end.js';
import { stopToStartAgain, trustRestart } from '../src/main/trust-restart.js';

/**
 * AN UPDATE THAT COMES WHILE AN AGENT IS BETWEEN TWO RUNS (Tynn #1542 with #1535): ended in order to be started again, whatever did it.
 * Nothing starts in the update; after it, or once it is called off, the agent runs again and gets what was sent. The host, the wait, the
 * lists, the chats and the ways that end an agent are the real ones; only the provider's process is made up.
 */
const END = { stopReason: 'end_turn' as const, isError: false, raw: null };
const BUSY = { stopReason: null, isError: true, raw: 'error', failure: { reason: 'server_error', kind: 'overloaded', retryable: true, resumable: true } };
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const times = (text: string, all: string) => all.split(text).length - 1;

/** Where a next Genie ran on a copy. */
const copies: string[] = [];
let dir: string, hosts: SessionHost[], drains: AgentShutdownDrain[], ends: (() => void)[], atlas: AgentRecord, busy: AgentRecord;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1542-between-')); hosts = []; drains = []; ends = [];
    atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'atlas', provider: 'claude' });
    atlas = { ...atlas, permissions: 'all' };
    busy = agentRecord({ id: mintAgentId(), workspaceId: 'ws', name: 'busy', provider: 'claude' });
});
afterEach(async () => {
    for (const end of ends) end();
    for (const d of drains) d.force();
    for (const h of hosts) { await h.stopAll(); await h.drained(1_000); }
    for (const d of [dir, ...copies.splice(0)]) await rm(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** One Genie. `slow`: a stopped process takes until `letItEnd`. `refuse`: what stands in the way of a start. */
function genie(options: { slow?: boolean; /** B's folder is no longer ready once the old run has ended, and the way back to A takes until this. */ back?: Promise<void>; /** B's folder is free only then. */ free?: Promise<void>; /** Why no agent starts just now. */ held?: { now: string | null }; /** Atlas's next runs are still coming up until this. */ up?: Promise<void> } = {}) {
    const runs: { id: AgentId; prompts: string[]; events: DriverEvents; exit: () => void }[] = [], timers: (() => void)[] = [], said: string[] = [];
    const wayBack = { asked: false, ended: false }, accounts = { active: A }, state: { refuse: StartRefused | null } = { refuse: null };
    let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
    let endNow: () => void = () => undefined;
    const ended = new Promise<void>((resolve) => { endNow = resolve; });
    ends.push(() => { endNow(); });
    const killed = (targets: readonly ProcessInfo[]) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; };
    const tree: ProcessTree = {
        snapshot: () => [...processes], killTree: killed,
        ...(options.slow ? { read: async () => { await ended; return [...processes]; }, reap: async (targets: readonly ProcessInfo[]) => killed(targets) } : {}),
    };
    const records = () => [atlas, busy], find = (id: string) => records().find((r) => r.id === id) ?? null;
    const host = new SessionHost({
        userData: dir, processTree: tree, stopGraceMs: 0, ...(options.back ? {
            accountReady: (a: AccountRecord) => { wayBack.ended ||= runs.some((r) => r.id === atlas.id) && !host.startedIds().includes(atlas.id); return a.id === B.id && wayBack.ended ? 'its folder is not ready' : null; },
            folderFree: (a: AccountRecord) => { if (a.id !== A.id) return Promise.resolve(); wayBack.asked = true; return options.back!; },
        } : {}), ...(options.held ? { launchHeld: () => options.held!.now } : {}), ...(options.free ? { folderFree: (a: AccountRecord) => (a.id === B.id ? options.free! : Promise.resolve()) } : {}), currentRecord: (id: AgentId) => find(id), activeAccount: (provider: string) => ({ ...accounts.active, provider: provider as AccountRecord['provider'] }), threadInAccount: () => 'present' as const,
        retryLater: (_ms: number, fire: () => void) => { timers.push(fire); return () => { const at = timers.indexOf(fire); if (at >= 0) timers.splice(at, 1); }; },
        driverFor: (record) => ({ events, shellLines }) => {
            const pid = process.pid + 7_000_000 + runs.length + 1;
            // As the real one does: Genie knows how this run was launched, and so what a new setting changes.
            shellLines?.launch();
            let running = false, inTurn = false;
            const heard: DriverEvents = { ...events, onTurnEnd: (end) => { inTurn = false; events.onTurnEnd?.(end); } };
            const run = { id: record.id, prompts: [] as string[], events: heard, exit: () => { running = false; processes = processes.filter((p) => p.pid !== pid); events.onExit?.(1, null); } };
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => {
                    // As the real one: Codex takes no second message in a turn.
                    if (inTurn && record.provider === 'codex') throw new Error('a turn is in progress');
                    inTurn = true;
                    run.prompts.push(typeof content === 'string' ? content : JSON.stringify(content));
                }, cancel: () => Promise.resolve(),
                kill: () => { if (!running) return; running = false; setImmediate(() => { events.onExit?.(0, null); }); }, get running() { return running; }, get cliSessionId() { return null; },
                // It cannot take a new tool setting, and ends over it.
                setShellLines: () => { run.exit(); return Promise.reject(Object.assign(new Error('refused'), { code: 'shell_lines_refused' })); },
                ...(options.up && record.id === atlas.id && runs.filter((r) => r.id === atlas.id).length > 1 ? { ready: options.up } : {}),
            } as SessionDriver;
            return driver;
        },
    } as ConstructorParameters<typeof SessionHost>[0]);
    hosts.push(host);
    const store = new Store(dir);
    const drain: AgentShutdownDrain = new AgentShutdownDrain({
        agents: () => records().map(({ id, name }) => { const s = host.probe(id); return { id, name, running: s?.running === true, inTurn: s?.inTurn === true, ...host.drainFacts(id) }; }),
        notify: () => undefined, hold: () => host.holdForShutdown(), release: () => host.releaseAfterShutdown(),
        end: (id, interrupted) => back.end(id, interrupted), restart: (list) => back.restart(list),
    });
    drains.push(drain);
    const back = new ComesBack({
        host, lists: store, drain: () => drain, find, goOn: 'GO ON', say: (line) => { said.push(line); }, log: () => undefined, changed: () => undefined,
        start: async (record) => state.refuse ?? host.start(record, dir, { why: 'called-off' }),
    });
    const of = (id: AgentId) => runs.filter((r) => r.id === id);
    return {
        host, store, drain, wayBack, accounts, state, said, timers, find, of, letItEnd: () => { endNow(); }, first: () => of(atlas.id)[0]!, last: () => of(atlas.id).at(-1)!,
        all: () => of(atlas.id).slice(1).flatMap((r) => r.prompts).join('\n'),
        /** The other agent is in a turn, so the update waits for it all along. */
        begins() { for (const r of records()) { host.start(r, dir); host.prompt(r.id, 'the work'); } },
        /** Genie itself stops, with no wait before it: from the tray, or by `genie shut-down`. The record first, as the host makes it. */
        async quits() {
            await recordShutdown({
                agents: records, probe: orAboutToStart((id) => host.probeAtStop(id), () => false),
                markRunningAtQuit: (ids) => store.writeRunningAtQuit(ids), markInterruptedAtQuit: (ids) => store.writeInterruptedAtQuit(ids),
            });
            const stopped = host.stopAll();
            endNow();
            await stopped;
            await host.drained(5_000);
        },
        async ends() { await back.written(); drain.force(); await host.stopAll(); await host.drained(5_000); },
    };
}
type Genie = ReturnType<typeof genie>;
const started = (g: Genie) => ({ start: async (r: AgentRecord, how: Parameters<SessionHost['start']>[2]) => g.host.start(r, dir, how) });

/** What ends an agent to start it again. `cut`: in the middle of its turn. */
const WAYS: Record<string, { readonly cut: boolean; readonly go: (g: Genie) => unknown }> = {
    'a move to another account': { cut: true, go: (g) => { g.accounts.active = B; const p = atlas.provider as AccountRecord['provider']; g.host.accountChanged(p); g.host.accountSwitched(p, { account: { ...B, provider: p }, headroom: null }); g.host.moveNow(p, atlas.id); } },
    'the person’s Restart': { cut: true, go: (g) => restartAgent({ registry: { find: g.find, clearThread: async () => atlas }, host: sessionHostPort(() => g.host as never), startRefusal: () => null, cwdFor: () => dir } as unknown as AgentRestartPorts, atlas.id, 'graceful', 'restart') },
    'a restart for its workspace’s trust': { cut: true, go: (g) => trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: started(g).start })(atlas.id, 'trust') },
    'a new tool setting that ended its session': { cut: true, go: (g) => { atlas = { ...atlas, permissions: 'ask' }; g.host.toolSettingChanged(atlas.id); } },
    'its Tynn connection, repaired': {
        cut: false,
        go: (g) => {
            g.first().events.onTurnEnd?.(END);
            return hostTynnRecovery({
                names: async () => [atlas.id], waiting: () => false, account: () => 'user-7', recheck: async () => undefined, record: g.find, cwdFor: () => dir,
                host: { probe: (id) => g.host.probe(id), subscribe: (l) => g.host.subscribe(l), notice: (id, text) => g.host.notice(id, text), stop: (id, how) => g.host.stop(id, how), ended: (id) => g.host.ended(id), start: (r, cwd, how) => g.host.start(r, cwd, how), deliverOwed: (id) => g.host.deliverOwed(id), againTry: (id) => g.host.againTry(id) },
            }).recover();
        },
    },
    'a new version of its CLI': {
        cut: true,
        go: (g) => drainedCliUpdate('claude', 'Claude Code', {
            agents: () => [{ id: atlas.id, name: 'atlas', provider: 'claude', running: true, inTurn: true }], waitForSafe: async (ids) => ({ interrupted: ids }),
            ...stopToStartAgain(g.host, async (id, resume) => { const r = g.host.start(g.find(id)!, dir, { why: 'cli-update' }); if (r.ok) await g.host.deliverOwed(id as AgentId, resume ? { text: resumeAfterCliUpdate('Claude Code'), by: 'genie' } : undefined); return r; }), progress: () => undefined, log: () => undefined,
        }, async () => 'done', () => null),
    },
    'an interrupt that was not confirmed': { cut: false, go: (g) => { g.host.cancel(atlas.id, 'you', 'interrupt'); g.first().events.onProtocolError?.(CANCEL_STATE_UNCERTAIN, { recoverable: false }); g.first().events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'error' }); g.first().exit(); } },
};

describe.each(Object.entries(WAYS))('an update between its two runs: %s', { timeout: 60_000 }, (_name, way) => {
    /** Its old run is ended and its new one not started, and then the update begins. */
    const between = async (): Promise<Genie> => {
        const g = genie({ slow: true });
        g.begins();
        // One it has not read yet, from before.
        g.host.prompt(atlas.id, 'the older one', 'you');
        void Promise.resolve(way.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        void g.drain.begin('upgrade', () => undefined);
        // It is written down behind what the old run had not read, which is looked at once that run has ended.
        const sent = g.host.promptWith(atlas.id, 'rename the folder', []);
        g.letItEnd();
        expect(await sent).toEqual({ ok: true });
        await g.host.ended(atlas.id);
        await wait(700);
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(g.host.refusals.get(atlas.id)).toBeUndefined();
        return g;
    };

    /** What its old run had not read goes to the next one by itself, as what was sent after it does; unless that run did get it. */
    const older = (g: Genie) => (g.first().prompts.join('\n').includes('the older one') ? 0 : 1);

    it('goes on: it is on the list, and the next Genie starts it and gives it what was sent, once', async () => {
        const g = await between();
        await g.ends();
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(await g.store.readRunningAtQuit()).toContain(atlas.id);
        expect((await g.store.readInterruptedAtQuit()).includes(atlas.id)).toBe(way.cut);
        const n = genie();
        n.host.start(atlas, dir, { why: 'boot-restore' });
        await n.host.deliverKept(atlas.id);
        const got = () => n.of(atlas.id).flatMap((r) => r.prompts).join('\n');
        await expect.poll(() => { for (const r of n.of(atlas.id)) r.events.onTurnEnd?.(END); return times('rename the folder', got()); }, { timeout: 10_000 }).toBe(1);
        if (older(g) === 1) await expect.poll(() => { for (const r of n.of(atlas.id)) r.events.onTurnEnd?.(END); return times('the older one', got()); }, { timeout: 5_000 }).toBe(1);
    });

    it('called off: it is really started again, once, and gets what was sent, once', async () => {
        const g = await between();
        g.drain.release();
        await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2);
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('rename the folder', g.all()); }, { timeout: 10_000 }).toBe(1);
        if (older(g) === 1) await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('the older one', g.all()); }, { timeout: 5_000 }).toBe(1);
        await wait(1_000);
        expect(g.of(atlas.id)).toHaveLength(2);
        expect(times('rename the folder', g.all())).toBe(1);
        expect(g.host.probe(atlas.id)?.running).toBe(true);
        expect(await g.store.readRunningAtQuit()).not.toContain(atlas.id);
        // From here on it is told directly.
        expect(await g.host.promptWith(atlas.id, 'one more', [])).toEqual({ ok: true });
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('one more', g.all()); }, { timeout: 5_000 }).toBe(1);
    });

    it('called off, and it cannot start: the agent and its chat say why, and what was sent says that it was not', async () => {
        const g = await between();
        g.state.refuse = { ok: false, reason: 'Its folder is gone.' };
        g.drain.release();
        await expect.poll(() => g.host.refusals.get(atlas.id), { timeout: 5_000 }).toBe('Its folder is gone.');
        const rows = () => g.host.ledgerFor(atlas.id);
        await expect.poll(() => rows().filter(({ event: e }) => e.kind === 'notice' && e.chat === true && e.message.includes('Its folder is gone.')).length, { timeout: 5_000 }).toBe(1);
        const messages = () => chatMessages({ agent: { ...atlas, state: 'stopped' }, session: null, rows: rows() } as never);
        await expect.poll(() => messages().find((m) => m.text === 'rename the folder'), { timeout: 5_000 }).toMatchObject({ delivered: false, queued: false });
        // The person's own Start has it again.
        g.state.refuse = null;
        g.host.start(atlas, dir);
        await g.host.deliverOwed(atlas.id);
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('rename the folder', g.all()); }, { timeout: 10_000 }).toBe(1);
    });
});

/** Its message goes again once the provider has room, and its process has gone: also ended to be started again. */
const LOADED: (typeof WAYS)[string] = {
    cut: false,
    go: (g) => { const others = new Set(g.timers); g.first().events.onTurnEnd?.(BUSY as never); g.first().exit(); for (const fire of g.timers.filter((t) => !others.has(t))) fire(); },
};

// THE PERSON'S STOP BETWEEN THE TWO RUNS (Tynn #1542, found with #1541): the old process still ends, nothing runs yet, no update waits.
describe.each(Object.entries({ ...WAYS, 'a busy provider, its process gone': LOADED }))('a Stop between its two runs: %s', { timeout: 30_000 }, (_name, way) => {
    const between = async (): Promise<Genie> => {
        const g = genie({ slow: true });
        g.begins();
        g.host.prompt(atlas.id, 'the older one', 'you');
        void Promise.resolve(way.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        return g;
    };
    const over = async (g: Genie) => { g.letItEnd(); await g.host.ended(atlas.id); await wait(1_200); };

    it('CONTROL: without a Stop it is started again', async () => {
        const g = await between();
        await over(g);
        expect(g.of(atlas.id)).toHaveLength(2);
    });

    // GENIE ITSELF STOPS THERE, WITHOUT THE WAIT OF AN UPDATE (Tynn #1602): who is on its way to a new run comes back too.
    it('Genie stops before the new run: it is on the list, and nothing starts any more', async () => {
        const g = await between();
        await g.quits();
        expect(await g.store.readRunningAtQuit()).toContain(atlas.id);
        expect((await g.store.readInterruptedAtQuit()).includes(atlas.id)).toBe(way.cut);
        await wait(1_200);
        expect(g.of(atlas.id)).toHaveLength(1);
    });

    it('a Stop, and then Genie stops: it is on no list', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        await g.quits();
        expect([...await g.store.readRunningAtQuit(), ...await g.store.readInterruptedAtQuit()]).not.toContain(atlas.id);
        // CONTROL: the one that runs is.
        expect(await g.store.readRunningAtQuit()).toContain(busy.id);
    });

    it('a Stop, Start, and then Genie stops: it is on the list', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        g.host.start(atlas, dir, { why: 'start' });
        await g.quits();
        expect(await g.store.readRunningAtQuit()).toContain(atlas.id);
    });

    it('it is not started again', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        await over(g);
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(g.host.startedIds()).not.toContain(atlas.id);
    });

    it('the Stop is answered, and the agent is shown as stopped', async () => {
        const g = await between();
        expect(g.host.stop(atlas.id)).toBe(true);
        const now = g.host.probe(atlas.id);
        expect({ running: now?.running === true, starting: now?.starting === true, restarting: now?.account?.restarting === true }).toEqual({ running: false, starting: false, restarting: false });
    });

    it('Start pressed right after the Stop: it is started once', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        expect(g.host.start(atlas, dir, { why: 'start' })).toEqual({ ok: true });
        await over(g);
        expect(g.of(atlas.id)).toHaveLength(2);
        expect(g.host.probe(atlas.id)?.running).toBe(true);
        expect(g.host.refusals.get(atlas.id)).toBeUndefined();
    });

    it('Start pressed once the old run has ended: it is started once', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        g.letItEnd();
        await g.host.ended(atlas.id);
        g.host.start(atlas, dir, { why: 'start' });
        await wait(1_200);
        expect(g.of(atlas.id)).toHaveLength(2);
        expect(g.host.probe(atlas.id)?.running).toBe(true);
    });

    it.each(['goes on', 'is called off', 'is a quit'] as const)('an update after the Stop that %s: it stays stopped', async (how) => {
        const g = await between();
        g.host.stop(atlas.id);
        if (how !== 'is a quit') void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(300);
        expect(g.host.endedForShutdown(atlas.id)).toBe(false);
        if (how === 'is called off') { g.drain.release(); await wait(1_200); } else await g.ends();
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(g.host.startedIds()).not.toContain(atlas.id);
        expect([...await g.store.readRunningAtQuit(), ...await g.store.readInterruptedAtQuit()]).not.toContain(atlas.id);
    });
});

describe('an update between its two runs, the rest', { timeout: 60_000 }, () => {
    it.each(['goes on', 'is called off'] as const)('the provider was busy and the agent gone: its message is sent again after an update that %s, once', async (how) => {
        const g = genie({ slow: true });
        g.begins();
        const others = new Set(g.timers);
        g.first().events.onTurnEnd?.(BUSY as never);
        g.first().exit();
        const again = g.timers.filter((fire) => !others.has(fire));
        expect(again).toHaveLength(1);
        again[0]!();
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(700);
        expect(g.of(atlas.id)).toHaveLength(1);
        let n = g;
        if (how === 'is called off') g.drain.release();
        else {
            await g.ends();
            expect(await g.store.readRunningAtQuit()).toContain(atlas.id);
            n = genie(); n.host.start(atlas, dir, { why: 'boot-restore' }); await n.host.deliverKept(atlas.id);
        }
        const got = () => (n === g ? g.all() : n.of(atlas.id).flatMap((r) => r.prompts).join('\n'));
        await expect.poll(() => times('the work', got()), { timeout: 10_000 }).toBe(1);
        await wait(700);
        expect(times('the work', got())).toBe(1);
    });

    it('the provider was busy and the agent gone, and Genie stops: the next Genie sends its message again, once', async () => {
        const g = genie({ slow: true });
        g.begins();
        LOADED.go(g);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        await g.quits();
        const n = genie();
        n.host.start(atlas, dir, { why: 'boot-restore' });
        await n.host.deliverKept(atlas.id);
        const got = () => n.of(atlas.id).flatMap((r) => r.prompts).join(' | ');
        await expect.poll(() => times('the work', got()), { timeout: 10_000 }).toBe(1);
        await wait(700);
        expect(times('the work', got())).toBe(1);
    });

    // Codex takes no message in a turn, so Genie holds it; Claude is given it at once.
    const holding = async (way: (g: Genie) => unknown, free?: Promise<void>): Promise<Genie> => {
        atlas = { ...atlas, provider: 'codex' };
        const g = genie({ slow: true, ...(free ? { free } : {}) });
        g.begins();
        g.host.prompt(atlas.id, 'the older one', 'you');
        void Promise.resolve(way(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        expect(g.first().prompts.join('')).not.toContain('the older one');
        return g;
    };
    // A move has it carried to the next run already as the old one ends; the others leave it.
    const HOLDS = ['the person’s Restart', 'a restart for its workspace’s trust', 'a move to another account'] as const;

    it.each(HOLDS.flatMap((name) => (['goes on', 'is called off'] as const).map((how) => [name, how] as const)))('%s, and an update that %s: what its old run still held goes to the next one, once', async (name, how) => {
        const g = await holding(WAYS[name]!.go);
        void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(700);
        let n = g;
        if (how === 'is called off') g.drain.release();
        else { await g.ends(); n = genie(); n.host.start(atlas, dir, { why: 'boot-restore' }); await n.host.deliverKept(atlas.id); }
        const later = () => (n === g ? n.of(atlas.id).slice(1) : n.of(atlas.id)), got = () => later().flatMap((r) => r.prompts).join(' | ');
        await expect.poll(() => { later().at(-1)?.events.onTurnEnd?.(END); return times('the older one', got()); }, { timeout: 10_000 }).toBe(1);
        await wait(500);
        expect(times('the older one', got())).toBe(1);
    });

    it.each(HOLDS)('%s, and a Stop before its next run: what its old run still held says that it was not sent', async (name) => {
        const g = await holding(WAYS[name]!.go);
        g.host.stop(atlas.id);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(1_200);
        const messages = () => chatMessages({ agent: { ...atlas, state: 'stopped' }, session: null, rows: g.host.ledgerFor(atlas.id) } as never);
        await expect.poll(() => messages().find((m) => m.text === 'the older one'), { timeout: 5_000 }).toMatchObject({ delivered: false, queued: false });
        expect(g.of(atlas.id)).toHaveLength(1);
    });

    it.each(HOLDS)('%s, a Stop before its next run and Start right after: what its old run still held is given to it, once', async (name) => {
        const g = await holding(WAYS[name]!.go);
        g.host.stop(atlas.id);
        g.host.start(atlas, dir, { why: 'start' });
        g.letItEnd();
        await expect.poll(() => { g.of(atlas.id)[1]?.events.onTurnEnd?.(END); return times('the older one', g.all()); }, { timeout: 10_000 }).toBe(1);
        await wait(500);
        expect([g.of(atlas.id).length, times('the older one', g.all())]).toEqual([2, 1]);
    });

    // Its state is written once the old run has ended.
    const state = (g: Genie) => { const rows = g.host.ledgerFor(atlas.id), row = heldPrompts(rows).find((p) => p.text === 'the older one'); return row && promptDeliveries(rows).get(row.id); };

    it('a move, a Stop before its next run and then Start: the message is not sent after the Stop, and waits again after the Start', async () => {
        let open!: () => void;
        const g = await holding(WAYS['a move to another account']!.go, new Promise<void>((resolve) => { open = resolve; }));
        g.host.stop(atlas.id);
        g.letItEnd();
        await expect.poll(() => state(g), { timeout: 5_000 }).toBe('undelivered');
        g.host.start(atlas, dir, { why: 'start' });
        await expect.poll(() => state(g), { timeout: 5_000 }).toBe('carried');
        expect(g.of(atlas.id)).toHaveLength(1);
        open();
        await expect.poll(() => g.of(atlas.id).length, { timeout: 10_000 }).toBe(2);
    });

    it('the same while an update waits', async () => {
        const g = await holding(WAYS['the person’s Restart']!.go);
        void g.drain.begin('upgrade', () => undefined);
        g.host.stop(atlas.id);
        g.letItEnd();
        await expect.poll(() => state(g), { timeout: 5_000 }).toBe('undelivered');
        g.host.start(atlas, dir, { why: 'start' });
        await expect.poll(() => state(g), { timeout: 5_000 }).toBe('carried');
        expect(g.of(atlas.id)).toHaveLength(1);
    });

    it.each(HOLDS.flatMap((name) => (['goes on', 'is called off'] as const).map((how) => [name, how] as const)))('%s, a Stop and a Start while an update waits that %s: what its old run still held goes to the next one, once', async (name, how) => {
        const g = await holding(WAYS[name]!.go);
        void g.drain.begin('upgrade', () => undefined);
        g.host.stop(atlas.id);
        g.host.start(atlas, dir, { why: 'start' });
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(700);
        let n = g;
        if (how === 'is called off') g.drain.release();
        else { await g.ends(); n = genie(); n.host.start(atlas, dir, { why: 'boot-restore' }); await n.host.deliverKept(atlas.id); }
        const later = () => (n === g ? n.of(atlas.id).slice(1) : n.of(atlas.id)), got = () => later().flatMap((r) => r.prompts).join(' | ');
        await expect.poll(() => { later().at(-1)?.events.onTurnEnd?.(END); return times('the older one', got()); }, { timeout: 10_000 }).toBe(1);
        await wait(500);
        expect(times('the older one', got())).toBe(1);
    });

    it.each(['a Stop', 'CONTROL: none'] as const)('%s on the way back from an account it could not start on', async (what) => {
        let open!: () => void;
        const g = genie({ back: new Promise<void>((resolve) => { open = resolve; }) });
        g.begins();
        WAYS['a move to another account']!.go(g);
        await expect.poll(() => g.wayBack.asked, { timeout: 5_000 }).toBe(true);
        if (what === 'a Stop') g.host.stop(atlas.id);
        open();
        await wait(1_000);
        expect(g.of(atlas.id)).toHaveLength(what === 'a Stop' ? 1 : 2);
    });

    it('a stop of the person’s between the two runs: it does not come back', async () => {
        const g = genie({ slow: true });
        g.begins();
        void trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: started(g).start })(atlas.id, 'trust');
        g.host.stop(atlas.id);
        void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await wait(100);
        await g.ends();
        expect(await g.store.readRunningAtQuit()).not.toContain(atlas.id);
    });

    it('ended for a new tool setting in the middle of its turn, and the update is called off: it is told once that its turn was cut', async () => {
        const g = genie({ slow: true });
        g.begins();
        WAYS['a new tool setting that ended its session']!.go(g);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        void g.drain.begin('upgrade', () => undefined);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(300);
        g.drain.release();
        await expect.poll(() => { g.of(atlas.id)[1]?.events.onTurnEnd?.(END); return times(SETTING_CUT, g.all()); }, { timeout: 10_000 }).toBe(1);
        for (let n = 0; n < 5; n += 1) { g.last().events.onTurnEnd?.(END); await wait(100); }
        expect([g.of(atlas.id).length, times(SETTING_CUT, g.all()), times('GO ON', g.all())]).toEqual([2, 1, 0]);
    });

    it.each(['goes on', 'is called off'] as const)('ended for a new tool setting, and the person stops it while an update waits that %s: it does not come back', async (how) => {
        const g = genie({ slow: true });
        g.begins();
        WAYS['a new tool setting that ended its session']!.go(g);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        void g.drain.begin('upgrade', () => undefined);
        expect(g.host.endedForShutdown(atlas.id)).toBe(true);
        expect(g.host.stop(atlas.id)).toBe(true);
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(300);
        if (how === 'goes on') await g.ends(); else { g.drain.release(); await wait(500); }
        expect([g.of(atlas.id).length, await g.store.readRunningAtQuit()]).toEqual([1, []]);
    });

    it('one that was started again before the update, or stopped for good, is not taken for one between two runs', async () => {
        const g = genie();
        g.begins();
        await trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: started(g).start })(atlas.id, 'trust');
        expect(g.of(atlas.id)).toHaveLength(2);
        g.host.stop(atlas.id);
        await g.host.ended(atlas.id);
        void g.drain.begin('upgrade', () => undefined);
        expect(g.host.endedForShutdown(atlas.id)).toBe(false);
        g.drain.release();
        await wait(300);
        expect(g.of(atlas.id)).toHaveLength(2);
    });

    it('its new start was refused, and then Genie stops: it is on no list', async () => {
        const g = genie();
        g.begins();
        await trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: async () => NO })(atlas.id, 'trust');
        await g.quits();
        expect(await g.store.readRunningAtQuit()).toEqual([busy.id]);
    });

    const NO = { ok: false as const, reason: 'Its workspace is asleep.' }, gone = (): never => { throw new Error('its folder is gone'); };
    const restart = (g: Genie, start: () => unknown, cwdFor: () => string = () => dir) => restartAgent({ registry: { find: g.find, clearThread: async () => atlas }, host: { ...sessionHostPort(() => g.host as never), start }, startRefusal: () => null, cwdFor } as unknown as AgentRestartPorts, atlas.id, 'graceful', 'restart');
    const cli = (g: Genie, start: () => Promise<typeof NO>, update: () => Promise<string>) => drainedCliUpdate('claude', 'Claude Code', {
        agents: () => [{ id: atlas.id, name: 'atlas', provider: 'claude', running: true, inTurn: true }], waitForSafe: async (ids) => ({ interrupted: ids }), ...stopToStartAgain(g.host, start), progress: () => undefined, log: () => undefined,
    }, update, () => null);
    /** Each try that ends without a start: refused before the host is asked, or broken off on the way. */
    const ENDS: Record<string, (g: Genie) => Promise<unknown>> = {
        'a changed trust, refused': (g) => trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: async () => NO })(atlas.id, 'trust'),
        'a changed trust, broken off': (g) => trustRestart({ host: g.host, find: g.find, folderGone: () => null, start: gone })(atlas.id, 'trust'),
        'the person’s Restart, refused': (g) => restart(g, async () => NO),
        'the person’s Restart, broken off': (g) => restart(g, async () => NO, gone),
        'a new version of its CLI, and no start': (g) => cli(g, async () => NO, async () => 'done'),
        'a new version of its CLI that failed, and no start': (g) => cli(g, async () => NO, gone),
        'its Tynn connection, refused': async (g) => {
            g.first().events.onTurnEnd?.(END);
            let done: () => void = () => undefined;
            const refused = new Promise<void>((resolve) => { done = resolve; });
            void hostTynnRecovery({
                names: async () => [atlas.id], waiting: () => false, account: () => 'user-7', recheck: async () => undefined, record: g.find, cwdFor: () => dir,
                host: { probe: (id) => g.host.probe(id), subscribe: (l) => g.host.subscribe(l), notice: () => true, stop: (id, how) => g.host.stop(id, how), ended: (id) => g.host.ended(id), start: async () => { setImmediate(done); return NO; }, deliverOwed: async () => 0, againTry: (id) => g.host.againTry(id) },
            }).recover();
            await refused;
        },
    };
    it.each(Object.entries(ENDS))('%s: that try is over, and no later update brings the agent back', async (_name, tried) => {
        const g = genie();
        g.begins();
        await tried(g).catch(() => undefined);
        await wait(50);
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(g.host.startedIds()).not.toContain(atlas.id);
        void g.drain.begin('upgrade', () => undefined);
        expect(g.host.endedForShutdown(atlas.id)).toBe(false);
        await g.ends();
        expect(await g.store.readRunningAtQuit()).not.toContain(atlas.id);
    });

    it('a try that ends late, its agent long up again, takes nothing from the next one: the update finds that', async () => {
        const g = genie();
        g.begins();
        let handed: () => void = () => undefined;
        const slow = new Promise<number>((resolve) => { handed = () => { resolve(0); }; });
        const { host } = g;
        const first = trustRestart({
            host: { stop: (id, how) => host.stop(id, how), ended: (id) => host.ended(id), cutsTurn: (id) => host.cutsTurn(id), againTry: (id) => host.againTry(id), deliverOwed: () => slow },
            find: g.find, folderGone: () => null, start: started(g).start,
        })(atlas.id, 'trust');
        await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2);
        let go: () => void = () => undefined;
        const free = new Promise<void>((resolve) => { go = resolve; });
        const next = cli(g, async () => NO, async () => { await free; return 'done'; });
        await expect.poll(() => host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        handed();
        expect(await first).toEqual({ ok: true });
        void g.drain.begin('upgrade', () => undefined);
        expect(host.endedForShutdown(atlas.id)).toBe(true);
        go();
        await next;
    });

    it('two tries at once, and the first is refused: the update still finds the one that goes on', async () => {
        const g = genie();
        g.begins();
        let go: () => void = () => undefined;
        const free = new Promise<void>((resolve) => { go = resolve; });
        const long = cli(g, async () => NO, async () => { await free; return 'done'; });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        await restart(g, async () => NO);
        void g.drain.begin('upgrade', () => undefined);
        expect(g.host.endedForShutdown(atlas.id)).toBe(true);
        go();
        await long;
    });
});

/** The update waits already, the person presses Stop, and only then has the old process ended: the start under way is that Stop's too. */
describe.each(Object.entries(WAYS))('a Stop while an update waits, before the old run has ended: %s', { timeout: 60_000 }, (_name, way) => {
    const stopped = async (): Promise<Genie> => {
        const g = genie({ slow: true });
        g.begins();
        void Promise.resolve(way.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        void g.drain.begin('upgrade', () => undefined);
        expect(g.host.endedForShutdown(atlas.id)).toBe(true);
        expect(g.host.stop(atlas.id)).toBe(true);
        return g;
    };
    const over = async (g: Genie, how: 'goes on' | 'is called off') => {
        await g.host.ended(atlas.id);
        await wait(700);
        if (how === 'goes on') await g.ends(); else { g.drain.release(); await wait(700); }
    };

    it.each(['goes on', 'is called off'] as const)('the update %s: it stays stopped', async (how) => {
        const g = await stopped();
        g.letItEnd();
        await over(g, how);
        expect([g.of(atlas.id).length, await g.store.readRunningAtQuit()]).toEqual([1, []]);
    });

    it.each((['before', 'after'] as const).flatMap((when) => (['goes on', 'is called off'] as const).map((how) => [when, how] as const)))('Start pressed again %s the old run has ended, and the update %s: it comes back, once', async (when, how) => {
        const g = await stopped();
        if (when === 'after') { g.letItEnd(); await g.host.ended(atlas.id); await wait(300); }
        expect(g.host.start(g.find(atlas.id)!, dir, { why: 'start' })).toEqual({ ok: true });
        g.letItEnd();
        await over(g, how);
        expect([g.of(atlas.id).length, await g.store.readRunningAtQuit()]).toEqual(how === 'goes on' ? [1, [atlas.id]] : [2, []]);
    });
});

/** An update of a CLI and a workspace that moves stop several agents, and say of all of them at the end that their tries are over. */
describe('one that the person started again while a restart of several agents is still under way', { timeout: 60_000 }, () => {
    const startedAgain = async () => {
        const g = genie({ slow: true });
        g.begins();
        const old = stopToStartAgain(g.host, async (id) => g.host.start(g.find(id)!, dir, { why: 'cli-update' }));
        const ended = old.stop(atlas.id);
        expect(g.host.stop(atlas.id)).toBe(true);
        g.letItEnd();
        expect(await ended).toEqual({ ok: true });
        // Stopped, and not started by anybody but the person.
        expect(await old.start(atlas.id, true)).toEqual({ ok: false, reason: 'it was stopped' });
        expect(g.host.start(g.find(atlas.id)!, dir, { why: 'keepalive' })).toEqual({ ok: false, reason: 'atlas was stopped before it started.' });
        expect(g.of(atlas.id)).toHaveLength(1);
        expect(g.host.start(g.find(atlas.id)!, dir, { why: 'start' })).toEqual({ ok: true });
        expect(g.of(atlas.id)).toHaveLength(2);
        return { g, old };
    };

    it.each(['a move to another account', 'a new tool setting that ended its session', 'a restart for its workspace’s trust', 'its Tynn connection, repaired', 'a new version of its CLI'])('%s: it comes back, once', async (name) => {
        const { g, old } = await startedAgain();
        void Promise.resolve(WAYS[name]!.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.of(atlas.id).length, { timeout: 10_000 }).toBe(3);
        old.over(atlas.id);
        await wait(500);
        expect([g.of(atlas.id).length, g.host.probe(atlas.id)?.running, g.host.refusals.get(atlas.id) ?? null]).toEqual([3, true, null]);
    });

    it('the first restart still starts nothing, also when the person stops it again', async () => {
        const { g, old } = await startedAgain();
        expect(await old.start(atlas.id, true)).toEqual({ ok: false, reason: 'it was stopped' });
        expect(g.host.stop(atlas.id)).toBe(true);
        await g.host.ended(atlas.id);
        expect(await old.start(atlas.id, true)).toEqual({ ok: false, reason: 'it was stopped' });
        old.over(atlas.id);
        await wait(300);
        expect([g.of(atlas.id).length, g.host.startedIds().includes(atlas.id)]).toEqual([2, false]);
    });

    it('a start of Genie’s that is refused does not forget the Stop: the next one is refused too', async () => {
        const g = genie({ slow: true });
        g.begins();
        g.host.stop(atlas.id, { again: true });
        const again = g.host.againTry(atlas.id);
        expect(g.host.stop(atlas.id)).toBe(true);
        g.letItEnd();
        await g.host.ended(atlas.id);
        const careless = () => g.host.start(g.find(atlas.id)!, dir, { why: 'keepalive' });
        expect([careless(), careless()]).toEqual([1, 2].map(() => ({ ok: false, reason: 'atlas was stopped before it started.' })));
        again.over();
        expect(g.of(atlas.id)).toHaveLength(1);
    });

    it('a Stop in its next restart holds, and the end of the first one does not undo it', async () => {
        const { g, old } = await startedAgain();
        g.host.stop(atlas.id, { again: true });
        const next = g.host.againTry(atlas.id);
        expect(g.host.stop(atlas.id)).toBe(true);
        old.over(atlas.id);
        await g.host.ended(atlas.id);
        expect(next.wanted()).toBe(false);
        expect(g.host.start(g.find(atlas.id)!, dir, { why: 'keepalive' })).toEqual({ ok: false, reason: 'atlas was stopped before it started.' });
        next.over();
        expect(g.of(atlas.id)).toHaveLength(2);
    });
});

/** A way that is added later and does not ask `wanted`: its start names why it came, and a Stop since then refuses it. */
describe('a restart that does not ask whether it is still wanted', { timeout: 60_000 }, () => {
    const careless = async (g: Genie, why: 'keepalive' | 'mcp-recovery') => {
        g.host.stop(atlas.id, { again: true });
        const again = g.host.againTry(atlas.id);
        await g.host.ended(atlas.id);
        const answer = g.host.start(g.find(atlas.id)!, dir, { why });
        again.over();
        return answer;
    };

    it.each(['no update', 'an update that goes on', 'an update that is called off'] as const)('%s: the Stop holds', async (update) => {
        const g = genie({ slow: true });
        g.begins();
        const answer = careless(g, 'keepalive');
        if (update !== 'no update') void g.drain.begin('upgrade', () => undefined);
        expect(g.host.stop(atlas.id)).toBe(true);
        g.letItEnd();
        expect(await answer).toEqual({ ok: false, reason: 'atlas was stopped before it started.' });
        if (update === 'an update that goes on') await g.ends(); else if (update === 'an update that is called off') g.drain.release();
        await wait(300);
        expect([g.of(atlas.id).length, await g.store.readRunningAtQuit()]).toEqual([1, []]);
    });

    it('CONTROL: without a Stop it starts', async () => {
        const g = genie({ slow: true });
        g.begins();
        const answer = careless(g, 'mcp-recovery');
        g.letItEnd();
        expect(await answer).toEqual({ ok: true });
        expect(g.of(atlas.id)).toHaveLength(2);
    });

    it('Start pressed after the Stop, the update called off at once, the old run still ending: it comes back, once', async () => {
        const g = genie({ slow: true });
        g.begins();
        void careless(g, 'keepalive');
        void g.drain.begin('upgrade', () => undefined);
        g.host.stop(atlas.id);
        expect(g.host.start(g.find(atlas.id)!, dir, { why: 'start' })).toEqual({ ok: true });
        g.drain.release();
        g.letItEnd();
        await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2);
        await wait(500);
        expect(g.of(atlas.id)).toHaveLength(2);
    });
});

/**
 * WHAT THE PERSON DOES WHILE TYNN'S RESTART WAITS FOR THE OLD RUN TO END (Tynn #1685), over the real host. Start fresh and Switch provider
 * change the record only after that same end, behind the restart that waited first: it would start the old conversation again.
 */
describe('Tynn’s own restart gives way to the person', () => {
    const began = async () => {
        const g = genie({ slow: true }), starts: AgentRecord[] = [];
        const agent = { now: { ...atlas, threadId: 'the-old-chat' } as AgentRecord };
        g.host.start(agent.now, dir);
        const start = (r: AgentRecord, cwd: string, how?: Parameters<SessionHost['start']>[2]) => { starts.push(r); return g.host.start(r, cwd, how); };
        void hostTynnRecovery({
            names: async () => [atlas.id], waiting: () => false, account: () => 'user-7', recheck: async () => undefined, record: () => agent.now, cwdFor: () => dir,
            host: { probe: (id) => g.host.probe(id), subscribe: (l) => g.host.subscribe(l), notice: (id, text) => g.host.notice(id, text), stop: (id, how) => g.host.stop(id, how), ended: (id) => g.host.ended(id), start, deliverOwed: (id) => g.host.deliverOwed(id), againTry: (id) => g.host.againTry(id) },
        }).recover();
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        const ops = {
            registry: {
                find: () => agent.now,
                clearThread: async () => (agent.now = { ...agent.now, threadId: null }),
                setProvider: async () => ({ ok: true, record: (agent.now = { ...agent.now, provider: 'codex', threadId: null }) }),
            },
            host: { ...sessionHostPort(() => g.host as never), start },
            startRefusal: () => null, cwdFor: () => dir, providerInstalled: () => true, signedIn: () => true, history: async () => [],
        };
        return { host: g.host, agent, starts, ops, over: async () => { g.letItEnd(); await g.host.ended(atlas.id); await wait(100); } };
    };

    it('CONTROL: left alone, it starts the agent on its conversation', async () => {
        const g = await began();
        await g.over();
        expect(g.starts.map((r) => r.threadId)).toEqual(['the-old-chat']);
        expect(g.host.startedIds()).toContain(atlas.id);
    });

    it('Start fresh: one start, on a new conversation', async () => {
        const g = await began();
        const fresh = restartAgent(g.ops as unknown as AgentRestartPorts, atlas.id, 'fresh', 'fresh');
        await g.over();
        expect(await fresh).toMatchObject({ ok: true, kind: 'fresh', discarded: 'the-old-chat' });
        expect(g.starts.map((r) => r.threadId)).toEqual([null]);
        expect(g.host.startedIds()).toContain(atlas.id);
    });

    it('Switch provider: nothing is started on the provider it leaves', async () => {
        const g = await began();
        const switched = switchDriver(g.ops as unknown as AgentOpsPorts, atlas.id, 'codex');
        // Past its own look at the provider, so its stop is in.
        await wait(20);
        await g.over();
        expect(await switched).toMatchObject({ ok: true });
        expect(g.starts).toEqual([]);
        expect(g.agent.now.provider).toBe('codex');
    });

    it('Restart: one start, by the person’s own', async () => {
        const g = await began();
        const again = restartAgent(g.ops as unknown as AgentRestartPorts, atlas.id, 'graceful', 'restart');
        await g.over();
        expect(await again).toMatchObject({ ok: true });
        expect(g.starts.map((r) => r.threadId)).toEqual(['the-old-chat']);
    });

    it('Stop, and Remove, which stops it first: it stays stopped', async () => {
        const g = await began();
        g.host.stop(atlas.id);
        await g.over();
        expect(g.starts).toEqual([]);
        expect(g.host.startedIds()).not.toContain(atlas.id);
    });
});

/** ONE QUESTION FOR EVERY TRY (Tynn #1542, #1685): `wanted`. The one that yields gives way to a later try and to a start; the later one does not to it. */
describe('a try that yields', () => {
    const tries = async () => {
        const g = genie({ slow: true });
        g.begins();
        g.host.stop(atlas.id, { again: true });
        return { g, first: g.host.againTry(atlas.id), asks: { yields: true } as const };
    };

    it('CONTROL: alone, it is wanted', async () => {
        const { first, asks } = await tries();
        expect([first.wanted(), first.wanted(asks)]).toEqual([true, true]);
    });

    it('a later try was taken: it gives way, also when that one is over; the later one is wanted', async () => {
        const { g, first, asks } = await tries();
        g.host.stop(atlas.id, { again: true });
        const later = g.host.againTry(atlas.id);
        expect([first.wanted(asks), later.wanted(asks), later.wanted(), first.wanted()]).toEqual([false, true, true, true]);
        later.over();
        expect(first.wanted(asks)).toBe(false);
    });

    it('an earlier try was over before: it is wanted', async () => {
        const { g, first, asks } = await tries();
        const later = g.host.againTry(atlas.id);
        first.over();
        expect(later.wanted(asks)).toBe(true);
    });

    it('the agent was started: it gives way', async () => {
        const { g, first, asks } = await tries();
        g.letItEnd();
        await g.host.ended(atlas.id);
        expect(first.wanted(asks)).toBe(true);
        g.host.start(atlas, dir, { why: 'start' });
        expect(first.wanted(asks)).toBe(false);
    });

    it('a Stop: neither is wanted; Start pressed while the old run ends: the later one is again', async () => {
        const { g, first, asks } = await tries();
        const later = g.host.againTry(atlas.id);
        g.host.stop(atlas.id);
        expect([first.wanted(), first.wanted(asks), later.wanted(), later.wanted(asks)]).toEqual([false, false, false, false]);
        g.host.start(atlas, dir, { why: 'start' });
        expect([first.wanted(asks), later.wanted(asks)]).toEqual([false, true]);
    });

    it('nothing was stopped: there is nothing for it to start', async () => {
        const g = genie();
        expect(g.host.againTry(atlas.id).wanted({ yields: true })).toBe(false);
    });
});

const alive = (unattended: boolean) => SafeMode.open(join(dir, 'runtime'), { unattended, pid: 7 });
/** The sign of life of a Genie, as genie-host writes it. */
const lives = (g: Genie, unattended = true) => {
    const mode = alive(unattended);
    ends.push(startBeat({ ...lifeOf(g.host, unattended), onChange: (l) => g.host.subscribe(() => l()), beat: (ids, midTurn) => { mode.beat(ids, midTurn); }, every: () => () => {} }));
};
/** Killed now: the next Genie on what is on the disk, as genie-host starts it. */
const next = async (unattended = true) => {
    const at = join(tmpdir(), `genie-1745-${mintAgentId()}`);
    copies.push(at);
    // In one go, as a kill leaves it; without the locks and the half-written files that come and go with its last writes.
    cpSync(dir, at, { recursive: true, filter: (from) => !/\.lock|\.tmp$/.test(from) });
    const was = dir;
    dir = at;
    try {
        const mode = alive(unattended), n = genie(), waits: (() => Promise<void>)[] = [];
        await comeBackAfterSuddenEnd(n.store, mode.comingBack());
        await restoreAfterRelaunch({
            safeMode: () => mode.active(), pending: () => n.store.beginRestore(), started: async (id) => { await n.store.restoreStarted(id); }, schedule: (fn) => { waits.push(fn); },
            start: async (id, resume) => {
                expect(n.host.start(n.find(id)!, at, { why: 'boot-restore' })).toEqual({ ok: true });
                await n.host.deliverKept(id as AgentId, resume ? { text: RESUME_AFTER_SUDDEN_END, by: 'genie' } : undefined);
            },
        });
        for (const one of waits) await one();
        return n;
    } finally { dir = was; }
};
const got = (n: Genie) => n.of(atlas.id).flatMap((r) => r.prompts);
const aboutTheCut = (n: Genie) => got(n).flatMap((p) => p.match(/turn was c[a-z]+/g) ?? []);
/** It runs again, once, and is told `cut` times that its turn was cut: also once a Restart gave it whatever still waited in its chat. */
const backAndTold = async (n: Genie, cut: number) => {
    expect(n.of(atlas.id)).toHaveLength(1);
    expect(n.host.probe(atlas.id)?.running).toBe(true);
    await expect.poll(() => { n.last().events.onTurnEnd?.(END); return aboutTheCut(n).length; }, { timeout: 5_000 }).toBe(cut);
    await n.host.deliverOwed(atlas.id);
    n.last().events.onTurnEnd?.(END);
    await wait(500);
    expect({ cut: aboutTheCut(n).length, all: got(n) }).toMatchObject({ cut });
};

/**
 * A CLOUD WORKSTATION CUT OFF WHILE AN AGENT IS BETWEEN TWO RUNS (Tynn #1745 with #1618): killed, so nothing is written down any more. The
 * next Genie has what was on the disk at that moment, and the last sign of life.
 */
describe.each(Object.entries({ ...WAYS, 'a busy provider, its process gone': LOADED }))('a sudden end between its two runs: %s', { timeout: 60_000 }, (_name, way) => {
    /** Its old run is ended and the new one not up. `waits`: its new start waits for something short, and the old run is over. */
    const between = async (o: { waits?: boolean; unattended?: boolean; /** The new run is there, and still coming up. */ up?: Promise<void> } = {}) => {
        const held = { now: null as string | null }, g = genie({ slow: true, held, ...(o.up ? { up: o.up } : {}) });
        lives(g, o.unattended !== false);
        g.begins();
        void Promise.resolve(way.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        if (o.waits) { held.now = 'The CLI is being replaced.'; g.letItEnd(); await g.host.ended(atlas.id); await wait(1_200); expect(g.of(atlas.id)).toHaveLength(1); }
        if (o.up) { g.letItEnd(); await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2); await wait(1_200); expect(g.host.probe(atlas.id)?.starting).toBe(true); }
        return g;
    };
    it.each([['as its old run ends', false], ['while its new start waits', true]] as const)('%s: it comes back once, and is told once that its turn was cut', async (_when, waits) => {
        await between({ waits });
        const n = await next();
        expect(n.of(atlas.id)).toHaveLength(1);
        expect(n.host.probe(atlas.id)?.running).toBe(true);
        // By the words for a sudden end, or by those a move had written down for it already.
        await expect.poll(() => { n.last().events.onTurnEnd?.(END); return aboutTheCut(n).length; }, { timeout: 5_000 }).toBe(way.cut ? 1 : 0);
        // Whatever waited in its chat is given to it by a Restart: not the cut a second time.
        await n.host.deliverOwed(atlas.id);
        n.last().events.onTurnEnd?.(END);
        await wait(500);
        expect({ cut: aboutTheCut(n).length, all: got(n) }).toMatchObject({ cut: way.cut ? 1 : 0 });
    });

    it('while its new run is still coming up: it comes back once, and is told once that its turn was cut', async () => {
        await between({ up: new Promise(() => undefined) });
        await backAndTold(await next(), way.cut ? 1 : 0);
    });

    it('stopped by the person there: it stays stopped, and the one that ran comes back', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        const n = await next();
        expect(n.of(atlas.id)).toHaveLength(0);
        expect(n.of(busy.id)).toHaveLength(1);
    });

    it('Genie itself stops while its new start waits: it comes back once, and is told once', async () => {
        const g = await between({ waits: true });
        await g.quits();
        const n = await next();
        expect(n.of(atlas.id)).toHaveLength(1);
        await expect.poll(() => { n.last().events.onTurnEnd?.(END); return aboutTheCut(n).length; }, { timeout: 5_000 }).toBe(way.cut ? 1 : 0);
        await n.host.deliverOwed(atlas.id);
        n.last().events.onTurnEnd?.(END);
        await wait(500);
        expect(aboutTheCut(n)).toHaveLength(way.cut ? 1 : 0);
    });

    it('a Stop and then Start: it comes back', async () => {
        const g = await between();
        g.host.stop(atlas.id);
        g.host.start(atlas, dir, { why: 'start' });
        expect((await next()).of(atlas.id)).toHaveLength(1);
    });

    it('on a person’s own computer nothing starts by itself, and the banner names those that ran', async () => {
        await between({ unattended: false });
        const n = await next(false);
        expect([n.of(atlas.id).length, n.of(busy.id).length]).toEqual([0, 0]);
        expect(await n.store.readRunningAtQuit()).toEqual([]);
    });
});

// Moved to another account while a start has to wait for something short: what the move cut is kept for that start (Tynn #1745).
describe('a move whose new start waits', { timeout: 30_000 }, () => {
    const waiting = async () => {
        const held = { now: null as string | null }, g = genie({ slow: true, held });
        lives(g);
        g.begins();
        WAYS['a move to another account']!.go(g);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        held.now = 'The CLI is being replaced.';
        g.letItEnd();
        await g.host.ended(atlas.id);
        await wait(1_200);
        expect(g.of(atlas.id)).toHaveLength(1);
        return { g, held };
    };
    const cut = (g: Genie) => g.of(atlas.id).slice(1).flatMap((r) => r.prompts).filter((p) => /turn was c/.test(p));

    it('once it may start, it goes on by itself and is told once what the move cut', async () => {
        const { g, held } = await waiting();
        held.now = null;
        g.host.launchUnblocked();
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return cut(g).length; }, { timeout: 5_000 }).toBe(1);
        await g.host.deliverOwed(atlas.id);
        await wait(500);
        expect([g.of(atlas.id).length, cut(g).length]).toEqual([2, 1]);
    });

    it('what the move cut could not be written down, and then a sudden end: it is told once all the same', async () => {
        const real = ThreadStore.prototype.appendLog;
        let refused = 0;
        const full = vi.spyOn(ThreadStore.prototype, 'appendLog').mockImplementation(async function (this: ThreadStore, key, entries) {
            if (JSON.stringify(entries).includes('Your turn was cut')) { refused += 1; throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }); }
            return real.call(this, key, entries);
        });
        try {
            await waiting();
            await expect.poll(() => refused, { timeout: 5_000 }).toBe(4);
            await wait(200);
        } finally { full.mockRestore(); }
        await backAndTold(await next(), 1);
    });

    it('stopped by the person while it waits: it stays stopped, and its next start is told once', async () => {
        const { g, held } = await waiting();
        g.host.stop(atlas.id);
        held.now = null;
        g.host.launchUnblocked();
        await wait(500);
        expect(g.of(atlas.id)).toHaveLength(1);
        g.host.start(atlas, dir);
        await g.host.deliverOwed(atlas.id);
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return cut(g).length; }, { timeout: 5_000 }).toBe(1);
        await wait(500);
        expect(cut(g)).toHaveLength(1);
    });
});

describe('told by the new run, or not to be told (Tynn #1745)', { timeout: 30_000 }, () => {
    it('a move that cut its turn, up and told: a sudden end after that does not tell it again', async () => {
        let up!: () => void;
        const g = genie({ slow: true, up: new Promise((resolve) => { up = resolve; }) });
        lives(g);
        g.begins();
        WAYS['a move to another account']!.go(g);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        g.letItEnd();
        await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2);
        up();
        await expect.poll(() => times('Your turn was cut', g.all()), { timeout: 5_000 }).toBe(1);
        g.last().events.onTurnEnd?.(END);
        await wait(300);
        await backAndTold(await next(), 0);
    });

    it.each(['a move to another account', 'the person’s Restart', 'a restart for its workspace’s trust', 'a new version of its CLI'])('the person was stopping that turn when %s ended the run: it comes back, and is not told to go on', async (name) => {
        const g = genie({ slow: true });
        lives(g);
        g.begins();
        g.host.cancel(atlas.id, 'you', 'stop');
        void Promise.resolve(WAYS[name]!.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        await backAndTold(await next(), 0);
    });

    it.each(['the person’s Restart', 'a restart for its workspace’s trust'])('the person was stopping that turn when %s ended the run, and it is up: it is not told to go on', async (name) => {
        const g = genie();
        g.begins();
        g.host.cancel(atlas.id, 'you', 'stop');
        void Promise.resolve(WAYS[name]!.go(g)).catch((error: unknown) => { g.said.push(String(error)); });
        await expect.poll(() => g.of(atlas.id).length, { timeout: 5_000 }).toBe(2);
        await wait(700);
        g.last().events.onTurnEnd?.(END);
        await wait(300);
        expect(g.all()).not.toMatch(/turn was c/);
    });

    it.each(['a sudden end', 'a quit'])('the person was stopping that turn at %s: it comes back, and is not told to go on', async (how) => {
        const g = genie();
        lives(g);
        g.begins();
        g.host.cancel(atlas.id, 'you', 'stop');
        if (how === 'a quit') {
            await g.quits();
            expect([(await g.store.readRunningAtQuit()).includes(atlas.id), await g.store.readInterruptedAtQuit()]).toEqual([true, [busy.id]]);
        } else await backAndTold(await next(), 0);
    });
});

// Ended because it was ready, the update called off, and its CLI is being replaced just then (Tynn #1745).
describe('called off, and its new start waits', { timeout: 30_000 }, () => {
    /** `beats: false`: with no sign of life on the disk, so that only what an orderly stop writes brings anybody back. */
    const waiting = async (beats = true) => {
        const held = { now: null as string | null }, g = genie({ held });
        if (beats) lives(g);
        g.begins();
        void g.drain.begin('upgrade', () => undefined);
        expect(g.drain.acknowledge(atlas.id)).toBe(true);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        await g.host.ended(atlas.id);
        held.now = 'The CLI is being replaced.';
        g.drain.release();
        await expect.poll(() => g.host.startHeld(atlas.id), { timeout: 5_000 }).toBe(true);
        await wait(500);
        expect(g.of(atlas.id)).toHaveLength(1);
        return { g, held };
    };
    it('a sudden end then: it comes back once, and is told once that its turn was cut', async () => {
        await waiting();
        await backAndTold(await next(), 1);
    });
    it('the host has what it is to be told before it is off the lists of who comes back', async () => {
        const g = genie();
        lives(g);
        g.begins();
        void g.drain.begin('upgrade', () => undefined);
        g.drain.acknowledge(atlas.id);
        await expect.poll(() => g.host.startedIds().includes(atlas.id), { timeout: 5_000 }).toBe(false);
        await g.host.ended(atlas.id);
        let off!: () => void;
        const drop = vi.spyOn(g.store, 'dropFromAtQuit').mockImplementation(() => new Promise((resolve) => { off = resolve; }));
        g.drain.release();
        await expect.poll(() => times('GO ON', g.all()), { timeout: 5_000 }).toBe(1);
        off();
        drop.mockRestore();
    });
    it('that it is to be told is said at once, so the sign of life has it', async () => {
        const { g } = await waiting();
        let said = 0;
        ends.push(g.host.subscribe(() => { said += 1; }));
        void g.host.deliverKept(atlas.id, { text: 'GO ON', by: 'genie', turn: true });
        expect(said).toBe(1);
    });
    it('stopped by the person there: it stays stopped', async () => {
        const { g } = await waiting();
        g.host.stop(atlas.id);
        await wait(300);
        expect((await next()).of(atlas.id)).toHaveLength(0);
    });
    it.each(['Genie itself stops', 'another update goes on'] as const)('%s then: it comes back once, and is told once that its turn was cut', async (how) => {
        const { g } = await waiting(false);
        if (how === 'another update goes on') {
            void g.drain.begin('upgrade', () => undefined);
            await g.ends();
        } else await g.quits();
        await backAndTold(await next(), 1);
    });
    it('another update that is called off too: once it may start, it is told once to go on', async () => {
        const { g, held } = await waiting();
        void g.drain.begin('upgrade', () => undefined);
        await wait(300);
        held.now = null;
        g.drain.release();
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('GO ON', g.all()); }, { timeout: 5_000 }).toBe(1);
        await wait(500);
        g.last().events.onTurnEnd?.(END);
        expect([g.of(atlas.id).length, times('GO ON', g.all())]).toEqual([2, 1]);
    });
    it.each(['Genie itself stops', 'another update goes on'] as const)('stopped by the person there, and %s: it stays stopped', async (how) => {
        const { g } = await waiting(false);
        g.host.stop(atlas.id);
        await wait(300);
        if (how === 'another update goes on') {
            void g.drain.begin('upgrade', () => undefined);
            await g.ends();
        } else await g.quits();
        expect((await next()).of(atlas.id)).toHaveLength(0);
    });
    it('once it may start, it is told once to go on', async () => {
        const { g, held } = await waiting();
        held.now = null;
        g.host.launchUnblocked();
        await expect.poll(() => { g.last().events.onTurnEnd?.(END); return times('GO ON', g.all()); }, { timeout: 5_000 }).toBe(1);
        await wait(500);
        expect([g.of(atlas.id).length, times('GO ON', g.all())]).toEqual([2, 1]);
    });
});
