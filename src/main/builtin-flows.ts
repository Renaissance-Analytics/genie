import { BUILTIN_FLOWS, BUILTIN_STEPS, isBuiltinFlowId, RUN_AGENT, type BuiltinFlow } from '../core/builtin-flows.js';
import { canonicalKind } from '../core/flow-canvas.js';
import { flowNodes } from '../core/flow-form.js';
import type { ComplianceAsking } from './compliance-asking.js';
import type { WriteOutcome } from './compliance-files.js';
import type { HeldMail } from './compliance-mail.js';
import type { FlowPorts } from './flow-executors.js';
import { importFlowDocument } from './flow-kinds.js';
import type { createFlowRunner } from './flow-runner.js';
import type { FlowRecord } from './flow-store.js';
import type { ReviewSessions } from './review-session.js';

/**
 * RUNNING THE FLOWS GENIE BRINGS (Tynn #513; core/builtin-flows.ts says why they need no arming).
 *
 * A run is started by an agent, in its own workspace, and done in a session of Genie's own that can only read
 * (review-session.ts, Tynn #514): the agent itself is not prompted. One at a time in a workspace. It has no record in the
 * flow store, no schedule and no trigger, so nothing of a flow's life (arm, edit, copy over, remove) applies to it. It lives
 * in memory: when Genie stops under it, it is over, and its agent is told so at the next start by the promise its mail is (compliance-mail.ts).
 */
export interface RunFor {
    readonly id: string;
    readonly name: string;
}

export interface SeenBuiltinFlow {
    readonly id: string;
    readonly title: string;
    readonly says: string;
    readonly running: boolean;
}

export type BuiltinStart = { readonly ok: true; readonly title: string } | { readonly ok: false; readonly reason: string };

export interface BuiltinFlowsDeps {
    /** The runner every flow has (flow-runner.ts), over ports that `builtinPorts` made. */
    readonly run: ReturnType<typeof createFlowRunner>;
    /** The one write of a run: a report, through the one door (Tynn #511). `agentId` hears if it has to wait. */
    readonly report: (workspaceId: string, given: unknown, agentId: string) => Promise<WriteOutcome>;
    /** Where a run's answers go (Tynn #515): why there is nothing to run for, or null; and how the saving went, in words. */
    readonly answers: Pick<ComplianceAsking, 'refusal' | 'save'>;
    readonly mail: Pick<HeldMail, 'waits' | 'ended'>;
    /** The session a run is done in. The ports of `run` ask it. */
    readonly review: Pick<ReviewSessions, 'refusal' | 'open' | 'end' | 'endAll'>;
    /** The workspace's verdict. An armed flow has a person's yes behind it; these have not, so only `trusted` starts one. */
    readonly trust: (workspaceId: string) => 'trusted' | 'untrusted' | 'unread';
}

const refuse = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason: `${reason} Nothing was run.` });

/** What is wrong with a definition, or null. Genie's own are held to this by a test, and each once more as it is run. */
export function builtinFlowProblem(flow: BuiltinFlow): string | null {
    if (!isBuiltinFlowId(flow.id)) return 'its id does not say that it is built in';
    const read = importFlowDocument(flow.document);
    if (!read.ok) return read.problems.join('; ');
    const steps = flowNodes(read.document);
    const other = steps.map((n) => canonicalKind(String(n.kind))).find((kind) => !BUILTIN_STEPS.has(kind));
    if (other !== undefined) return `it has a step that is not read-only: ${other}`;
    return steps.some((n) => canonicalKind(String(n.kind)) === 'genie/agent_prompt' && n.config?.agent !== RUN_AGENT) ? 'it prompts an agent other than the one that runs it' : null;
}

/** The ports of a run: a prompt to the agent it is for goes to `prompt` (the run's own session), and everything else a flow can do is refused. */
export function builtinPorts(prompt: FlowPorts['promptAgent'], agentId: string, escapesPromptValues?: (address: string) => boolean): FlowPorts {
    const no = async (): Promise<never> => { throw new Error('a Flow that Genie brings only reads and reports'); };
    return {
        promptAgent: (address, text, hooks, options) => (address === RUN_AGENT ? prompt(agentId, text, hooks, options) : no()),
        runCommand: no, addKnowledge: no, moveFile: no, callTool: no,
        ...(escapesPromptValues ? { escapesPromptValues: () => escapesPromptValues(agentId) } : {}),
    };
}

export class BuiltinFlows {
    readonly #deps: BuiltinFlowsDeps;
    readonly #running = new Set<string>();
    #quitting = false;
    readonly #listeners = new Set<() => void>();

    constructor(deps: BuiltinFlowsDeps) { this.#deps = deps; }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    inFlightCount(): number { return this.#running.size; }

    list(workspaceId: string): readonly SeenBuiltinFlow[] {
        return BUILTIN_FLOWS.map(({ id, title, says }) => ({ id, title, says, running: this.#running.has(keyOf(workspaceId, id)) }));
    }

    /** Starts one for an agent, in that agent's workspace, and answers at once. How it ended comes by mail. */
    async start(workspaceId: string, id: string, agent: RunFor): Promise<BuiltinStart> {
        const flow = BUILTIN_FLOWS.find((f) => f.id === id);
        if (!flow) return refuse('Genie brings no Flow with that id.');
        const problem = builtinFlowProblem(flow);
        if (problem !== null) return refuse(`This Flow cannot be run: ${problem}.`);
        const trust = this.#deps.trust(workspaceId);
        if (trust === 'untrusted') return refuse('This workspace is not trusted on this computer, so no Flow runs in it.');
        if (trust !== 'trusted') return refuse('Genie is still reading whether this workspace is trusted. Try again in a moment.');
        const refusal = this.#deps.review.refusal(agent.id);
        if (refusal !== null) return refuse(refusal);
        const key = keyOf(workspaceId, id);
        const under = BUILTIN_FLOWS.find((f) => this.#running.has(keyOf(workspaceId, f.id)));
        if (under) return refuse(`"${under.title}" is running in this workspace already. Its report will be in \`runs\`.`);
        // Taken before anything is waited for, so that two asked for together are not both started.
        this.#running.add(key);
        const end = (): void => { this.#running.delete(key); this.#changed(); };
        const nothing = flow.hands_in === 'answers' ? await this.#deps.answers.refusal(workspaceId).catch(() => 'Genie could not read what is answered here.') : null;
        if (nothing !== null) { end(); return refuse(nothing); }
        const note = await this.#deps.mail.waits(agent.id, `the run of "${flow.title}"`, 'run').catch(() => null);
        if (note === null) { end(); return refuse('Genie could not write down that you are to hear how it ends.'); }
        this.#changed();
        void this.#run(workspaceId, flow, agent).catch(() => 'It failed, and Genie cannot say why. There is no report.')
            // Over first: an agent that reads the mail may run it again.
            .then((told) => {
                end();
                // Genie is stopping: the promise stays, and the next start says that the run was interrupted.
                return this.#quitting ? undefined : this.#deps.mail.ended(note, { told });
            }).catch(() => undefined);
        return { ok: true, title: flow.title };
    }

    /** Genie stops: every run's session is told to end before this returns. */
    quit(): void { this.#quitting = true; void this.#deps.review.endAll(); }

    /** One run, whole; how it ended, in words. */
    async #run(workspaceId: string, flow: BuiltinFlow, agent: RunFor): Promise<string> {
        const outputs: Record<string, unknown> = {};
        const at = new Date().toISOString();
        const record: FlowRecord = {
            id: flow.id, workspaceId, name: flow.title, document: flow.document as Record<string, unknown>, armed: false,
            createdBy: { kind: 'agent', id: agent.id, name: agent.name }, createdAt: at, updatedAt: at, refusals: [], runs: [],
        };
        try { await this.#deps.review.open(workspaceId, agent.id); } catch (error) { return `It did not start, so there is no report: ${(error as Error).message}`; }
        // Its session goes with the run, however that ends; the report is written after.
        const ran = await this.#deps.run(record, null, { output: (nodeId, value) => { outputs[nodeId] = value; } }).finally(() => this.#deps.review.end(workspaceId));
        if (ran.outcome !== 'ran') return `It did not finish, so there is no report: ${ran.reason}`;
        let given: unknown;
        try { given = flow.report(outputs); } catch { return `It ended, and what came back is not a ${flow.hands_in === 'answers' ? 'list of findings' : 'report'}. Nothing was saved.`; }
        if (flow.hands_in === 'answers') return `It ended. ${await this.#deps.answers.save(workspaceId, given, agent)}`;
        const saved = await this.#deps.report(workspaceId, given, agent.id);
        return saved.ok ? `It ended, and its report is saved: ${saved.path}. \`runs\` and \`result\` of the \`compliance\` tool read it.` : `It ended. ${saved.reason}`;
    }

    #changed(): void { for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } } }
}

const keyOf = (workspaceId: string, id: string): string => JSON.stringify([workspaceId, id]);
