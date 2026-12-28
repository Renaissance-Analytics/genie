import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * A CHAT IS THE MACHINE'S, NEVER AN ACCOUNT'S (Tynn #1244; the owner: "the chat history does not belong to any accounts. It belongs to
 * the machine they run on."). A start used to look for the account whose history held the conversation and run there (Tynn #1131). Now
 * it always runs on the active account: Genie first makes the chat reachable from that account's folder (`chatReady`), then looks. A
 * chat that is nowhere on the machine starts a new one (Tynn #1230), never `--resume`, which ends Claude Code at once with "No
 * conversation found". What such a new chat is given of the earlier one: test/chats-machine-1244.test.ts.
 *
 * And the header's Resume now opens the hold of the account the agent is ON, not the active one's (Tynn #1131).
 */

const THREAD = '7d1c2b3a-4e5f-4a6b-8c7d-11310000aaaa';
const acct = (suffix: string, configDir: string): AccountRecord => ({
    id: `account_${suffix.repeat(32)}`, provider: 'claude', label: `Account ${suffix}`, labelEdited: false, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-18T00:00:00Z', configDir, method: 'subscription',
});
const A = acct('1', '/genie/accounts/claude/a');
const B = acct('2', '/genie/accounts/claude/b');
const WHY_B = 'Genie could not look for its chat on this computer';

interface Driver { events: DriverEvents; account: AccountRecord | undefined; resume: string | null; killed: boolean }

describe('a start goes on with the chat on the active account, whichever it was made on', () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1131-resume-')); });
    afterEach(async () => {
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    /** B is active; `has` says what a look through each folder finds. `chatReady` does what the real one does: it makes the chat reachable from there. */
    function world(has: Record<string, 'present' | 'absent' | 'indeterminate'>, threadId: string | null = THREAD) {
        const drivers: Driver[] = [];
        const probed: Array<string | null> = [], order: string[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = (_agent, _cwd, resume, extras) => ({ events }) => {
            const pid = process.pid + 4_000_000 + drivers.length + 1;
            let running = false;
            const d: Driver = { events, account: extras?.account, resume: resume ?? null, killed: false };
            drivers.push(d);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); },
                prompt: () => {},
                cancel: () => Promise.resolve(),
                kill: () => { d.killed = true; running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; },
                get cliSessionId() { return threadId; },
            };
            return driver;
        };
        const hold: { words: string | null } = { words: null };
        const host = new SessionHost({
            launchHeld: () => hold.words,
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0,
            activeAccount: () => B,
            chatReady: (r, account) => { order.push(`ready ${account.label} ${r.threadId}`); if (Object.values(has).includes('present') && has[account.configDir!] === 'absent') has[account.configDir!] = 'present'; },
            threadInAccount: (_thread, configDir) => { order.push('looked'); probed.push(configDir); return has[configDir ?? ''] ?? 'absent'; },
        });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId, lastTurn: 3 };
        return { host, record, drivers, probed, hold, order };
    }
    it('made on another account: the agent runs on the ACTIVE one, on its own chat, made reachable before it is looked for', async () => {
        const w = world({ [A.configDir!]: 'present', [B.configDir!]: 'absent' });
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect([w.drivers[0]!.account?.id, w.drivers[0]!.resume]).toEqual([B.id, THREAD]);
        expect(w.order).toEqual([`ready Account 2 ${THREAD}`, 'looked']);
        expect(w.probed).toEqual([B.configDir]);
    });

    it('and nothing says it stays anywhere: not its header, not the panel; there is nothing to restart elsewhere', async () => {
        const w = world({ [A.configDir!]: 'present', [B.configDir!]: 'absent' });
        w.host.start(w.record, dir);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.host.probe(w.record.id)?.account).toEqual({ id: B.id, label: 'Account 2' });
        expect(w.host.stillOn('claude')).toEqual([]);
        expect(w.host.moveNow('claude', w.record.id, { fresh: true })).toBe(0);
        expect(said(w)).toEqual([]);
    });

    it('a Restart starts it on the active account again, on the same chat', async () => {
        const w = world({ [A.configDir!]: 'present', [B.configDir!]: 'absent' });
        w.host.start(w.record, dir);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        w.host.stop(w.record.id, { graceful: false });
        await w.host.ended(w.record.id);
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        expect([w.drivers[1]!.account?.id, w.drivers[1]!.resume]).toEqual([B.id, THREAD]);
    });

    /** The warnings in the agent's chat. */
    const said = (w: { host: SessionHost; record: AgentRecord }) => w.host.rowsFor(w.record.id).flatMap((r) => (r.event.kind === 'notice' && r.event.level === 'warning' ? [r.event.message] : []));

    it('nowhere on the machine (Tynn #1230): the agent starts on the active account with a NEW chat, and its chat says so', async () => {
        const w = world({ [A.configDir!]: 'absent', [B.configDir!]: 'absent' });
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.account?.id).toBe(B.id);
        // Never `--resume` of a conversation that is nowhere: Claude Code ends that run at once (Tynn #1131).
        expect(w.drivers[0]!.resume).toBeNull();
        expect(w.host.refusals.get(w.record.id)).toBeUndefined();
        await vi.waitFor(() => expect(said(w)).toEqual([
            'The earlier chat is no longer on this computer, so atlas started a new one. It does not remember what was said before.',
        ]));
    });

    it('and one held meanwhile (its CLI is being updated) says it when it does start, not before', async () => {
        const w = world({ [A.configDir!]: 'absent', [B.configDir!]: 'absent' });
        w.hold.words = 'Genie is updating Claude Code; this agent starts by itself when that is done.';
        expect(w.host.start(w.record, dir)).toEqual({ ok: false, reason: w.hold.words, held: true });
        expect(w.drivers).toEqual([]);
        w.hold.words = null;
        w.host.launchUnblocked();
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.resume).toBeNull();
        await vi.waitFor(() => expect(said(w)).toHaveLength(1));
    });

    it('CONTROL: a conversation that is there is resumed, and nothing is said about a new one', async () => {
        const w = world({ [A.configDir!]: 'absent', [B.configDir!]: 'present' });
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.resume).toBe(THREAD);
        await new Promise((res) => setTimeout(res, 20));
        expect(said(w)).toEqual([]);
    });

    it('CONTROL: it is there already: it resumes there, nothing said about staying', async () => {
        const w = world({ [A.configDir!]: 'absent', [B.configDir!]: 'present' });
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.account?.id).toBe(B.id);
        expect(w.drivers[0]!.resume).toBe(THREAD);
        expect(w.host.probe(w.record.id)?.account).toEqual({ id: B.id, label: 'Account 2' });
    });

    it('CONTROL: Genie cannot tell (an unreadable store): it resumes on the active account as before', async () => {
        const w = world({ [A.configDir!]: 'present', [B.configDir!]: 'indeterminate' });
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.account?.id).toBe(B.id);
        expect(w.drivers[0]!.resume).toBe(THREAD);
    });

    it('CONTROL: an agent with no chat yet starts on the active account; no store is asked', async () => {
        const w = world({}, null);
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        expect(w.drivers[0]!.account?.id).toBe(B.id);
        expect(w.drivers[0]!.resume).toBeNull();
        expect(w.probed).toEqual([]);
    });
});

describe('Resume now opens the hold of the account the agent is on (#1131)', () => {
    it('the agent\'s Resume now names the account its session runs on, not only the provider', async () => {
        const resumed: Array<{ provider: string; accountId: string | undefined }> = [];
        const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        const deps = {
            find: (id: string) => (id === record.id ? record : null),
            detailFor: (id: string) => (id === record.id ? { agent: record, session: { running: true, account: { id: A.id, label: 'Account 1', stays: { id: B.id, label: 'Account 2', why: WHY_B } } }, rows: [] } : null),
            host: { resumeLimit: (provider: string, accountId?: string) => { resumed.push({ provider, accountId }); } },
        } as unknown as HostApiDeps;
        const api = buildHostApi(deps);
        expect(await api.invoke('resumeLimit', [record.id])).toEqual({ ok: true });
        expect(resumed).toEqual([{ provider: 'claude', accountId: A.id }]);
    });

    it('the host\'s own Resume now for an agent (Flows, the tray) names the account it is on too', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).not.toContain('resumeAgentLimit: id => { const record = hostRegistry.find(id); if (record) host.resumeLimit(record.provider); }');
        expect(host).toMatch(/resumeAgentLimit: id => \{ const record = hostRegistry\.find\(id\); if \(record\) host\.resumeLimit\(record\.provider, host\.probe\(id as AgentId\)\?\.account\?\.id\); \}/);
    });
});
