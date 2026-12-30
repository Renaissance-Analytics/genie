import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinFlow } from '../src/core/builtin-flows.js';
import { BUILTIN_FLOWS, RUN_AGENT } from '../src/core/builtin-flows.js';
import type { AcpProvider } from '../src/core/engine.js';
import { reviewPrompt } from '../src/core/compliance/review-rules.js';
import { FLOW_SCHEMA_URL } from '../src/core/flow-form.js';
import { agentRecord, type AgentId } from '../src/core/identity.js';
import type { DriverEvents } from '../src/core/session.js';
import { builtinFlowProblem, builtinPorts } from '../src/main/builtin-flows.js';
import { ComplianceFiles, type ComplianceFilePorts } from '../src/main/compliance-files.js';
import { ComplianceHeld } from '../src/main/compliance-held.js';
import { ComplianceHost } from '../src/main/compliance-host.js';
import { HeldMail } from '../src/main/compliance-mail.js';
import { ComplianceRuns } from '../src/main/compliance-runs.js';
import { FlowStore, type Actor } from '../src/main/flow-store.js';
import { startFlowsEngine, type FlowsEngine } from '../src/main/flows-engine.js';
import { ensureFlowToolKinds } from '../src/main/flow-tools.js';
import { FlowsReplica, FlowsService } from '../src/main/flows-host.js';
import { complianceTools } from '../src/main/mcp-tools-compliance.js';
import { flowTools } from '../src/main/mcp-tools-flows.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { ReviewSessions } from '../src/main/review-session.js';
import { workspaceVerdicts, type WorkspaceVerdictPorts } from '../src/main/workspace-verdict.js';

/*
 * TYNN #513: THE FLOWS GENIE BRINGS. An agent runs one without a person arming it, and only one of these: found by its id in
 * the list compiled into Genie. None ships yet, so this file puts one in that list, the only way in there is. The store, the
 * scheduler, the runner, the engine's wiring, both tools, the report's door and the review's session (Tynn #514) are the real
 * ones; the CLI under that session is not, and neither are the agents' own sessions, which no review prompts.
 */
const G = vi.hoisted(() => ({ id: 'builtin:test-review', title: 'Test review', ask: 'Look at two controls.' }));
vi.mock('../src/core/builtin-flows.js', async (original) => {
    const real = await original<typeof import('../src/core/builtin-flows.js')>();
    const at = { x: 0, y: 0 };
    const flow: BuiltinFlow = {
        id: G.id as BuiltinFlow['id'], title: G.title, hands_in: 'report', says: 'What the repo shows of two controls.',
        document: { version: 1, graph: { nodes: [{ id: 't', kind: 'manual_trigger', position: at }, { id: 'ask', kind: 'genie/agent_prompt', position: at, config: { agent: real.RUN_AGENT, prompt: G.ask, waitForReply: true } }], edges: [{ id: 'e', source: 't', target: 'ask' }] } },
        report: (outputs) => JSON.parse((outputs.ask as { reply: string }).reply) as unknown,
    };
    return { ...real, BUILTIN_FLOWS: [flow] };
});

const TODAY = '2026-12-23';
const REPORT = `.ai/compliance/reports/${TODAY}-test-review.md`;
const USER: Actor = { kind: 'user' };
const found = (text = 'A list is kept in docs/services.md') => JSON.stringify({ flow: 'test-review', controls: [{ id: 'CTRL-GOV-01', state: 'seen', seen: [{ text }] }] });
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, position: { x: 0, y: 0 }, config });
const doc = (...nodes: ReturnType<typeof node>[]) => ({ $schema: FLOW_SCHEMA_URL, version: 1, graph: { nodes, edges: nodes.slice(1).map((n) => ({ id: `e-${n.id}`, source: nodes[0]!.id, target: n.id })) } });
const command = (workspace = 'shop') => node('s', 'genie/terminal_run', { workspace, command: 'echo ran' });

type Answer = Record<string, any>;
let dir: string;
let engines: FlowsEngine[];
const at = (path: string, workspace = 'shop') => join(dir, workspace, ...path.split('/'));
const flowsFile = () => join(dir, 'home', 'runtime', 'flows.json');
async function until(what: string, is: () => boolean): Promise<void> {
    for (let i = 0; i < 500; i++) { if (is()) return; await new Promise((r) => setTimeout(r, 10)); }
    throw new Error(`waited for ${what}`);
}

/** One run of the host: agents a and a2 in `shop`, b in `other`. */
async function run(over: { files?: Partial<ComplianceFilePorts>; trust?: 'trusted' | 'untrusted' | 'unread'; host?: WorkspaceVerdictPorts; provider?: AcpProvider } = {}) {
    // The verdicts: the host's own function over `host`, or `trust` for these Flows while every armed one is trusted.
    const verdicts = over.host ? workspaceVerdicts(over.host) : { armed: () => 'trusted' as const, unarmed: () => over.trust ?? 'trusted' };
    const mails: { to: string; text: string }[] = [];
    /** What the agents' own sessions were asked: nothing, by any review. */
    const agentsAsked: { to: string; text: string; by: string }[] = [];
    /** What is held for an agent until its next run: nothing, by any review. */
    const kept: { to: string; text: string; by: string }[] = [];
    /** What the reviews' sessions were asked, and for whom. */
    const prompts: { for: string; text: string }[] = [];
    const commands: unknown[] = [];
    const mail = new HeldMail({ file: join(dir, 'home', 'waiting.json'), send: async (to, text) => { mails.push({ to, text }); } });
    const held = new ComplianceHeld({ file: null, workspaceName: (id) => id });
    const door = new ComplianceFiles({ held, mail, ...over.files });
    const service = new FlowsService();
    const host = new ComplianceHost({ folderOf: (id) => (['shop', 'other'].includes(id) ? join(dir, id) : null), files: door, today: () => TODAY, flows: () => service.builtins() });
    // The agents' sessions: a prompt opens a turn, and `reply` ends it.
    const sessions = new Map(['a', 'a2', 'b'].map((n) => [`agent-${n}`, { running: true, turnState: 'idle', rows: [] as { event: unknown }[] }]));
    const listeners = new Set<(id: string) => void>();
    const tell = (id: string) => { for (const l of [...listeners]) l(id); };
    // The reviews' sessions: `reply` ends the turn of the one for that agent, `stops` is its CLI leaving by itself.
    const reviews: { for: string; events: DriverEvents; left: boolean }[] = [];
    const of = (name: string) => reviews.filter((r) => r.for === `agent-${name}`).at(-1)!.events;
    const reply = (name: string, text: string) => { of(name).onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }); of(name).onTurnEnd!({ isError: false, stopReason: 'end_turn' } as never); };
    const stops = (name: string) => { of(name).onExit!(0, null); };
    const fails = (name: string, reason: string) => { of(name).onTurnEnd!({ isError: true, stopReason: 'error', failure: { reason } } as never); };
    /** The agent's own session: running or not, in a turn or not, and what it says there. */
    const own = (name: string, now: { running?: boolean; turnState?: string }, text?: string) => {
        const s = sessions.get(`agent-${name}`)!;
        Object.assign(s, now);
        if (text !== undefined) s.rows.push({ event: { kind: 'text', text } });
        tell(`agent-${name}`);
    };
    const workspaceOf = (id: string) => (id === 'agent-b' ? 'other' : 'shop');
    const record = (id: string) => (sessions.has(id) ? agentRecord({ id: id as AgentId, workspaceId: workspaceOf(id), provider: over.provider ?? 'claude', name: id }) : null);
    const review = new ReviewSessions({
        file: null, platform: 'win32', trusted: (id) => verdicts.unarmed(id) === 'trusted', folder: (id) => join(dir, id),
        agent: record, agentsIn: (ws) => [...sessions.keys()].filter((id) => workspaceOf(id) === ws).map((id) => record(id)!),
        driver: (r) => ({ events }) => {
            const mine = { for: r.id as string, events, left: false };
            reviews.push(mine);
            return { cliSessionId: null, start: () => undefined, prompt: (text) => { prompts.push({ for: mine.for, text: text as string }); }, kill: () => { mine.left = true; }, stop: async () => { mine.left = true; } };
        },
    });
    const store = await FlowStore.open(join(dir, 'home'));
    const engine = startFlowsEngine({
        store, now: Date.now, asleep: () => false, workspacePath: (id) => join(dir, id),
        sessions: {
            session: (id) => sessions.get(id) ?? null, rows: (id) => sessions.get(id)?.rows ?? [],
            // As session-host.ts has them: a prompt goes into a running turn, is kept for an agent that is not running, and is sent once it runs.
            deliver: (id, text, by) => { if (!sessions.get(id)?.running) return null; agentsAsked.push({ to: id, text, by }); return { id: null }; },
            keep: (id, text, by) => { kept.push({ to: id, text, by }); },
            deliverKept: async (id) => { const due = kept.filter((k) => k.to === id); for (const k of due) { kept.splice(kept.indexOf(k), 1); agentsAsked.push(k); } return due.length; },
            prompt: (id, text, by) => { agentsAsked.push({ to: id, text, by }); const s = sessions.get(id)!; s.rows.push({ event: { kind: 'turn', by } }); s.turnState = 'working'; tell(id); return true; },
            subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        },
        resolve: (text) => (sessions.has(text) ? { kind: 'one', id: text as AgentId } : { kind: 'none' }),
        agent: (id) => (sessions.has(id) ? { name: id, workspaceId: id === 'agent-b' ? 'other' : 'shop' } : null),
        supervisor: { start: (spec: unknown) => { commands.push(spec); }, status: () => null, onChange: () => () => {}, readLog: () => null, stop: () => null } as never,
        envFor: () => ({}), addKnowledge: async () => ({ id: 'k' }), attention: {} as never,
        trust: verdicts.armed,
        builtins: { report: (ws, given, agentId, _settled, check) => host.writeReport(ws, given, agentId, null, check), env: async () => [], genieKey: () => null, answers: { refusal: async () => null, save: async () => { throw new Error('not for a report'); } }, look: () => async () => null, mail, runs: new ComplianceRuns(), review, trust: verdicts.unarmed },
    });
    engines.push(engine);
    service.attach({ store, scheduler: engine.scheduler, ...(engine.builtins ? { builtins: engine.builtins } : {}) });
    // What every window, client and tool reads and calls (genie-host.ts `hostFlows`).
    const flows = new FlowsReplica((method, args) => service.call(method, args));
    service.onEvent((event) => flows.apply(event));
    flows.apply({ kind: 'dump', dump: service.dump() });
    const caller = (name: string, workspaceId: string): Caller => ({ agentId: `agent-${name}` as AgentId, agentName: name, workspaceId, workspacePath: join(dir, workspaceId) });
    const callers: Record<string, Caller> = { a: caller('a', 'shop'), a2: caller('a2', 'shop'), b: caller('b', 'other') };
    const resolveCaller = (key: string) => callers[key] ?? null;
    const compliance = complianceTools({ resolveCaller, compliance: host })[0]!;
    const flowsTool = flowTools({ resolveCaller, flows: { store: flows, runNow: (id, by) => flows.runNow(id, by), stopRun: (id, by) => service.stopRun(id, by) } })[0]!;
    const as = (tool: typeof compliance) => async (key: string, action: string, args: Answer = {}): Promise<Answer> => {
        const r = await tool.handler({ action, ...args } as never, { server: 'genie', tool: tool.definition.name, headers: { 'genie-session': key } });
        return { ...(JSON.parse(r.text) as Answer), isError: r.isError };
    };
    return { mail, mails, prompts, agentsAsked, kept, own, fails, reviews, commands, held, door, service, store, engine, flows, reply, stops, ask: as(compliance), flowsTool: as(flowsTool) };
}

beforeEach(async () => { engines = []; dir = await mkdtemp(join(tmpdir(), 'genie-513-')); for (const d of ['shop', 'other', 'home']) await mkdir(join(dir, d)); });
afterEach(async () => { for (const e of engines) e.stop(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

describe('an agent runs a Flow that Genie brings', () => {
    it('nobody armed it: a session of its own does it and is gone, its report is saved in that agent\'s workspace, and one mail says so', async () => {
        const g = await run();
        expect(await g.ask('a', 'flows')).toMatchObject({ ok: true, as_of: TODAY, source: expect.stringMatching(/built into Genie/), flows: [{ id: G.id, title: G.title, running: false }] });
        const started = await g.ask('a', 'run', { flow: G.id });
        expect(started).toMatchObject({ ok: true, isError: false, as_of: TODAY, source: expect.stringMatching(/built into Genie/), started: G.title, says: expect.stringMatching(/mail/) });
        await until('the prompt', () => g.prompts.length > 0);
        expect((await g.ask('a2', 'flows')).flows[0].running).toBe(true);
        expect((await g.ask('b', 'flows')).flows[0].running).toBe(false);
        expect(g.flows.inFlightCount()).toBe(1);
        expect(g.mails).toEqual([]);
        expect(g.reviews.map((r) => [r.for, r.left])).toEqual([['agent-a', false]]);
        g.reply('a', found());
        await until('the mail', () => g.mails.length > 0);
        expect(g.prompts).toEqual([{ for: 'agent-a', text: reviewPrompt('claude', G.ask) }]);
        expect([g.agentsAsked, g.reviews.map((r) => r.left)]).toEqual([[], [true]]);
        expect(g.mails).toEqual([{ to: 'agent-a', text: expect.stringContaining(REPORT) }]);
        expect(existsSync(at(REPORT))).toBe(true);
        expect([existsSync(at('.ai', 'other')), (await g.ask('b', 'runs')).reports]).toEqual([false, []]);
        expect([(await g.ask('a', 'flows')).flows[0].running, g.flows.inFlightCount(), g.commands]).toEqual([false, 0, []]);
    });

    it('one at a time in a workspace: the second is told so, even asked together; another workspace is not kept waiting', async () => {
        const g = await run();
        const both = await Promise.all([g.ask('a', 'run', { flow: G.id }), g.ask('a2', 'run', { flow: G.id })]);
        const won = both[0]!.ok ? 'a' : 'a2';
        expect(both.map((r) => r.ok).sort()).toEqual([false, true]);
        expect(both.find((r) => !r.ok)!.error).toMatch(/running in this workspace already.*Nothing was run/);
        expect((await g.ask('b', 'run', { flow: G.id })).ok).toBe(true);
        await until('both prompts', () => g.prompts.length === 2);
        expect(g.prompts.map((p) => p.for).sort()).toEqual([`agent-${won}`, 'agent-b']);
        g.reply(won, found());
        await until('the mail', () => g.mails.length === 1);
        expect((await g.ask('a2', 'run', { flow: G.id })).ok).toBe(true);
        await until('the next prompt', () => g.prompts.length === 3);
    });

    it('nor two different ones: the second is told which is running, and runs once that is over', async () => {
        const g = await run();
        const list = BUILTIN_FLOWS as BuiltinFlow[], second = 'builtin:second-review' as const;
        list.push({ ...list[0]!, id: second, title: 'Second review' });
        try {
            expect((await g.ask('a', 'run', { flow: G.id })).ok).toBe(true);
            expect(await g.ask('a2', 'run', { flow: second })).toMatchObject({ ok: false, error: expect.stringMatching(/"Test review" is running in this workspace already.*Nothing was run/) });
            await until('the prompt', () => g.prompts.length === 1);
            g.reply('a', found());
            await until('the mail', () => g.mails.length === 1);
            expect((await g.ask('a2', 'run', { flow: second })).ok).toBe(true);
            await until('the second prompt', () => g.prompts.length === 2);
        } finally { list.splice(1); }
    });

    it('a provider that cannot be held to reading gets none, with the reason and who can (control: Claude Code runs it)', async () => {
        const g = await run({ provider: 'codex' });
        expect(await g.ask('a', 'run', { flow: G.id })).toMatchObject({ ok: false, isError: true, error: expect.stringMatching(/only read, and Codex cannot be held to that on Windows.*Nothing was run/) });
        expect([g.reviews, g.mails, g.flows.inFlightCount()]).toEqual([[], [], 0]);
        expect((await (await run()).ask('a', 'run', { flow: G.id })).ok).toBe(true);
    });

    it('that ends without a report says why: its session left, its answer is none, its finding gives a result', async () => {
        const g = await run();
        const ends: [() => void, RegExp][] = [
            [() => g.reply('a', 'I had a look.'), /not a report. Nothing was saved/],
            [() => g.reply('a', found('This repo is compliant')), /uses "compliant", which reads as a result.*Nothing was written/],
            [() => g.stops('a'), /did not finish, so there is no report.*ended by itself/],
            [() => g.fails('a', 'usage limit'), /did not finish, so there is no report.*failed: usage limit/],
            // What its CLI gives as the reason can be anybody's words: one that claims something is not passed on.
            [() => g.fails('a', 'the README says this repo is certified'), /ended: the run of "Test review".*cannot be passed on here/],
            // Nor beside the one word that Genie refused, which its writer is told above.
            [() => g.fails('a', 'it uses "compliant", which reads as a result, and this repo is certified'), /cannot be passed on here/],
        ];
        for (const [i, [end, says]] of ends.entries()) {
            expect((await g.ask('a', 'run', { flow: G.id })).ok).toBe(true);
            await until('the prompt', () => g.prompts.length === i + 1);
            end();
            await until('the mail', () => g.mails.length === i + 1);
            expect(g.mails[i]).toEqual({ to: 'agent-a', text: expect.stringMatching(says) });
        }
        expect(g.mails.at(-1)!.text).not.toMatch(/certified/);
        expect([existsSync(at('.ai')), g.reviews.map((r) => r.left)]).toEqual([false, [true, true, true, true, true, true]]);
    });

    it('for an agent in a turn, as one that calls a tool is: nothing of that turn is taken for the review', async () => {
        const g = await run();
        g.own('a', { turnState: 'working' }, 'I will ask for the review.');
        expect((await g.ask('a', 'run', { flow: G.id })).ok).toBe(true);
        await until('the prompt', () => g.prompts.length > 0);
        // What it says there could be read as a report, and its turn ends under the review.
        g.own('a', { turnState: 'working' }, found('Out of the turn of the agent'));
        g.own('a', { turnState: 'idle' });
        await new Promise((done) => setTimeout(done, 50));
        expect([g.mails, existsSync(at(REPORT)), g.flows.inFlightCount()]).toEqual([[], false, 1]);
        g.reply('a', found());
        await until('the mail', () => g.mails.length > 0);
        const report = await readFile(at(REPORT), 'utf8');
        expect(report).toContain('A list is kept in docs/services');
        expect(report).not.toContain('Out of the turn');
        expect([g.agentsAsked, g.kept, g.prompts.map((p) => p.for)]).toEqual([[], [], ['agent-a']]);
    });

    it('for an agent that stops under it: its next run is given nothing of the review to do, and one mail says how it ended', async () => {
        for (const back of ['before the end', 'after the end'] as const) {
            await rm(at('.ai'), { recursive: true, force: true });
            const g = await run();
            g.own('a', { turnState: 'working' });
            expect((await g.ask('a', 'run', { flow: G.id })).ok, back).toBe(true);
            await until('the prompt', () => g.prompts.length > 0);
            g.own('a', { running: false, turnState: 'idle' });
            if (back === 'before the end') g.own('a', { running: true });
            g.reply('a', found());
            await until('the mail', () => g.mails.length > 0);
            if (back === 'after the end') g.own('a', { running: true });
            // The mail is out before the note that it is owed is put away: a Genie that starts in between is another test's (Tynn #1606).
            await until('the note to be put away', () => readFileSync(join(dir, 'home', 'waiting.json'), 'utf8').trim() === '{}');
            // The next start of Genie has no more to say of it either.
            const next = await run();
            await next.mail.tellLost();
            expect([g.agentsAsked, g.kept, next.mails, next.agentsAsked], back).toEqual([[], [], [], []]);
            expect(g.mails, back).toEqual([{ to: 'agent-a', text: expect.stringContaining('its report is saved') }]);
        }
    });

    it('goes through the one door: where git would commit it, the report waits for a person, and the agent hears both', async () => {
        const g = await run({ files: { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) } });
        await g.ask('a', 'run', { flow: G.id });
        await until('the prompt', () => g.prompts.length > 0);
        g.reply('a', found());
        await until('the mail', () => g.mails.length > 0);
        expect(g.mails[0]!.text).toMatch(/It ended. Not saved yet.*only a person can answer/);
        expect([g.held.items().length, existsSync(at('.ai'))]).toEqual([1, false]);
        await g.door.answer(g.held.items()[0]!.id, 'write');
        expect(g.mails[1]!.text).toMatch(/saved now.*test-review report/);
        expect(existsSync(at(REPORT))).toBe(true);
    });

    it('that Genie stopped under: the next start says it was interrupted, not that it goes on', async () => {
        const g = await run();
        await g.ask('a', 'run', { flow: G.id });
        await until('the prompt', () => g.prompts.length > 0);
        const next = await run();
        await next.mail.tellLost();
        expect(next.mails).toEqual([{ to: 'agent-a', text: expect.stringMatching(/interrupted.*no report.*run it again/) }]);
        expect((await next.ask('a', 'flows')).flows[0].running).toBe(false);
        expect(next.prompts).toEqual([]);
    });

    it('that Genie quits under: its session is told to end at once, no mail calls it a failure, and the next start says interrupted', async () => {
        const g = await run();
        await g.ask('a', 'run', { flow: G.id });
        await until('the prompt', () => g.prompts.length > 0);
        g.engine.stop();
        expect(g.reviews.map((r) => r.left)).toEqual([true]);
        await until('the run to be over', () => g.flows.inFlightCount() === 0);
        await new Promise((done) => setTimeout(done, 50));
        expect([g.mails, existsSync(at('.ai'))]).toEqual([[], false]);
        const next = await run();
        await next.mail.tellLost();
        expect(next.mails).toEqual([{ to: 'agent-a', text: expect.stringMatching(/interrupted.*no report.*run it again/) }]);
    });

    it('does not start when Genie cannot promise the mail that says how it ended', async () => {
        await mkdir(join(dir, 'home', 'waiting.json'));
        const g = await run();
        expect(await g.ask('a', 'run', { flow: G.id })).toMatchObject({ ok: false, error: expect.stringMatching(/hear how it ends.*Nothing was run/) });
        expect([g.prompts, g.flows.inFlightCount()]).toEqual([[], 0]);
    });

    it('not while Genie does not know yet whether the workspace is trusted: nobody armed it, so nobody\'s yes stands behind it', async () => {
        const nothingRead = { view: () => null, durable: () => false };
        // Only what a moment changes is to be tried again; without hosting or a workspace that never helps.
        const soon = 'Genie is still reading whether this workspace is trusted. Try again in a moment. Nothing was run.';
        const noHosting = "Genie's hosting did not start on this machine, so Genie cannot tell whether this workspace is trusted, and this review does not start. Restart Genie. Nothing was run.";
        const unknown = 'Genie does not know this workspace, so this review does not start. Nothing was run.';
        const hosts: Record<string, [string, Parameters<typeof run>[0]]> = {
            'not read yet, and every armed flow is trusted': [soon, { trust: 'unread' }],
            'the host, before its first read': [soon, { host: { trust: nothingRead, known: () => true } }],
            'the host, without hosting': [noHosting, { host: { trust: null, known: () => true } }],
            'the host, in a workspace the registry does not have': [unknown, { host: { trust: { ...nothingRead, durable: () => true }, known: () => false } }],
            'the host, with neither': [unknown, { host: { trust: null, known: () => false } }],
        };
        for (const [trust, [reason, over]] of Object.entries(hosts)) {
            const g = await run(over);
            const said = await g.ask('a', 'run', { flow: G.id });
            expect(said, trust).toMatchObject({ ok: false, isError: true, error: reason });
            expect([g.prompts, g.mails, g.flows.inFlightCount()], trust).toEqual([[], [], 0]);
        }
        // The control, on the same function: the person's own yes stands before any read.
        const known = await run({ host: { trust: { ...nothingRead, durable: () => true }, known: () => true } });
        expect((await known.ask('a', 'run', { flow: G.id })).ok).toBe(true);
        await until('the prompt', () => known.prompts.length === 1);
    });

    it('not in a workspace that is not trusted, and not one that Genie does not bring', async () => {
        const g = await run({ trust: 'untrusted' });
        expect(await g.ask('a', 'run', { flow: G.id })).toMatchObject({ ok: false, error: expect.stringMatching(/not trusted.*Nothing was run/) });
        const trusted = await run({ trust: 'trusted' });
        for (const flow of ['builtin:nope', G.title, 'constructor']) expect(await trusted.ask('a', 'run', { flow }), flow).toMatchObject({ ok: false, isError: true });
        expect((await trusted.ask('a', 'run')).ok).toBe(false);
        expect([g.prompts, trusted.prompts, g.mails, trusted.mails]).toEqual([[], [], [], []]);
        expect((await trusted.ask('a', 'run', { flow: G.id })).ok).toBe(true);
    });
});

describe('and only one of these', () => {
    it('the agent\'s own disarmed flow still runs by neither tool, whatever its name (control: armed by a person, it does)', async () => {
        const g = await run();
        const made = await g.flowsTool('a', 'create', { name: G.title, document: doc(node('t', 'manual_trigger'), command()) });
        expect(made).toMatchObject({ ok: true, flow: { armed: false } });
        const { id } = made.flow as { id: string };
        expect(await g.flowsTool('a', 'runNow', { id })).toMatchObject({ ok: false, error: expect.stringMatching(/not armed/) });
        for (const flow of [id, G.title]) expect(await g.ask('a', 'run', { flow })).toMatchObject({ ok: false });
        expect(g.commands).toEqual([]);
        await g.flows.arm(id, USER);
        expect((await g.flowsTool('a', 'runNow', { id })).ok).toBe(true);
        await until('the command', () => g.commands.length === 1);
    });

    it('a stored copy with the id, the name and every mark: kept in the file, and no flow; the id runs Genie\'s own', async () => {
        const copy = (id: string) => ({
            id, workspaceId: 'shop', name: G.title, document: doc(node('t', 'schedule_trigger', { cron: '* * * * *' }), command(), node('l', 'log', { message: 'x' })), armed: true, builtin: true, source: 'builtin', readOnly: true,
            createdBy: { kind: 'user' }, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', refusals: [], runs: [],
            inFlight: { at: '2026-12-01T00:00:00.000Z', trigger: 'schedule', nodes: { t: 'ran', s: 'not reached', l: 'running' }, outputs: { t: {} }, entry: 't' },
        });
        await mkdir(join(dir, 'home', 'runtime'), { recursive: true });
        await writeFile(flowsFile(), JSON.stringify({ flows: [copy(G.id)] }));
        const g = await run();
        expect([g.store.list(), g.store.get(G.id), g.store.interrupted(), g.engine.scheduler.nextDue(), g.flows.list()]).toEqual([[], null, [], null, []]);
        for (const action of ['get', 'arm', 'disarm', 'runNow', 'stop', 'remove', 'update']) expect(await g.flowsTool('a', action, { id: G.id, name: 'mine' }), action).toMatchObject({ ok: false, error: expect.stringMatching(/no flow/) });
        expect(await g.store.remove(G.id)).toBe(false);
        await g.ask('a', 'run', { flow: G.id });
        await until('Genie\'s own prompt', () => g.prompts.length > 0);
        expect([g.prompts[0]!.text, g.commands]).toEqual([reviewPrompt('claude', G.ask), []]);
        // A later write of the file keeps the record as it was.
        await g.flows.create({ workspaceId: 'shop', name: 'mine', document: doc(node('t', 'manual_trigger'), node('l', 'log', { message: 'x' })), by: USER });
        expect((JSON.parse(await readFile(flowsFile(), 'utf8')) as { flows: Answer[] }).flows.map((f) => f.id)).toEqual([G.id, expect.stringMatching(/^flow_/)]);
        // CONTROL: the same record under a flow's own id is planned.
        for (const e of engines.splice(0)) e.stop();
        const { inFlight: _, ...plain } = copy('flow_1');
        await writeFile(flowsFile(), JSON.stringify({ flows: [plain] }));
        expect((await run()).engine.scheduler.nextDue()?.flowId).toBe('flow_1');
    });

    it('nobody edits, arms, schedules, removes or starts it by a flow\'s doors: the person at a window or another client neither', async () => {
        const g = await run();
        const before = JSON.stringify(BUILTIN_FLOWS);
        for (const [method, ...args] of [['update', G.id, { document: doc(node('t', 'manual_trigger'), command()) }, USER], ['arm', G.id, USER], ['disarm', G.id, USER], ['remove', G.id], ['runNow', G.id], ['stopRun', G.id]] as [string, ...unknown[]][]) {
            await expect(g.service.call(method, args), method).rejects.toThrow('built into Genie');
        }
        expect(await g.store.remove(G.id)).toBe(false);
        await expect(g.store.arm(G.id, USER)).rejects.toThrow('no flow');
        expect([g.service.dump().flows, JSON.stringify(BUILTIN_FLOWS), g.prompts, g.engine.scheduler.nextDue()]).toEqual([[], before, [], null]);
    });

    it('has the host\'s verdict for what nobody armed, and so has its session; armed flows and kept processes keep theirs', () => {
        const view = (trusted: boolean) => ({ view: () => ({ trusted }) as never, durable: () => false });
        for (const [host, armed, unarmed] of [
            [{ trust: null, known: () => true }, 'trusted', 'no hosting'],
            [{ trust: view(true), known: () => false }, 'trusted', 'unknown'],
            [{ trust: view(true), known: () => true }, 'trusted', 'trusted'],
            [{ trust: view(false), known: () => true }, 'untrusted', 'untrusted'],
        ] as const) {
            const verdicts = workspaceVerdicts(host);
            expect([verdicts.armed('shop'), verdicts.unarmed('shop')]).toEqual([armed, unarmed]);
        }
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/armed: hostTrustState, unarmed: hostUnarmedTrust \} = workspaceVerdicts\(/);
        expect(host).toMatch(/new ReviewSessions\(\{(?:(?!\}\);)[^])*trusted: \(workspaceId\) => hostUnarmedTrust\(workspaceId\) === 'trusted'/);
    });

    it('is found in one place, in Genie\'s source, and only the engine makes the runner', () => {
        const root = join(__dirname, '..', 'src');
        const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => f.replaceAll('\\', '/'));
        const holding = (re: RegExp) => files.filter((f) => re.test(readFileSync(join(root, f), 'utf8'))).sort();
        expect(holding(/\bBUILTIN_FLOWS\b/)).toEqual(['core/builtin-flows.ts', 'main/builtin-flows.ts']);
        expect(holding(/\bnew BuiltinFlows\(/)).toEqual(['main/flows-engine.ts']);
        expect(readFileSync(join(root, 'main/genie-host.ts'), 'utf8')).toMatch(/flows: \(\) => flowsService\.builtins\(\)[\s\S]*builtins: \{ report: .*, review: reviews, trust: hostUnarmedTrust \}/);
    });
});

describe('what one may be', () => {
    const like = (over: Partial<BuiltinFlow>): BuiltinFlow => ({ ...BUILTIN_FLOWS[0]!, ...over });
    beforeAll(() => { ensureFlowToolKinds(); });
    it('only steps that read: no command, tool, file, note, schedule, file or mail trigger, and no other agent', () => {
        expect(builtinFlowProblem(like({}))).toBeNull();
        const prompt = node('p', 'genie/agent_prompt', { agent: RUN_AGENT, prompt: 'x' });
        const bad: [string, unknown][] = [
            ['a command', doc(node('t', 'manual_trigger'), command())],
            ['a tool', doc(node('t', 'manual_trigger'), node('k', '@genie/agentinbox', { action: 'list' }))],
            ['a move', doc(node('t', 'manual_trigger'), node('m', 'genie/file_move', { workspace: 'shop', from: 'a', to: 'b' }))],
            ['knowledge', doc(node('t', 'manual_trigger'), node('k', 'genie/knowledge_add', { workspace: 'shop', title: 'x' }))],
            ['a schedule', doc(node('t', 'schedule_trigger', { cron: '* * * * *' }), prompt)],
            ['a file', doc(node('t', 'genie/file_added', { workspace: 'shop' }), prompt)],
            ['mail', doc(node('t', 'genie/outside_mail', { workspace: 'shop' }), prompt)],
            ['another agent', doc(node('t', 'manual_trigger'), node('p', 'genie/agent_prompt', { agent: 'b@other', prompt: 'x' }))],
        ];
        for (const [what, document] of bad) expect(builtinFlowProblem(like({ document })), what).toMatch(/not read-only|other than the one/);
        expect(builtinFlowProblem(like({ document: {} }))).toEqual(expect.any(String));
        expect(builtinFlowProblem(like({ id: 'flow_1' as never }))).toMatch(/id/);
    });

    it('its run is given nothing else to do either: only the prompt to its own agent', async () => {
        const sent: string[] = [];
        const ports = builtinPorts(async (address) => { sent.push(address); return 'ok'; }, 'agent-a');
        expect(await ports.promptAgent(RUN_AGENT, 'x')).toBe('ok');
        for (const no of [() => ports.promptAgent('agent-b', 'x'), () => ports.runCommand('shop', 'x', undefined), () => ports.addKnowledge({} as never), () => ports.moveFile!('shop', 'a', 'b'), () => ports.callTool!('agentinbox', {})]) await expect(no()).rejects.toThrow('only reads and reports');
        expect(sent).toEqual(['agent-a']);
    });

    it('every one that ships is held to this, and the tool says so where there are none', async () => {
        const real = await vi.importActual<typeof import('../src/core/builtin-flows.js')>('../src/core/builtin-flows.js');
        expect(real.BUILTIN_FLOWS.map((f) => [f.id, builtinFlowProblem(f)])).toEqual([['builtin:which-obligations-apply', null], ['builtin:repo-gap-review', null], ['builtin:evidence-plan', null], ['builtin:customer-questionnaire', null]]);
        const host = new ComplianceHost({ folderOf: () => join(dir, 'shop'), today: () => TODAY, flows: () => ({ list: () => [], start: async () => ({ ok: false, reason: 'no' }), stop: () => ({ ok: false, reason: 'no' }) }) });
        const opening = new ComplianceHost({ folderOf: () => join(dir, 'shop'), today: () => TODAY });
        const say = async (compliance: ComplianceHost) => JSON.parse((await complianceTools({ resolveCaller: () => ({ agentId: 'x' as AgentId, agentName: 'x', workspaceId: 'shop', workspacePath: dir }), compliance })[0]!.handler({ action: 'flows' } as never, { server: 'genie', tool: 'compliance', headers: { 'genie-session': 'x' } })).text) as Answer;
        expect(await say(host)).toMatchObject({ ok: true, flows: [], says: expect.stringMatching(/no review Flow yet/) });
        expect(await say(opening)).toMatchObject({ ok: false, error: expect.stringMatching(/still opening/) });
        expect(await readdir(join(dir, 'shop'))).toEqual([]);
    });
});
