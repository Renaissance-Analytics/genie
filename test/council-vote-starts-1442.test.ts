import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COUNCIL_SENDER } from '../src/core/council-mail.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import { ActivityLogStore, ActivityRecorder } from '../src/main/activity-log-host.js';
import { agentStart } from '../src/main/agent-start.js';
import { VoteStarts, type VoteStartPorts } from '../src/main/council-vote-starts.js';
import { wireHostMailWake } from '../src/main/host-mail-wake.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { SessionHost } from '../src/main/session-host.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { startForWork } from '../src/main/start-on-demand.js';
import { Store } from '../src/main/store.js';
import { rmHome } from './helpers/mail.js';

/**
 * A SESSION GENIE STARTED ONLY FOR A VOTE GIVES ITS PLACE BACK (Tynn #1442) when a member of the same workspace waits for it. Anything
 * else that came to it, by whomever, keeps it running, and a message of the person's in that very moment wins.
 */
const LINE = 'Started for a vote in UI kit, voted, and stopped again.';
const COUNCIL = { id: 'co-1', name: 'UI kit' };

/** What the councils say: who must still vote, by proposal, and who did. */
function votes() {
    const rounds = new Map<string, { council: string; must: Set<string>; voted: Set<string>; open: boolean }>();
    const councils = [COUNCIL, { id: 'co-2', name: 'Release rules' }];
    const store = {
        councils: () => councils,
        open: () => [...rounds].filter(([, r]) => r.open).map(([ref, r]) => ({ council: r.council, ref })),
        awaited: (_: string, ref: string) => { const r = rounds.get(ref)!; return r.open ? { members: [...r.must].filter((m) => !r.voted.has(m)).map((member) => ({ member, waits: null })) } : null; },
        standing: (_: string, ref: string) => { const r = rounds.get(ref)!; return { seats: [...r.must].map((member) => ({ member, vote: r.voted.has(member) ? {} : null })) }; },
    };
    return {
        store: () => store as unknown as ReturnType<VoteStartPorts['store']>,
        ask: (ref: string, must: string[], council = COUNCIL.id) => { rounds.set(ref, { council, must: new Set(must), voted: new Set(), open: true }); },
        cast: (ref: string, member: string) => { rounds.get(ref)!.voted.add(member); },
        close: (ref: string) => { rounds.get(ref)!.open = false; },
    };
}

type Told = { event: object };
const councilMail: Told = { event: { kind: 'message', speaker: 'peer', peerName: 'genie', text: 'AgentInbox delivery', mail: [{ id: 'm1', from: COUNCIL_SENDER }] } };
const said = (event: object): Told => ({ event: { kind: 'message', ...event } });

/** Ada and Ben in one workspace, Cas in another; Ada was started for her vote, voted, and has nothing left to do. */
function rig() {
    const councils = votes();
    const session = { run: null as number | null, quiet: true, waiting: false, background: false, openCalls: 0, rows: [councilMail, { event: { kind: 'message', speaker: 'agent', text: 'I voted.' } }] as Told[] };
    const world = { ...councils, session, unread: [{ from: COUNCIL_SENDER }] as { from: string }[], asks: false, stopped: [] as string[], lines: [] as string[][], logs: [] as string[] };
    const here = (id: string): boolean => id === 'ada' && session.run !== null;
    const starts = new VoteStarts({
        host: {
            probe: (id: string) => (here(id) ? { running: true } : null), runOf: (id: string) => (here(id) ? session.run : null), quiet: () => session.quiet, workWaiting: () => session.waiting,
            drainFacts: () => ({ background: session.background, openCalls: session.openCalls }), rowsFor: () => session.rows,
            stop: (id: string) => { world.stopped.push(id); session.run = null; return true; }, ended: async () => ({ verified: true, ended: 1 }),
        } as unknown as VoteStartPorts['host'],
        unread: () => world.unread, asks: () => world.asks, store: councils.store,
        agent: (id) => ({ ada: { workspaceId: 'ws' }, ben: { workspaceId: 'ws' }, cas: { workspaceId: 'other' } })[id] ?? null,
        record: (id, line) => { world.lines.push([id, line]); }, log: (line) => { world.logs.push(line); },
    });
    councils.ask('ui-1', ['ada', 'ben']);
    const start = async (during?: () => void) => starts.starting('ada', async () => { session.run = 7; during?.(); world.unread = []; return { ok: true, started: true }; });
    return { world, starts, start, voted: async () => { await start(); councils.cast('ui-1', 'ada'); } };
}

describe('a session Genie started only for a vote', () => {
    it('is ended when it has voted and another member of its workspace waits for the place, with one line that says so', async () => {
        const r = rig();
        await r.voted();
        expect(r.starts.stays('ada')).toBeNull();
        expect(await r.starts.free('ben')).toBe(true);
        expect(r.world.stopped).toEqual(['ada']);
        expect(r.world.lines).toEqual([['ada', LINE]]);
        expect(await r.starts.free('ben')).toBe(false);
        expect(r.world.stopped).toEqual(['ada']);
    });

    it('names each council it was started for', async () => {
        const r = rig();
        r.world.ask('rel-1', ['ada'], 'co-2');
        await r.voted();
        r.world.cast('rel-1', 'ada');
        await r.starts.free('ben');
        expect(r.world.lines).toEqual([['ada', 'Started for a vote in UI kit and Release rules, voted, and stopped again.']]);
    });

    it('stays while only a member of another workspace waits: that has places of its own', async () => {
        const r = rig();
        await r.voted();
        expect(await r.starts.free('cas')).toBe(false);
        expect(r.world.stopped).toEqual([]);
        expect(await r.starts.free('ben')).toBe(true);
    });

    type Rig = ReturnType<typeof rig>;
    it.each<[string, (r: Rig) => void]>([
        ['has not voted', (r) => { r.world.ask('ui-1', ['ada', 'ben']); }],
        ['did not vote before the round closed', (r) => { r.world.ask('ui-1', ['ada', 'ben']); r.world.close('ui-1'); }],
        ['must still vote on something else', (r) => { r.world.ask('ui-2', ['ada']); }],
        ['is in a turn, or cooling after one', (r) => { r.world.session.quiet = false; }],
        ['has a message waiting for its next turn', (r) => { r.world.session.waiting = true; }],
        ['has a helper or a command in the background', (r) => { r.world.session.background = true; }],
        ['has a call under way', (r) => { r.world.session.openCalls = 1; }],
        ['waits for the person’s answer', (r) => { r.world.asks = true; }],
        ['has mail it has not taken', (r) => { r.world.unread = [{ from: 'agent-x' }]; }],
        ['has another run than the one Genie started', (r) => { r.world.session.run = 8; }],
        ['had its page opened', (r) => { r.starts.heard('agentDetail', ['ada']); }],
        ['had its box typed in', (r) => { r.starts.heard('chatDrafts.save', ['ada', { text: 'one mo' }]); }],
        ['was written to', (r) => { r.starts.heard('prompt', ['ada', 'hello']); }],
        ['was given work by the person', (r) => { r.world.session.rows.push(said({ speaker: 'you', peerName: null, text: 'Fix the header.' })); }],
        ['was given work by a flow', (r) => { r.world.session.rows.push(said({ speaker: 'peer', peerName: 'flow:nightly', text: 'Run the suite.' })); }],
        ['was told something else by Genie', (r) => { r.world.session.rows.push(said({ speaker: 'peer', peerName: 'genie', text: 'Carry on with your plan.' })); }],
        ['got another agent’s mail with it', (r) => { r.world.session.rows.push(said({ speaker: 'peer', peerName: 'genie', text: 'AgentInbox delivery', mail: [{ id: 'm2', from: COUNCIL_SENDER }, { id: 'm3', from: 'agent-x' }] })); }],
    ])('stays when it %s (CONTROL: without that it is ended)', async (_, change) => {
        for (const with_ of [true, false]) {
            const r = rig();
            await r.voted();
            if (with_) change(r);
            expect([with_, await r.starts.free('ben'), r.world.stopped]).toEqual(with_ ? [true, false, []] : [false, true, ['ada']]);
            if (with_) expect(r.world.lines).toEqual([]);
        }
    });

    it('stays when it ran before the request came', async () => {
        const r = rig();
        r.world.session.run = 7;
        await r.starts.starting('ada', async () => ({ ok: true, started: false }));
        r.world.cast('ui-1', 'ada');
        r.world.unread = [];
        expect(r.starts.stays('ada')).toBe('not_for_a_vote');
        expect(await r.starts.free('ben')).toBe(false);
    });

    it('stays when the person started it, or came to it while Genie did', async () => {
        const by = rig();
        by.world.session.run = 7;
        by.world.unread = [];
        by.world.cast('ui-1', 'ada');
        expect(await by.starts.free('ben')).toBe(false);
        const during = rig();
        await during.start(() => { during.starts.heard('openAgent', ['ada']); });
        during.world.cast('ui-1', 'ada');
        expect(await during.starts.free('ben')).toBe(false);
    });

    it('stays when other mail waited for it at its start, or no vote of its own did', async () => {
        const mail = rig();
        mail.world.unread.push({ from: 'agent-x' });
        await mail.voted();
        expect(await mail.starts.free('ben')).toBe(false);
        const told = rig();
        told.world.ask('ui-1', ['ben']);
        await told.start();
        expect(await told.starts.free('ben')).toBe(false);
    });

    it('another agent’s page opened changes nothing for it', async () => {
        const r = rig();
        await r.voted();
        r.starts.heard('agentDetail', ['ben']);
        r.starts.heard('snapshot', []);
        expect(await r.starts.free('ben')).toBe(true);
    });
});

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { vi.useRealTimers(); for (const c of cleanups.splice(0).reverse()) await c(); });

/** The real sessions, inbox, mail wake and activity log; two agents, one place. `hold`: the ended process takes its time to go. */
async function real() {
    const dir = await mkdtemp(join(tmpdir(), 'vote-starts-')), ws = await mkdtemp(join(tmpdir(), 'vote-starts-ws-'));
    const files = new Store(dir), ada = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'ada' }), ben = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'ben' });
    await files.writeWorkspaces([{ id: 'ws', path: ws }]);
    await files.writeAgents([ada, ben]);
    const registry = new HostRegistry(files);
    await registry.refresh();
    const inbox = await InboxStore.open(dir), settings = await SettingsStore.open(dir);
    await settings.setFor('ws', 'agent_cap', '1');
    let gate: Promise<void> = Promise.resolve(), letGo = (): void => {};
    const tree: ProcessTree = { snapshot: () => [], killTree: (t) => ({ killed: t.length, refused: false }), read: async () => [], reap: async (t) => ({ killed: t.length, refused: false }) };
    const drivers: { id: string; prompts: string[]; events: DriverEvents }[] = [], sounds: string[] = [];
    const host = new SessionHost({ userData: dir, processTree: tree, onAction: (_, kind) => { sounds.push(kind); }, driverFor: (record) => (options) => {
        const mine = { id: record.id as string, prompts: [] as string[], events: options.events };
        drivers.push(mine);
        return { start: () => {}, prompt: (content) => { mine.prompts.push(typeof content === 'string' ? content : JSON.stringify(content)); }, kill: () => {}, stop: async () => { await gate; }, cliSessionId: null };
    } });
    const councils = votes();
    const activity = await ActivityLogStore.open(join(dir, 'activity-log.json'));
    const recorder = new ActivityRecorder({ store: activity, settings: () => ({ sound_stopped: 'none' }), agent: (id) => { const a = registry.find(id); return a ? { id: a.id, name: a.name, workspaceId: a.workspaceId } : undefined; } });
    const starts = new VoteStarts({ host, unread: (id) => inbox.unread(id as AgentId), asks: () => false, store: councils.store, agent: (id) => registry.find(id), record: (id, line) => { recorder.quiet(id, line); }, log: () => {} });
    const sessions = agentStart({ start: (r, cwd, how) => host.start(r, cwd, how), running: (id) => host.probe(id)?.running === true, find: (id) => registry.find(id), beforeStart: async (id) => { await starts.over(id); }, stopping: () => false });
    const off = wireHostMailWake({ inbox, host, registry, settings, osaDir: dir, startSession: sessions.start, starting: sessions.starting, votes: starts, log: () => {} });
    cleanups.push(async () => { letGo(); off(); host.stopAll(); await host.settled(); await activity.flushed(); for (const d of [dir, ws]) await rmHome(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
    const app = { source: { kind: 'genie' as const, id: 'councils', name: 'Councils', workspaceId: 'ws' }, label: 'genie:councils@ws', subject: 'Your vote is needed', level: 'info' as const };
    return {
        host, ada, ben, inbox, starts, drivers, sounds, councils,
        activity: () => activity.cuesFor('owner'),
        hold: () => { gate = new Promise((done) => { letGo = done; }); }, letGo: () => { letGo(); },
        ask: async (to: AgentId) => { await inbox.send({ from: COUNCIL_SENDER as AgentId, to, text: '{"event":"round_opened"}', app }); },
        /** As the chat's Send does. */
        write: async (text: string) => {
            starts.heard('prompt', [ada.id, text]);
            const up = await startForWork({ probe: (id) => host.probe(id), start: (r, cwd) => sessions.start(r, cwd), cwdFor: () => ws, startRefusal: () => null }, ada);
            return up.ok ? host.promptWith(ada.id, text, [], 'you') : up;
        },
    };
}

/** Ada is woken by the council's mail, votes, and her turn is over, cooling included. */
async function votedForReal() {
    const r = await real();
    r.councils.ask('ui-1', [r.ada.id, r.ben.id]);
    await r.ask(r.ada.id);
    await vi.waitFor(() => { expect(r.drivers[0]?.prompts.join('') ?? '').toContain('round_opened'); }, { timeout: 5_000 });
    r.councils.cast('ui-1', r.ada.id);
    await vi.waitFor(() => { expect(r.inbox.unread(r.ada.id)).toEqual([]); });
    r.drivers[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
    await vi.waitFor(() => { expect(r.starts.stays(r.ada.id)).toBeNull(); }, { timeout: 25_000, interval: 250 });
    return r;
}

describe('with the real sessions, mail and activity', () => {
    it('it goes back to what it was: no session, no notice, no sound, its conversation kept, and one line that nobody has to look at', async () => {
        const r = await votedForReal(), before = r.sounds.length, rows = r.host.rowsFor(r.ada.id).map((x) => x.event);
        expect(r.host.probe(r.ada.id)).not.toBeNull();
        expect(await r.starts.free(r.ben.id)).toBe(true);
        expect(r.host.probe(r.ada.id)).toBeNull();
        expect(r.sounds.slice(before)).toEqual([]);
        await r.host.settled();
        await vi.waitFor(() => { expect(r.host.ledgerFor(r.ada.id).some((x) => x.event.kind === 'message' && x.event.text.includes('round_opened'))).toBe(true); }, { timeout: 5_000 });
        const kept = r.host.ledgerFor(r.ada.id).map((x) => x.event);
        expect(kept.filter((e) => e.kind === 'message')).toHaveLength(rows.filter((e) => e.kind === 'message').length);
        expect(kept.filter((e) => e.kind === 'stopped' || e.kind === 'notice')).toEqual(rows.filter((e) => e.kind === 'stopped' || e.kind === 'notice'));
        expect(r.activity()).toEqual([expect.objectContaining({ kind: 'stopped', agentId: r.ada.id, workspaceId: 'ws', who: 'ada', detail: LINE, seen: true })]);
    }, 40_000);

    it('A MESSAGE IN THAT MOMENT WINS: sent while the session ends, it starts the agent again and is delivered once', async () => {
        const r = await votedForReal();
        r.hold();
        const freed = r.starts.free(r.ben.id);
        expect(r.host.probe(r.ada.id)).toBeNull();
        const sent = r.write('One more thing.');
        await new Promise((done) => setTimeout(done, 100));
        expect(r.drivers).toHaveLength(1);
        r.letGo();
        expect([await freed, await sent]).toEqual([true, { ok: true }]);
        await vi.waitFor(() => { expect(r.drivers).toHaveLength(2); expect(r.drivers[1]!.id).toBe(r.ada.id); expect(r.drivers[1]!.prompts.filter((p) => p.includes('One more thing.'))).toHaveLength(1); }, { timeout: 5_000 });
        expect(r.starts.stays(r.ada.id)).toBe('not_for_a_vote');
        expect(await r.starts.free(r.ben.id)).toBe(false);
    }, 40_000);

    it('and one sent just before the look keeps it running', async () => {
        const r = await votedForReal();
        const sent = r.write('One more thing.');
        expect(await r.starts.free(r.ben.id)).toBe(false);
        expect(await sent).toEqual({ ok: true });
        expect(r.drivers).toHaveLength(1);
        expect(r.drivers[0]!.prompts.at(-1)).toContain('One more thing.');
    }, 40_000);

    it('a helper still at work keeps it running', async () => {
        const r = await votedForReal();
        r.drivers[0]!.events.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': { event: 'started', taskId: 'h1', toolUseId: 'toolu_h1', taskType: 'local_agent', description: 'reads the docs', isBackgrounded: true } } });
        expect(r.starts.stays(r.ada.id)).toBe('background');
        expect(await r.starts.free(r.ben.id)).toBe(false);
    }, 40_000);
});
