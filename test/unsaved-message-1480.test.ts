import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, threadKeyFor, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { heldPrompts, promptDeliveries } from '../src/core/prompt-delivery.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { openAgentThread, ThreadStore } from '../src/core/thread-store.js';
import { readOwedRows, unsavedRowsOf } from '../src/core/unsaved-chat.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { besideTheDisk, readLimitInRealTime } from './helpers/disk-and-clock.js';

/**
 * A MESSAGE FOR AN AGENT THAT MOVES WHILE ITS CHAT CANNOT BE WRITTEN (Tynn #1480). An idle agent moves with its next message. When another
 * program held the chat's file just then, the message was in no file yet, the hand-over to the new run read only the file, and the agent never
 * got it: it stood in the chat later, and nobody was to send it. Now the new run gets what waits to be written too, each message once.
 *
 * The clock is faked for setTimeout only. Fixtures name no person.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-148014801480';
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
const COOLED_MS = 16_000;
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');
const textOf = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));
const build = { sessionUpdate: 'tool_call', toolCallId: 'build', name: 'Bash', title: 'Bash', kind: 'execute', status: 'in_progress', rawInput: { command: 'npm run build' } };
const built = { sessionUpdate: 'tool_call_update', toolCallId: 'build', status: 'completed', rawOutput: 'done' };

interface Run { readonly account: string | undefined; readonly prompts: string[]; readonly events: DriverEvents }

/** Windows' answer while another program has the chat's file: no row can be added to it. */
const file = { refusing: false, refused: 0, /** Free again after so many refusals. */ until: Infinity };
const fsp = createRequire(import.meta.url)('node:fs/promises') as Record<string, (...args: unknown[]) => Promise<unknown>>;
const open = fsp['open']!;

describe('a message for an agent that moves while its chat cannot be written', { timeout: 60_000 }, () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    const step = async (ms: number) => { for (let at = 0; at < ms; at += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); } };
    const comes = async (done: () => boolean) => { await besideTheDisk(step, done); expect(done()).toBe(true); };
    /** `ms` of the clock, and the disk with it. */
    const goesOn = async (ms: number) => { for (let at = 0; at < ms; at += 500) { await step(500); await besideTheDisk(step, () => false, 1); } };
    /** Genie ends: its agents stop, and what can be written is written. */
    const ends = async () => {
        const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
        let on = true;
        void ended.catch(() => undefined).then(() => { on = false; });
        while (on) await step(50);
        await ended;
    };
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie-1480-unsaved-'));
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
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });
    afterEach(async () => {
        file.refusing = false;
        await ends();
        vi.useRealTimers();
        fsp['open'] = open; syncBuiltinESMExports();
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    function world() {
        const runs: Run[] = [], record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD, permissions: 'ask' };
        const id: AgentId = record.id;
        let active = A, host: SessionHost, processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 6_000_000 + runs.length + 1, run: Run = { account: extras?.account?.label, prompts: [], events };
            let running = false;
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { run.prompts.push(textOf(content)); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const genie = () => {
            host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, readLater: readLimitInRealTime, activeAccount: () => active, threadInAccount: () => 'present' });
            hosts.push(host);
            expect(host.start(record, dir)).toEqual({ ok: true });
        };
        genie();
        /** How often each run was given these words. */
        const given = (words: string) => runs.map((r) => r.prompts.join('\n').split(words).length - 1);
        const times = (words: string) => given(words).reduce((a, b) => a + b, 0);
        /** The turn that runs ends, and the agent comes to rest. */
        const finished = async () => { runs.at(-1)!.events.onTurnEnd?.(REPLIED); await step(COOLED_MS); };
        const switchTo = async (to: AccountRecord) => { active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null }); await step(1_000); };
        /** Restart, as the person presses it. */
        const restart = async () => {
            host.stop(id);
            const ended = host.ended(id); let on = true; void Promise.resolve(ended).then(() => { on = false; });
            while (on) await step(50);
            expect(host.start(record, dir)).toEqual({ ok: true });
            void host.deliverOwed(id);
        };
        return {
            runs, id, given, times, finished, switchTo, restart, host: () => host,
            /** Genie is updated: it ends, and the next one starts its agents again. */
            updated: async () => { await ends(); genie(); void host.deliverOwed(id); },
        };
    }
    type World = ReturnType<typeof world>;

    /** At rest on Account 1, or in the middle of a call there; Account 2 is the active one. */
    const switched = async (atWork: boolean): Promise<World> => {
        const w = world();
        w.host().prompt(w.id, 'work', 'you');
        await comes(() => w.times('work') === 1);
        await w.finished();
        if (atWork) { w.host().prompt(w.id, 'a long piece', 'you'); w.runs[0]!.events.onUpdate?.(build); }
        await w.switchTo(B);
        return w;
    };
    const sends = (w: World, words: string, atWork = false) => {
        expect(w.host().prompt(w.id, words, 'you')).toBe(true);
        if (atWork) w.runs[0]!.events.onUpdate?.(built);
    };
    const inTheFile = async (w: World, words: string): Promise<string | undefined> => {
        const { rows } = await readOwedRows(new ThreadStore(sessionsDir(dir)), w.id);
        return promptDeliveries(rows).get(heldPrompts(rows).find((p) => p.text === words)?.id ?? '');
    };

    describe.each([['at rest', false], ['at work', true]])('%s', (_when, atWork) => {
        it('gets it on the new account while the file is still held, and it is in the chat once the file is free', async () => {
            const w = await switched(atWork);
            file.refusing = true;
            sends(w, 'the next thing', atWork);
            await comes(() => w.times('the next thing') === 1);
            expect(w.given('the next thing')).toEqual([0, 1]);
            expect(w.runs[1]!.account).toBe('Account 2');
            await goesOn(20_000);
            expect([file.refused > 4, w.host().probe(w.id)?.notSaved !== null]).toEqual([true, true]);
            file.refusing = false;
            await w.finished();
            await goesOn(40_000);
            expect(w.given('the next thing')).toEqual([0, 1]);
            expect(await inTheFile(w, 'the next thing')).toBe('sent');
        });

        // Free again after the 1st, 2nd … refusal: before the hand-over reads the chat, while it does, and after it.
        it.each(Array.from({ length: 14 }, (_, n) => n + 1))('free again after %i refusals: once, and not again by a second move, a Restart or an update of Genie', async (until) => {
            const w = await switched(atWork);
            Object.assign(file, { refusing: true, until });
            sends(w, 'the next thing', atWork);
            await comes(() => w.times('the next thing') === 1);
            await w.finished();
            await w.switchTo(A);
            sends(w, 'one more');
            await comes(() => w.times('one more') === 1);
            await w.finished();
            expect(w.runs.map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1']);
            file.refusing = false;
            await goesOn(20_000);
            await w.restart();
            await goesOn(5_000);
            await w.updated();
            await goesOn(5_000);
            expect(w.runs).toHaveLength(5);
            expect([w.given('the next thing'), w.given('one more')]).toEqual([[0, 1, 0, 0, 0], [0, 0, 1, 0, 0]]);
        });

        it('Restart while the file is still held: it has it, once', async () => {
            const w = await switched(atWork);
            file.refusing = true;
            sends(w, 'the next thing', atWork);
            await w.restart();
            await comes(() => w.times('the next thing') === 1);
            await w.finished();
            file.refusing = false;
            await goesOn(40_000);
            await w.updated();
            await goesOn(5_000);
            expect(w.times('the next thing')).toBe(1);
        });
    });

    it('three messages, one before the file was held and two while it is: all of them, once each, in order', async () => {
        const w = await switched(false);
        sends(w, 'first of all');
        file.refusing = true;
        sends(w, 'then the second');
        sends(w, 'and the third');
        await comes(() => w.times('and the third') === 1);
        expect(w.runs[1]!.prompts.join('\n')).toMatch(/first of all[^]*then the second[^]*and the third/);
        await w.finished();
        file.refusing = false;
        await goesOn(40_000);
        expect(['first of all', 'then the second', 'and the third'].map((words) => w.given(words))).toEqual([[0, 1], [0, 1], [0, 1]]);
    });

    it('one taken back while the file is held is given to nobody', async () => {
        const w = await switched(true);
        file.refusing = true;
        expect(w.host().prompt(w.id, 'the next thing', 'you')).toBe(true);
        await goesOn(6_000);
        const [waiting] = w.host().queuedPromptIds(w.id);
        expect(w.host().withdrawQueued(w.id, waiting!, 'withdraw')).toEqual({ ok: true });
        w.runs[0]!.events.onUpdate?.(built);
        await comes(() => w.runs.length === 2);
        file.refusing = false;
        await goesOn(40_000);
        expect(w.times('the next thing')).toBe(0);
        expect(await inTheFile(w, 'the next thing')).toBe('withdrawn');
    });
});

describe('what an agent is owed, from its chat and from what still waits to be written there', () => {
    let dir: string;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1480-owed-')); });
    afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    const message = (id: string, text: string) => ({ kind: 'message', speaker: 'you', peerName: null, text, pending: { id, content: null } });
    const settled = (id: string, status: string) => ({ kind: 'prompt_delivery', id, status });
    const at = '2026-12-29T10:00:00.000Z';

    it('what waits is written while the file is read: it is missed by neither', async () => {
        const id = mintAgentId();
        let during: (() => Promise<unknown>) | null = null;
        class Read extends ThreadStore {
            override async *activeLinesFromEnd(key: string): AsyncGenerator<Buffer[]> {
                yield* super.activeLinesFromEnd(key);
                const then = during; during = null; await then?.();
            }
        }
        const store = new Read(dir);
        await openAgentThread(store, id).record([message('a', 'in the file'), settled('a', 'sent')]);
        const late = unsavedRowsOf(store, id);
        await late.add([{ message: message('b', 'waits'), at }, { message: settled('b', 'carried'), at }]);
        during = () => late.flush();
        const { rows } = await readOwedRows(store, id);
        expect(late.waiting).toBe(false);
        expect([...promptDeliveries(rows)]).toEqual([['a', 'sent'], ['b', 'carried']]);
        expect(heldPrompts(rows).map((p) => p.text)).toEqual(['in the file', 'waits']);
    });

    it('what waits comes after what the file has, so the newest word on a message counts', async () => {
        const id = mintAgentId(), store = new ThreadStore(dir);
        await openAgentThread(store, id).record([message('a', 'the next thing'), settled('a', 'carried')]);
        await unsavedRowsOf(store, id).add([{ message: settled('a', 'sent'), at }, { message: { kind: 'notice', level: 'info', message: 'not of a prompt' }, at }]);
        const { rows } = await readOwedRows(store, id);
        expect(promptDeliveries(rows).get('a')).toBe('sent');
        expect(rows.map((r) => r.event.kind)).toEqual(['message', 'prompt_delivery', 'prompt_delivery']);
        expect(await readFile(store.logFile(threadKeyFor(id)), 'utf8')).not.toContain('not of a prompt');
    });
});
