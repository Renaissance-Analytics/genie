import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOLD_LATE_HELPER_MS } from '../src/core/move-hold.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import type { SessionDriverFactory } from '../src/core/session.js';
import { AgentStoresService } from '../src/main/agent-stores-host.js';
import { openAgentStores } from '../src/main/agent-stores-open.js';
import { ApprovalQueue } from '../src/main/approval-queue.js';
import { hostAgentKeys } from '../src/main/host-agent-keys.js';
import { HostRegistry } from '../src/main/host-registry.js';
import { hostTynnRecovery, RECOVERY_STEPS_MS, wallClockJumps } from '../src/main/host-tynn-recovery.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import type { TynnSessionPort } from '../src/main/tynn-agent-token.js';
import { fakeKeychain } from './helpers/tynn-storage.js';
import { until } from './helpers/until.js';
import { rmHome } from './helpers/mail.js';

/**
 * TYNN COMES BACK, AND NOBODY HAS TO OPEN A WINDOW (P3.4 cut c; the owner's "this should not happen at all"). The host owns the account and
 * prepares its agents, so it also brings an agent's Tynn tools back: when the account signs in or Tynn answers again, it restarts the agent
 * on its conversation, at its next idle, never through a running turn.
 *
 * AND A WORKSPACE A WINDOW HAS JUST ADDED IS NEVER REFUSED: the socket is in order but the server's calls run concurrently, so a start can
 * overtake the write that names its workspace. The start waits for the write.
 */

const PROJECT = 'project-42';
/** Who is signed in to Tynn; what happens when nobody is, or somebody else, has its own part. */
const ACCOUNT = 'user-7';
let dir: string;
let workspace: string;
let vaultFile: string;
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'host-recovery-'));
    workspace = join(dir, 'workspace');
    mkdirSync(workspace);
    mkdirSync(join(dir, 'agent-credentials'));
    vaultFile = join(dir, 'agent-credentials', 'agents.json');
    writeFileSync(join(workspace, 'project.json'), JSON.stringify({ tynn: { projectId: PROJECT } }));
});
const closers: Array<() => void> = [];
afterEach(async () => {
    for (const close of closers.splice(0)) close();
    await rmHome(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

const record = (over: Partial<Parameters<typeof agentRecord>[0]> = {}): AgentRecord =>
    agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'codex', name: 'atlas', ...over });

function tynnFake() {
    const remote: Array<{ id: string; name: string; external_id: string | null; status: string; tokens: Array<{ public_id: string; active: boolean }> }> = [];
    // conflict: Tynn holds an agent whose name differs from this one's only in case. That is refused, never mounted: an agent of
    // EXACTLY this name from another machine is this agent, shared (Tynn #1016), so it would be no refusal at all.
    const state = { signedIn: true, reachable: true, minted: 0, conflict: false, ends: false, user: 'user-7' };
    const answer = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
    const port: TynnSessionPort = {
        status: () => ({ signedIn: state.signedIn }),
        userId: () => (state.signedIn ? state.user : null),
        savedUserId: () => state.user,
        request: async (path, init) => {
            if (!state.reachable) throw new Error('Tynn could not be reached.');
            // Tynn's clear no: the account asks /me, is signed out, and only then hands the answer on (main/tynn-account.ts `request`).
            if (state.ends) { state.signedIn = false; return answer(404, {}); }
            if (path === `/api/v1/projects/${PROJECT}/agents` && init.method === 'GET') return answer(200, { project_id: PROJECT, agents: state.conflict ? [{ id: 'taken', name: 'Atlas', external_id: 'someone-else', status: 'active', tokens: [] }] : remote });
            if (path === `/api/v1/projects/${PROJECT}/agents` && init.method === 'POST') {
                const body = init.body as { name: string; external_id: string };
                const row = { id: `remote-${remote.length + 1}`, name: body.name, external_id: body.external_id, status: 'active', tokens: [] };
                remote.push(row);
                return answer(201, { agent: row });
            }
            if (path === '/api/v1/projects/agent-token') {
                state.minted += 1;
                const row = remote.find((r) => r.name === (init.body as { agent_name: string }).agent_name)!;
                const publicId = String(state.minted).padStart(26, '0');
                row.tokens.push({ public_id: publicId, active: true });
                return answer(200, { token: `rpk_${publicId}.${'ab'.repeat(32)}`, agent: { id: row.id, name: row.name }, mcp_url: 'https://tynn.ai/mcp/tynn' });
            }
            return answer(404, {});
        },
    };
    return { port, state, remote };
}
const bearer = (servers: readonly McpServer[]) => {
    const tynn = servers.find((s) => s.name === 'tynn') as { headers?: readonly { name: string; value: string }[] } | undefined;
    return tynn?.headers?.find((h) => h.name === 'Authorization')?.value ?? null;
};

function world(t: ReturnType<typeof tynnFake>) {
    const starts: Array<{ id: string; thread: string | null; servers: readonly McpServer[] }> = [];
    const driverFor: DriverFor = (r, _cwd, thread, options) => {
        starts.push({ id: r.id, thread: thread ?? null, servers: (options as { mcpServers?: readonly McpServer[] }).mcpServers ?? [] });
        const factory: SessionDriverFactory = () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });
        return factory;
    };
    const keys = hostAgentKeys({ vaultFile, keychain: fakeKeychain(), tynn: () => t.port, workspaces: () => [{ id: 'ws', path: workspace }] });
    const server = new SessionEngineServer({
        token: 'a'.repeat(64), build: 'test', agentKeys: keys,
        mcp: { setView: () => {}, sessionServers: () => [{ type: 'http', name: 'genie', url: 'http://127.0.0.1:1/mcp', headers: [] }], status: () => null } as never,
    });
    const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() });
    server.attach(host);
    return { starts, keys, server, host };
}

describe('THE BUG: an agent started during an outage, with no window, gets its tools back once Tynn answers, and no window connects', () => {
    it('restarted by the host, on its conversation, with its key', async () => {
        const t = tynnFake();
        t.state.reachable = false;
        const { starts, keys, server, host } = world(t);
        const agent: AgentRecord = { ...record(), threadId: 'thread-of-this-conversation' };
        const recovery = hostTynnRecovery({
            names: (asked) => keys.recovery(asked), waiting: () => keys.waiting(), account: () => ACCOUNT, recheck: async () => {},
            host: host as never, record: () => agent, cwdFor: () => workspace,
        });
        expect(server.windowConnected()).toBe(false);
        expect(await host.start(agent, workspace)).toEqual({ ok: true });
        await until(() => starts.length === 1);
        expect(bearer(starts[0]!.servers)).toBeNull();

        t.state.reachable = true;
        await recovery.recover();
        await until(() => starts.length === 2);
        expect(starts).toHaveLength(2);
        expect(bearer(starts[1]!.servers)).toContain('rpk_');
        expect(starts[1]!.thread).toBe('thread-of-this-conversation');
        expect(server.windowConnected()).toBe(false);
        expect(JSON.stringify(host.rowsFor(agent.id as AgentId))).toContain('Tynn is available again');
        await host.stopAll();
    });

    it('/ME ANSWERS AND THE AGENT ENDPOINT FAILS: three steps, no restart, the running agent untouched; then it recovers', async () => {
        const t = tynnFake();
        t.state.reachable = false;
        const { starts, keys, host } = world(t);
        const agent = record();
        const due: Array<() => void> = [];
        const recovery = hostTynnRecovery({
            names: (asked) => keys.recovery(asked), waiting: () => keys.waiting(), account: () => ACCOUNT, recheck: async () => {},
            host: host as never, record: () => agent, cwdFor: () => workspace,
            schedule: (_ms, fn) => { due.push(fn); return () => {}; },
        });
        await host.start(agent, workspace);
        await until(() => starts.length === 1);
        await until(() => keys.waiting());
        recovery.kick();
        // The account reads signed in the whole time, so a sign-in alone is no reason to touch this agent.
        expect(t.port.status().signedIn).toBe(true);
        for (let step = 0; step < 3; step += 1) {
            expect(due).toHaveLength(1);
            due.shift()!();
            // The next step is scheduled when this one's check ends, after real file work: wait for that, not 20 ms (batch CC, under the suite).
            await until(() => due.length === 1);
        }
        expect(starts, 'three steps, and the running agent was left alone').toHaveLength(1);
        expect(host.probe(agent.id as AgentId)?.running).toBe(true);
        expect(t.state.minted).toBe(0);
        // Tynn's agent endpoint answers again: the key is in hand BEFORE the agent is touched.
        t.state.reachable = true;
        due.shift()!();
        await until(() => starts.length === 2);
        expect(starts).toHaveLength(2);
        expect(t.state.minted).toBe(1);
        expect(bearer(starts[1]!.servers)).toContain('rpk_');
        await host.stopAll();
    });

    it('a key Tynn refuses to give stops the asking: it is not an outage, and the agent is left as it is', async () => {
        const t = tynnFake();
        t.state.reachable = false;
        const { starts, keys, host } = world(t);
        const agent = record();
        await host.start(agent, workspace);
        await until(() => starts.length === 1);
        await until(() => keys.waiting());
        t.state.reachable = true;
        t.state.conflict = true;
        expect(await keys.recovery()).toEqual([]);
        expect(keys.waiting()).toBe(false);
        expect(starts).toHaveLength(1);
        await host.stopAll();
    });

    it('CONTROL: with Tynn still out, nobody is restarted', async () => {
        const t = tynnFake();
        t.state.reachable = false;
        t.state.signedIn = false;
        const { starts, keys, host } = world(t);
        const agent = record();
        const recovery = hostTynnRecovery({ names: (asked) => keys.recovery(asked), waiting: () => keys.waiting(), account: () => ACCOUNT, recheck: async () => {}, host: host as never, record: () => agent, cwdFor: () => workspace });
        await host.start(agent, workspace);
        await until(() => starts.length === 1);
        await recovery.recover();
        await new Promise((r) => setTimeout(r, 30));
        expect(starts).toHaveLength(1);
        await host.stopAll();
    });
});

/**
 * TYNN ENDS THE SIGN-IN (Tynn #1587) while agents wait for their keys, or have one nobody has checked. Signed out, a new run gets nothing the old
 * one has not: a restart would only stop what the agent has at work. So nobody is restarted until someone is signed in again, and then once.
 */
describe('Tynn ends the sign-in', () => {
    const rig = (t: ReturnType<typeof tynnFake>) => {
        const w = world(t), agent = record();
        const recovery = hostTynnRecovery({
            names: (asked) => w.keys.recovery(asked), waiting: () => w.keys.waiting(), account: () => t.port.userId!(), recheck: async () => {},
            host: w.host as never, record: () => agent, cwdFor: () => workspace,
        });
        /** Tynn's word, as the account tells it: once for the sign-out, once more for "Tynn ended it". */
        const heard = async () => { await recovery.recover(); await recovery.recover(); await new Promise((r) => { setTimeout(r, 50); }); };
        const start = async (n: number) => { expect(await w.host.start(agent, workspace)).toEqual({ ok: true }); await until(() => w.starts.length === n); };
        /** Runs with the key it has, which nobody could check. */
        const unchecked = async () => {
            await start(1);
            w.host.stop(agent.id as AgentId);
            await w.host.ended(agent.id as AgentId);
            t.state.reachable = false;
            await start(2);
            expect(bearer(w.starts[1]!.servers)).toContain('rpk_');
            t.state.reachable = true;
        };
        return { ...w, agent, heard, start, unchecked };
    };

    it('while a key nobody had checked is asked about: that is no word on the key, and nobody is restarted; nor once they sign in again', async () => {
        const t = tynnFake(), r = rig(t);
        await r.unchecked();
        t.state.ends = true;
        await r.heard();
        expect(t.state.signedIn).toBe(false);
        expect(r.starts).toHaveLength(2);
        expect(r.host.probe(r.agent.id as AgentId)?.running).toBe(true);
        Object.assign(t.state, { ends: false, signedIn: true });
        await r.heard();
        expect(r.starts, 'its key was good all along').toHaveLength(2);
        await r.host.stopAll();
    });

    it('CONTROL: a key Tynn itself says is revoked is taken away by one restart', async () => {
        const t = tynnFake(), r = rig(t);
        await r.unchecked();
        t.remote[0]!.tokens[0]!.active = false;
        await r.heard();
        await until(() => r.starts.length === 3);
        await r.heard();
        expect(r.starts).toHaveLength(3);
        expect(bearer(r.starts[2]!.servers)).toBeNull();
        await r.host.stopAll();
    });

    it('and ANOTHER person signs in: what was owed for the first is judged for them, and only what helps them is done', async () => {
        const f = fakeHost(), agent = record();
        let who: string | null = 'user-7', named = [agent.id as string];
        f.state.inTurn = true;
        const recovery = hostTynnRecovery({ names: async () => named, waiting: () => false, account: () => who, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        who = null; named = [];
        await recovery.recover();
        f.state.inTurn = false;
        who = 'user-8';
        f.fire(agent.id);
        await recovery.recover();
        f.fire(agent.id);
        await settle();
        expect(f.calls, 'nothing is known to help this person').toEqual([]);
        named = [agent.id];
        await recovery.recover();
        named = [];
        f.fire(agent.id);
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
    });

    it('and another account follows with no signed-out moment between: what was owed for the first is not carried out for them', async () => {
        const f = fakeHost(), agent = record();
        let who = 'user-7', named = [agent.id as string];
        f.state.inTurn = true;
        const recovery = hostTynnRecovery({ names: async () => named, waiting: () => false, account: () => who, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        who = 'user-8'; named = [];
        f.state.inTurn = false;
        f.fire(agent.id);
        await recovery.recover();
        await settle();
        expect(f.calls).toEqual([]);
        named = [agent.id];
        await recovery.recover();
        await settle();
        expect(f.calls.filter((c) => c === 'stop'), 'CONTROL: named for them, it is done').toHaveLength(1);
    });

    it('and another person signs in after Tynn had refused the first one\'s key: named only once Tynn has given them one', async () => {
        const t = tynnFake(), r = rig(t);
        await r.unchecked();
        t.remote[0]!.tokens[0]!.active = false;
        expect(await r.keys.recovery()).toEqual([r.agent.id]);
        Object.assign(t.state, { user: 'user-8', reachable: false });
        expect(await r.keys.recovery(), 'Tynn gave this person nothing yet').toEqual([]);
        expect(r.keys.waiting()).toBe(true);
        t.state.reachable = true;
        expect(await r.keys.recovery()).toEqual([r.agent.id]);
        await r.heard();
        await until(() => r.starts.length === 3);
        await r.heard();
        expect(r.starts).toHaveLength(3);
        expect(bearer(r.starts[2]!.servers)).toContain(`rpk_${'2'.padStart(26, '0')}`);
        await r.host.stopAll();
    });

    /** In a turn, and its key has just come from an older Genie: that is said once, when the keys were moved, and by no sign-in. */
    const keyMoved = async () => {
        const t = tynnFake(), f = fakeHost(), agent = record(), secrets = fakeKeychain(), given: (string | null)[] = [];
        const keys = hostAgentKeys({ vaultFile, keychain: secrets, tynn: () => t.port, workspaces: () => [{ id: 'ws', path: workspace }] });
        await keys(agent, workspace);
        const [entry, key] = [...secrets.held.entries()][0]!;
        secrets.held.clear();
        await keys(agent, workspace);
        secrets.held.set(entry, key);
        const start = f.host.start;
        f.host.start = async (r) => { given.push(bearer((await keys(agent, workspace)).servers)); return start(r); };
        const recovery = hostTynnRecovery({ names: (asked) => keys.recovery(asked), waiting: () => keys.waiting(), account: () => t.port.userId!(), recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        f.state.inTurn = true;
        await recovery.recover({ secretsMoved: true });
        t.state.signedIn = false;
        await recovery.recover();
        f.state.inTurn = false;
        f.fire(agent.id);
        await settle();
        expect(f.calls, 'nobody is signed in').toEqual([]);
        return { t, f, recovery, given };
    };

    it('a key that an older Genie left is named only once: the same person signs in again, and the agent still gets it, once', async () => {
        const { t, f, recovery, given } = await keyMoved();
        t.state.signedIn = true;
        await recovery.recover();
        await until(() => given.length === 1, 10_000);
        await recovery.recover();
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
        expect(given).toEqual([expect.stringContaining(`rpk_${'1'.padStart(26, '0')}`)]);
    }, 30_000);

    it('a key that an older Genie left, and ANOTHER person signs in: the agent gets theirs, once', async () => {
        const { t, f, recovery, given } = await keyMoved();
        Object.assign(t.state, { signedIn: true, user: 'user-8' });
        await recovery.recover();
        await until(() => given.length === 1, 10_000);
        await recovery.recover();
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
        expect(given).toEqual([expect.stringContaining(`rpk_${'2'.padStart(26, '0')}`)]);
    }, 30_000);

    /** An older Genie's keys arrive while nobody is signed in; Genie knows who was, so it finds the key, and nobody can check it. */
    const movedSignedOut = async () => {
        const t = tynnFake(), f = fakeHost(), agent = record(), secrets = fakeKeychain(), given: (string | null)[] = [];
        const keys = hostAgentKeys({ vaultFile, keychain: secrets, tynn: () => t.port, workspaces: () => [{ id: 'ws', path: workspace }] });
        await keys(agent, workspace);
        const [entry, key] = [...secrets.held.entries()][0]!;
        secrets.held.clear();
        t.state.signedIn = false;
        expect(bearer((await keys(agent, workspace)).servers), 'CONTROL: it runs without').toBeNull();
        secrets.held.set(entry, key);
        const start = f.host.start;
        f.host.start = async (r) => { given.push(bearer((await keys(agent, workspace)).servers)); return start(r); };
        const recovery = hostTynnRecovery({ names: (asked) => keys.recovery(asked), waiting: () => keys.waiting(), account: () => t.port.userId!(), recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover({ secretsMoved: true });
        await settle();
        expect(f.calls, 'nobody is signed in').toEqual([]);
        return { t, f, recovery, given };
    };

    it.each([['the same person', 'user-7', '1'], ['another person', 'user-8', '2']])('the keys of an older Genie arrive while nobody is signed in, then %s signs in: the agent gets its key, once', async (_who, user, nth) => {
        const { t, f, recovery, given } = await movedSignedOut();
        Object.assign(t.state, { signedIn: true, user });
        await recovery.recover();
        await until(() => given.length === 1, 10_000);
        await recovery.recover();
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
        expect(given).toEqual([expect.stringContaining(`rpk_${nth.padStart(26, '0')}`)]);
    }, 30_000);

    it('CONTROL: the same person signs in again: what was owed them stands', async () => {
        const t = tynnFake(), r = rig(t);
        await r.unchecked();
        t.remote[0]!.tokens[0]!.active = false;
        expect(await r.keys.recovery()).toEqual([r.agent.id]);
        t.state.signedIn = false;
        expect(await r.keys.recovery()).toEqual([]);
        Object.assign(t.state, { signedIn: true, reachable: false });
        expect(await r.keys.recovery()).toEqual([r.agent.id]);
        await r.host.stopAll();
    });

    it('while an agent waits for its key: it is left alone, and restarted once when they are signed in again', async () => {
        const t = tynnFake(), r = rig(t);
        t.state.reachable = false;
        await r.start(1);
        await until(() => r.keys.waiting());
        Object.assign(t.state, { reachable: true, ends: true });
        await r.heard();
        expect([t.state.signedIn, r.starts.length]).toEqual([false, 1]);
        Object.assign(t.state, { ends: false, signedIn: true });
        await r.heard();
        await until(() => r.starts.length === 2);
        await r.heard();
        expect(r.starts).toHaveLength(2);
        expect(bearer(r.starts[1]!.servers)).toContain('rpk_');
        await r.host.stopAll();
    });

    it('while an agent whose key is here waits for its turn to end: not restarted at that end, but once when they are signed in again', async () => {
        const f = fakeHost(), agent = record();
        let signedIn = true, needs = true;
        f.state.inTurn = true;
        const start = f.host.start;
        f.host.start = async (r) => { needs = false; return start(r); };
        const recovery = hostTynnRecovery({ names: async () => (signedIn && needs ? [agent.id] : []), waiting: () => false, account: () => (signedIn ? 'user-7' : null), recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        signedIn = false;
        await recovery.recover();
        f.state.inTurn = false;
        f.fire(agent.id);
        await recovery.recover();
        await settle();
        expect(f.calls).toEqual([]);
        signedIn = true;
        await recovery.recover();
        await settle();
        await recovery.recover();
        f.fire(agent.id);
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
        expect(f.calls.filter((c) => c.startsWith('start:'))).toHaveLength(1);
    });
});

/** The session host as this module sees it, with a turn you can hold open. */
function fakeHost() {
    const calls: string[] = [];
    const listeners = new Set<(id: AgentId) => void>();
    const state = { inTurn: false, running: true, startOk: true, survivors: false, alone: true, whileItEnds: null as (() => void) | null, helpers: [] as { state: string; since: number; last: { at: number } | null }[] };
    const host = {
        probe: () => (state.running ? { running: true, inTurn: state.inTurn, helpers: state.helpers } : null),
        subscribe: (l: (id: AgentId) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
        notice: (_id: AgentId, text: string) => { calls.push(`notice: ${text}`); return true; },
        stop: () => { calls.push('stop'); return true; },
        ended: async () => { await Promise.resolve(); state.whileItEnds?.(); return state.survivors ? { verified: false, survivors: [1], reason: 'one left' } : { verified: true, survivors: [], reason: '' }; },
        start: async (r: AgentRecord) => { calls.push(`start:${r.threadId ?? 'no-thread'}`); return state.startOk ? { ok: true } : { ok: false, reason: 'refused by name' }; },
        deliverOwed: async () => { calls.push('deliverOwed'); return 0; }, againTry: () => ({ over: () => undefined, wanted: () => state.alone }),
    };
    return { host, calls, state, fire: (id: string) => { for (const l of [...listeners]) l(id as AgentId); } };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('never through a running turn', () => {
    it('mid-turn it waits, then restarts at the next idle, once', async () => {
        const f = fakeHost();
        const agent = record();
        f.state.inTurn = true;
        const lines: string[] = [];
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace, log: (l) => lines.push(l) });
        await recovery.recover();
        await settle();
        expect(f.calls).toEqual([]);
        f.fire(agent.id);
        await settle();
        expect(f.calls, 'a change while still in its turn does nothing').toEqual([]);
        // The wait is said, once: an agent parked on a question can wait a long time, and that must be readable in the log.
        expect(lines.filter((l) => l.includes('waits for its turn to end'))).toHaveLength(1);
        f.state.inTurn = false;
        f.fire(agent.id);
        f.fire(agent.id);
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
        expect(f.calls.some((c) => c.startsWith('start:'))).toBe(true);
        expect(f.calls).toContain('deliverOwed');
    });

    it('a helper at work is not stopped by it: it waits until the helper is done, then restarts once', async () => {
        const f = fakeHost(), agent = record();
        f.state.helpers = [{ state: 'working', since: Date.now(), last: null }, { state: 'stopped', since: 0, last: null }];
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        f.fire(agent.id);
        await settle();
        expect(f.calls).toEqual([]);
        f.state.helpers = [{ state: 'stopped', since: 0, last: null }];
        f.fire(agent.id);
        f.fire(agent.id);
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
    });

    it('a helper that shows no step for half an hour hangs, and holds it no longer', async () => {
        const f = fakeHost(), agent = record(), due: { ms: number; fn: () => void }[] = [];
        f.state.helpers = [{ state: 'working', since: 0, last: { at: Date.now() - 10 * 60_000 } }];
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace, schedule: (ms, fn) => { due.push({ ms, fn }); return () => {}; } });
        await recovery.recover();
        f.fire(agent.id);
        await settle();
        expect(f.calls).toEqual([]);
        expect(due).toHaveLength(1);
        expect(due[0]!.ms).toBeGreaterThan(19 * 60_000);
        expect(due[0]!.ms).toBeLessThanOrEqual(20 * 60_000);
        f.state.helpers = [{ state: 'working', since: 0, last: { at: Date.now() - 30 * 60_000 } }];
        due[0]!.fn();
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
    });

    describe('helpers that take turns without a break', () => {
        const MIN = 60_000, T0 = Date.UTC(2030, 0, 1);
        beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: T0 }); });
        afterEach(() => { vi.useRealTimers(); });
        /** A new helper every ten minutes, as the one before is done; Tynn's word comes by each time too. */
        const turns = () => {
            const f = fakeHost(), agent = record(), due: { at: number; fn: () => void }[] = [], state = { needs: true, who: 'user-7' as string | null };
            const start = f.host.start;
            f.host.start = async (r) => { state.needs = false; return start(r); };
            const recovery = hostTynnRecovery({
                names: async () => (state.needs && state.who !== null ? [agent.id] : []), waiting: () => false, account: () => state.who, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace,
                schedule: (ms, fn) => { const one = { at: Date.now() + ms, fn }; due.push(one); return () => { const i = due.indexOf(one); if (i >= 0) due.splice(i, 1); }; },
            });
            const at = async (ms: number) => {
                vi.setSystemTime(T0 + ms);
                f.state.helpers = [{ state: 'working', since: T0 + ms, last: null }];
                f.fire(agent.id);
                await recovery.recover();
                await settle();
            };
            /** Only the clock runs: no step of a helper, no word from Tynn. */
            const clock = async (ms: number) => {
                vi.setSystemTime(T0 + ms);
                for (const one of due.filter((d) => d.at <= T0 + ms)) { due.splice(due.indexOf(one), 1); one.fn(); }
                await settle();
            };
            const stops = () => f.calls.filter((c) => c === 'stop').length;
            return { f, agent, state, at, clock, stops };
        };

        it('hold the restart three hours from when it was first owed, and no longer; then it comes once', async () => {
            const g = turns();
            for (let ms = 0; ms < HOLD_LATE_HELPER_MS; ms += 10 * MIN) { await g.at(ms); expect(g.stops(), `after ${ms / MIN} minutes`).toBe(0); }
            await g.clock(HOLD_LATE_HELPER_MS - 1);
            expect(g.stops()).toBe(0);
            await g.clock(HOLD_LATE_HELPER_MS);
            expect(g.stops()).toBe(1);
            for (let ms = HOLD_LATE_HELPER_MS + MIN; ms < 2 * HOLD_LATE_HELPER_MS + 30 * MIN; ms += 30 * MIN) await g.at(ms);
            expect(g.stops()).toBe(1);
        });

        it('a turn is not cut then either: it comes at its end', async () => {
            const g = turns();
            await g.at(0);
            g.f.state.inTurn = true;
            await g.at(HOLD_LATE_HELPER_MS + MIN);
            expect(g.stops()).toBe(0);
            g.f.state.inTurn = false;
            await g.at(HOLD_LATE_HELPER_MS + 2 * MIN);
            expect(g.stops()).toBe(1);
        });

        it('signed out for a while: for the same person the time goes on, for another one it begins anew', async () => {
            const same = turns();
            await same.at(0);
            same.state.who = null; await same.at(20 * MIN);
            same.state.who = 'user-7'; await same.at(40 * MIN);
            await same.at(HOLD_LATE_HELPER_MS - MIN);
            expect(same.stops()).toBe(0);
            await same.at(HOLD_LATE_HELPER_MS);
            expect(same.stops()).toBe(1);
            const other = turns();
            await other.at(0);
            other.state.who = null; await other.at(20 * MIN);
            other.state.who = 'user-8'; await other.at(40 * MIN);
            await other.at(HOLD_LATE_HELPER_MS + 39 * MIN);
            expect(other.stops()).toBe(0);
            await other.at(HOLD_LATE_HELPER_MS + 40 * MIN);
            expect(other.stops()).toBe(1);
        });

        it('a new run of the agent begins it anew, also one that began while nobody was signed in', async () => {
            const g = turns();
            await g.at(0);
            g.state.who = null; await g.at(20 * MIN);
            g.f.state.running = false; await g.at(30 * MIN);
            g.f.state.running = true; await g.at(35 * MIN);
            g.state.who = 'user-7'; await g.at(60 * MIN);
            await g.at(HOLD_LATE_HELPER_MS + 59 * MIN);
            expect(g.stops()).toBe(0);
            await g.at(HOLD_LATE_HELPER_MS + 60 * MIN);
            expect(g.stops()).toBe(1);
        });
    });

    it('stop, then the end, then start, and only then the notice, in the new run', async () => {
        const f = fakeHost();
        const agent = record();
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        await settle();
        expect(f.calls[0]).toBe('stop');
        expect(f.calls[1]).toMatch(/^start:/);
        expect(f.calls[2]).toMatch(/^notice: Tynn is available again/);
    });

    it('A STOPPED AGENT IS NOT STARTED: its next start prepares it anyway', async () => {
        const f = fakeHost();
        f.state.running = false;
        const agent = record();
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        await settle();
        expect(f.calls).toEqual([]);
    });

    it('an agent that stopped while it waited is not started either', async () => {
        const f = fakeHost();
        const agent = record();
        f.state.inTurn = true;
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        f.state.running = false;
        f.fire(agent.id);
        await settle();
        expect(f.calls).toEqual([]);
    });
});

describe('its conversation is kept', () => {
    it('the conversation on its record is the one it goes on with', async () => {
        const f = fakeHost();
        const agent: AgentRecord = { ...record(), threadId: 'on-the-record' };
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        await settle();
        expect(f.calls).toContain('start:on-the-record');
    });

    it('A CHAT THE PERSON STARTED AFRESH DOES NOT COME BACK with the tools (Tynn #1685): what this Genie heard before that is not asked', async () => {
        const f = fakeHost();
        const agent: AgentRecord = { ...record(), threadId: null };
        const heardBefore = { threadOf: () => 'the-chat-that-was-cleared' };
        const recovery = hostTynnRecovery({ ...heardBefore, names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await recovery.recover();
        await settle();
        expect(f.calls.filter((c) => c.startsWith('start:'))).toEqual(['start:no-thread']);
    });

    describe('WHAT THE PERSON DOES WHILE THE OLD RUN ENDS STANDS (Tynn #1685): the record is read again before the start', () => {
        /** The old run's end takes a while; `meanwhile` is what happens to the agent's record in it. */
        const restarted = async (meanwhile: (agent: AgentRecord) => AgentRecord | null, alone = true) => {
            const f = fakeHost(), lines: string[] = [], started: AgentRecord[] = [];
            let agent: AgentRecord | null = { ...record(), threadId: 'the-old-chat' };
            const id = agent.id;
            f.state.whileItEnds = () => { agent = agent && meanwhile(agent); f.state.alone = alone; };
            const start = f.host.start;
            f.host.start = async (r) => { started.push(r); return start(r); };
            await hostTynnRecovery({ names: async () => [id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace, log: (l) => lines.push(l) }).recover();
            await settle();
            return { started, lines: lines.join(' / '), notices: f.calls.filter((c) => c.startsWith('notice:')) };
        };

        it('CONTROL: nothing happened, so it goes on with its conversation and says so', async () => {
            const got = await restarted((agent) => agent);
            expect(got.started.map((r) => r.threadId)).toEqual(['the-old-chat']);
            expect(got.notices.join()).toContain('on the same conversation');
        });

        it('a chat cleared meanwhile stays cleared, and no line says that it is the same one', async () => {
            const got = await restarted((agent) => ({ ...agent, threadId: null }));
            expect(got.started.map((r) => r.threadId)).toEqual([null]);
            expect(got.notices).toHaveLength(1);
            expect(got.notices.join()).not.toContain('same conversation');
        });

        it('a provider switched meanwhile is the one it runs on', async () => {
            const got = await restarted((agent) => ({ ...agent, provider: 'claude', threadId: null }));
            expect(got.started.map((r) => [r.provider, r.threadId])).toEqual([['claude', null]]);
        });

        it('an agent removed meanwhile does not come back, and the log says why', async () => {
            const got = await restarted(() => null);
            expect(got.started).toEqual([]);
            expect(got.notices).toEqual([]);
            expect(got.lines).toContain('atlas is gone');
        });

        it('stopped, or restarted by somebody else, meanwhile: it is left to them', async () => {
            const got = await restarted((agent) => agent, false);
            expect(got.started).toEqual([]);
            expect(got.notices).toEqual([]);
            expect(got.lines).toContain('left to them');
        });
    });

    it('a restart that could not end the old run, or could not start, is said and starts nothing else', async () => {
        const f = fakeHost();
        f.state.survivors = true;
        const agent = record();
        const lines: string[] = [];
        const recovery = hostTynnRecovery({ names: async () => [agent.id], waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace, log: (l) => lines.push(l) });
        await recovery.recover();
        await settle();
        expect(f.calls.some((c) => c.startsWith('start:'))).toBe(false);
        expect(lines.join()).toContain('one left');
    });
});

describe('one at a time, and it keeps asking only while someone waits', () => {
    function timers() {
        const due: Array<{ ms: number; fn: () => void }> = [];
        return { due, schedule: (ms: number, fn: () => void) => { const t = { ms, fn }; due.push(t); return () => { due.splice(due.indexOf(t), 1); }; } };
    }

    it('two quick changes restart an agent once', async () => {
        const f = fakeHost();
        const agent = record();
        let named = [agent.id as string];
        const recovery = hostTynnRecovery({ names: async () => { const n = named; named = []; return n; }, waiting: () => false, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => agent, cwdFor: () => workspace });
        await Promise.all([recovery.recover(), recovery.recover()]);
        await settle();
        expect(f.calls.filter((c) => c === 'stop')).toHaveLength(1);
    });

    it('with an agent waiting on Tynn it asks again on a backoff, and restarts when Tynn answers, with no event from anyone', async () => {
        const f = fakeHost();
        const agent = record();
        const t = timers();
        let waiting = true;
        let answers = false;
        let rechecks = 0;
        const recovery = hostTynnRecovery({
            names: async () => (answers ? [agent.id] : []), waiting: () => waiting, account: () => ACCOUNT, recheck: async () => { rechecks += 1; },
            host: f.host as never, record: () => agent, cwdFor: () => workspace, schedule: t.schedule,
        });
        recovery.kick();
        expect(t.due.map((d) => d.ms)).toEqual([RECOVERY_STEPS_MS[0]]);
        t.due.shift()!.fn();
        await settle();
        expect(rechecks).toBe(1);
        expect(t.due.map((d) => d.ms)).toEqual([RECOVERY_STEPS_MS[1]]);
        answers = true;
        t.due.shift()!.fn();
        await settle();
        expect(f.calls).toContain('stop');
        waiting = false;
        t.due.shift()!.fn();
        await settle();
        expect(t.due, 'nobody is waiting: nothing is scheduled').toEqual([]);
    });

    it('the backoff stops growing at its last step and does not stop while someone waits', async () => {
        const f = fakeHost();
        const t = timers();
        const recovery = hostTynnRecovery({ names: async () => [], waiting: () => true, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => null, cwdFor: () => workspace, schedule: t.schedule });
        recovery.kick();
        for (let i = 0; i < RECOVERY_STEPS_MS.length + 3; i += 1) { t.due.shift()!.fn(); await settle(); }
        expect(t.due.map((d) => d.ms)).toEqual([RECOVERY_STEPS_MS.at(-1)]);
    });

    it('it asks after 30 s, after 2 min, then every 5 min: a restart needs the key held, so asking often touches nobody', () => {
        expect(RECOVERY_STEPS_MS).toEqual([30_000, 120_000, 300_000]);
    });

    describe('asking at once, when something has changed', () => {
        function rig(options: { waiting?: () => boolean; names?: () => Promise<string[]>; recheck?: () => Promise<void>; inTurn?: boolean; watchWake?: (onWake: () => void) => () => void } = {}) {
            const f = fakeHost();
            const agent = record();
            const t = timers();
            let rechecks = 0;
            if (options.inTurn) f.state.inTurn = true;
            const recovery = hostTynnRecovery({
                names: options.names ?? (async () => []), waiting: options.waiting ?? (() => true),
                account: () => ACCOUNT, recheck: async () => { rechecks += 1; await options.recheck?.(); },
                host: f.host as never, record: () => agent, cwdFor: () => workspace, schedule: t.schedule,
                ...(options.watchWake ? { watchWake: options.watchWake } : {}),
            });
            return { f, t, agent, recovery, rechecks: () => rechecks };
        }

        it('a nudge while someone waits asks now, and the timer it replaced does not also fire', async () => {
            const r = rig();
            r.recovery.kick();
            expect(r.t.due).toHaveLength(1);
            r.recovery.nudge();
            await settle();
            expect(r.rechecks()).toBe(1);
            expect(r.t.due, 'one timer, the next step').toHaveLength(1);
        });

        it('a nudge restarts an agent whose key is now held', async () => {
            const agentId = record().id as string;
            const r = rig({ names: async () => [agentId] });
            r.recovery.nudge();
            await settle();
            expect(r.f.calls).toContain('stop');
        });

        it('with nobody named, a nudge touches nobody', async () => {
            const r = rig();
            r.recovery.kick();
            r.recovery.nudge();
            await settle();
            expect(r.f.calls).toEqual([]);
        });

        it('wired: a window linking asks at once, and the host watches for its machine waking', () => {
            const host = readFileSync('src/main/genie-host.ts', 'utf8');
            expect(host).toMatch(/if \(n > windowsLinked\) tynnRecovery\?\.nudge\(\);/);
            expect(host).toMatch(/watchWake: wallClockJumps/);
        });

        it('a nudge with nobody waiting does nothing: no question to Tynn, and nothing scheduled', async () => {
            const r = rig({ waiting: () => false });
            r.recovery.nudge();
            await settle();
            expect(r.rechecks()).toBe(0);
            expect(r.t.due).toEqual([]);
        });

        it('a nudge during a check does not start a second one', async () => {
            let release: () => void = () => {};
            const r = rig({ recheck: () => new Promise<void>((done) => { release = done; }) });
            r.recovery.nudge();
            r.recovery.nudge();
            await settle();
            expect(r.rechecks()).toBe(1);
            release();
            await settle();
            expect(r.t.due).toHaveLength(1);
        });

        it('a nudge starts the asking if a kick never did', async () => {
            const r = rig();
            r.recovery.nudge();
            await settle();
            expect(r.rechecks()).toBe(1);
            expect(r.t.due).toHaveLength(1);
        });

        it('a nudge never restarts through a running turn', async () => {
            const agentId = record().id as string;
            const r = rig({ names: async () => [agentId], inTurn: true });
            r.recovery.nudge();
            await settle();
            expect(r.f.calls, 'the key is held and the turn is running: it waits').toEqual([]);
        });

        it('the wake watch runs only while someone waits, and its word is a nudge', async () => {
            let waiting = true;
            let wake: () => void = () => {};
            let started = 0;
            let stopped = 0;
            const r = rig({ waiting: () => waiting, watchWake: (onWake) => { started += 1; wake = onWake; return () => { stopped += 1; }; } });
            expect(started).toBe(0);
            r.recovery.kick();
            r.recovery.kick();
            expect(started).toBe(1);
            wake();
            await settle();
            expect(r.rechecks()).toBe(1);
            waiting = false;
            r.t.due.shift()!.fn();
            await settle();
            expect(stopped).toBe(1);
            expect(r.t.due).toEqual([]);
        });
    });

    describe('wallClockJumps: a host with no Electron hears that the machine slept', () => {
        function clock() {
            const c = { at: 1_000_000, due: [] as { ms: number; fn: () => void }[] };
            return { c, now: () => c.at, schedule: (ms: number, fn: () => void) => { const t = { ms, fn }; c.due.push(t); return () => { c.due.splice(c.due.indexOf(t), 1); }; } };
        }

        it('timers on time say nothing', () => {
            const { c, now, schedule } = clock();
            let woke = 0;
            wallClockJumps(() => { woke += 1; }, { everyMs: 30_000, toleranceMs: 60_000, now, schedule });
            for (let i = 0; i < 5; i += 1) { c.at += 30_000; c.due.shift()!.fn(); }
            expect(woke).toBe(0);
        });

        it('a timer far later than it asked says so, once per jump, and keeps watching', () => {
            const { c, now, schedule } = clock();
            let woke = 0;
            wallClockJumps(() => { woke += 1; }, { everyMs: 30_000, toleranceMs: 60_000, now, schedule });
            c.at += 3_600_000;
            c.due.shift()!.fn();
            expect(woke).toBe(1);
            c.at += 30_000;
            c.due.shift()!.fn();
            expect(woke).toBe(1);
            expect(c.due).toHaveLength(1);
        });

        it('stopping leaves nothing scheduled', () => {
            const { c, now, schedule } = clock();
            const stop = wallClockJumps(() => {}, { now, schedule });
            stop();
            expect(c.due).toEqual([]);
        });
    });

    it('a kick with nobody waiting schedules nothing, and a second kick does not start a second loop', () => {
        const f = fakeHost();
        const t = timers();
        let waiting = false;
        const recovery = hostTynnRecovery({ names: async () => [], waiting: () => waiting, account: () => ACCOUNT, recheck: async () => {}, host: f.host as never, record: () => null, cwdFor: () => workspace, schedule: t.schedule });
        recovery.kick();
        expect(t.due).toEqual([]);
        waiting = true;
        recovery.kick();
        recovery.kick();
        expect(t.due).toHaveLength(1);
    });
});

describe('where it is wired', () => {
    const strip = (text: string) => text.split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    it('the host recovers on an account change; a window with a host only passes on what it alone knows', () => {
        const host = strip(readFileSync('src/main/genie-host.ts', 'utf8'));
        expect(host).toMatch(/hostTynnRecovery\(/);
        expect(host).toMatch(/account: \(\) => hostTynn\?\.userId\(\) \?\? null, recheck: /);
        expect(host).toMatch(/\.onChange\(\(\) => [^\n]*recover/);
        const main = strip(readFileSync('src/main/main.ts', 'utf8'));
        // The one-time move is genie-host's own since Tynn #959 (2g-3b): it recovers after a move by itself, and the window
        // tells it nothing (it once said its move finished, Tynn #896 2b-3). The window restarts nothing either.
        expect(host).toMatch(/if \(secretsMoved\) void tynnRecovery\?\.recover\(\{ secretsMoved: true \}\);/);
        expect(main).not.toMatch(/tynn\(\)\.recovery\(/);
        expect(main).not.toMatch(/restartForMcp/);
    });
});

describe('A WORKSPACE A WINDOW HAS JUST ADDED IS NEVER REFUSED', () => {
    /** The registry's real store, with its write held open: what a slow disk does to a start sent right after it. */
    function heldStore() {
        const store = new Store(dir);
        let release = (): void => {};
        const gate = new Promise<void>((r) => { release = r; });
        const change = store.changeWorkspaces.bind(store);
        store.changeWorkspaces = async (c) => { await gate; return change(c); };
        return { store, release };
    }

    async function linked() {
        const { store, release } = heldStore();
        const model = new HostRegistry(store);
        const own = await openAgentStores(dir, () => new Date().toISOString());
        const stores = new AgentStoresService({ ...own, approvals: new ApprovalQueue(), registry: { store, model } });
        closers.push(() => own.knowledge.close());
        const handed: Array<readonly McpServer[]> = [];
        const t = tynnFake();
        const keys = hostAgentKeys({ vaultFile, keychain: fakeKeychain(), tynn: () => t.port, workspaces: () => model.listWorkspaces(), settled: () => stores.registrySettled() });
        const server = new SessionEngineServer({ token: 'a'.repeat(64), build: 'test', agentKeys: keys });
        const driverFor: DriverFor = (_r, _cwd, _thread, options) => {
            handed.push((options as { mcpServers?: readonly McpServer[] }).mcpServers ?? []);
            const factory: SessionDriverFactory = () => ({ start: () => {}, prompt: () => {}, kill: () => {}, get cliSessionId() { return null; } });
            return factory;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, ...server.hostOptions() });
        server.attach(host);
        const [hostSide, windowSide] = memoryPair();
        server.accept(hostSide);
        const client = new SessionEngineClient();
        await client.connect(windowSide, 'a'.repeat(64));
        return { client, host, handed, release, model, stores };
    }

    it('the write has not landed when the start arrives: the start waits, and the agent has its key', async () => {
        const { client, host, handed, release, model, stores } = await linked();
        const agent = record({ workspaceId: 'added' });
        // The registry's write as genie-host answers registry.write (registry-protocol.ts hostRegistryAnswers: stores.call).
        const write = stores.call('registry', 'changeWorkspaces', [{ add: [{ id: 'added', path: workspace }] }]);
        const started = client.start(agent, workspace);
        await new Promise((r) => setTimeout(r, 30));
        // CONTROL: the race is really on: the host does not know this workspace yet.
        expect(model.listWorkspaces().map((w) => w.id)).toEqual([]);
        expect(handed).toEqual([]);
        release();
        await write;
        expect(await started).toEqual({ ok: true });
        await until(() => handed.length === 1);
        expect(bearer(handed[0]!)).toContain('rpk_');
        expect(JSON.stringify(host.rowsFor(agent.id as AgentId))).not.toMatch(/workspace or Tynn project link is unavailable/);
        expect(host.refusals.has(agent.id as AgentId)).toBe(false);
        await host.stopAll();
    });

    it('a workspace nobody ever added is still refused, once nothing is in flight', async () => {
        const { host, handed, release } = await linked();
        release();
        const agent = record({ workspaceId: 'never-added' });
        await host.start(agent, workspace);
        await new Promise((r) => setTimeout(r, 40));
        expect(handed).toEqual([]);
        await host.stopAll();
    });
});
