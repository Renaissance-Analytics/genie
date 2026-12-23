import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentId } from '../../src/core/identity.js';
import { ComplianceFiles, type ComplianceFilePorts } from '../../src/main/compliance-files.js';
import { ComplianceHeld } from '../../src/main/compliance-held.js';
import { ComplianceHost } from '../../src/main/compliance-host.js';
import { HeldMail } from '../../src/main/compliance-mail.js';
import { ComplianceRuns } from '../../src/main/compliance-runs.js';
import { FlowStore } from '../../src/main/flow-store.js';
import { startFlowsEngine } from '../../src/main/flows-engine.js';
import { FlowsService } from '../../src/main/flows-host.js';

/*
 * ONE GENIE THAT RUNS REVIEWS, less the agents: the engine, the runner, the store of runs, the host, the one door for files and
 * the mail are the real ones, wired as genie-host.ts wires them. An agent's session is what a test says it is.
 */
export const TODAY = '2026-12-23';
export type Found = { readonly id: string; readonly state: 'seen' | 'not_seen' | 'not_assessed'; readonly text: string };
export const findings = (flow: string, ...found: readonly Found[]): string => JSON.stringify({
    flow, controls: found.map((f) => ({ id: f.id, state: f.state, [{ seen: 'seen', not_seen: 'missing', not_assessed: 'ask' }[f.state]]: [{ text: f.text }] })),
});

export interface ReviewsOver {
    readonly files?: Partial<ComplianceFilePorts>;
    readonly trust?: 'trusted' | 'untrusted' | 'unread';
    /** Who a person's review goes to. */
    readonly agent?: string | null;
    readonly today?: () => string;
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
    const host = new ComplianceHost({
        folderOf: (id) => (['shop', 'other'].includes(id) ? join(dir, id) : null), files: door, today, flows: () => service.builtins(), runs,
        agentFor: (id) => (name === null ? null : id === 'shop' ? { id: `agent-${name}`, name } : { id: 'agent-finch', name: 'finch' }),
    });
    const sessions = new Map(['wren', 'lark', 'finch'].map((n) => [`agent-${n}`, { running: true, turnState: 'idle', rows: [] as { event: unknown }[], limit: undefined as unknown }]));
    const listeners = new Set<(id: string) => void>();
    const tell = (id: string) => { for (const l of [...listeners]) l(id); };
    const store = await FlowStore.open(join(dir, 'home'));
    const engine = startFlowsEngine({
        store, now: Date.now, asleep: () => false, workspacePath: (id) => join(dir, id),
        sessions: {
            session: (id) => (sessions.get(id) ?? null) as never, rows: (id) => sessions.get(id)?.rows ?? [],
            prompt: (id, text, by) => { prompts.push({ to: id, text }); const s = sessions.get(id)!; s.rows.push({ event: { kind: 'turn', by } }); s.turnState = 'working'; tell(id); return true; },
            subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        },
        resolve: (text) => (sessions.has(text) ? { kind: 'one', id: text as AgentId } : { kind: 'none' }),
        agent: (id) => (sessions.has(id) ? { name: id.slice('agent-'.length), workspaceId: id === 'agent-finch' ? 'other' : 'shop' } : null),
        supervisor: { start: () => {}, status: () => null, onChange: () => () => {}, readLog: () => null, stop: () => null } as never,
        envFor: () => ({}), addKnowledge: async () => ({ id: 'k' }), attention: {} as never, trust: () => over.trust ?? 'trusted',
        builtins: { report: (ws, given, agentId, settled) => host.writeReport(ws, given, agentId, settled), mail, runs },
    });
    service.attach({ store, scheduler: engine.scheduler, ...(engine.builtins ? { builtins: engine.builtins } : {}) });
    return {
        host, runs, held, door, mail, mails, prompts, logs, engine, service,
        /** The agent's turn ends with this answer. */
        reply: (agent: string, text: string) => { const s = sessions.get(`agent-${agent}`)!; s.rows.push({ event: { kind: 'message', speaker: 'agent', text } }); s.turnState = 'idle'; tell(`agent-${agent}`); },
        /** The agent's session ends under it. */
        quits: (agent: string) => { sessions.get(`agent-${agent}`)!.running = false; tell(`agent-${agent}`); },
        /** Its provider's limit, or none. */
        limited: (agent: string, until: number | null) => { const s = sessions.get(`agent-${agent}`)!; s.limit = until === null ? undefined : { state: 'held', resumeAtMs: until }; tell(`agent-${agent}`); },
        stop: async () => { engine.stop(); await runs.flushed(); },
    };
}
export type Reviews = Awaited<ReturnType<typeof reviews>>;
