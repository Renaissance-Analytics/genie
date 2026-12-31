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
 * - **other background tasks** (shells, Monitor watches, remote agents): gone; they cannot be resumed, only run again. One a helper
 *   started names it (`owner`); a command a helper waits on in the foreground is the helper's own step, and not listed;
 * - **session-only scheduled jobs** (CronCreate without `durable`): the agent's own tool calls in this run, with what each
 *   answered ("Scheduled recurring job <id> … Session-only (not written to disk, dies when Claude exits)"), less those it
 *   deleted (CronDelete) and the one-shots that have already fired. A durable job is on disk and survives. On the SAME conversation
 *   Claude Code brings these back itself (measured with 2.1.358, 2026-12-28), so they are lost only to a new one.
 *
 * What is started again, and how, is core/bring-back.ts.
 *
 * Read from the run's own rows (this process's), nothing else; a subagent's own calls are not the agent's.
 */
/** `owner`: the helper that started it, by id; absent = the agent itself. `known`: what an earlier asking saw of it, for the agent (core/bring-back.ts). */
export interface CutSubagent { readonly id: string; readonly description: string | null; readonly owner?: string; /** Its account's limit had ended it already: {@link limitedHelpers}. */ readonly limited?: true }
export interface CutTask { readonly id: string; readonly kind: string; readonly description: string | null; readonly command: string | null; readonly owner?: string; readonly watch?: true; readonly known?: string }
export interface CutJob { readonly id: string | null; readonly cron: string; readonly recurring: boolean; readonly prompt: string }
export interface CutWork {
    readonly subagents: readonly CutSubagent[];
    /** Running background work that is not a resumable agent: shells, watches, remote agents. */
    readonly tasks: readonly CutTask[];
    readonly jobs: readonly CutJob[];
    /** Helpers that were over, but whose own background work was cut: what is known of them. */
    readonly over?: readonly CutSubagent[];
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

/** How Claude Code words a helper's end whose own request the account refused (measured with 2.1.358, 2026-12-29). */
const BY_LIMIT = /\berror type rate_limit\b|\bHTTP 429\b|\bhit your [^.\n]{0,40}\blimit\b/i;

/**
 * The helpers the account's limit ended, and nobody has dealt with (Tynn #1542): the refusal ends each one at its next request, as
 * `failed`, a moment before the agent is moved for the same refusal. A turn of the agent's that went well after it ends that: it knew, and chose.
 */
export function limitedHelpers(rows: readonly TimedEvent[]): ReadonlySet<string> {
    const out = new Set<string>();
    for (const { event: e } of rows) {
        if (e.kind === 'run' || e.kind === 'finished') out.clear();
        if (e.kind !== 'notice' || !e.task || e.task.event === 'progress') continue;
        const { taskId, event, status, summary } = e.task;
        if (event !== 'started' && status === 'failed' && BY_LIMIT.test(summary ?? '')) out.add(taskId);
        else if (event === 'started' || (status !== null && status !== 'failed')) out.delete(taskId);
    }
    return out;
}

export function cutWork(rows: readonly TimedEvent[], nowMs: number): CutWork {
    const shells = agentShells(rows), refused = limitedHelpers(rows);
    const live = shells.running.filter((x) => !x.ambient && x.foreground !== true);
    const owner = (x: { owner?: string }): { owner?: string } => (x.owner === undefined ? {} : { owner: x.owner });
    const subagents: CutSubagent[] = [
        ...live.filter((x) => x.kind === 'subagent').map((x) => ({ id: x.key, description: x.description, ...owner(x) })),
        ...shells.ended.filter((x) => x.kind === 'subagent' && x.state === 'failed' && !x.ambient && x.foreground !== true && refused.has(x.key)).map((x) => ({ id: x.key, description: x.description, ...owner(x), limited: true as const })),
    ];
    const tasks = live.filter((x) => x.kind !== 'subagent').map((x) => ({ id: x.key, kind: x.kind, description: x.description, command: x.command, ...owner(x), ...(x.watch ? { watch: true as const } : {}) }));
    const owners = new Set(tasks.flatMap((t) => (t.owner !== undefined && !subagents.some((x) => x.id === t.owner) ? [t.owner] : [])));
    const over = [...owners].map((id) => ({ id, description: shells.ended.find((x) => x.key === id)?.description ?? null }));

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
        ...(over.length > 0 ? { over } : {}),
    };
}

/** The helpers whose own work was cut: a command each waited for, or a helper of its own. */
export const waitedFor = (cut: CutWork): ReadonlySet<string> => new Set([...cut.subagents, ...cut.tasks].flatMap((x) => (x.owner === undefined ? [] : [x.owner])));

/** The most of a command's own text, and of a description, that is kept with the chat and compared. */
export const TEXT_KEPT = 2_000;

/** As it is kept with the chat: no text longer than {@link TEXT_KEPT}. */
export function keptCut(cut: CutWork): CutWork {
    const head = (text: string | null): string | null => (text === null ? null : text.slice(0, TEXT_KEPT));
    const helpers = (all: readonly CutSubagent[]): CutSubagent[] => all.map((s) => ({ ...s, description: head(s.description) }));
    return { ...cut, subagents: helpers(cut.subagents), tasks: cut.tasks.map((t) => ({ ...t, description: head(t.description), command: head(t.command) })), ...(cut.over ? { over: helpers(cut.over) } : {}) };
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
    /** On a new conversation: the person's choice, or its chat is gone from the machine (Tynn #1244). */
    readonly fresh?: boolean;
    /** The new account did not take it: it runs on `from` again. */
    readonly back?: boolean;
}

/** The words of {@link cutWorkWords} are about the cut turn and nothing else: void when that turn turns out never to have begun (Tynn #1214). */
export const onlyTheTurn = (cut: CutWork, input: MoveCut): boolean => input.turnCut && (input.calls ?? []).length === 0 && !(input.fresh === true && !cutNothing(cut));

/**
 * WHAT THE NEW RUN IS TOLD OF THE TURN A MOVE CUT (Tynn #1248). Its background work is asked for before this, in a turn of its own
 * (core/bring-back.ts); on a new conversation it is lost, and named here. A message it had not read comes by itself (core/unread-prompts.ts). One line per item, each starting "- ". `null`: nothing to tell.
 */
export function cutWorkWords(cut: CutWork, input: MoveCut): string | null {
    const calls = input.calls ?? [];
    const gone = input.fresh === true && !cutNothing(cut);
    if (!gone && !input.turnCut && calls.length === 0) return null;
    const name = input.provider === 'codex' ? 'Codex' : 'Claude';
    const out: string[] = [
        `${input.back ? `Genie could not move you from ${input.from} to ${input.to}, so you are on ${input.from} again.` : `Genie moved you from ${input.from} to ${input.to} (the active ${name} account changed).`} That started a new ${name} process on ${input.fresh ? 'a new conversation' : 'this same conversation'}, and the old process ended${gone ? ', taking with it the background work below, which had not finished.' : '.'}`,
    ];
    if (calls.length > 0) {
        out.push('', `${calls.length === 1 ? 'This call was' : 'These calls were'} still running and ${calls.length === 1 ? 'was' : 'were'} stopped part-way. Before you run ${calls.length === 1 ? 'it' : 'one'} again, check what it left:`);
        for (const c of calls) out.push(`- ${c.command === null ? c.label : `${c.label}: ${c.command}`}`);
    }
    if (input.turnCut) out.push('', 'Your turn was cut mid-way. Check the state of anything you were changing, then carry on from where you left off.');
    if (gone) {
        out.push('', 'None of it can be resumed from this conversation. Start again what is still needed:');
        for (const a of cut.subagents) out.push(`- a background agent: ${a.description ?? '(no description)'}`);
        for (const t of cut.tasks) out.push(`- a background command: ${[t.description, t.command].filter((x) => x !== null).join(', command: ') || '(no description)'}`);
        for (const j of cut.jobs) out.push(`- a scheduled job, ${j.recurring ? 'recurring' : 'one-shot'}, cron "${j.cron}": ${j.prompt}`);
    }
    return out.join('\n');
}
