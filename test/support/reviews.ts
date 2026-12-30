import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { agentRecord, type AgentId } from '../../src/core/identity.js';
import type { DriverEvents } from '../../src/core/session.js';
import type { BuiltinFlowsDeps } from '../../src/main/builtin-flows.js';
import { ComplianceFiles, type ComplianceFilePorts } from '../../src/main/compliance-files.js';
import { ComplianceHeld } from '../../src/main/compliance-held.js';
import { ComplianceHost } from '../../src/main/compliance-host.js';
import { reviewRefusal } from '../../src/core/compliance/review-rules.js';
import { HeldMail } from '../../src/main/compliance-mail.js';
import { ComplianceRuns } from '../../src/main/compliance-runs.js';
import { FlowStore } from '../../src/main/flow-store.js';
import { startFlowsEngine } from '../../src/main/flows-engine.js';
import { FlowsService } from '../../src/main/flows-host.js';
import { repoPlaces } from '../../src/main/repo-places.js';
import { ReviewSessions, type ReviewSessionsPorts } from '../../src/main/review-session.js';
import type { UnarmedVerdict } from '../../src/main/workspace-verdict.js';

/*
 * ONE GENIE THAT RUNS REVIEWS, less the agents: the engine, the runner, the store of runs, the host, the one door for files and
 * the mail and the review's own session (Tynn #514) are the real ones, wired as genie-host.ts wires them. The CLI under that
 * session is not: it answers what a test says. No agent's own session is asked anything.
 */
export const TODAY = '2026-12-23';
export type Found = { readonly id: string; readonly state: 'seen' | 'not_seen' | 'not_assessed'; readonly text: string };
export const findings = (flow: string, ...found: readonly Found[]): string => JSON.stringify({
    flow, controls: found.map((f) => ({ id: f.id, state: f.state, [{ seen: 'seen', not_seen: 'missing', not_assessed: 'ask' }[f.state]]: [{ text: f.text }] })),
});

export interface ReviewsOver {
    readonly files?: Partial<ComplianceFilePorts>;
    /** The verdict for what no person armed. */
    readonly trust?: UnarmedVerdict;
    /** Who a person's review goes to. */
    readonly agent?: string | null;
    readonly today?: () => string;
    /** Whose agent wren is; Claude Code, when a test says nothing. */
    readonly provider?: 'claude' | 'codex';
    /** Whose agent lark is, the other one of that workspace; Claude Code, when a test says nothing. */
    readonly second?: 'claude' | 'codex';
    /** The system Genie is on; Windows, when a test says nothing. */
    readonly platform?: string;
    /** In place of the look at the files. */
    readonly look?: BuiltinFlowsDeps['look'];
    /** Where a run's answers go; a test of reports has none. */
    readonly answers?: BuiltinFlowsDeps['answers'];
    /** The values of a workspace's env; none, when a test says nothing. */
    readonly env?: BuiltinFlowsDeps['env'];
    /** A key the host knows; none, when a test says nothing. */
    readonly genieKey?: BuiltinFlowsDeps['genieKey'];
    /** In place of the CLI that answers what a test says. */
    readonly driver?: ReviewSessionsPorts['driver'];
}

/** Workspaces `shop` (agents wren and lark) and `other` (finch), in `dir`; called again on the same `dir`, it is the next start of Genie. */
export async function reviews(dir: string, over: ReviewsOver = {}) {
    for (const d of ['shop', 'other', 'home']) await mkdir(join(dir, d), { recursive: true });
    const today = over.today ?? (() => TODAY);
    const mails: { to: string; text: string }[] = [], prompts: { to: string; text: string }[] = [], logs: string[] = [];
    const mail = new HeldMail({ file: join(dir, 'home', 'compliance-waiting.json'), send: async (to, text) => { mails.push({ to, text }); } });
    const held = new ComplianceHeld({ file: null, workspaceName: (id) => id });
    const door = new ComplianceFiles({ held, mail, gitIgnored: async () => 'ignored', ...over.files });
    const runs = new ComplianceRuns({ file: join(dir, 'home', 'compliance-runs.json'), log: (line) => { logs.push(line); }, now: () => Date.parse(`${today()}T10:00:00.000Z`) });
    const service = new FlowsService();
    const name = over.agent === undefined ? 'wren' : over.agent;
    const workspaceOf = (id: string) => (id === 'agent-finch' ? 'other' : 'shop'), platform = over.platform ?? 'win32';
    const agents = ['wren', 'lark', 'finch'].map((n) => agentRecord({ id: `agent-${n}` as AgentId, workspaceId: workspaceOf(`agent-${n}`), provider: (n === 'wren' ? over.provider : n === 'lark' ? over.second : undefined) ?? 'claude', name: n }));
    const refusalOf = (id: string): string | null => { const a = agents.find((x) => x.id === id); return a ? reviewRefusal(a.provider, platform, agents.filter((x) => x.workspaceId === a.workspaceId && x.id !== a.id)) : null; };
    const host = new ComplianceHost({
        folderOf: (id) => (['shop', 'other'].includes(id) ? join(dir, id) : null), files: door, today, flows: () => service.builtins(), runs,
        agentFor: (id) => (name === null ? null : id === 'shop' ? { id: `agent-${name}`, name, cannot: refusalOf(`agent-${name}`) } : { id: 'agent-finch', name: 'finch', cannot: null }),
    });
    const sessions: { readonly agent: string; readonly events: DriverEvents }[] = [];
    const review = new ReviewSessions({
        file: null, platform, trusted: () => true, folder: (id) => join(dir, id),
        agent: (id) => agents.find((a) => a.id === id) ?? null, agentsIn: (ws) => agents.filter((a) => a.workspaceId === ws),
        driver: over.driver ?? ((r) => ({ events }) => { sessions.push({ agent: r.id, events }); return { cliSessionId: null, start: () => undefined, prompt: (text) => { prompts.push({ to: r.id, text: text as string }); }, kill: () => undefined, stop: async () => undefined }; }),
    });
    const of = (agent: string): DriverEvents => sessions.filter((x) => x.agent === `agent-${agent}`).at(-1)!.events;
    const store = await FlowStore.open(join(dir, 'home'));
    const engine = startFlowsEngine({
        store, now: Date.now, asleep: () => false, workspacePath: (id) => join(dir, id),
        sessions: { session: () => null, rows: () => [], prompt: () => { throw new Error('a review asks no agent'); }, subscribe: () => () => undefined },
        resolve: () => ({ kind: 'none' }), agent: () => null,
        supervisor: { start: () => {}, status: () => null, onChange: () => () => {}, readLog: () => null, stop: () => null } as never,
        envFor: () => ({}), addKnowledge: async () => ({ id: 'k' }), attention: {} as never, trust: () => 'trusted',
        builtins: { report: (ws, given, agentId, settled, check) => host.writeReport(ws, given, agentId, settled, check), env: over.env ?? (async () => []), genieKey: over.genieKey ?? (() => null), answers: over.answers ?? { refusal: async () => null, save: async () => { throw new Error('not for a report'); } }, look: over.look ?? ((ws) => repoPlaces(join(dir, ws))), mail, runs, review, trust: () => over.trust ?? 'trusted' },
    });
    service.attach({ store, scheduler: engine.scheduler, ...(engine.builtins ? { builtins: engine.builtins } : {}) });
    return {
        host, agents, runs, held, door, mail, mails, prompts, logs, engine, service,
        /** The review that this agent does answers its step. */
        reply: (agent: string, text: string) => { of(agent).onUpdate!({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } as never); of(agent).onTurnEnd!({ isError: false, stopReason: 'end_turn' } as never); },
        /** Its step fails, as at a provider's limit. */
        fails: (agent: string, raw: string) => { of(agent).onTurnEnd!({ isError: true, stopReason: null, raw } as never); },
        /** Its CLI leaves by itself. */
        quits: (agent: string) => { of(agent).onExit!(0, null); },
        stop: async () => { engine.stop(); await runs.flushed(); },
    };
}
export type Reviews = Awaited<ReturnType<typeof reviews>>;
