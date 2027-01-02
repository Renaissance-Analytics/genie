import type { HelperEnd } from './helpers.js';
import { backgroundTasksOf, taskEventOf, type BackgroundTask, type TaskEvent } from './background-tasks.js';
import type { CutWork } from './cut-work.js';
import { RATE_LIMIT_META, headroomFromMeta, type Headroom } from './headroom.js';
import type { ToolStatus } from '@particle-academy/prism-acp';
import type { PromptBlock } from './prompt-content.js';
import { editsFromUpdate } from './file-edits.js';
import type { CommandRunRef } from './command-run.js';
import { compactionPhaseOf, type CompactionPhase } from './compaction.js';
import type { GivenTo } from './unread-prompts.js';
import type { TimeInText } from './timed-text.js';

/**
 * THE STREAM LEDGER — one line per event.
 *
 * The Agent view is a ledger, not a chat transcript. Every event the agent reports gets
 * exactly one row: a time, an icon, a main field and a meta field. Messages are the only
 * thing that is ever expanded; a thought is one line with its cost and **never expands, even
 * while streaming**, because content jumping as reasoning arrives is the worst reading
 * experience in agent UIs.
 *
 * The build this replaces rendered a chat feed instead, which is why it looked nothing like
 * the approved design even though most of the data was present.
 *
 * ## The rule this module is really about
 *
 * **What the wire does not carry renders as NOTHING.** Not a dash, not a zero, not an
 * assumed shape. Every optional field below is `| null` for that reason, and each one has a
 * real case behind it: codex sends no cost, per-thought tokens are not an ACP field at all,
 * and a `tool_call_update` without a status is an agent that did not say rather than one
 * that said "pending".
 */

/**
 * A piece of AgentInbox mail a Genie notice told the agent about (beta.33 item 18), as it was when told: the inbox's id
 * (so the chat can open THAT message), who sent it (`human` or an agent id) and the name that agent had then, and what
 * it says. This is the chat's preview context; the provider receives the full original mail in its delivery prompt.
 */
export interface NoticeMail {
    readonly id: string;
    readonly from: string;
    readonly fromName: string | null;
    readonly text: string;
    readonly sentAt: string;
}

/** One file of a native edit (`StreamEvent` tool `edits`). `diff` is ABSENT when it was too large to keep in the row. */
export interface FileEditFact {
    readonly path: string;
    readonly movePath?: string;
    readonly kind: 'add' | 'delete' | 'update';
    readonly diff?: string;
    readonly plus: number;
    readonly minus: number;
}

/**
 * AN IMAGE THE THREAD KEPT (Tynn #642): sent with a message, kept by the host beside the ledger, named here so a pill
 * can ask for it (`agents.attachment`). Images only; a text file sent with the message is named in `attachments` alone.
 */
export interface AttachmentRef {
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly bytes: number;
}

export type StreamEvent =
    /**
     * `continues` (Tynn #1235): an agent's reply that a row of Genie's own arrived in the middle of (mail, the person's
     * message). Its text is the WHOLE reply so far, and it takes the place of the agent's message before it in the turn:
     * `core/whole-replies.ts`. Set only by the session that joined them.
     */
    | { kind: 'message'; speaker: 'agent' | 'you' | 'peer'; peerName: string | null; text: string; attachments?: readonly string[]; attachmentRefs?: readonly AttachmentRef[]; mail?: readonly NoticeMail[]; pending?: { id: string; content: readonly PromptBlock[] | null }; /** One handed over at once: what a `prompt_delivery` after it is about (Tynn #1214). */ promptId?: string; /** The id the window that sent it gave it (Tynn #1718, core/send-id.ts). */ sendId?: string; continues?: true; /** Put back from that provider's own file of the conversation (core/put-back.ts, Tynn #1251). */ recoveredFrom?: 'claude' | 'codex'; /** Genie's words for the agent alone: the chat shows this line, and the text in it (Tynn #1119). */ foldedAs?: string; /** The same, inside the line that says the agent goes on (Tynn #1537); this line where there is none. */ behind?: string; /** See the notice's. */ ofRun?: string }
    /**
     * A queued message's receipt. Separate rows preserve the original message, time and append-only wire. `unconfirmed`:
     * steered into a running turn with an uncertain outcome (Codex, Tynn #440), or in a run that ended and nothing says whether it was
     * read (Tynn #1214) — maybe delivered, so never sent again by itself. `unsettled`: its run ended, and the provider's own file is still
     * to be looked at (`given`). `prompt`: the message, for one whose own row holds nothing to send again.
     */
    | { kind: 'prompt_delivery'; id: string; status: 'sent' | 'undelivered' | 'discarded' | 'unconfirmed' | 'carried' | 'withdrawn' | 'unsettled'; given?: GivenTo; prompt?: { by: string | null; text: string; content: readonly PromptBlock[] | null; attachments?: readonly string[]; mail?: readonly NoticeMail[] } }
    | {
          kind: 'think';
          text: string;
          /**
           * ALWAYS null from the wire. Per-thought token counts are not an ACP field.
           *
           * The design's `842 tok` is derived downstream from the change in
           * `usage.used` across the thought's span and labelled as a delta (`Δ+0.9k`) —
           * a measured difference with a unit, not a figure presented as exact. Estimating
           * from character count was considered and rejected: it is a confident number about
           * someone's spend, invented here.
           */
          tokens: number | null;
          /**
           * The PROVIDER's estimate of this thought's tokens — prism-acp's
           * `_meta["particle.academy/thinking_tokens_estimate"]`, kept out of `usage_update` because it is an
           * estimate. Shown as `~842 tok`; `null` (or absent, in older threads) when the provider gave none.
           */
          estimate?: number | null;
          /** More of the thought before it, which a row arrived in the middle of (Tynn #1542): read as one (core/whole-replies.ts `joinThoughts`). */
          joins?: true;
      }
    | {
          kind: 'tool';
          toolCallId: string;
          /** The machine lookup key, verbatim. */
          name: string | null;
          /** UI chrome — already ANSI-stripped by prism-acp. */
          title: string | null;
          /** `null` = the agent did not report one. Never defaulted to 'pending'. */
          status: ToolStatus | null;
          /**
           * ACP's tool category, and **`null` is not `'other'`**.
           *
           * `prism-acp` OMITS `kind` when its table does not recognise the tool, and `other`
           * is a value that same table emits on purpose. The two are different claims:
           * `other` is "we know what this is and it fits no category", `null` is "we do not
           * know what this is". Collapsing them would file every MCP tool and every future
           * provider tool under a category the provider never claimed.
           *
           * This is what the Stream reads to know a call is an EDIT — the one row type that
           * gets tinted, anchors the diff inspector and carries line counts. Deriving it from
           * the tool's NAME here would be Genie second-guessing a mapping the provider layer
           * already did, with a table of fifteen names to maintain in a second place.
           */
          toolKind: ToolKind | null;
          rawInput: unknown;
          /**
           * What the tool answered (ACP `rawOutput`, else its text `content` blocks); ABSENT when the update carries none.
           * The Dashboard reads a commit's sha from git's own output here (core/delivery.ts). As mapped it is whole; the
           * session keeps at most a 16 KB preview of it in the row (core/tool-row-bound.ts, Tynn story #386), and an
           * `in_progress` row none at all.
           */
          output?: string;
          /** `output` is a PREVIEW: the whole answer's size in bytes. ABSENT when `output` is the whole answer. */
          outputBytes?: number;
          /**
           * Where the whole answer is kept: a file in the ledger's own folder (`<ledger>/tool-<id>.out`), read only when a
           * person opens the row (`agents.toolOutput`). ABSENT when it was not kept (a row of an older ledger).
           */
          outputFile?: string;
          /** `rawInput` is a PREVIEW (long fields cut): the whole input's size in bytes of JSON. ABSENT when it is whole. */
          inputBytes?: number;
          /**
           * A SUBAGENT's call: the call that spawned it (prism-acp's {@link PARENT_TOOL_CALL_META}). ABSENT on the agent's own,
           * and on every row recorded before genie#1473. The session marks every row of such a call, even one that came
           * unmarked, so a reader can trust a row without following its call.
           */
          parentToolCallId?: string;
          /**
           * What a NATIVE edit changed, file by file (prism-acp 0.39.0's `_meta['particle.academy/file_edits']`, Codex):
           * workspace-relative path, a rename's destination, and the unified diff with its counts. ABSENT when the
           * provider sent none, or only Claude's fragments, whose own input (`file_path`, `old_string` …) stays the source.
           */
          edits?: readonly FileEditFact[];
          /** The provider left the edit list out for its size (`particle.academy/omitted.file_edits`): "diff unavailable (too large)". */
          editsOmitted?: true;
      }
    | {
          kind: 'usage';
          used: number;
          size: number;
          /**
           * The session's RUNNING total as the provider reports it (ACP's `usage_update.cost`; Claude's
           * `total_cost_usd`, cumulative over the session). `null` = not reported — codex reports none.
           */
          cost: number | null;
          /** What THIS turn cost: the rise from the previous report (`resolveTurnCosts`); absent until resolved. */
          turnCost?: number | null;
          /** The provider's RUNNING input / output totals (codex's `_meta.inputTokens` / `outputTokens`); `null` = not sent. */
          inTokens?: number | null;
          outTokens?: number | null;
          /** THIS turn's input / output: the rise from the previous report (`resolveTurnCosts`). */
          turnIn?: number | null;
          turnOut?: number | null;
      }
    | { kind: 'plan'; entries: readonly unknown[] }
    /**
     * A COMPACTION. `phase`, `id` and `reason` (Tynn #1549): one update of it — it began, it ended and how — which core/compaction.ts joins
     * into one row. Absent = the notice with the sizes, or a finished one as an earlier Genie recorded it.
     */
    | { kind: 'divider'; variant: 'compaction'; before: number | null; after: number | null; id?: string; phase?: CompactionPhase; reason?: string }
    /**
     * WHERE THIS RUN BEGINS, between an agent's recorded history and its live rows (the host places it; it is not
     * recorded). `resumed`: the provider was asked to continue its conversation, which it remembers in full —
     * including anything from before Genie recorded it.
     */
    | { kind: 'run'; resumed: boolean; /** A move to the active account (Tynn #1011): not shown, it is the same conversation. */ quiet?: true }
    /**
     * The ledger's history was cut to its most recent rows: `count` earlier recorded rows are not shown, `turns` of them
     * turn markers — what the turns shown number on from (core/turn-numbers.ts).
     */
    | { kind: 'earlier'; count: number; turns?: number }
    /**
     * A TURN STARTED — written by the session when a prompt goes in, not read off the wire (ACP reports turn ENDS,
     * and nothing a surface holds says where one began). `by` is whoever started it when the caller said so
     * (`you`, `genie`, a peer's name) and `null` when nobody reported who — never guessed to be "you".
     */
    | { kind: 'turn'; n: number; by: string | null }
    /**
     * A TURN WAS STOPPED — written by the session when the provider ends a turn `cancelled` (ACP's stop reason), not read
     * off the wire as a row. `n` is the turn that stopped; `by` is who asked for the stop (`you` from the composer's
     * `Stop this turn`) and `null` when nobody here asked — never guessed to be "you".
     */
    | { kind: 'stopped'; n: number; by: string | null }
    /**
     * A TURN FINISHED — written by the session when the provider ends a turn cleanly (not cancelled, not crashed, not
     * held), not read off the wire. ACP reports the end and nothing a surface holds kept it, so "finished" could only be
     * read off an `imDone` handoff the agent may never file (beta.33 item 10: "Last finished" never updated). `n` is the
     * turn that finished.
     */
    | { kind: 'finished'; n: number }
    | {
          kind: 'notice';
          level: string;
          message: string;
          /** The times in `message`, which the window words for its reader (core/timed-text.ts, Tynn #1735). Absent = none, or an older host. */
          times?: readonly TimeInText[];
          /** Never cut to a line in the stream: it says until when, or what becomes of what the person sent (Tynn #1735). */
          whole?: true;
          /** Where in `message` another program's own words begin: with `whole`, long ones are folded there (Tynn #1735). Absent = all Genie's. */
          foreignFrom?: number;
          /** Host-authored reference to the actual visible command, available before completion (#633). */
          commandRun?: CommandRunRef;
          /** The provider's own command this row says was run (Tynn #1549): `compact`. Minted by the session, never read off the wire. */
          ran?: string;
          /** `ran`: the id the window that sent it gave it (Tynn #1718). */
          sendId?: string;
          /** Said in the agent's chat too, as a line of its own (Tynn #1248): the steps of an account move. Absent = the Stream only. */
          chat?: true;
          /**
           * The run that wrote it, on a row read back from the file, which has no row where a run began. Only on what the chat joins
           * within one run: this, and a message with `behind` (Tynn #1627).
           */
          ofRun?: string;
          /** The entry of a .codex/config.toml that this line says Genie switched off (Tynn #1246): what its Put it back asks for. */
          switchedOff?: string;
          /** Tools of an agent's servers that are not there, or are again (Tynn #1483): of one case the last line stands in the chat. `back` at level debug: what a run has, said to nobody; the chat reads it beside a line that still says missing. */
          tools?: { readonly state: 'missing' | 'back'; readonly names: readonly string[] };
          /** The provider's rate-limit headroom when the notice carried it (`core/headroom.ts`); `null` otherwise. */
          headroom?: Headroom | null;
          /** The account the run was on when that reading came (Tynn #1084): whose limit it is. Absent = not known. */
          account?: string;
          /** A thinking-token ESTIMATE riding the notice (Claude's `system/thinking_tokens` frame); it belongs to its thought. */
          estimate?: number | null;
          /** The model IN USE when the notice reported one (`MODEL_META`); `null` when it did not say. */
          model?: string | null;
          /** Claude's FULL live set of background tasks (`core/background-tasks.ts`); absent when the notice is not one. */
          tasks?: BackgroundTask[];
          /** One background task's event — started, updated, ended; absent when the notice is not one. */
          task?: TaskEvent;
          /** The turn is over (Tynn #1542): written where nothing else says so (an error, a limit, a login), and only if the agent waited for something in it. Minted by the session. */
          turnOver?: true;
          /** Genie's own note of the background work a process ended with (Tynn #1119): `open` = to be started again, `null` = done with. */
          cutWork?: { open: CutWork | null; paused?: true };
          /**
           * A PROVIDER SWITCH'S CARRY-OVER went with this turn (Tynn story #380, core/carry-over.ts): where it came from, how
           * many turns, and the exact text sent. Minted by the session, never read off the wire, never carried again.
           */
          carried?: { from: string; turns: number; text: string };
          /** A HELPER'S END, told once (Tynn #1426, core/helpers.ts). Minted by the host, never read off the wire. The chat shows the newest of each helper's between two messages of the person. */
          helper?: HelperEnd;
      }
    /**
     * A DECISION on a permission request — minted by the session when the human answers (or the session stops with
     * one parked), never read off the wire. The request itself is state (the parked card) until then; the decision
     * is history, and the chips row's Approvals count it. `optionId` is the provider's own, verbatim.
     */
    | { kind: 'approval'; question: string; tool: string | null; outcome: 'allowed' | 'denied' | 'answered' | 'cancelled'; optionId: string | null; /** The person's note with the answer (beta.33 item 16), when there was one. */ note?: string }
    /**
     * A kind Genie does not map yet.
     *
     * RETAINED rather than dropped, matching prism-acp's own `unmapped` policy. A protocol
     * addition we silently discarded would present as an agent that went quiet — which is
     * the failure this product is least equipped to notice.
     */
    | { kind: 'unknown'; sessionUpdate: string; raw: Record<string, unknown> };

/** Whether this row ends the agent's turn, however it ended: what it waited for in it is over too. */
export const turnIsOver = (e: StreamEvent): boolean => e.kind === 'finished' || e.kind === 'stopped' || (e.kind === 'notice' && e.turnOver === true);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(update: Record<string, unknown>): string {
    const content = update['content'];
    if (!isRecord(content)) return '';
    const text = content['text'];
    return typeof text === 'string' ? text : '';
}

function numberOrNull(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * ACP's tool categories, as `prism-acp`'s own table emits them.
 *
 * Validated rather than passed through: a value outside this list would reach the UI and
 * select no icon, no tint and no inspector, which renders as a row that exists and does
 * nothing. `null` is the honest reading of a kind we cannot interpret.
 */
export type ToolKind = 'read' | 'edit' | 'execute' | 'search' | 'fetch' | 'think' | 'other';

const TOOL_KINDS: readonly string[] = ['read', 'edit', 'execute', 'search', 'fetch', 'think', 'other'];

function toolKindOf(value: unknown): ToolKind | null {
    return typeof value === 'string' && TOOL_KINDS.includes(value) ? (value as ToolKind) : null;
}

const TOOL_STATUSES: readonly string[] = ['pending', 'in_progress', 'completed', 'failed'];

function toolStatusOf(value: unknown): ToolStatus | null {
    return typeof value === 'string' && TOOL_STATUSES.includes(value) ? (value as ToolStatus) : null;
}

/**
 * Map one ACP `session/update` to a ledger row.
 *
 * Returns `null` ONLY for kinds that deliberately do not belong in the stream — today just
 * `available_commands_update`, which populates the composer's slash menu. Anything
 * unrecognised comes back as `kind: 'unknown'` instead, so a gap is visible rather than
 * silent.
 */
/** prism-acp's thinking-token ESTIMATE on a thought chunk, or `null` when the provider sent none. */
/**
 * Where prism-acp (0.8.0+) puts the model IN USE on a `notice` (its exported `META_MODEL`, spelled here as
 * RATE_LIMIT_META is, so this module needs nothing at runtime from the driver package). Claude says it on its first
 * init notice; Codex after thread start or resume and on `model/rerouted`. No key = the provider did not say.
 */
export const MODEL_META = 'particle.academy/model';
/**
 * prism-acp's mark on an update projected from SAVED history rather than produced now (its exported `META_REPLAY`,
 * 0.31.0): `true` on every replayed update, the replay's own notices included. A live notification that arrives
 * mid-replay is not marked. Pinned to prism-acp's value in test/codex-resume-no-history.test.ts.
 */
export const REPLAY_META = 'particle.academy/replay';
/**
 * The ONE summary a history replay ends with (prism-acp `META_REPLAY_SUMMARY`, 0.31.0), on a marked debug notice:
 * `{ turns, items, diagnostics, reasons, omittedDiagnostics, complete }`.
 */
export const REPLAY_SUMMARY_META = 'particle.academy/replay_summary';
/**
 * prism-acp's mark on a tool call made INSIDE another (its exported `META_PARENT_TOOL_CALL`): a subagent's calls and their
 * results, naming the call that spawned it; absent on the agent's own. Pinned to prism-acp's value in
 * test/reply-one-row-1456.test.ts.
 */
export const PARENT_TOOL_CALL_META = 'particle.academy/parent_tool_call_id';
/** Where prism-acp (0.19.0+) puts a compaction on a `notice` (its exported `META_COMPACTION`): trigger, pre/post tokens. */
export const COMPACTION_META = 'particle.academy/compaction';

function thinkingEstimateOf(update: Record<string, unknown>): number | null {
    const meta = update['_meta'];
    if (!isRecord(meta)) return null;
    const n = meta['particle.academy/thinking_tokens_estimate'];
    return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

function parentCallField(update: Record<string, unknown>): { parentToolCallId?: string } {
    const meta = update['_meta'];
    const parent = isRecord(meta) ? meta[PARENT_TOOL_CALL_META] : undefined;
    return typeof parent === 'string' ? { parentToolCallId: parent } : {};
}

/** A tool's answer as text: `rawOutput` (a string, or `{ output | stdout }`), else the text of its `content` blocks. */
function outputField(update: Record<string, unknown>): { output?: string } {
    const raw = update['rawOutput'];
    let text: string | null = null;
    if (typeof raw === 'string') text = raw;
    else if (typeof raw === 'object' && raw !== null) {
        const r = raw as Record<string, unknown>;
        text = typeof r['output'] === 'string' ? r['output'] : typeof r['stdout'] === 'string' ? r['stdout'] : null;
    }
    if (text === null && Array.isArray(update['content'])) {
        const parts = (update['content'] as unknown[]).flatMap((c) => {
            if (typeof c !== 'object' || c === null) return [];
            const inner = (c as Record<string, unknown>)['content'];
            return typeof inner === 'object' && inner !== null && typeof (inner as Record<string, unknown>)['text'] === 'string' ? [(inner as Record<string, unknown>)['text'] as string] : [];
        });
        if (parts.length > 0) text = parts.join('\n');
    }
    // Whole here: the session bounds the row it keeps and shows, and keeps the rest beside the ledger (Tynn story #386).
    return text === null ? {} : { output: text };
}

/**
 * prism-acp 0.48.0 opens every model-written plan title with "Step: " (`PLAN_TITLE_NEUTRAL`, G-362), so model text never
 * stands where a host label (`[failed] `, `(you) `) does. Genie's plan views show the step (Tynn #1060): the prefix is taken
 * off here, ONLY when it is exactly the leading "Step: " and something is left. Any other entry is passed through as it is.
 */
export const PLAN_STEP_PREFIX = 'Step: ';
function withoutStepPrefix(entry: unknown): unknown {
    if (!isRecord(entry)) return entry;
    const content = entry['content'];
    if (typeof content !== 'string' || !content.startsWith(PLAN_STEP_PREFIX) || content.length === PLAN_STEP_PREFIX.length) return entry;
    return { ...entry, content: content.slice(PLAN_STEP_PREFIX.length) };
}

export function toStreamEvent(update: Record<string, unknown>): StreamEvent | null {
    const kind = update['sessionUpdate'];
    if (typeof kind !== 'string') return null;

    switch (kind) {
        case 'agent_message_chunk':
            return { kind: 'message', speaker: 'agent', peerName: null, text: textOf(update) };

        case 'user_message_chunk':
            return { kind: 'message', speaker: 'you', peerName: null, text: textOf(update) };

        case 'session_message': {
            // A named peer — rendered `atlas → wren`, never as `user`. Labelling a sibling
            // agent's message with the same word as the owner's own was a real defect.
            const from = stringOrNull(update['from']);
            return { kind: 'message', speaker: 'peer', peerName: from, text: textOf(update) };
        }

        case 'agent_thought_chunk':
            return { kind: 'think', text: textOf(update), tokens: null, estimate: thinkingEstimateOf(update) };

        case 'tool_call':
        case 'tool_call_update':
            return {
                kind: 'tool',
                toolCallId: stringOrNull(update['toolCallId']) ?? '',
                name: stringOrNull(update['name']),
                title: stringOrNull(update['title']),
                status: toolStatusOf(update['status']),
                toolKind: toolKindOf(update['kind']),
                rawInput: update['rawInput'] ?? null,
                ...outputField(update),
                ...parentCallField(update),
                ...editsFromUpdate(update),
            };

        case 'usage_update': {
            const cost = update['cost'];
            return {
                kind: 'usage',
                used: numberOrNull(update['used']) ?? 0,
                size: numberOrNull(update['size']) ?? 0,
                cost: isRecord(cost) ? numberOrNull(cost['amount']) : null,
                inTokens: isRecord(update['_meta']) ? numberOrNull(update['_meta']['inputTokens']) : null,
                outTokens: isRecord(update['_meta']) ? numberOrNull(update['_meta']['outputTokens']) : null,
            };
        }

        // `plan` is ACP's own name for a plan update, and what prism-acp's CodexDriver sends for Codex's
        // `turn/plan/updated` (`{ sessionUpdate: 'plan', entries: [{ content, status }] }`); `plan_update` is the
        // older name. Unmapped, a Codex plan fell through to `unknown` and never reached the Dashboard (genie#2132).
        case 'plan':
        case 'plan_update': {
            // A plan is only what carries its steps. An explicit `entries: []` is still a plan, cleared.
            const entries = Array.isArray(update['entries']) ? update['entries'] : update['plan'];
            if (Array.isArray(entries)) return { kind: 'plan', entries: entries.map(withoutStepPrefix) };
            // The same driver sends Codex's `turn/plan/delta` as a `plan_update` with only a `delta`: a fragment of
            // the plan's text, many a second. Read as a plan it was one of NO steps and blanked the plan already
            // shown; kept as `unknown` it was drawn as an "(unmapped: plan_update)" row per fragment. It is no row at
            // all (as the slash-command menu below is none): the plan that follows carries everything.
            if (typeof update['delta'] === 'string') return null;
            // Neither steps nor a delta: something new, kept where it can be seen.
            return { kind: 'unknown', sessionUpdate: kind, raw: update };
        }

        case 'compaction_update':
            // A divider, always rendered, and NOT filterable — a drop in quality needs a
            // visible cause, and a silent compaction is amnesia with no notice.
            return {
                kind: 'divider',
                variant: 'compaction',
                before: numberOrNull(update['before']),
                after: numberOrNull(update['after']),
                ...(typeof update['compactionId'] === 'string' ? { id: update['compactionId'] } : {}),
                ...(typeof update['status'] === 'string' ? { phase: compactionPhaseOf(update['status']) } : {}),
            };

        case 'notice': {
            // A COMPACTION (prism-acp 0.19.0's `particle.academy/compaction`, from the CLI's compact_boundary): the divider,
            // with the context before and after — `/compact` used to look like a failed turn with nothing to show.
            const compaction = isRecord(update['_meta']) ? update['_meta'][COMPACTION_META] : undefined;
            if (isRecord(compaction)) {
                return { kind: 'divider', variant: 'compaction', before: numberOrNull(compaction['preTokens']), after: numberOrNull(compaction['postTokens']) };
            }
            const notice = isRecord(update['notice']) ? update['notice'] : {};
            const tasks = backgroundTasksOf(update['_meta']);
            const task = taskEventOf(update['_meta']);
            return {
                kind: 'notice',
                level: stringOrNull(notice['level']) ?? 'info',
                message: stringOrNull(notice['message']) ?? '',
                headroom: isRecord(update['_meta']) ? headroomFromMeta(update['_meta'][RATE_LIMIT_META]) : null,
                model: isRecord(update['_meta']) ? stringOrNull(update['_meta'][MODEL_META]) : null,
                estimate: thinkingEstimateOf(update),
                ...(tasks ? { tasks } : {}),
                ...(task ? { task } : {}),
            };
        }

        case 'available_commands_update':
            // The composer's slash menu, not a ledger row.
            return null;

        default:
            return { kind: 'unknown', sessionUpdate: kind, raw: update };
    }
}
