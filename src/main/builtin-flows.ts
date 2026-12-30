import { BUILTIN_FLOWS, BUILTIN_STEPS, isBuiltinFlowId, RUN_AGENT, type BuiltinFlow, type FlowNeeds } from '../core/builtin-flows.js';
import type { AnsweredBy } from '../core/compliance/profile.js';
import { CodexTooOld } from '../core/compliance/review-rules.js';
import type { FoundPlace, LookUp } from '../core/compliance/review-steps.js';
import { reviewOf, type RunEnd } from '../core/compliance/runs.js';
import { checkSaid, filledInSecret, stillHolds, withoutSecrets, type SecretCheck } from '../core/compliance/report-check.js';
import type { RunReply } from '../core/compliance-view.js';
import { canonicalKind, type NodeOutcome } from '../core/flow-canvas.js';
import { flowNodes } from '../core/flow-form.js';
import type { EnvValues } from '../core/secret-scan.js';
import type { ComplianceAsking } from './compliance-asking.js';
import type { Settled, WriteOutcome } from './compliance-files.js';
import type { HeldMail } from './compliance-mail.js';
import type { ComplianceRuns } from './compliance-runs.js';
import type { FlowPorts } from './flow-executors.js';
import { importFlowDocument } from './flow-kinds.js';
import type { createFlowRunner } from './flow-runner.js';
import type { FlowRecord } from './flow-store.js';
import type { ReviewSessions } from './review-session.js';
import type { UnarmedVerdict } from './workspace-verdict.js';

/**
 * RUNNING THE FLOWS GENIE BRINGS (Tynn #513; core/builtin-flows.ts says why they need no arming).
 *
 * A run is started by an agent, in its own workspace, or by a person, for the workspace's agent (Tynn #520). It is done in a
 * session of Genie's own that can only read (review-session.ts, Tynn #514): the agent itself is not prompted. One at a time in
 * a workspace. It has no record in the flow store, no schedule and no trigger, so nothing of a flow's life (arm, edit, copy
 * over, remove) applies to it. It lives in memory: when Genie stops under it, it is over. That it was, and how each run ended,
 * is in compliance-runs.ts; an agent that started one is told by the promise its mail is (compliance-mail.ts).
 *
 * ONLY A PERSON STOPS ONE. Its session is ended at once and nothing is written. Stop names the run and not the Flow: a page
 * that is behind shows a run that is over, and a newer one of the same Flow is not its to end (Tynn #1201).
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
    /** What a run has to be given; none, nothing. */
    readonly needs?: FlowNeeds;
}

export type BuiltinStart = { readonly ok: true; readonly title: string } | { readonly ok: false; readonly reason: string };

export interface BuiltinFlowsDeps {
    /** The runner every flow has (flow-runner.ts), over ports that `builtinPorts` made. */
    readonly run: ReturnType<typeof createFlowRunner>;
    /** The one write of a run: a report, through the one door (Tynn #511). `agentId` hears if it has to wait, and `settled` how that ended. `check`: what was left out of it. */
    readonly report: (workspaceId: string, given: unknown, agentId: string | null, settled: Settled, check: SecretCheck) => Promise<WriteOutcome>;
    /** The values of that workspace's env, for the check of a report (Tynn #514). A throw: they could not be read, and the report says so. */
    readonly env: (workspaceId: string) => Promise<EnvValues>;
    /** A key the host knows, as it is now, for the same check. Null: there is none yet. */
    readonly genieKey: () => string | null;
    /** Where a run's answers go (Tynn #515): why there is nothing to run for, or null; and how the saving went. */
    readonly answers: Pick<ComplianceAsking, 'refusal' | 'save'>;
    /** Whether a place a review names is in that workspace's repo (Tynn #516). */
    readonly look: (workspaceId: string) => LookUp;
    readonly mail: Pick<HeldMail, 'waits' | 'saving' | 'ended'>;
    readonly runs: Pick<ComplianceRuns, 'begin' | 'progress' | 'end'>;
    /** The session a run is done in. The ports of `run` ask it. */
    readonly review: Pick<ReviewSessions, 'refusal' | 'open' | 'end' | 'endAll'>;
    /** The workspace's verdict (`unarmed`, workspace-verdict.ts). An armed flow has a person's yes behind it; these have not, so only `trusted` starts one. */
    readonly trust: (workspaceId: string) => UnarmedVerdict;
}

const refuse = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason: `${reason} Nothing was run.` });

/** Why nothing starts, for the agent that asked and for the person in the workspace's Compliance tab. */
const NOT_TRUSTED: Readonly<Record<Exclude<UnarmedVerdict, 'trusted'>, string>> = {
    untrusted: 'This workspace is not trusted on this computer, so no Flow runs in it.',
    unread: 'Genie is still reading whether this workspace is trusted. Try again in a moment.',
    'no hosting': 'Genie\'s hosting did not start on this machine, so Genie cannot tell whether this workspace is trusted, and this review does not start. Restart Genie.',
    unknown: 'Genie does not know this workspace, so this review does not start.',
};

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

/** A run under way. */
interface Going {
    readonly abort: AbortController;
    /** What it hands in is being written: too late to stop it. */
    saving: boolean;
    /** Its book-keeping (compliance-runs.ts), once it has begun. */
    run: string | null;
}

/** How a run ended, for the history, and in the words of the mail to its agent. */
interface Ended { readonly end: RunEnd; readonly told: string }
const NOT_FINISHED = 'It did not finish, so there is no report:';
const noReport = (reason: string): Ended => ({ end: { kind: 'no_report', reason }, told: reason });
const STOPPED: Ended = { end: { kind: 'stopped' }, told: 'A person stopped it, so there is no report. Do not run it again unless they ask for it.' };
const isPrompt = (kind: unknown): boolean => canonicalKind(String(kind)) === 'genie/agent_prompt';
const NOT_YET: ReadonlySet<NodeOutcome> = new Set(['not reached', 'running', 'queued', 'paused']);

export class BuiltinFlows {
    readonly #deps: BuiltinFlowsDeps;
    readonly #running = new Map<string, Going>();
    #quitting = false;
    readonly #listeners = new Set<() => void>();

    constructor(deps: BuiltinFlowsDeps) { this.#deps = deps; }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    inFlightCount(): number { return this.#running.size; }

    list(workspaceId: string): readonly SeenBuiltinFlow[] {
        return BUILTIN_FLOWS.map(({ id, title, says, needs }) => ({ id, title, says, running: this.#running.has(keyOf(workspaceId, id)), ...(needs === undefined ? {} : { needs }) }));
    }

    /**
     * Starts one, done by an agent of that workspace, and answers at once. An agent that asked for it hears by mail how it
     * ended; a person sees it on the page. `given`: what the Flow needs (Tynn #517), checked by the Flow before anything runs.
     */
    async start(workspaceId: string, id: string, agent: RunFor, by: AnsweredBy = 'agent', given?: unknown): Promise<BuiltinStart> {
        const listed = BUILTIN_FLOWS.find((f) => f.id === id);
        if (!listed) return refuse('Genie brings no Flow with that id.');
        const ready = listed.prepare?.(given, by);
        if (ready?.ok === false) return refuse(ready.reason);
        const flow: BuiltinFlow = ready ? { ...listed, document: ready.document, report: ready.report } : listed;
        const problem = builtinFlowProblem(flow);
        if (problem !== null) return refuse(`This Flow cannot be run: ${problem}.`);
        const trust = this.#deps.trust(workspaceId);
        if (trust !== 'trusted') return refuse(NOT_TRUSTED[trust]);
        const refusal = this.#deps.review.refusal(agent.id);
        if (refusal !== null) return refuse(refusal);
        const key = keyOf(workspaceId, id);
        const under = BUILTIN_FLOWS.find((f) => this.#running.has(keyOf(workspaceId, f.id)));
        if (under) return refuse(`"${under.title}" is running in this workspace already.${by === 'agent' && under.hands_in === 'report' ? ' Its report will be in `runs`.' : ''}`);
        // Taken before anything is waited for, so that two asked for together are not both started.
        const going: Going = { abort: new AbortController(), saving: false, run: null };
        this.#running.set(key, going);
        const over = (): void => { this.#running.delete(key); this.#changed(); };
        const nothing = flow.hands_in === 'answers' ? await this.#deps.answers.refusal(workspaceId).catch(() => 'Genie could not read what is answered here.') : null;
        if (nothing !== null) { over(); return refuse(nothing); }
        // What was filled in stands in the report. A guest's words are checked for keys.
        if (given !== undefined && filledInSecret(given, by === 'guest' ? null : await this.#env(workspaceId), this.#own())) { over(); return refuse('What was filled in holds what looks like a secret, and it would stand in the report. Take it out and start again.'); }
        const note = by !== 'agent' ? null : await this.#deps.mail.waits(agent.id, whatOf(flow), 'run').catch(() => null);
        if (note === null && by === 'agent') { over(); return refuse('Genie could not write down that you are to hear how it ends.'); }
        const run = going.run = this.#deps.runs.begin(workspaceId, { flow: flow.id, title: flow.title, by, agent: agent.name }, promptsOf(flow).length);
        this.#changed();
        void this.#run(workspaceId, flow, agent, by, going, run, note).catch(() => noReport('It failed, and Genie cannot say why. There is no report.'))
            .then(async ({ end, told }) => {
                // Over first: an agent that reads the mail may run it again.
                this.#running.delete(key);
                // Genie is stopping: the run and the promise stay as they are, and the next start says that it was interrupted. What was saved is there, and is told.
                const stays = this.#quitting && end.kind !== 'report' && end.kind !== 'answers';
                if (!stays) this.#deps.runs.end(run, end);
                this.#changed();
                if (!stays) await this.#deps.mail.ended(note, { told });
            }).catch(() => undefined);
        return { ok: true, title: flow.title };
    }

    /** THE PERSON'S STOP (compliance-host.ts, for a person's client only). */
    stop(workspaceId: string, run: string): RunReply {
        const here = BUILTIN_FLOWS.flatMap((f) => this.#running.get(keyOf(workspaceId, f.id)) ?? []);
        const going = here.find((g) => g.run === run);
        if (!going) {
            return { ok: false, over: true, reason: here.length === 0 ? 'It is not running any more. Nothing was stopped.'
                : 'That run had already ended. Nothing was stopped: the one that runs now is another, and it goes on.' };
        }
        if (going.saving) return { ok: false, over: true, reason: 'It has just ended, and what it found is being saved. Nothing was stopped.' };
        // Pressed again while it ends, it is the same stop.
        this.#deps.runs.progress(run, { stopping: true });
        going.abort.abort();
        return { ok: true };
    }

    /** Genie stops: every run's session is told to end before this returns. */
    quit(): void { this.#quitting = true; void this.#deps.review.endAll(); }

    /** One run, whole. */
    async #run(workspaceId: string, flow: BuiltinFlow, agent: RunFor, by: AnsweredBy, going: Going, run: string, note: string | null): Promise<Ended> {
        const { runs, review } = this.#deps, { signal } = going.abort;
        const outputs: Record<string, unknown> = {}, prompts = promptsOf(flow);
        const at = new Date().toISOString();
        const record: FlowRecord = {
            id: flow.id, workspaceId, name: flow.title, document: flow.document as Record<string, unknown>, armed: false,
            createdBy: { kind: 'agent', id: agent.id, name: agent.name }, createdAt: at, updatedAt: at, refusals: [], runs: [],
        };
        // Stopped before it began: no session is started at all.
        if (signal.aborted) return STOPPED;
        // The stop ends the session itself, also while it is still starting.
        try { await review.open(workspaceId, agent.id, signal); } catch (error) {
            const { message } = error as Error;
            return signal.aborted ? STOPPED : { end: { kind: 'no_report', reason: message, ...(error instanceof CodexTooOld ? { fix: 'toolchain' as const } : {}) }, told: `It did not start, so there is no report: ${message}` };
        }
        // Its session goes with the run, however that ends; the report is written after.
        const ran = await this.#deps.run(record, null, {
            output: (nodeId, value) => { outputs[nodeId] = value; },
            nodes: (now) => runs.progress(run, { done: prompts.filter((id) => !NOT_YET.has(now[id] ?? 'not reached')).length }),
        }, undefined, { signal, stoppedBy: () => (signal.aborted ? 'a person' : null) }).finally(() => review.end(workspaceId));
        if (signal.aborted) return STOPPED;
        if (ran.outcome !== 'ran') return { ...noReport(ran.reason), told: `${NOT_FINISHED} ${ran.reason}` };
        let given: unknown, check: SecretCheck, held: boolean;
        try {
            const finds = this.#deps.look(workspaceId), found = new Map<string, FoundPlace>();
            const look: LookUp = async (where, words) => { const there = await finds(where, words); if (there !== null) found.set(where, there); return there; };
            const env = await this.#env(workspaceId), read = await withoutSecrets(outputs, env, look, this.#own());
            check = read.check;
            given = await flow.report(read.outputs, look);
            // A place that was found is found again, also when the words of its line are gone.
            held = await stillHolds(given, env, read.outputs, (bare) => flow.report(bare, async (where) => found.get(where) ?? null), this.#own());
        } catch { return noReport(`It ended, and what came back is not a ${flow.hands_in === 'answers' ? 'list of findings' : 'report'}. Nothing was saved.`); }
        // Looking takes a moment, and a stop in it counts.
        if (signal.aborted) return STOPPED;
        if (held) return noReport('It ended, and what it found still held what looks like a secret. Nothing was saved.');
        if (flow.hands_in === 'answers') {
            going.saving = true;
            await this.#deps.mail.saving(note);
            let later: RunEnd | null = null;
            const { end, told } = await this.#deps.answers.save(workspaceId, given, agent, by, (now) => { later = now; runs.end(run, now); });
            return { end: later ?? end, told: ['It ended.', told, ...checkSaid(check)].join(' ') };
        }
        // Compared with the last of its own name, so a report of another name is no report of this review.
        if ((given as { flow?: unknown } | null)?.flow !== reviewOf(flow.id)) return noReport('It ended, and what came back is the report of another review. Nothing was saved.');
        going.saving = true;
        await this.#deps.mail.saving(note);
        let settled: RunEnd | null = null;
        const saved = await this.#deps.report(workspaceId, given, by !== 'agent' ? null : agent.id, (end) => {
            settled = end === 'dropped' ? { kind: 'no_report', reason: 'A person chose not to save its report.' }
                : 'saved' in end ? { kind: 'report', report: idOf(end.saved) } : { kind: 'no_report', reason: end.refused };
            runs.end(run, settled);
        }, check);
        if (saved.ok) return { end: { kind: 'report', report: idOf(saved.path) }, told: `It ended, and its report is saved: ${saved.path}. \`runs\` and \`result\` of the \`compliance\` tool read it.${checkSaid(check).map((said) => ` ${said}`).join('')}` };
        return { end: settled ?? (saved.held === undefined ? { kind: 'no_report', reason: saved.reason } : { kind: 'waits' }), told: `It ended. ${saved.reason}` };
    }

    async #env(workspaceId: string): Promise<EnvValues | null> { try { return await this.#deps.env(workspaceId); } catch { return null; } }
    #own(): EnvValues { const key = this.#deps.genieKey(); return key === null ? [] : [['GENIE_KEY', key]]; }

    #changed(): void { for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } } }
}

const keyOf = (workspaceId: string, id: string): string => JSON.stringify([workspaceId, id]);
const whatOf = (flow: BuiltinFlow): string => `the run of "${flow.title}"`;
/** The steps an agent does: what a person counts. */
const promptsOf = (flow: BuiltinFlow): readonly string[] => {
    const read = importFlowDocument(flow.document);
    return read.ok ? flowNodes(read.document).filter((n) => isPrompt(n.kind)).map((n) => n.id) : [];
};
/** A report's id is its file's name. */
const idOf = (path: string): string => path.split('/').at(-1)!.replace(/\.md$/, '');
