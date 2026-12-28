import { agentShells } from './agent-shells.js';
import type { TimedEvent } from './stream-view.js';

/**
 * WHAT A RUN WOULD LOSE IF ITS PROCESS ENDED NOW (Tynn #1119; the owner, 2026-12-16: an account move "hit every workspace").
 * A Claude run's background work lives in its CLI process. A new process on the same thread (an account move, a restart)
 * starts with none of it:
 *
 * - **background agents** (the Agent tool with `run_in_background`): Claude's task notices, `taskType: local_agent`
 *   (core/background-tasks.ts, read through core/agent-shells.ts). The task id IS the agent's id: the owner's ledgers show
 *   `SendMessage({ to: <task id> })` bringing one back under the same task id, its transcript intact
 *   (`<project>/<session>/subagents/agent-<id>.jsonl`). The next process reports each one it lost as
 *   `stopped` — "didn't finish before the previous session ended" — and does nothing else about it;
 * - **other background tasks** (shells, Monitor watches, remote agents): gone; they cannot be resumed, only run again;
 * - **session-only scheduled jobs** (CronCreate without `durable`): the agent's own tool calls in this run, with what each
 *   answered ("Scheduled recurring job <id> … Session-only (not written to disk, dies when Claude exits)"), less those it
 *   deleted (CronDelete) and the one-shots that have already fired. A durable job is on disk and survives.
 *
 * Read from the run's own rows (this process's), nothing else; a subagent's own calls are not the agent's.
 */
export interface CutSubagent { readonly id: string; readonly description: string | null }
export interface CutTask { readonly id: string; readonly kind: string; readonly description: string | null; readonly command: string | null }
export interface CutJob { readonly id: string | null; readonly cron: string; readonly recurring: boolean; readonly prompt: string }
export interface CutWork {
    readonly subagents: readonly CutSubagent[];
    /** Running background work that is not a resumable agent: shells, watches, remote agents. */
    readonly tasks: readonly CutTask[];
    readonly jobs: readonly CutJob[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The job id in CronCreate's answer ("Scheduled recurring job 7c1d2e3f (…)", "Scheduled one-shot task cb0ef577 (…)"). */
const SCHEDULED_ID = /\bScheduled\b[^\n]*?\b(?:job|task)\s+([0-9a-z]{4,})\b/i;

/**
 * When a one-shot cron with its minute, hour, day and month pinned fires, in local time (Claude Code's scheduler is local),
 * after it was made: `null` when the expression pins less than that (it is kept: Genie does not guess it has fired).
 */
function oneShotFiresAt(cron: string, createdAt: number | null): number | null {
    if (createdAt === null) return null;
    const f = cron.trim().split(/\s+/);
    if (f.length !== 5 || !f.slice(0, 4).every((x) => /^\d+$/.test(x))) return null;
    const [minute, hour, day, month] = f.slice(0, 4).map(Number) as [number, number, number, number];
    const made = new Date(createdAt);
    let at = new Date(made.getFullYear(), month - 1, day, hour, minute).getTime();
    if (at < createdAt) at = new Date(made.getFullYear() + 1, month - 1, day, hour, minute).getTime();
    return at;
}

export function cutWork(rows: readonly TimedEvent[], nowMs: number): CutWork {
    const shells = agentShells(rows);
    const live = shells.running.filter((s) => !s.ambient);
    const subagents = live.filter((s) => s.kind === 'subagent').map((s) => ({ id: s.key, description: s.description }));
    const tasks = live.filter((s) => s.kind !== 'subagent').map((s) => ({ id: s.key, kind: s.kind, description: s.description, command: s.command }));

    // The agent's own CronCreate / CronDelete calls, by call id: a name rides the first row, the input and answer later ones.
    const calls = new Map<string, { name: string; input: Record<string, unknown> | null; output: string | null; at: number | null; sub: boolean }>();
    const order: string[] = [];
    for (const { event: e, at } of rows) {
        if (e.kind !== 'tool' || e.toolCallId === '') continue;
        const known = calls.get(e.toolCallId);
        const call = known ?? { name: '', input: null, output: null, at, sub: false };
        if (!known) { calls.set(e.toolCallId, call); order.push(e.toolCallId); }
        const said = `${e.name ?? ''} ${e.title ?? ''}`.trim();
        if (said !== '' && call.name === '') call.name = said;
        if (isRecord(e.rawInput)) { call.input = e.rawInput; call.at = at; }
        if (typeof e.output === 'string') call.output = e.output;
        if (e.parentToolCallId !== undefined) call.sub = true;
    }
    const jobs: (CutJob & { firesAt: number | null })[] = [];
    for (const id of order) {
        const call = calls.get(id)!;
        if (call.sub || call.input === null) continue;
        if (/\bCronDelete\b/.test(call.name)) {
            const gone = call.input['id'];
            if (typeof gone === 'string' && call.output !== null) for (let i = jobs.length - 1; i >= 0; i -= 1) if (jobs[i]!.id === gone) jobs.splice(i, 1);
            continue;
        }
        if (!/\bCronCreate\b/.test(call.name) || call.output === null) continue;
        const cron = call.input['cron'];
        const prompt = call.input['prompt'];
        const jobId = SCHEDULED_ID.exec(call.output)?.[1] ?? null;
        // Not scheduled (refused), or written to disk: neither dies with the process.
        if (typeof cron !== 'string' || typeof prompt !== 'string' || jobId === null) continue;
        if (call.input['durable'] === true || !/session-only/i.test(call.output)) continue;
        const recurring = call.input['recurring'] !== false;
        jobs.push({ id: jobId, cron, recurring, prompt, firesAt: recurring ? null : oneShotFiresAt(cron, call.at) });
    }
    return {
        subagents,
        tasks,
        jobs: jobs.filter((j) => j.firesAt === null || j.firesAt > nowMs).map(({ id, cron, recurring, prompt }) => ({ id, cron, recurring, prompt })),
    };
}

export const cutNothing = (cut: CutWork): boolean => cut.subagents.length === 0 && cut.tasks.length === 0 && cut.jobs.length === 0;

export interface MoveCut {
    readonly from: string;
    readonly to: string;
    readonly provider?: string;
    /** The turn was not over: it is told to carry on. */
    readonly turnCut: boolean;
    /** The calls that were still running when the process ended (Tynn #1248). */
    readonly calls?: readonly { readonly label: string; readonly command: string | null }[];
    /** Messages given to it mid-turn that it may not have read (`AgentSession.takenMidTurn`). */
    readonly unread?: readonly { readonly by: string | null; readonly text: string }[];
    /** On a new conversation: the person's choice, or its chat is gone from the machine (Tynn #1244). */
    readonly fresh?: boolean;
    /** The new account did not take it: it runs on `from` again. */
    readonly back?: boolean;
}

/**
 * WHAT THE NEW RUN IS TOLD (Tynn #1119, #1248), as its first word from Genie: what the move ended and how to bring each back. One
 * line per item, each starting "- ", in the order they were reported. `null` when the move cut nothing and no turn.
 */
export function cutWorkWords(cut: CutWork, input: MoveCut): string | null {
    const calls = input.calls ?? [], unread = input.unread ?? [];
    if (cutNothing(cut) && !input.turnCut && calls.length === 0 && unread.length === 0) return null;
    const name = input.provider === 'codex' ? 'Codex' : 'Claude';
    const out: string[] = [
        `${input.back ? `Genie could not move you from ${input.from} to ${input.to}, so you are on ${input.from} again.` : `Genie moved you from ${input.from} to ${input.to} (the active ${name} account changed).`} That started a new ${name} process on ${input.fresh ? 'a new conversation' : 'this same conversation'}, and the old process ended${cutNothing(cut) ? '.' : ', taking with it the background work below, which had not finished.'}`,
    ];
    if (calls.length > 0) {
        out.push('', `${calls.length === 1 ? 'This call was' : 'These calls were'} still running and ${calls.length === 1 ? 'was' : 'were'} stopped part-way. Before you run ${calls.length === 1 ? 'it' : 'one'} again, check what it left:`);
        for (const c of calls) out.push(`- ${c.command === null ? c.label : `${c.label}: ${c.command}`}`);
    }
    if (input.turnCut) out.push('', 'Your turn was cut mid-way. Check the state of anything you were changing, then carry on from where you left off.');
    if (unread.length > 0) {
        out.push('', 'You were given these messages during that turn and may not have read them. If they are not in the conversation above, act on them now:');
        for (const m of unread) out.push(`- ${m.by === null || m.by === 'you' ? 'from the person' : `from ${m.by}`}: ${m.text}`);
    }
    if (cut.subagents.length > 0) {
        out.push('', 'Background agents that were stopped. Resume each one now with SendMessage to its id (it keeps its own transcript):');
        for (const s of cut.subagents) out.push(`- ${s.id}: ${s.description ?? '(no description)'}`);
    }
    if (cut.jobs.length > 0) {
        out.push('', 'Scheduled jobs that were lost (they were session-only). Recreate each one with CronCreate, same schedule and prompt:');
        for (const j of cut.jobs) out.push(`- ${j.id ?? '(no id)'}, ${j.recurring ? 'recurring' : 'one-shot'}, cron "${j.cron}": ${j.prompt}`);
    }
    if (cut.tasks.length > 0) {
        out.push('', 'Background commands that ended with the old process. Start each one again now, unless what it was for is done:');
        for (const t of cut.tasks) out.push(`- ${t.id}: ${[t.description, t.command].filter((x) => x !== null).join(', command: ') || '(no description)'}`);
    }
    return out.join('\n');
}

/**
 * Which of the cut background agents started again in the new run's rows (the same task id, after SendMessage). Only a start counts, or
 * being in the live set: a resumed Claude reports every one it lost as `stopped` (`unfinished_at_resume`) whether or not it comes back.
 */
export function resumedSubagents(cut: CutWork, rows: readonly TimedEvent[]): { back: CutSubagent[]; notBack: CutSubagent[] } {
    const started = new Set(rows.flatMap(({ event: e }) => (e.kind !== 'notice' ? [] : [...(e.task?.event === 'started' ? [e.task.taskId] : []), ...(e.tasks ?? []).map((t) => t.taskId)])));
    return { back: cut.subagents.filter((s) => started.has(s.id)), notBack: cut.subagents.filter((s) => !started.has(s.id)) };
}

const named = (s: CutSubagent): string => (s.description ? `${s.id} (${s.description})` : s.id);

/** What the chat is told after the resume turn: which background agents came back, and which did not. */
export function resumedWords(cut: CutWork, rows: readonly TimedEvent[]): string | null {
    if (cut.subagents.length === 0) return null;
    const { back, notBack } = resumedSubagents(cut, rows);
    const head = `${back.length} of ${cut.subagents.length} background agents came back after the account move`;
    return `${head}${back.length > 0 ? `: ${back.map(named).join(', ')}` : ''}${notBack.length > 0 ? `; not resumed: ${notBack.map(named).join(', ')}` : ''}.`;
}
