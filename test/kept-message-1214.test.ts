import { appendFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { chatMessages, type ChatDetail, type ChatMessage } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { promptDeliveries } from '../src/core/prompt-delivery.js';
import type { DriverEvents, PromptContext, SessionDriver } from '../src/core/session.js';
import { openDurableStore, readHistory } from '../src/core/thread-store.js';
import { restartAgent, type AgentOpsPorts } from '../src/main/agent-ops-host.js';
import { sessionHostPort } from '../src/main/agent-ops-host-port.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { trustRestart } from '../src/main/trust-restart.js';

/** The look for Claude Code's file: how often it was asked for, and one that never answers. */
const look = vi.hoisted(() => ({ asked: 0, never: false }));
vi.mock('../src/main/provider-chat-file.js', async (real) => {
    const own = await real<typeof import('../src/main/provider-chat-file.js')>();
    return { ...own, providerChatFile: (...args: Parameters<typeof own.providerChatFile>) => { look.asked += 1; return look.never ? new Promise<string | null>(() => undefined) : own.providerChatFile(...args); } };
});

/**
 * A MESSAGE THE AGENT WAS GIVEN AND HAD NOT READ REACHES THE NEXT RUN, ONCE (Tynn #1214). Claude Code takes a message during a turn and
 * keeps it in its memory until the next step. When that process ends first, the message is gone, though the chat shows it as sent. What
 * was read is in Claude Code's own file of the conversation, and that file decides: in it, never sent again; not in it, sent again, with
 * its pictures; not to be told, kept in the chat for the person. The fixtures here write that file the way Claude Code does.
 */

const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const picture = () => [{ name: 'screen.png', type: 'image/png', bytes: PNG }];
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-01T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
type Block = { readonly type: string; readonly text?: string };
const blocks = (content: unknown): Block[] => (Array.isArray(content) ? content as Block[] : [{ type: 'text', text: String(content) }]);
const words = (content: unknown): string => blocks(content).map((b) => b.text ?? '').join('');

interface Run { readonly account: string | undefined; readonly prompts: unknown[]; readonly events: DriverEvents; readonly up: () => void }

describe('a message given to an agent whose run ends before it was read', { timeout: 60_000 }, () => {
    let dir: string, home: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { look.asked = 0; look.never = false; dir = await mkdtemp(join(tmpdir(), 'genie-1214-')); home = join(dir, 'claude-home'); await mkdir(join(home, 'projects', 'work'), { recursive: true }); });
    afterEach(async () => {
        vi.restoreAllMocks();
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    // --- Claude Code's own file of the conversation ---
    const write = (line: Record<string, unknown>) => appendFile(join(home, 'projects', 'work', `${THREAD}.jsonl`), `${JSON.stringify({ isSidechain: false, sessionId: THREAD, timestamp: new Date().toISOString(), ...line })}\n`);
    /** It read this: a turn opened with it. */
    const opened = (content: unknown) => write({ type: 'user', promptSource: 'sdk', message: { role: 'user', content: blocks(content) } });
    /** It read this in the middle of a turn. */
    const joined = (content: unknown) => write({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: blocks(content) } });
    /** It took this and has it waiting: written at once, and proof of nothing. */
    const waiting = (content: unknown) => write({ type: 'queue-operation', operation: 'enqueue', content: words(content) });

    function world(over: { hold?: boolean; readLater?: (ms: number, fire: () => void) => () => void; homes?: () => string[]; known?: AgentRecord } = {}) {
        const state = { active: A, hold: over.hold === true };
        const runs: Run[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 7_000_000 + runs.length + 1;
            let running = false, up = (): void => undefined;
            const ready = state.hold ? new Promise<void>((yes) => { up = yes; }) : undefined;
            const run: Run = { account: extras?.account?.label, prompts: [], events, up: () => up() };
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); },
                prompt: (content) => { run.prompts.push(content); return `turn-${runs.length}-${run.prompts.length}`; },
                cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
                ...(ready ? { ready } : {}),
            };
            return driver;
        };
        const host = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => state.active, threadInAccount: () => 'present', chatHomes: over.homes ?? (() => [home]),
            ...(over.readLater ? { readLater: over.readLater } : {}),
        });
        hosts.push(host);
        const record: AgentRecord = over.known ?? { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD, permissions: 'ask', lastTurn: 1 };
        const id: AgentId = record.id;
        expect(host.start(record, dir)).toEqual({ ok: true });
        const again = trustRestart({ host, find: (x) => (x === id ? record : null), folderGone: () => null, start: async (r, how) => host.start(r, dir, how) });
        const ports = { registry: { find: (x: string) => (x === id ? record : null), clearThread: async () => record }, host: sessionHostPort(() => host), cwdFor: () => dir, startRefusal: () => null } as unknown as AgentOpsPorts;
        const last = () => runs.at(-1)!;
        /** How often a run was handed these words. */
        const given = (text: string, of: readonly Run[] = runs.slice(1)) => of.flatMap((r) => r.prompts).filter((p) => words(p).includes(text)).length;
        const chat = (): ChatMessage[] => chatMessages({ agent: { ...record, fidelity: 'declared' }, session: host.probe(id), rows: host.ledgerFor(id) } satisfies ChatDetail);
        const inChat = (text: string) => chat().filter((m) => m.text.includes(text));
        /** What the saved chat says became of each message, by its words; the newest word on it. */
        const saved = async () => {
            await host.settled();
            const { rows } = await readHistory(openDurableStore(sessionsDir(dir)), id);
            return { rows, states: promptDeliveries(rows) };
        };
        const switchTo = (to: AccountRecord) => { state.active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null }); };
        /** A turn that is under way: opened, in Claude Code's file, and the agent has said something. */
        const working = async (text = 'look into the build') => {
            host.prompt(id, text, 'you');
            await opened(last().prompts.at(-1));
            last().events.onUpdate?.(says('Looking'));
            await host.settled();
        };
        return { host, id, record, state, runs, last, given, chat, inChat, saved, switchTo, working, again, ports };
    }
    type World = ReturnType<typeof world>;

    const WAYS = [
        { way: 'a restart that reconnects a server', go: (w: World) => w.again(w.id, 'mcp-recovery'), told: true },
        { way: 'a restart after signing in', go: (w: World) => w.again(w.id, 'signed-in'), told: false },
        { way: 'a restart for a change of trust', go: (w: World) => w.again(w.id, 'trust'), told: true },
        { way: "the person's Restart", go: (w: World) => restartAgent(w.ports, w.id, 'graceful', 'restart'), told: true },
        { way: 'a move to another account', go: async (w: World) => { w.switchTo(B); await vi.waitFor(() => { expect(w.runs.length).toBe(2); }, { timeout: 20_000 }); await w.host.moved(); return { ok: true as const }; }, told: true },
    ];

    it('THE OWNER’S CASE: a picture sent between "Restarting on" and "Running on", and the new run is restarted to reconnect a server', async () => {
        const w = world();
        await w.working();
        w.state.hold = true;
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.runs.length).toBe(2); }, { timeout: 20_000 });
        // The run's own page of the chat is read from disk first.
        await vi.waitFor(() => { expect(w.chat().some((m) => m.text.startsWith('Restarting on Account 2'))).toBe(true); }, { timeout: 5_000 });
        expect(w.chat().some((m) => m.text.startsWith('Running on Account 2'))).toBe(false);
        expect(await w.host.promptWith(w.id, 'this is what I see', picture())).toEqual({ ok: true });
        w.runs[1]!.up();
        await vi.waitFor(() => { expect(w.given('this is what I see')).toBe(1); }, { timeout: 20_000 });
        await w.host.moved();
        // Claude Code has taken all it was handed, the picture among it, and has read none of it: which came first is not said.
        for (const p of w.runs[1]!.prompts) await waiting(p);
        w.state.hold = false;
        expect(await w.again(w.id, 'mcp-recovery')).toEqual({ ok: true });
        await vi.waitFor(() => { expect(w.runs[2]!.prompts.filter((p) => words(p).includes('this is what I see'))).toHaveLength(1); }, { timeout: 20_000 });
        const got = w.runs[2]!.prompts.find((p) => words(p).includes('this is what I see'));
        expect(blocks(got).some((b) => b.type === 'image')).toBe(true);
        expect(w.inChat('this is what I see')).toHaveLength(1);
    });

    it('a restart for a tool server between two steps: a message sent while it was waited for arrives once, and the turn is carried on (Tynn #1483)', async () => {
        const w = world();
        await w.working();
        const may = w.host.whenBetween(w.id, 0);
        await w.host.promptWith(w.id, 'use the blue one', []);
        await waiting(w.last().prompts.at(-1));
        expect(await may).toBe(true);
        expect(await w.again(w.id, 'mcp-recovery')).toEqual({ ok: true });
        await vi.waitFor(() => { expect(w.given('use the blue one')).toBe(1); }, { timeout: 20_000 });
        await w.host.deliverOwed(w.id);
        // The run's own page of the chat is read from disk first.
        await vi.waitFor(() => { expect(w.inChat('use the blue one')).not.toHaveLength(0); }, { timeout: 5_000 });
        expect([w.given('use the blue one'), w.inChat('use the blue one').length]).toEqual([1, 1]);
        expect(w.runs.slice(1).flatMap((r) => r.prompts).filter((p) => /from where you left off/.test(words(p)))).toHaveLength(1);
    });

    describe.each(WAYS)('$way', ({ go, told }) => {
        it('sends again what was not read, once, with its picture; the chat shows it once', async () => {
            const w = world();
            await w.working();
            await w.host.promptWith(w.id, 'use the blue one', picture());
            await waiting(w.last().prompts.at(-1));
            expect(await go(w)).toMatchObject({ ok: true });
            await vi.waitFor(() => { expect(w.given('use the blue one')).toBe(1); }, { timeout: 20_000 });
            const got = w.runs.slice(1).flatMap((r) => r.prompts).find((p) => words(p).includes('use the blue one'));
            expect(blocks(got).filter((b) => b.type === 'image')).toHaveLength(1);
            await w.host.deliverOwed(w.id);
            expect(w.given('use the blue one')).toBe(1);
            await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ who: 'you', delivered: true, attachments: ['screen.png'] }]); }, { timeout: 5_000 });
        });

        it('does not send again what is in the conversation', async () => {
            const w = world();
            await w.working();
            await w.host.promptWith(w.id, 'use the blue one', []);
            await joined(w.last().prompts.at(-1));
            expect(await go(w)).toMatchObject({ ok: true });
            await w.host.deliverOwed(w.id);
            expect(w.given('use the blue one')).toBe(0);
            expect(w.given('look into the build')).toBe(0);
            await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ delivered: true }]); }, { timeout: 5_000 });
        });

        it('keeps what cannot be told: not sent again by itself, the chat says so, and the person can send it with its picture', async () => {
            const w = world({ homes: () => [join(dir, 'not-there')] });
            await w.working();
            await w.host.promptWith(w.id, 'use the blue one', picture());
            expect(await go(w)).toMatchObject({ ok: true });
            await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ delivered: false, unsure: true }]); }, { timeout: 20_000 });
            await w.host.deliverOwed(w.id);
            expect(w.given('use the blue one')).toBe(0);
            const kept = w.inChat('use the blue one')[0]!;
            expect(await w.host.resolvePrompt(w.id, kept.promptId!, 'send')).toMatchObject({ ok: true });
            await vi.waitFor(() => { expect(w.given('use the blue one')).toBe(1); }, { timeout: 5_000 });
            const got = w.runs.slice(1).flatMap((r) => r.prompts).find((p) => words(p).includes('use the blue one'));
            expect(blocks(got).filter((b) => b.type === 'image')).toHaveLength(1);
        });

        if (told) it('tells the agent that its turn was cut, once', async () => {
            const w = world();
            await w.working();
            expect(await go(w)).toMatchObject({ ok: true });
            await vi.waitFor(() => { expect(w.runs.slice(1).flatMap((r) => r.prompts).filter((p) => /from where you left off/.test(words(p)))).toHaveLength(1); }, { timeout: 20_000 });
            await w.host.deliverOwed(w.id);
            expect(w.runs.slice(1).flatMap((r) => r.prompts).filter((p) => /from where you left off/.test(words(p)))).toHaveLength(1);
        });
    });

    describe.each(WAYS.filter((x) => x.way !== 'a move to another account'))('the first message of the turn, and $way', ({ go }) => {
        it('is sent again when the conversation does not have it, and nothing is said of a turn that never began', async () => {
            const w = world();
            await opened('an older message');
            await w.host.promptWith(w.id, 'start with the tests', picture());
            expect(await go(w)).toMatchObject({ ok: true });
            await vi.waitFor(() => { expect(w.given('start with the tests')).toBe(1); }, { timeout: 20_000 });
            await w.host.deliverOwed(w.id);
            expect(w.given('start with the tests')).toBe(1);
            expect(w.given('from where you left off')).toBe(0);
            await vi.waitFor(() => { expect(w.inChat('start with the tests')).toHaveLength(1); }, { timeout: 5_000 });
        });

        it('is not sent again when the conversation has it, though nothing was answered', async () => {
            const w = world();
            w.host.prompt(w.id, 'start with the tests', 'you');
            await opened(w.last().prompts[0]);
            expect(await go(w)).toMatchObject({ ok: true });
            await w.host.deliverOwed(w.id);
            expect(w.given('start with the tests')).toBe(0);
        });
    });

    it('the same words twice, one read: the other is sent again', async () => {
        const w = world();
        await w.working();
        w.host.prompt(w.id, 'yes', 'you');
        await joined(w.last().prompts.at(-1));
        w.host.prompt(w.id, 'yes', 'you');
        await waiting(w.last().prompts.at(-1));
        await w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(w.last().prompts.filter((p) => words(p).trim() === 'yes')).toHaveLength(1); }, { timeout: 20_000 });
    });

    it('CONTROL: the same words said long before are not taken for this one', async () => {
        const w = world();
        await write({ type: 'user', promptSource: 'sdk', timestamp: new Date(Date.now() - 3_600_000).toISOString(), message: { role: 'user', content: 'yes' } });
        await w.working();
        w.host.prompt(w.id, 'yes', 'you');
        await w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(w.last().prompts.filter((p) => words(p).trim() === 'yes')).toHaveLength(1); }, { timeout: 20_000 });
    });

    it('a short word that is only a line of something longer decides nothing: it is kept for the person', async () => {
        const w = world();
        await w.working();
        w.host.prompt(w.id, 'yes', 'you');
        await joined('first\nyes\nlast');
        await w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(w.inChat('yes')).toMatchObject([{ delivered: false, unsure: true }]); }, { timeout: 20_000 });
        expect(w.given('yes')).toBe(0);
    });

    it('restarted twice before it was read: once in each run, one line in the chat, and read then', async () => {
        const w = world();
        await w.working();
        await w.host.promptWith(w.id, 'use the blue one', picture());
        await w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(w.given('use the blue one', [w.last()])).toBe(1); }, { timeout: 20_000 });
        await w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(w.runs).toHaveLength(3); expect(w.given('use the blue one', [w.last()])).toBe(1); }, { timeout: 20_000 });
        for (const p of w.last().prompts) await joined(p);
        await w.again(w.id, 'mcp-recovery');
        await w.host.deliverOwed(w.id);
        expect(w.given('use the blue one', [w.last()])).toBe(0);
        await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ delivered: true }]); }, { timeout: 5_000 });
    });

    it('Genie ends before the file was looked at: nothing is looked up or written behind it; its next start decides, and sends it once', async () => {
        const w = world();
        await w.working();
        await w.host.putBack(w.id);
        const before = look.asked;
        await w.host.promptWith(w.id, 'use the blue one', picture());
        w.host.stopAll();
        await w.host.drained(0);
        await w.host.settled();
        await new Promise((r) => { setTimeout(r, 300); });
        expect([look.asked, (await w.saved()).states.size > 0, [...(await w.saved()).states.values()].includes('unsettled')]).toEqual([before, true, true]);
        const next = world({ known: w.record });
        await next.host.deliverOwed(next.id);
        await vi.waitFor(() => { expect(next.given('use the blue one', next.runs)).toBe(1); }, { timeout: 20_000 });
        expect(blocks(next.last().prompts.find((p) => words(p).includes('use the blue one'))).some((b) => b.type === 'image')).toBe(true);
        await next.host.deliverOwed(next.id);
        expect(next.given('use the blue one', next.runs)).toBe(1);
    });

    it('a file that does not answer holds nothing up: the message is kept for the person', async () => {
        const waitingFor = new Set<() => void>();
        const w = world({ readLater: (_ms, fire) => { waitingFor.add(fire); return () => { waitingFor.delete(fire); }; } });
        await w.working();
        w.host.prompt(w.id, 'use the blue one', 'you');
        await w.host.putBack(w.id);
        look.never = true;
        const before = look.asked;
        const done = w.again(w.id, 'mcp-recovery');
        await vi.waitFor(() => { expect(look.asked).toBeGreaterThan(before); }, { timeout: 20_000 });
        const end = setInterval(() => { for (const fire of [...waitingFor]) fire(); }, 50);
        try { expect(await done).toEqual({ ok: true }); } finally { clearInterval(end); }
        await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ unsure: true }]); }, { timeout: 5_000 });
        expect(w.given('use the blue one')).toBe(0);
    });

    it('what the person stopped is not begun again, and the agent is not told to carry on', async () => {
        const w = world();
        w.host.prompt(w.id, 'start with the tests', 'you');
        // Its file is there, and says that it was not read: without a file nothing could be told, and nothing would be sent.
        await waiting(w.last().prompts.at(-1));
        w.host.cancel(w.id);
        await w.again(w.id, 'mcp-recovery');
        await w.host.deliverOwed(w.id);
        expect(w.given('start with the tests')).toBe(0);
        expect(w.given('from where you left off')).toBe(0);
    });

    it.each<{ what: string; context: PromptContext }>([
        { what: 'a notice its sender tells again', context: { retold: true } },
        { what: 'what Genie asks of the agent, which the next run asks again', context: { foldedAs: 'Genie asked it something.' } },
    ])('$what is not sent from here', async ({ context }) => {
        const w = world();
        await w.working();
        w.host.handOff(w.id, 'a word from Genie', 'genie', context);
        expect(w.given('a word from Genie', w.runs)).toBe(1);
        await w.again(w.id, 'mcp-recovery');
        await w.host.deliverOwed(w.id);
        expect(w.given('a word from Genie')).toBe(0);
    });

    it('CONTROL: a turn that is over leaves nothing to look for, and no file is read', async () => {
        const w = world();
        await w.working();
        await w.host.putBack(w.id);
        const before = look.asked;
        w.last().events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
        await w.again(w.id, 'mcp-recovery');
        await w.host.deliverOwed(w.id);
        expect(look.asked).toBe(before);
        expect(w.last().prompts).toEqual([]);
    });

    it('stopped by the person with a message unread: it reads Not delivered, and their Restart sends it', async () => {
        const w = world();
        await w.working();
        w.host.prompt(w.id, 'use the blue one', 'you');
        w.host.stop(w.id);
        await w.host.ended(w.id);
        await vi.waitFor(() => { expect(w.inChat('use the blue one')).toMatchObject([{ delivered: false }]); }, { timeout: 5_000 });
        expect(w.inChat('use the blue one')[0]!.unsure).toBeUndefined();
        expect(await restartAgent(w.ports, w.id, 'graceful', 'restart')).toMatchObject({ ok: true });
        await vi.waitFor(() => { expect(w.given('use the blue one')).toBe(1); }, { timeout: 20_000 });
    });
});
