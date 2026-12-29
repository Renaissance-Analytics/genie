import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { AccountKeys } from '../src/main/account-keys.js';
import { ClaudeSignIns, type ClaudeSignInPorts } from '../src/main/claude-sign-ins.js';
import { Keychain, type KeyringModule } from '../src/main/keychain.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * AN IDLE AGENT AND AN ACCOUNT WITH AN API KEY (Tynn #1480 with #1452). It moves with its next work, long after the switch: the key is read
 * then, of the account it moves to, and it takes none along. "Remove" moves the idle agents out before the key is deleted, and deletes
 * nothing while one is still there.
 *
 * The clock is faked for setTimeout only. The keychain is a stand-in, and every key is made up: none has ever been one.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1452aaaa1480';
const KEYS = { 2: 'made-up-key-two-1480', 3: 'made-up-key-three-1480' } as const;
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
const COOLED_MS = 16_000;
const acct = (n: string, method: 'key' | 'subscription'): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method,
});
/** One with a sign-in, and two with a key each. */
const SIGNED = acct('1', 'subscription'), WORK = acct('2', 'key'), OTHER = acct('3', 'key');
const textOf = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));

interface Run { readonly account: string | undefined; readonly key: string | null; readonly resume: string | null; readonly prompts: unknown[]; readonly events: DriverEvents }

const realTimeout = setTimeout;
const disk = (ms = 5) => new Promise((r) => { realTimeout(r, ms); });
const step = async (ms: number) => { for (let at = 0; at < ms; at += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); } };
/** The clock goes on beside the disk, 40 s at the most, and then only the disk. */
const comes = async (done: () => boolean) => { for (let i = 0, end = Date.now() + 15_000; !done() && Date.now() < end; i += 1) { if (i < 800) await step(50); await disk(); } expect(done()).toBe(true); };

describe('an agent that does nothing, and an account with an API key', { timeout: 60_000 }, () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1480-key-')); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
    afterEach(async () => {
        const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
        let on = true;
        void ended.catch(() => undefined).then(() => { on = false; });
        while (on) await step(50);
        vi.useRealTimers();
        await ended;
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    async function world(first: AccountRecord, over: { readonly failOn?: () => string | null } = {}) {
        const accounts = [SIGNED, WORK, OTHER], kept = new Map<string, string>(), events: string[] = [];
        let active = first, locked = false, processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const answer = <T>(what: () => T): Promise<T> => (locked ? Promise.reject(new Error('locked')) : Promise.resolve(what()));
        class AsyncEntry {
            readonly #name: string;
            constructor(_service: string, name: string) { this.#name = name; }
            getPassword() { return answer(() => { events.push(`read ${this.#name.slice(-1)}`); return kept.get(this.#name) ?? null; }); }
            setPassword(value: string) { return answer(() => { kept.set(this.#name, value); }); }
            deletePassword() { return answer(() => { events.push(`key ${this.#name.slice(-1)} deleted`); return kept.delete(this.#name); }); }
        }
        for (const [n, key] of Object.entries(KEYS)) kept.set(`account/key/account_${n.repeat(32)}`, key);
        const keys = new AccountKeys({ secrets: new Keychain(async () => ({ AsyncEntry }) as unknown as KeyringModule), backend: 'os', add: async () => WORK, get: (id) => accounts.find((a) => a.id === id) ?? null, changed: () => {} });
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const runs: Run[] = [];
        const driverFor: DriverFor = (_agent, _cwd, resume, extras) => ({ events: heard }) => {
            const pid = process.pid + 6_000_000 + runs.length + 1, on = extras?.account?.label;
            let running = false;
            const run: Run = { account: on, key: extras?.accountKey?.() ?? null, resume, prompts: [], events: heard };
            runs.push(run);
            events.push(`started on ${on?.slice(-1)}`);
            const driver: SessionDriver = {
                start: () => { if (over.failOn?.() === on) throw new Error('its command was not found'); running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { run.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, threadInAccount: () => 'present', prepareMcpServers: async () => [], accountKey: (account) => keys.forLaunch(account) });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD, permissions: 'ask' };
        const id: AgentId = record.id;
        expect(host.start(record, dir)).toEqual({ ok: true });
        await comes(() => runs.length === 1 && host.probe(id)?.running === true);
        host.prompt(id, 'work', 'you');
        await comes(() => runs[0]!.prompts.length === 1);
        const finished = async () => { runs.at(-1)!.events.onTurnEnd?.(REPLIED); await step(COOLED_MS); };
        const switchTo = async (to: AccountRecord) => { active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null }); await step(5_000); };
        const signIns = new ClaudeSignIns({
            get: (which: string) => accounts.find((a) => a.id === which) ?? null, activeId: () => active.id, forget: async () => { events.push('forgotten'); }, removeDir: () => { events.push('folder gone'); return { ok: true }; },
            changed: () => {}, tell: () => {}, platform: 'linux', logout: async () => { events.push('logout'); }, describe: async () => ({ signedIn: false }), agents: () => 1,
            inUse: (at: string) => host.runningIn(at), moveOut: (at: string) => host.leaveFolder(at), takeOversIn: () => 0, dropKey: (which: string) => keys.drop(which),
        } as unknown as ClaudeSignInPorts);
        const remove = async (account: AccountRecord) => {
            let said: Awaited<ReturnType<ClaudeSignIns['signOut']>> | undefined;
            void signIns.signOut(account.id).then((r) => { said = r; });
            await comes(() => said !== undefined);
            return said;
        };
        /** Every run, by its account's number, its key and its conversation. */
        const where = () => runs.map((r) => [r.account?.slice(-1), r.key, r.resume]);
        const times = (text: string) => runs.flatMap((r) => r.prompts.filter((p) => textOf(p).includes(text)).map(() => r.account?.slice(-1)));
        return { host, id, runs, events, kept, finished, switchTo, remove, where, times, lock: () => { locked = true; } };
    }

    it('a switch to it: nothing starts and no key is read; its next work starts there with that key, on the same conversation', async () => {
        const w = await world(SIGNED);
        await w.finished();
        await w.switchTo(WORK);
        expect([w.where(), w.events]).toEqual([[['1', null, THREAD]], ['started on 1']]);
        w.host.prompt(w.id, 'the next thing', 'you');
        await comes(() => w.times('the next thing').length > 0);
        await step(5_000);
        expect(w.where()).toEqual([['1', null, THREAD], ['2', KEYS[2], THREAD]]);
        expect([w.times('the next thing'), w.events]).toEqual([['2'], ['started on 1', 'read 2', 'started on 2']]);
    });

    it('a switch away from it: its next work starts with no key, or with the key of the account it goes to', async () => {
        const w = await world(WORK);
        await w.finished();
        await w.switchTo(OTHER);
        w.host.prompt(w.id, 'the next thing', 'you');
        await comes(() => w.times('the next thing').length > 0);
        await w.finished();
        await w.switchTo(SIGNED);
        expect(w.runs).toHaveLength(2);
        w.host.prompt(w.id, 'the last thing', 'you');
        await comes(() => w.times('the last thing').length > 0);
        await step(5_000);
        expect(w.where()).toEqual([['2', KEYS[2], THREAD], ['3', KEYS[3], THREAD], ['1', null, THREAD]]);
        expect([w.times('the next thing'), w.times('the last thing')]).toEqual([['3'], ['1']]);
    });

    it('the keychain is locked by then: nothing starts on that account, and its message reaches it once where it was', async () => {
        const w = await world(SIGNED);
        await w.finished();
        await w.switchTo(WORK);
        w.lock();
        w.host.prompt(w.id, 'the next thing', 'you');
        await comes(() => w.times('the next thing').length > 0);
        await step(5_000);
        expect(new Set(w.where().map(([on, key]) => `${on} ${key}`))).toEqual(new Set(['1 null']));
        expect(w.times('the next thing')).toEqual(['1']);
    });

    it('Remove: the idle agent moves out first, and only then is the key deleted', async () => {
        const w = await world(WORK);
        await w.finished();
        await w.switchTo(SIGNED);
        w.events.splice(0);
        expect(await w.remove(WORK)).toEqual({ ok: true });
        expect(w.events).toEqual(['started on 1', 'key 2 deleted', 'folder gone', 'forgotten']);
        expect([w.where().at(-1), w.runs.at(-1)!.prompts, w.host.runningIn(WORK.configDir!)]).toEqual([['1', null, THREAD], [], 0]);
    });

    it('Remove while it works there: refused, nothing moves, and the key is kept', async () => {
        const w = await world(WORK);
        w.runs[0]!.events.onUpdate?.({ sessionUpdate: 'tool_call', toolCallId: 'build', name: 'Bash', title: 'Bash', kind: 'execute', status: 'in_progress', rawInput: { command: 'npm run build' } });
        await w.switchTo(SIGNED);
        w.events.splice(0);
        expect(await w.remove(WORK)).toEqual({ ok: false, reason: expect.stringContaining('still using this account') });
        expect([w.events, w.kept.get(`account/key/${WORK.id}`), w.runs.length]).toEqual([[], KEYS[2], 1]);
    });

    it('Remove when it cannot start on the other account: it is back on the key, which is kept, and the row names it', async () => {
        let fails = false;
        const w = await world(WORK, { failOn: () => (fails ? SIGNED.label : null) });
        await w.finished();
        await w.switchTo(SIGNED);
        fails = true;
        expect(await w.remove(WORK)).toEqual({ ok: false, reason: expect.stringMatching(/was not removed: .* could not move off it/) });
        expect([w.where().at(-1), w.kept.get(`account/key/${WORK.id}`)]).toEqual([['2', KEYS[2], THREAD], KEYS[2]]);
        expect(w.events).not.toContain('key 2 deleted');
    });
});
