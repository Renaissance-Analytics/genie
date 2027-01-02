// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { restartAgent } from '../src/main/agent-ops-host.js';
import { agentStart, orAboutToStart, placesTaken } from '../src/main/agent-start.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { startForWork } from '../src/main/start-on-demand.js';
import { startWait } from '../src/main/start-wait.js';
import { TakeOverService } from '../src/main/take-over-service.js';
import { recordShutdown } from '../src/main/shutdown-record.js';
import { hostDrainAgents } from '../src/main/updates-host.js';
import { startRefusal } from '../src/main/workspace-ops-host.js';
import { EMPTY_SNAPSHOT, type AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { Shell } from '../src/renderer/Shell.js';

/*
 * A START TAKES A MOMENT NOW, WHILE TYNN IS ASKED (Tynn #1277), and whatever is pressed or sent in that moment does what it did when a
 * start was immediate. The session host, the start and the one Restart are the real ones; the provider and the question are stand-ins.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const account = (n: string): AccountRecord => ({ id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: false, home: '/home/.claude', legacy: false, identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription' });
const FIRST = account('1'), SECOND = account('2');
interface Driver { agent: string; prompts: unknown[]; events: DriverEvents; account: AccountRecord | undefined; resume: string | null; model: string | undefined }
type Asked = { ok: true } | { ok: false; reason?: string };

let dir = '';
const hosts: SessionHost[] = [];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'start-once-')); });
afterEach(async () => {
    for (const h of hosts.splice(0)) { void h.stopAll(); await h.drained(0); await h.settled(); }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0)); };

function computer(names: readonly string[] = ['atlas'], cap = 8) {
    const drivers: Driver[] = [], state = { account: FIRST as AccountRecord | null, asleep: false, stopping: false, fails: false };
    let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
    const processTree: ProcessTree = {
        snapshot: () => [...processes],
        killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
    };
    const driverFor: DriverFor = (agent, _cwd, resume, extras) => ({ events }) => {
        const pid = process.pid + 3_000_000 + drivers.length + 1, d: Driver = { agent: agent.name, prompts: [], events, account: extras?.account, resume: resume ?? null, model: agent.model };
        let running = false;
        drivers.push(d);
        const driver: SessionDriver = {
            start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); }, prompt: (text) => { d.prompts.push(text); }, cancel: () => Promise.resolve(),
            kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); }, get running() { return running; }, get cliSessionId() { return null; },
        };
        return driver;
    };
    const host = new SessionHost({ userData: dir, driverFor, processTree, stopGraceMs: 0, activeAccount: () => state.account, threadInAccount: () => 'present' });
    hosts.push(host);
    const roster = names.map((name): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name }), threadId: THREAD }));
    /** The questions to Tynn that are open, the oldest first. */
    const open: Array<() => void> = [];
    let ask: () => Promise<unknown> = () => new Promise<void>((done) => { open.push(done); });
    const find = (id: string) => roster.find((a) => a.id === id) ?? null, running = (id: AgentId) => host.probe(id)?.running === true;
    const starts = agentStart({
        start: (record, cwd, how) => { if (state.fails) throw new Error('it broke'); return host.start(record, cwd, how); },
        running, find, beforeStart: async () => { await ask(); }, stopping: () => state.stopping, refusal: () => (state.asleep ? 'ws is hibernating' : null),
    });
    (host as { setWaitingStarts?(s: unknown): void }).setWaitingStarts?.(starts);
    const registry = { find, clearThread: async (id: string) => { const i = roster.findIndex((a) => a.id === id); roster[i] = { ...roster[i]!, threadId: null }; return roster[i]!; } };
    const refusal = (record: AgentRecord) => startRefusal({ registry: { workspace: () => ({ id: 'ws', asleep: state.asleep }), nameOf: () => 'ws' } }, record, { running: placesTaken(roster, record, running, starts.starting), cap });
    const sessions = { start: starts.start, stop: (id: AgentId) => host.stop(id), ended: (id: AgentId) => host.ended(id), probe: (id: AgentId) => host.probe(id), deliverOwed: (id: AgentId) => host.deliverOwed(id) };
    const c = {
        host, starts, roster, drivers, state, open,
        /** Tynn answers, or the wait is over: whichever comes, the newest question first, so nobody's order comes from here. */
        async go() { await flush(); for (const done of open.splice(0).reverse()) { done(); await flush(); } await flush(); },
        askWith: (how: () => Promise<unknown>) => { ask = how; },
        /** What a message does (host-api.ts `prompt`). */
        async send(text: string, i = 0): Promise<Asked> {
            const record = roster[i]!, started = await startForWork({ probe: (id) => host.probe(id), start: starts.start, cwdFor: () => dir, startRefusal: refusal }, record);
            return started.ok ? { ok: host.prompt(record.id, text, 'you') } as Asked : started;
        },
        /** What Start, Restart and "New conversation" do. */
        press: (kind: 'graceful' | 'fresh' = 'graceful', i = 0) => restartAgent({ registry, host: sessions, startRefusal: refusal, cwdFor: () => dir } as never, roster[i]!.id, kind, kind === 'fresh' ? 'fresh' : 'restart'),
        change: (over: Partial<AgentRecord>, i = 0) => { roster[i] = { ...roster[i]!, ...over }; },
        /** Every message the provider was given, turn after turn. */
        async said(n = 0): Promise<unknown[]> {
            const d = drivers[n]!;
            for (let i = 0; i < 6; i++) { const before = d.prompts.length; d.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); await flush(); if (d.prompts.length === before) break; }
            return d.prompts;
        },
    };
    return c;
}
const text = (prompt: unknown): string => (typeof prompt === 'string' ? prompt : JSON.stringify(prompt));

describe('messages sent in those seconds', () => {
    it.each(['answers', 'does not answer'] as const)('all of them arrive, once each, in the order they were sent: Tynn %s', async (how) => {
        const c = computer();
        if (how === 'does not answer') { const wait = startWait({ ms: 150 }); c.askWith(() => wait.within(new Promise(() => {}))); }
        const sent = [c.send('one'), c.send('two'), c.send('three')];
        if (how === 'answers') await c.go();
        expect(await Promise.all(sent)).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
        await vi.waitFor(() => expect(c.drivers).toHaveLength(1));
        const said = (await c.said()).map(text).join('\n');
        expect(['one', 'two', 'three'].map((w) => said.split(w).length - 1)).toEqual([1, 1, 1]);
        expect(said.indexOf('one')).toBeLessThan(said.indexOf('two'));
        expect(said.indexOf('two')).toBeLessThan(said.indexOf('three'));
        expect(c.drivers).toHaveLength(1);
    });
    it('a second press of Start: one session, on its own conversation', async () => {
        const c = computer(), pressed = [c.press(), c.press()];
        await c.go();
        expect(await Promise.all(pressed)).toEqual([{ ok: true, kind: 'graceful' }, { ok: true, kind: 'graceful' }]);
        expect(c.drivers.map((d) => d.resume)).toEqual([THREAD]);
    });
});

describe('a new conversation asked for in those seconds', () => {
    it('is one, and a message that waited goes into it, once', async () => {
        const c = computer(), sent = c.send('hello');
        await flush();
        const fresh = c.press('fresh');
        await c.go();
        expect(await sent).toEqual({ ok: true });
        expect(await fresh).toMatchObject({ ok: true, kind: 'fresh', discarded: THREAD });
        expect(c.drivers.map((d) => d.resume), 'one session, and not on the old conversation').toEqual([null]);
        expect((await c.said()).map(text).join().split('hello')).toHaveLength(2);
    });
    it.each(['nothing waited before it', 'a message waited before it'])('stays one when Start is pressed after it: %s', async (before) => {
        const c = computer(), sent = before.startsWith('a message') ? c.send('hello') : null;
        await flush();
        const pressed = [c.press('fresh'), c.press()];
        await c.go(); await Promise.all([sent, ...pressed]);
        expect(c.drivers.map((d) => d.resume)).toEqual([null]);
    });
});

describe('a stop in those seconds', () => {
    it('no session starts afterwards, its page stops saying so at once, and the message is said not to have gone', async () => {
        const c = computer(), id = c.roster[0]!.id, sent = c.send('hello');
        await flush();
        expect(c.starts.starting(id)).toBe(true);
        expect(c.host.stop(id)).toBe(true);
        expect(c.starts.starting(id)).toBe(false);
        await c.go();
        expect(await sent).toEqual({ ok: false, reason: 'atlas was stopped before it started.' });
        expect(c.drivers).toEqual([]);
    });
    it('and a Start after it: one start, on the newest settings, with the message that waited', async () => {
        const c = computer(), sent = c.send('hello');
        await flush();
        c.host.stop(c.roster[0]!.id);
        c.change({ model: 'opus' });
        const pressed = c.press();
        await c.go();
        expect([await sent, await pressed]).toEqual([{ ok: true }, { ok: true, kind: 'graceful' }]);
        expect(c.drivers.map((d) => [d.model, d.resume])).toEqual([['opus', THREAD]]);
        expect((await c.said()).map(text).join().split('hello')).toHaveLength(2);
    });
    it('“stop all” ends it too', async () => {
        const c = computer(), sent = c.send('hello');
        await flush(); await c.host.stopAll(); await c.go();
        expect(await sent).toMatchObject({ ok: false });
        expect(c.drivers).toEqual([]);
    });
});

describe('what else ends it', () => {
    it('its workspace put to sleep: not started, and the reason said', async () => {
        const c = computer(), sent = c.send('hello');
        await flush(); c.state.asleep = true; await c.go();
        expect(await sent).toEqual({ ok: false, reason: 'ws is hibernating' });
        expect(c.drivers).toEqual([]);
    });
    it('unmounted: not started', async () => {
        const c = computer(), id = c.roster[0]!.id, sent = c.send('hello');
        await flush(); c.host.stop(id); c.roster.splice(0); await c.go();
        expect(await sent).toEqual({ ok: false, reason: 'atlas is no longer open on this computer.' });
        expect(c.drivers).toEqual([]);
    });
    it('taken over: ended at the click, before the terminal is ready', async () => {
        const c = computer(), record = c.roster[0]!, sent = c.send('hello');
        await flush();
        const takeOver = new TakeOverService({
            host: { onChange: () => () => {}, probe: () => null, start: () => ({ ok: true, terminalId: 't1', started: true }), live: () => ({}), callers: () => ({}) } as never,
            find: () => record, workspacePath: () => dir, launchFor: () => new Promise(() => {}), untrustedNow: () => false, onChange: () => {},
            opening: (r: AgentRecord) => { c.starts.stop(r.id, (name) => `${name} was taken over before it started.`); },
        } as never);
        void takeOver.start(record.id);
        await flush(); await c.go();
        expect(await sent).toEqual({ ok: false, reason: 'atlas was taken over before it started.' });
        expect(c.drivers).toEqual([]);
    });
    it('Genie shut down: not started, and on the list of who comes back; one that was stopped is not', async () => {
        const c = computer(['atlas', 'bolt', 'comet']), sent = [c.send('hello'), c.send('hello', 1)];
        await flush(); c.host.stop(c.roster[1]!.id);
        let back: readonly AgentId[] = [];
        const who = { agents: () => c.roster, probe: orAboutToStart((id: AgentId) => c.host.probe(id), c.starts.starting) };
        await hostDrainAgents({ ...who, record: () => recordShutdown({ ...who, markRunningAtQuit: async (ids) => { back = ids; }, markInterruptedAtQuit: async () => {} }), stopAll: async () => { await c.host.stopAll(); } }).stopAll();
        c.state.stopping = true;
        await c.go();
        for (const answer of await Promise.all(sent)) expect(answer).toMatchObject({ ok: false });
        expect(c.drivers).toEqual([]);
        expect(back).toEqual([c.roster[0]!.id]);
    });
});

describe('the account is switched in those seconds', () => {
    const switchTo = (c: ReturnType<typeof computer>, to: AccountRecord | null) => { c.state.account = to; c.host.accountChanged('claude'); if (to) c.host.accountSwitched('claude', { account: to, headroom: null }); };
    it.each(['while Tynn is asked', 'after its answer, just before the session starts'] as const)('%s: one session, on the new account, with its message once', async (when) => {
        const c = computer();
        if (when !== 'while Tynn is asked') c.askWith(async () => { await flush(); switchTo(c, SECOND); });
        const sent = c.send('hello');
        await flush();
        if (when === 'while Tynn is asked') switchTo(c, SECOND);
        await c.go();
        expect(await sent).toEqual({ ok: true });
        expect((await c.said()).map(text).join().split('hello')).toHaveLength(2);
        await flush();
        expect(c.drivers.map((d) => d.account?.id), 'never the old one, and no second start from the move').toEqual([SECOND.id]);
    });
    it('no account can run it: the session host’s own words, and the message is said not to have gone', async () => {
        const c = computer(), sent = c.send('hello');
        await flush(); switchTo(c, null); await c.go();
        expect(await sent).toEqual({ ok: false, reason: 'This provider has no active account; choose its account before starting.' });
        expect(c.drivers).toEqual([]);
    });
});

it('a start that breaks or is refused leaves nothing behind: the next press works', async () => {
    const c = computer(), id = c.roster[0]!.id;
    c.state.fails = true;
    const broken = c.starts.start(c.roster[0]!, dir).catch((error: Error) => error.message);
    await c.go();
    expect(await broken).toBe('it broke');
    expect(c.starts.starting(id)).toBe(false);
    c.state.fails = false; c.state.account = null;
    const refused = c.press(); await c.go();
    expect(await refused).toMatchObject({ ok: false });
    expect(c.starts.starting(id)).toBe(false);
    c.state.account = FIRST;
    const pressed = c.press(); await c.go();
    expect(await pressed).toMatchObject({ ok: true });
    expect(c.drivers).toHaveLength(1);
});

it('the limit of running agents: one that waits for its start holds a place, and gives it back when it ends without a session', async () => {
    const c = computer(['atlas', 'bolt'], 1), first = c.send('hello');
    await flush();
    expect(await c.send('hello', 1)).toMatchObject({ ok: false, reason: expect.stringContaining('at its cap of 1') as unknown });
    const again = c.press();
    await flush();
    expect(c.starts.starting(c.roster[0]!.id), 'its own second press is not refused for itself').toBe(true);
    c.host.stop(c.roster[0]!.id);
    const second = c.send('hello', 1);
    await c.go();
    const stopped = { ok: false, reason: 'atlas was stopped before it started.' };
    expect([await first, await again]).toMatchObject([stopped, stopped]);
    expect(await second).toEqual({ ok: true });
    expect(c.drivers.map((d) => d.agent)).toEqual(['bolt']);
});

describe('one door', () => {
    const files = (at: string): string[] => readdirSync(at).flatMap((name) => { const path = `${at}/${name}`; return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : []; });
    it('nothing calls the session host’s start past it', () => {
        const calls: Record<string, number> = {};
        for (const file of files('src/main')) {
            const n = (readFileSync(file, 'utf8').match(/\b(?:host|sessions|engine|engineRef|sessionHost|sessionsForInbox)(?:\(\))?[!?]*\.start\(/g) ?? []).length;
            if (n > 0) calls[file] = n;
        }
        // A new caller belongs behind `startAgent` (genie-host.ts). These are the door itself, and ports that are given it there.
        expect(calls).toEqual({
            'src/main/genie-host.ts': 1,
            'src/main/agent-ops-host.ts': 2, 'src/main/agent-ops-host-port.ts': 1, 'src/main/host-alone-api.ts': 1, 'src/main/host-mail-wake.ts': 1, 'src/main/host-tynn-recovery.ts': 1, 'src/main/session-engine-server.ts': 1,
            // Its own terminals, not sessions.
            'src/main/take-over-service.ts': 2,
            // A window asks genie-host, which has the door.
            'src/main/main.ts': 1,
            // Doctor mode runs with no Tynn and no other Genie.
            'src/main/doctor.ts': 2, 'src/main/doctor-run.ts': 1,
        });
    });
    it('and genie-host gives it to each of them', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/new SessionEngineServer\(\{\s*startSession: \(record, cwd, how\) => startAgent\(/);
        expect(host).toMatch(/startSession: startAgent,\s*stopForPerson: \(id\) => comesBack\.stopForPerson\(id\),\s*tynnSync:/);
        expect(host).toMatch(/wireHostMailWake\(\{[^}]*startSession: startAgent, starting: aboutToStart/);
        expect(host).toMatch(/const sessions = \{[^}]*start: startAgent \};\s*const nudgeWake = hostAgentWake\(\{ host: sessions, starting: aboutToStart/);
        expect(host).toMatch(/hostTynnRecovery\(\{[^]*?start: startAgent,/);
        expect(host).toMatch(/host\.setWaitingStarts\(sessionStarts\);/);
        expect(host).toMatch(/opening: \(record\) => \{ waitingStarts\?\.stop\(record\.id, takenOverFirst\); \}/);
        // The one way who runs is asked when Genie stops or updates: an agent about to start counts (Tynn #1602).
        expect(host).toContain('const probeAtStop = orAboutToStart((id) => host.probeAtStop(id), aboutToStart);');
        expect(host.match(/probe: probeAtStop,/g)).toHaveLength(2);
        expect(host.split('running: placesTakenFor(r)').length - 1).toBe(2);
    });
});

describe('the Start button', () => {
    const row = (now: boolean): AgentRow => ({
        id: 'atlas', name: 'atlas', provider: 'claude', workspaceId: 'docs', fidelity: 'declared', state: 'stopped', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null,
        delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null, coming: { phase: 'starting', words: 'Soon.', ...(now ? { now: true as const } : {}) },
    });
    const detail = { agent: { id: 'atlas', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'docs' }, session: null, rows: [], turns: 3, cost: null, refusal: null } as AgentDetail;
    const page = (now: boolean) => renderToStaticMarkup(
        <Shell route="genie://agent/atlas?tab=stream" snapshot={{ ...EMPTY_SNAPSHOT, agents: [row(now)], workspaces: [{ id: 'docs', path: '/w', agentsKnown: true }] }} servable={['dashboard', 'agent']}
            agentDetail={detail} agentResolved selectedRowId={null} chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onStartAgent={() => {}}
            onOpenPalette={() => {}} onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={() => {}} />);
    const phone = (now: boolean) => renderToStaticMarkup(<MobileAgent detail={detail} coming={row(now).coming} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} needs={[]} answering={null} onAnswer={() => {}} />);
    it('is not there while the start is under way, and its place is kept; one that only waits its turn has it', () => {
        expect(page(false)).toContain('data-action="start"');
        expect(page(false)).not.toContain('data-turn-place');
        expect(page(true)).not.toContain('data-action="start"');
        expect(page(true)).toContain('data-turn-place');
        expect(phone(false)).toContain('data-action="start-agent"');
        expect(phone(true)).not.toContain('data-action="start-agent"');
    });
});
