import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { buildCarryOver, CARRY_OVER_CHARS, CARRY_OVER_TURNS, carriedLabel, GENIE_RECORD, newChatWords, RECORD_CHARS, RECORD_TURNS, type CarryOver } from '../src/core/carry-over.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AccountsHost } from '../src/main/accounts-host.js';
import { AgentChats, bringChat, chatIn, joinChats, type ChatProvider } from '../src/main/agent-chats.js';
import { removeAccountDir } from '../src/main/claude-account-dirs.js';
import { removeCodexAccountDir } from '../src/main/codex-account-dirs.js';
import { CODEX_LOOK_FOLDERS, codexThreadIn } from '../src/main/codex-threads.js';
import { realThreadInAccount, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { TakeOverHost } from '../src/main/take-over-host.js';

/**
 * CHATS BELONG TO THE MACHINE, NEVER TO AN ACCOUNT (Tynn #1244; the owner: "the chat history does not belong to any accounts. It
 * belongs to the machine they run on."). An agent goes on with its chat on whichever account is active: every account's folder leads
 * to the machine's chats, and one that does not is put right before the agent starts. A chat whose file is gone is no refusal and no
 * blank page: the new one opens with what Genie itself recorded of it. Fixtures name no person.
 */
const THREAD = '7d1c2b3a-4e5f-4a6b-8c7d-12440000aaaa';
const OTHER = '7d1c2b3a-4e5f-4a6b-8c7d-12440000bbbb';
const LINK = process.platform === 'win32' ? 'junction' as const : 'dir' as const;
const src = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
let dir: string;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1244-'))); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const read = (path: string) => readFileSync(path, 'utf8');
const unlink = (path: string) => { try { unlinkSync(path); } catch { rmdirSync(path); } };
const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
/** Where each CLI keeps a chat, below its folder of chats. */
const FILE: Record<ChatProvider, string> = { claude: join('-orbit', `${THREAD}.jsonl`), codex: join('2026', '12', '20', `rollout-2026-12-20T09-00-00-${THREAD}.jsonl`) };

describe('an account\'s folder is joined to the machine\'s chats again', () => {
    let root: string, own: string, store: string;
    beforeEach(() => {
        root = join(dir, 'accounts'); own = join(root, `account_${'a'.repeat(32)}`); store = join(dir, 'home', 'projects');
        mkdirSync(own, { recursive: true });
    });
    const join_ = () => { joinChats(own, root, { projects: store }); };

    it('chats of its own (its CLI ran while the link was missing) are set aside whole, in the same folder; a second time beside the first', () => {
        put(join(own, 'projects', '-orbit', 'a.jsonl'), 'first');
        join_();
        expect(existsSync(join(own, 'projects'))).toBe(false);
        expect(read(join(own, 'projects-own', '-orbit', 'a.jsonl'))).toBe('first');
        put(join(own, 'projects', '-orbit', 'a.jsonl'), 'second');
        join_();
        expect([read(join(own, 'projects-own', '-orbit', 'a.jsonl')), read(join(own, 'projects-own-2', '-orbit', 'a.jsonl'))]).toEqual(['first', 'second']);
    });

    it('a link that leads somewhere else, or nowhere, is set aside; the other place is not touched', () => {
        put(join(dir, 'elsewhere', '-orbit', 'a.jsonl'), 'theirs');
        symlinkSync(join(dir, 'elsewhere'), join(own, 'projects'), LINK);
        join_();
        expect([existsSync(join(own, 'projects')), isLink(join(own, 'projects-own')), read(join(dir, 'elsewhere', '-orbit', 'a.jsonl'))]).toEqual([false, true, 'theirs']);
        symlinkSync(join(dir, 'gone'), join(own, 'projects'), LINK);
        join_();
        expect([isLink(join(own, 'projects')), isLink(join(own, 'projects-own-2'))]).toEqual([false, true]);
    });

    it('an empty folder just goes', () => {
        mkdirSync(join(own, 'projects'));
        join_();
        expect(readdirSync(own)).toEqual([]);
    });

    it('CONTROL: the right link, a file, and a folder Genie did not make for an account are left as they are', () => {
        put(join(store, '-orbit', 'a.jsonl'), 'everyone\'s');
        symlinkSync(store, join(own, 'projects'), LINK);
        join_();
        expect([readdirSync(own), isLink(join(own, 'projects'))]).toEqual([['projects'], true]);
        unlink(join(own, 'projects')); put(join(own, 'projects'), 'a file');
        join_();
        expect(read(join(own, 'projects'))).toBe('a file');
        for (const other of [join(root, 'mine'), join(dir, `account_${'b'.repeat(32)}`)]) {
            put(join(other, 'projects', 'a.jsonl'), 'kept');
            joinChats(other, root, { projects: store });
            expect(read(join(other, 'projects', 'a.jsonl'))).toBe('kept');
        }
    });
});

describe('a chat left elsewhere is put where its CLI looks', () => {
    const into = () => join(dir, 'into'), from = () => join(dir, 'from');

    it.each(['claude', 'codex'] as const)('%s: the same file, under the same name below the folder', (provider) => {
        put(join(from(), FILE[provider]), 'the chat');
        expect(chatIn(provider, THREAD, into())).toBeNull();
        expect(bringChat(provider, THREAD, into(), [into(), from()])).toBe('brought');
        expect(chatIn(provider, THREAD, into())).toBe(FILE[provider]);
        expect(statSync(join(into(), FILE[provider])).ino).toBe(statSync(join(from(), FILE[provider])).ino);
        expect(bringChat(provider, THREAD, into(), [from()])).toBe('there');
    });

    it('Claude Code\'s folder beside the chat comes too, and the chat itself last', () => {
        put(join(from(), FILE.claude), 'the chat');
        put(join(from(), '-orbit', THREAD, 'subagents', 'one.jsonl'), 'a subagent');
        const order: string[] = [];
        bringChat('claude', THREAD, into(), [from()], (a, b) => { order.push(String(b)); writeFileSync(b, readFileSync(a)); });
        expect(order).toEqual([join(into(), '-orbit', THREAD, 'subagents', 'one.jsonl'), join(into(), FILE.claude)]);
    });

    it('on another disk, where no hard link can be made, it is copied whole, with nothing left over', () => {
        put(join(from(), FILE.claude), 'the chat');
        expect(bringChat('claude', THREAD, into(), [from()], () => { throw Object.assign(new Error('no'), { code: 'EXDEV' }); })).toBe('brought');
        expect(read(join(into(), FILE.claude))).toBe('the chat');
        expect(readdirSync(join(into(), '-orbit'))).toEqual([`${THREAD}.jsonl`]);
    });

    it('CONTROL: another chat is not taken for it, an id of another form is not looked for, and nowhere is gone', () => {
        put(join(from(), '-orbit', `${OTHER}.jsonl`), 'another');
        expect(bringChat('claude', THREAD, into(), [from()])).toBe('gone');
        expect(chatIn('claude', '../from/-orbit/x', into())).toBeNull();
        expect(existsSync(into())).toBe(false);
    });
});

describe('a long history is looked through on the host\'s loop, so the look is short', () => {
    /** A Codex id made at noon of that day: its first 48 bits are the time. */
    const idOf = (y: number, m: number, d: number) => { const t = new Date(y, m - 1, d, 12).getTime().toString(16).padStart(12, '0'); return `${t.slice(0, 8)}-${t.slice(8)}-7a6b-8c7d-12440000cccc`; };
    const days = (root: string, count: number, from = new Date(2026, 11, 20)) => {
        for (let n = 0; n < count; n += 1) {
            const at = new Date(from.getFullYear(), from.getMonth(), from.getDate() - n);
            mkdirSync(join(root, String(at.getFullYear()), String(at.getMonth() + 1).padStart(2, '0'), String(at.getDate()).padStart(2, '0')), { recursive: true });
        }
    };
    const counted = () => { const seen: string[] = []; return { seen, read: (path: string) => { seen.push(path); return readdirSync(path, { withFileTypes: true }); } }; };

    it('codex: a chat over a year old, among a folder a day, is found by its own day: one folder read', () => {
        const root = join(dir, 'sessions'), id = idOf(2025, 11, 3);
        days(root, 420);
        put(join(root, '2025', '11', '03', `rollout-2025-11-03T12-00-00-${id}.jsonl`), '');
        const { seen, read: look } = counted();
        expect(chatIn('codex', id, root, look)).toBe(join('2025', '11', '03', `rollout-2025-11-03T12-00-00-${id}.jsonl`));
        expect(seen).toEqual([join(root, '2025', '11', '03')]);
    });

    it('codex: a chat that is nowhere costs a stated number of folders at the most, and a look not finished never says it is gone', () => {
        const home = join(dir, 'home'), root = join(home, 'sessions');
        days(root, CODEX_LOOK_FOLDERS + 60);
        const { seen, read: look } = counted();
        expect(chatIn('codex', THREAD, root, look)).toBeNull();
        expect(seen.length).toBe(CODEX_LOOK_FOLDERS);
        expect(codexThreadIn(THREAD, home)).toBe('indeterminate');
    });

    it('codex: CONTROL: under that number the whole history is looked through, and what is not there is absent', () => {
        const home = join(dir, 'home');
        days(join(home, 'sessions'), 40);
        expect(codexThreadIn(THREAD, home)).toBe('absent');
        put(join(home, 'sessions', '2026', '11', '15', `rollout-2026-11-15T09-00-00-${THREAD}.jsonl`), '');
        expect(codexThreadIn(THREAD, home)).toBe('present');
    });
});

describe('with the real account folders', () => {
    const homes = () => ({ claude: join(dir, 'home', '.claude'), codex: join(dir, 'home', '.codex') });
    async function book() {
        const accounts = await AccountsHost.open({ root: join(dir, 'genie'), legacyHomes: homes() });
        const add = (provider: ChatProvider, label: string) => (provider === 'claude' ? accounts.addClaude({ method: 'subscription', label }) : accounts.addCodex({ label }));
        const said: string[] = [];
        const chats = new AgentChats({
            places: (provider) => accounts.chatPlaces(provider),
            join: (a, free) => { if (a.provider === 'codex') accounts.prepareCodexDir(a.configDir!, free); else accounts.prepareClaudeDir(a.configDir!, free); },
            log: (line) => { said.push(line); },
        });
        return { accounts, chats, said, add };
    }
    const folder = { claude: 'projects', codex: 'sessions' } as const;
    /** The account's folder has chats of its own: its link was lost, and its CLI ran there. */
    const keepsOwn = (a: AccountRecord, provider: ChatProvider) => { const at = join(a.configDir!, folder[provider]); unlink(at); put(join(at, FILE[provider]), 'made there'); };

    it.each(['claude', 'codex'] as const)('%s: a chat made in one account\'s own folder is found from another\'s, and from the main one\'s', async (provider) => {
        const w = await book();
        const one = await w.add(provider, 'One'), two = await w.add(provider, 'Two');
        keepsOwn(one, provider);
        const look = (a: AccountRecord) => realThreadInAccount(THREAD, a.configDir ?? homes()[provider], provider);
        expect([look(one), look(two)]).toEqual(['present', 'absent']);
        w.chats.ready({ provider, threadId: THREAD }, two, true);
        expect(look(two)).toBe('present');
        // Its folder leads to the machine's chats, so the chat is among them now: every account finds it.
        expect(look(w.accounts.activeFor(provider))).toBe('present');
        // The one it was made on: joined again, its own copy set aside, the chat still found.
        w.chats.ready({ provider, threadId: THREAD }, one, true);
        expect([look(one), isLink(join(one.configDir!, folder[provider]))]).toEqual(['present', true]);
        expect(read(join(one.configDir!, `${folder[provider]}-own`, FILE[provider]))).toBe('made there');
        expect(w.said).toEqual(['chats: an agent\'s chat was put back where its CLI looks for it']);
    });

    it.each(['claude', 'codex'] as const)('%s: a link that is missing is made again before a start', async (provider) => {
        const w = await book();
        const one = await w.add(provider, 'One');
        put(join(homes()[provider], folder[provider], FILE[provider]), 'the machine\'s');
        unlink(join(one.configDir!, folder[provider]));
        w.chats.ready({ provider, threadId: THREAD }, one, false);
        expect(realThreadInAccount(THREAD, one.configDir!, provider)).toBe('present');
    });

    it('while something runs in that folder nothing in it is moved, and the chat is still reachable from it', async () => {
        const w = await book();
        const one = await w.add('claude', 'One');
        put(join(homes().claude, 'projects', FILE.claude), 'the machine\'s');
        unlink(join(one.configDir!, 'projects')); put(join(one.configDir!, 'projects', '-orbit', `${OTHER}.jsonl`), 'in use');
        w.chats.ready({ provider: 'claude', threadId: THREAD }, one, false);
        expect(read(join(one.configDir!, 'projects', '-orbit', `${OTHER}.jsonl`))).toBe('in use');
        expect(realThreadInAccount(THREAD, one.configDir!, 'claude')).toBe('present');
    });

    it('at the host\'s start every account\'s folder is joined again', async () => {
        const w = await book();
        const one = await w.add('claude', 'One'), two = await w.add('codex', 'Two');
        keepsOwn(one, 'claude'); keepsOwn(two, 'codex');
        w.accounts.syncClaudeDirs();
        expect(w.accounts.syncCodexDirs()).toEqual([]);
        expect([isLink(join(one.configDir!, 'projects')), isLink(join(two.configDir!, 'sessions'))]).toEqual([true, true]);
        // What was set aside is looked through too, so an agent's chat in it is not lost.
        w.chats.ready({ provider: 'claude', threadId: THREAD }, w.accounts.activeFor('claude'), false);
        w.chats.ready({ provider: 'codex', threadId: THREAD }, w.accounts.activeFor('codex'), false);
        expect([realThreadInAccount(THREAD, one.configDir!, 'claude'), realThreadInAccount(THREAD, two.configDir!, 'codex')]).toEqual(['present', 'present']);
    });

    it.each(['claude', 'codex'] as const)('%s: an account whose own chats were set aside is not deleted from disk', async (provider) => {
        const w = await book();
        const one = await w.add(provider, 'One');
        keepsOwn(one, provider);
        w.chats.ready({ provider, threadId: null }, one, true);
        const accounts = dirname(one.configDir!);
        const answer = provider === 'claude' ? await removeAccountDir(one.configDir!, accounts) : await removeCodexAccountDir(one.configDir!, accounts);
        expect(answer).toEqual({ ok: false, reason: 'There are chats in this account\'s folder that are nowhere else, so it is left on disk for you to keep or delete.' });
        expect(read(join(one.configDir!, `${folder[provider]}-own`, FILE[provider]))).toBe('made there');
    });

    it('whatever fails, a start is not stopped by it: it is logged, with no path in it', () => {
        const said: string[] = [];
        const chats = new AgentChats({ places: () => { throw Object.assign(new Error(dir), { code: 'EACCES' }); }, join: () => { throw new Error(dir); }, log: (l) => { said.push(l); } });
        expect(() => { chats.ready({ provider: 'claude', threadId: THREAD }, { configDir: join(dir, 'x') } as AccountRecord, true); }).not.toThrow();
        expect(said).toEqual(['chats: an account\'s folder could not be looked after: an error', 'chats: an agent\'s chat could not be looked after: EACCES']);
    });

    it('a machine whose chats were all cleaned away has none: absent; a store that is not there, or is no folder, is not known', () => {
        const home = join(dir, 'c');
        mkdirSync(home);
        expect(realThreadInAccount(THREAD, home)).toBe('indeterminate');
        mkdirSync(join(home, 'projects'));
        expect(realThreadInAccount(THREAD, home)).toBe('absent');
        rmdirSync(join(home, 'projects')); put(join(home, 'projects'), 'a file');
        expect(realThreadInAccount(THREAD, home)).toBe('indeterminate');
    });
});

/** Ends every host. While the clock is faked it goes on: a write waiting for the thread's lock waits on it, and would wait for ever on a clock put away. */
const endHosts = async (hosts: SessionHost[]): Promise<void> => {
    const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
    let on = true;
    void ended.catch(() => undefined).then(() => { on = false; });
    while (on && vi.isFakeTimers()) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
    vi.useRealTimers();
    await ended;
};

describe('a chat that is gone: the new one opens with what Genie recorded', { timeout: 30_000 }, () => {
    const hosts: SessionHost[] = [];
    afterEach(() => endHosts(hosts));
    interface Run { account: string | undefined; resume: string | null; prompts: unknown[]; events: DriverEvents; die: () => void }
    type Found = 'present' | 'absent' | 'indeterminate';
    const acct = (n: string, provider: string): AccountRecord => ({ id: `account_${n.repeat(32)}`, provider: provider as 'claude', label: `Account ${n}`, labelEdited: false, home: '/home/.claude', legacy: false,
        identity: { name: null, email: null, plan: null }, createdAt: '2026-12-23T00:00:00Z', configDir: `/genie/accounts/${n}` });

    function world(provider: 'claude' | 'codex' = 'claude') {
        const A = acct('1', provider), B = acct('2', provider);
        const w = { found: { [A.configDir!]: 'present', [B.configDir!]: 'present' } as Record<string, Found>, active: A, failOn: null as string | null, sent: 0, current: null as AgentRecord | null, ready: [] as unknown[][] };
        const runs: Run[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
        const driverFor: DriverFor = (_agent, _cwd, resume, extras) => ({ events }) => {
            const pid = process.pid + 5_000_000 + runs.length + 1;
            let running = false;
            const r: Run = { account: extras?.account?.id, resume: resume ?? null, prompts: [], events, die: () => { running = false; processes = processes.filter((p) => p.pid !== pid); } };
            runs.push(r);
            const driver: SessionDriver = {
                start: () => { if (w.failOn !== null && w.failOn === r.account) throw new Error('it did not come up'); running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { r.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { r.die(); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => w.active, threadInAccount: (_id, configDir) => w.found[configDir ?? ''] ?? 'absent', currentRecord: () => w.current, chatReady: (r, a, free) => { w.ready.push([r.threadId, a.label, free]); }, onCarryOverSent: () => { w.sent += 1; } });
        hosts.push(host);
        const id = mintAgentId();
        const record = (over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id, workspaceId: 'w', provider, name: 'atlas' }), threadId: THREAD, lastTurn: 1, ...over });
        const text = (n: number) => runs[n]!.prompts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p)));
        const notices = () => host.rowsFor(id).flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        /** What the agent's chat and work stream show: the earlier runs' rows too, where a move says that it restarts. */
        const shown = () => host.ledgerFor(id).flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        const gone = () => { for (const at of Object.keys(w.found)) w.found[at] = 'absent'; };
        const stop = async () => { host.stop(id, { graceful: false }); await host.ended(id); await host.settled(); };
        const reply = async (n: number, words: string) => {
            runs[n]!.events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
            runs[n]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' });
            await host.settled();
        };
        /** One turn said and answered on the first run, recorded by Genie. */
        const talk = async (over: Partial<AgentRecord> = {}) => {
            expect(host.start(record({ threadId: null, lastTurn: 0, ...over }), dir)).toEqual({ ok: true });
            expect(host.promptWith(id, 'Fix the login bug', [], 'you')).toEqual({ ok: true });
            await vi.waitFor(() => expect(runs[0]?.prompts).toHaveLength(1));
            await reply(0, 'Found it: the token is never refreshed.');
            // As the registry has it by then.
            w.current = record({ lastTurn: (over.lastTurn ?? 0) + 1 });
        };
        return Object.assign(w, { A, B, host, id, runs, record, text, notices, shown, gone, stop, reply, talk });
    }
    const HEAD = 'Conversation so far, from Genie\'s record:';
    const SAID = 'The earlier chat is no longer on this computer, so atlas started a new one. It starts with the last turn Genie recorded.';
    const ASKED = 'atlas started a new chat. It starts with the last turn Genie recorded.';
    const carriesTheRecord = (sent: string | undefined) => {
        expect(sent?.startsWith(HEAD)).toBe(true);
        expect(sent).toContain('Person: Fix the login bug');
        expect(sent).toContain('atlas: Found it: the token is never refreshed.');
    };

    it.each(['claude', 'codex'] as const)('%s: above the first message only, whoever sends it, and the chat says so', async (provider) => {
        const w = world(provider);
        await w.talk();
        await w.stop();
        w.gone();
        expect(w.host.start(w.record(), dir)).toEqual({ ok: true });
        expect(w.host.promptWith(w.id, 'Ship it', [], 'you')).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.runs[1]?.prompts).toHaveLength(1));
        expect(w.runs[1]!.resume).toBeNull();
        carriesTheRecord(w.text(1)[0]);
        expect(w.text(1)[0]!.endsWith('Ship it')).toBe(true);
        expect(w.notices()).toContain(SAID);
        // In the chat, where the person reads, not only in the work stream.
        expect(w.host.rowsFor(w.id).flatMap((r) => (r.event.kind === 'notice' && r.event.message === SAID ? [r.event.chat] : []))).toEqual([true]);
        // One line for it, which opens to the exact text the agent was given: no second one beside the message that carried it.
        const opened = w.host.rowsFor(w.id).flatMap((r) => (r.event.kind === 'notice' && r.event.carried ? [{ says: r.event.message, turns: r.event.carried.turns, text: r.event.carried.text }] : []));
        expect(opened.map((o) => [o.says, o.turns])).toEqual([[SAID, 1]]);
        carriesTheRecord(opened[0]!.text);
        expect(w.text(1)[0]!.startsWith(opened[0]!.text)).toBe(true);
        expect(w.notices().filter((n) => n.startsWith('Context carried'))).toEqual([]);
        // The person's own words are theirs alone, and the next message carries nothing.
        const yours = w.host.rowsFor(w.id).flatMap((r) => (r.event.kind === 'message' && r.event.speaker === 'you' ? [r.event.text] : []));
        expect(yours.at(-1)).toBe('Ship it');
        await w.reply(1, 'Shipped.');
        w.host.promptWith(w.id, 'And the docs', [], 'you');
        await vi.waitFor(() => expect(w.runs[1]!.prompts).toHaveLength(2));
        expect(w.text(1)[1]).toBe('And the docs');
    });

    it('the account\'s folder is put right before every start and every move; what is in the way is set aside only while nothing runs there', async () => {
        const w = world('codex');
        w.host.start(w.record(), dir);
        await vi.waitFor(() => expect(w.runs).toHaveLength(1));
        w.host.start({ ...w.record({ threadId: OTHER }), id: mintAgentId() }, dir);
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.ready).toEqual([[THREAD, 'Account 1', true], [OTHER, 'Account 1', false]]);
        w.active = w.B;
        w.host.moveNow('codex', w.id);
        await vi.waitFor(() => expect(w.runs).toHaveLength(3));
        await w.host.moved();
        expect(w.ready.slice(2)).toEqual([[THREAD, 'Account 2', true]]);
    });

    it('CONTROL: a chat that is there is resumed: nothing is read, carried or said', async () => {
        const w = world();
        await w.talk();
        await w.stop();
        const reads = vi.spyOn(w.host, 'historyRows');
        w.host.start(w.record(), dir);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.runs[1]?.prompts).toHaveLength(1));
        expect([w.runs[1]!.resume, w.text(1)[0], reads.mock.calls.length]).toEqual([THREAD, 'Ship it', 0]);
        expect(w.notices().join('\n')).not.toMatch(/new (one|chat)|Context carried/);
    });

    it('an agent nothing was ever said to: a new chat, with nothing to say about it', async () => {
        const w = world();
        w.gone();
        w.host.start(w.record({ lastTurn: 0 }), dir);
        w.host.promptWith(w.id, 'Hello', [], 'you');
        await vi.waitFor(() => expect(w.runs[0]?.prompts).toHaveLength(1));
        expect([w.runs[0]!.resume, w.text(0)[0]]).toEqual([null, 'Hello']);
        expect(w.notices()).toEqual([]);
    });

    it('back on a provider whose parked chat is gone: all of the record, not only what the switch held; that is cleared too', async () => {
        const w = world();
        await w.talk();
        await w.stop();
        w.gone();
        const held: CarryOver = { from: 'codex', turns: 1, of: 1, plan: false, text: 'Conversation so far, from codex:\nPerson: only the last bit' };
        w.host.start(w.record({ carryOver: held }), dir);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.runs[1]?.prompts).toHaveLength(1));
        carriesTheRecord(w.text(1)[0]);
        expect(w.text(1)[0]).not.toContain('from codex');
        await w.reply(1, 'Shipped.');
        expect(w.sent).toBe(1);
    });

    it('turns from before what was read are said to be left out', async () => {
        const w = world();
        await w.talk({ lastTurn: 4 });
        await w.stop();
        w.gone();
        w.host.start(w.record({ lastTurn: 5 }), dir);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.runs[1]?.prompts).toHaveLength(1));
        expect(w.text(1)[0]).toContain('Included: the last 1 turn (at most 100 turns and 60,000 characters); earlier turns were left out.');
    });

    it('a message waits until the record is read, and never for good: past 15 seconds it goes without, and the chat says that', async () => {
        const w = world();
        await w.talk();
        await w.stop();
        w.gone();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        vi.spyOn(w.host, 'historyRows').mockReturnValue(new Promise(() => {}));
        w.host.start(w.record(), dir);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.advanceTimersByTimeAsync(14_000);
        expect(w.runs[1]!.prompts).toEqual([]);
        await vi.advanceTimersByTimeAsync(1_500);
        await vi.waitFor(() => expect(w.text(1)).toEqual(['Ship it']));
        expect(w.notices()).toContain('The earlier chat is no longer on this computer, so atlas started a new one. It does not remember what was said before.');
    });

    it('a record that cannot be read holds nothing up either', async () => {
        const w = world();
        await w.talk();
        await w.stop();
        w.gone();
        vi.spyOn(w.host, 'historyRows').mockRejectedValue(new Error('unreadable'));
        w.host.start(w.record(), dir);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.runs[1]?.prompts).toHaveLength(1));
        expect(w.text(1)).toEqual(['Ship it']);
    });

    it.each(['claude', 'codex'] as const)('%s: a switch of account while it is gone: it moves, on a new chat with the record', async (provider) => {
        const w = world(provider);
        await w.talk();
        w.gone();
        w.active = w.B;
        expect(w.host.moveNow(provider)).toBe(1);
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        await w.host.moved();
        expect([w.runs[1]!.account, w.runs[1]!.resume]).toEqual([w.B.id, null]);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.text(1).some((t) => t.endsWith('Ship it'))).toBe(true));
        carriesTheRecord(w.text(1)[0]);
        await vi.waitFor(() => expect(w.notices()).toContain(SAID));
    });

    it('a switch for an agent nobody has spoken to: it moves, and only its steps are said, nothing of an earlier chat', async () => {
        const w = world();
        w.gone();
        w.host.start(w.record({ threadId: null, lastTurn: 0 }), dir);
        w.active = w.B;
        expect(w.host.moveNow('claude')).toBe(1);
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        await w.host.moved();
        expect([w.runs[1]!.account, w.runs[1]!.resume]).toEqual([w.B.id, null]);
        await vi.waitFor(() => expect(w.shown()).toEqual(['Restarting on Account 2.', 'Running on Account 2 now.']), { timeout: 10_000 });
    });

    it('a move that did not come up, its chat gone: back where it ran, with the record', async () => {
        const w = world();
        await w.talk();
        w.gone();
        w.active = w.B; w.failOn = w.B.id;
        w.host.moveNow('claude');
        await vi.waitFor(() => expect(w.runs).toHaveLength(3));
        await w.host.moved();
        expect([w.runs[2]!.account, w.runs[2]!.resume]).toEqual([w.A.id, null]);
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.text(2).some((t) => t.endsWith('Ship it'))).toBe(true));
        carriesTheRecord(w.text(2)[0]);
    });

    // WHAT A MOVE CUT, AND WHICH CHAT IT GOES ON IN (Tynn #1244 with #1248): the agent and the person are told the chat it really has.
    const SAME = 'on this same conversation', NEW = 'on a new conversation';
    const build = { sessionUpdate: 'tool_call', toolCallId: 'build', name: 'Bash', title: 'Bash', kind: 'execute', status: 'in_progress', rawInput: { command: 'npm run build' } };
    /** Spoken to once, and now in a turn, in a call that does not end. */
    const inACall = async (provider: 'claude' | 'codex' = 'claude') => {
        const w = world(provider);
        await w.talk();
        w.host.promptWith(w.id, 'Build it', [], 'you');
        await vi.waitFor(() => expect(w.runs[0]!.prompts).toHaveLength(2), { timeout: 10_000 });
        w.runs[0]!.events.onUpdate?.(build);
        return w;
    };

    it.each([
        ['claude', 'gone', null, NEW, 'Restarting on Account 2 with a new chat.'], ['codex', 'gone', null, NEW, 'Restarting on Account 2 with a new chat.'],
        ['claude', 'there', THREAD, SAME, 'Restarting on Account 2.'], ['codex', 'there', THREAD, SAME, 'Restarting on Account 2.'],
    ] as const)('%s, its chat %s, a call that does not end: cut after 30 seconds, and told which chat it goes on in', async (provider, chat, resume, on, step) => {
        const w = await inACall(provider);
        if (chat === 'gone') w.gone();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const pass = async (ms: number) => { for (let t = 0; t < ms && w.runs.length === 1; t += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); } };
        w.active = w.B;
        w.host.accountChanged(provider);
        await pass(29_000);
        expect(w.runs).toHaveLength(1);
        await pass(3_000);
        expect(w.runs.map((r) => [r.account, r.resume]).slice(1)).toEqual([[w.B.id, resume]]);
        await vi.waitFor(() => expect(w.text(1).join('\n')).toContain('npm run build'), { timeout: 10_000 });
        const told = w.text(1).join('\n');
        expect(told).toContain(on);
        expect(told).not.toContain(on === NEW ? SAME : NEW);
        expect(told.includes(HEAD)).toBe(chat === 'gone');
        if (chat === 'gone') carriesTheRecord(w.text(1)[0]);
        await vi.waitFor(() => expect(w.shown().filter((n) => n.startsWith('Restarting on'))).toEqual([step]), { timeout: 10_000 });
    });

    it.each([['gone', null, NEW], ['there', THREAD, SAME]] as const)('a move that did not come up, its chat %s: the run back where it was is told which chat it goes on in', async (chat, resume, on) => {
        const w = await inACall();
        if (chat === 'gone') w.gone();
        w.active = w.B; w.failOn = w.B.id;
        w.host.moveNow('claude');
        await vi.waitFor(() => expect(w.runs[2]?.prompts.length).toBeGreaterThan(0), { timeout: 10_000 });
        await w.host.moved();
        expect([w.runs[2]!.account, w.runs[2]!.resume]).toEqual([w.A.id, resume]);
        await vi.waitFor(() => expect(w.text(2).join('\n')).toContain(on), { timeout: 10_000 });
        expect(w.text(2).join('\n')).not.toContain(on === NEW ? SAME : NEW);
    });

    it('a new chat the person asked for that did not come up: back on its own chat, and told so', async () => {
        const w = await inACall();
        w.found[w.B.configDir!] = 'indeterminate';
        w.active = w.B; w.failOn = w.B.id;
        w.runs[0]!.events.onUpdate?.({ sessionUpdate: 'tool_call_update', toolCallId: 'build', status: 'completed', rawOutput: 'done' });
        w.host.accountChanged('claude');
        await vi.waitFor(() => expect(w.host.stillOn('claude')).toMatchObject([{ stays: 'Genie could not look for its chat on this computer' }]), { timeout: 10_000 });
        expect(w.host.moveNow('claude', w.id, { fresh: true })).toBe(1);
        await vi.waitFor(() => expect(w.runs[2]?.prompts.length).toBeGreaterThan(0), { timeout: 10_000 });
        await w.host.moved();
        expect([w.runs[2]!.account, w.runs[2]!.resume]).toEqual([w.A.id, THREAD]);
        await vi.waitFor(() => expect(w.text(2).join('\n')).toContain(SAME), { timeout: 10_000 });
        expect(w.text(2).join('\n')).not.toContain(NEW);
    });

    it('the person\'s own Restart onto a new chat has the record too, in words that do not say the old one is gone', async () => {
        const w = world('codex');
        await w.talk();
        w.found[w.B.configDir!] = 'indeterminate';
        w.active = w.B;
        w.host.accountChanged('codex');
        // It does nothing, so nothing was looked for yet (Tynn #1480): the person's Restart now does.
        expect(w.host.moveNow('codex', w.id)).toBe(1);
        await vi.waitFor(() => expect(w.host.stillOn('codex')).toMatchObject([{ stays: 'Genie could not look for its chat on this computer' }]));
        expect(w.notices().at(-1)).toMatch(/Its work is unchanged\. Restart on Account 2 now starts a new chat there with what Genie recorded\.$/);
        expect(w.host.moveNow('codex', w.id, { fresh: true })).toBe(1);
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        await w.host.moved();
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.text(1).some((t) => t.endsWith('Ship it'))).toBe(true));
        carriesTheRecord(w.text(1)[0]);
        await vi.waitFor(() => expect(w.notices()).toContain(ASKED));
        expect(w.notices()).not.toContain(SAID);
    });

    it.each([['a Restart', THREAD], ['its card\'s "Start a new conversation"', null]] as const)('Claude Code itself says there is none: %s opens a new one with the record, and once', async (_how, threadId) => {
        const w = world();
        await w.talk();
        await w.stop();
        w.host.start(w.record(), dir);
        await vi.waitFor(() => expect(w.runs).toHaveLength(2));
        expect(w.runs[1]!.resume).toBe(THREAD);
        w.runs[1]!.events.onStderr?.(`No conversation found with session ID: ${THREAD}`);
        w.runs[1]!.events.onProtocolError?.('Claude exited before permission-hook initialization completed');
        w.runs[1]!.die();
        w.runs[1]!.events.onExit?.(1, null);
        await vi.waitFor(() => expect(w.host.probe(w.id)?.failure).toBeTruthy());
        await w.stop();
        expect(w.host.start(w.record({ threadId }), dir)).toEqual({ ok: true });
        w.host.promptWith(w.id, 'Ship it', [], 'you');
        await vi.waitFor(() => expect(w.runs[2]?.prompts).toHaveLength(1));
        expect(w.runs[2]!.resume).toBeNull();
        carriesTheRecord(w.text(2)[0]);
        await w.stop();
        w.host.start(w.record({ threadId: OTHER }), dir);
        await vi.waitFor(() => expect(w.runs).toHaveLength(4));
        expect(w.runs[3]!.resume).toBe(OTHER);
    });
});

describe('what is carried, and what is said', () => {
    let n = 0;
    const row = (event: StreamEvent): TimedEvent => ({ id: `r${(n += 1)}`, event, at: 1_000 + n });
    const turns = (count: number, words = 'words') => Array.from({ length: count }, (_, i) => [row({ kind: 'turn', n: i + 1, by: 'you' }), row({ kind: 'message', speaker: 'you', peerName: null, text: `${words} ${i + 1}` })]).flat();
    const build = (rows: readonly TimedEvent[], more?: boolean) => buildCarryOver({ from: GENIE_RECORD, to: 'claude', agentName: 'atlas', rows, plan: [], since: null, maxTurns: RECORD_TURNS, maxChars: RECORD_CHARS, ...(more === undefined ? {} : { more }) })!;

    it('more than a switch carries, as this is all the agent has; the newest turns, within the size it names', () => {
        expect([RECORD_TURNS > CARRY_OVER_TURNS, RECORD_CHARS > CARRY_OVER_CHARS]).toEqual([true, true]);
        const many = build(turns(150));
        expect([many.turns, many.of]).toEqual([RECORD_TURNS, 150]);
        expect(many.text).toContain('Included: the last 100 of 150 turns (at most 100 turns and 60,000 characters); 50 earlier turns were left out.');
        expect([many.text.includes('words 150'), /words 50\n/.test(many.text)]).toEqual([true, false]);
        const long = build(turns(20, 'x'.repeat(10_000)));
        expect(long.text.length).toBeLessThanOrEqual(RECORD_CHARS);
        expect(long.text).toContain(' 20');
    });

    it('the agent is told what it is reading, and never that it was on another provider', () => {
        const text = build(turns(1)).text;
        expect(text).toContain('Your earlier chat could not be opened, so this is a new one. This is what Genie recorded of it');
        expect(text).not.toMatch(/continue it on|your conversation on/);
        expect(carriedLabel({ from: GENIE_RECORD, turns: 3 })).toBe('Context carried from Genie\'s record (3 turns)');
        expect(build(turns(2), true).text).toContain('Included: the last 2 turns (at most');
    });

    it('CONTROL: a switch of provider reads as it did', () => {
        const text = buildCarryOver({ from: 'claude', to: 'codex', agentName: 'atlas', rows: turns(1), plan: [], since: null })!.text;
        expect(text).toContain('Genie carried this from your conversation on claude, so you can continue it on codex.');
        expect(text).toContain('Included: all 1 turn (at most 40 turns and 24,000 characters).');
    });

    it.each([
        [{ gone: true, carried: { turns: 12 }, spoken: true }, 'The earlier chat is no longer on this computer, so atlas started a new one. It starts with the last 12 turns Genie recorded.'],
        [{ gone: false, carried: { turns: 1 }, spoken: true }, 'atlas started a new chat. It starts with the last turn Genie recorded.'],
        [{ gone: true, carried: { turns: 0 }, spoken: true }, 'The earlier chat is no longer on this computer, so atlas started a new one. It starts with the plan Genie recorded.'],
        [{ gone: true, carried: null, spoken: true }, 'The earlier chat is no longer on this computer, so atlas started a new one. It does not remember what was said before.'],
        [{ gone: true, carried: null, spoken: false }, null],
    ] as const)('the chat line for %j', (input, words) => {
        expect(newChatWords({ agentName: 'atlas', ...input })).toBe(words);
    });
});

describe('everywhere else an agent\'s chat is opened', () => {
    it('Take Over: its chat is put where the TUI looks before the TUI opens, on the main account too', () => {
        const order: string[] = [];
        let configDir: string | undefined = '/genie/accounts/claude/own';
        const host = new TakeOverHost({
            accountFor: () => ({ provider: 'claude', home: '/home/fixture/.claude', legacy: false, ...(configDir === undefined ? {} : { configDir }) }),
            chatReady: (record) => { order.push(`ready ${record.threadId}`); },
            terminals: { open: (() => { order.push('opened'); return { id: `term_${order.length}` }; }) as never, close: (() => true) as never, onData: () => () => {}, onExit: (() => () => {}) as never },
            openWindow: () => {},
        });
        const agent = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        expect(host.start(agent, '/work', 'claude')).toMatchObject({ ok: true });
        configDir = undefined;
        host.start({ ...agent, id: mintAgentId() }, '/work', 'claude');
        expect(order).toEqual([`ready ${THREAD}`, 'opened', `ready ${THREAD}`, 'opened']);
    });

    it('the host gives its sessions and Take Over the same one, and sets nothing aside in a folder that is in use', () => {
        const host = src('src/main/genie-host.ts');
        expect(host).toContain('chatReady: (record, account, free) => { agentChats.ready(record, account, free && chatFolderFree(account)); },');
        expect(host).toMatch(/chatReady: \(record\) => \{ const account = accounts\.activeFor\(record\.provider\); agentChats\.ready\(record, account, chatFolderFree\(account\) && .*host\.runningIn\(account\.configDir\) === 0\); \},/);
        expect(host).toMatch(/const chatFolderFree = .*takeOverHost\.openIn\(account\.configDir\) === 0 && !claudeSignIns\.busy\(account\.configDir\) && !codexSignIns\.busy\(account\.configDir\);/);
    });

    it('no text of Genie\'s speaks of an account\'s history or conversations', () => {
        const OF_AN_ACCOUNT = /(account|login)[^a-z]{0,3}s (own )?(shared )?(chat|conversation|histor)|(conversation|chat|shared) histor|own conversations|shared conversation|(chat|conversation|history)[^.]{0,40} on (this|that|another|the other|its old|the old) account|histor(y|ies) (lacks|holds)|can.{0,2}t be opened on/i;
        // CONTROL: what Genie said before this change is found.
        for (const was of ['This account already keeps its own conversation history', 'does not have this conversation on this account', 'its conversation can\'t be opened on Second', 'can\'t open the shared conversations', 'the account\\\'s conversations']) expect(OF_AN_ACCOUNT.test(was), was).toBe(true);
        const files = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(at, e.name)) : /\.tsx?$/.test(e.name) ? [join(at, e.name)] : []));
        const all = files('src');
        expect(all.length).toBeGreaterThan(300);
        const said = all.flatMap((path) => src(path).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, '')).split('\n').flatMap((line, i) => (OF_AN_ACCOUNT.test(line.replace(/(^|\s)\/\/.*/, '')) ? [`${path}:${i + 1} ${line.trim().slice(0, 160)}`] : [])));
        expect(said).toEqual([]);
    });
});
