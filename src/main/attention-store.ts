import { renameOver } from '../core/atomic-rename.js';
import { chosenVisualLine } from '../core/question-visuals.js';
import { questionImageName, type QuestionImage } from '../core/question-images.js';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
    addToList,
    questionKey,
    validateQuestions,
    type ListItem,
    type ListKind,
    type Question,
} from '../core/attention.js';
import { questionTitle } from '../core/deck-sources.js';
import { handoffFileName } from '../core/handoff-name.js';
import type { AgentId } from '../core/identity.js';
import { HUMAN, type Participant } from '../core/inbox.js';
import type { InboxStore } from './inbox-store.js';
import { runtimeDir } from './paths.js';
import { mainHomes, NOTES, type AgentHomes } from './placed-file.js';
import { savePlaced } from './saved-attachment.js';
import { allUserItemsOf, askedOf, finishedOf, lastHandoffOf, pendingOf, scopedListOf } from './attention-read.js';
import { readJson, reportFlush, writeJsonAtomic } from './store.js';

/**
 * THE ATTENTION PROTOCOL — the durable half (§6.3).
 *
 * What the Genie MCP tool handlers call for `imDone`, `ForceTheQuestion` and `lists`. One
 * atomically-written file under the runtime directory; the handoff note is the one thing
 * written elsewhere — into the WORKSPACE at `.ai/handoff/<agent>.md` (gitignored), because
 * that is where the next run of the agent is launched from and handed it.
 *
 * ## Agents never write the handoff file themselves
 *
 * The name and shape are Genie's to derive. `imDone` writes it, REPLACING the previous note —
 * a handoff is "where things stand", and appending turns it into a log nobody reads. The
 * response says whether it landed and, if not, why: no name to file under, no workspace to
 * write into, a failed write. A dropped handoff reported as saved is how the next run starts
 * from nothing while believing it has context.
 *
 * ## A question survives a restart and is never duplicated
 *
 * `ask` keys the decision (`questionKey`) and rejoins a repeat to the pending question instead
 * of filing a second one. A rejoin is still an ASK: the agent is waiting on it now. It is written down (`reaskedAt`, and
 * `asks` counted up) and announced like any change, so a question the person had put off comes back to the question
 * window (main/question-window.ts) — unless Do Not Disturb is on — and its liveness is judged from this ask, not the
 * first one. Same id, same content, same revision: the person's half-written answer to it is kept. The answer is not returned by the tool — it is mailed to the asker
 * through the inbox FROM the human, so the agent's ordinary `receive` picks it up and the human
 * is on record as having decided.
 *
 * ## Nothing waits forever
 *
 * A question leaves in one of four ways, and every one is said to whoever is waiting on it:
 *
 * - **answered** by the person — the answer is mailed to the agent;
 * - **dismissed** by the person, without an answer (one, or "all older than 1 day") — the agent is mailed
 *   "<header>: dismissed by the person, without an answer", so it stops waiting and decides on its own — with any note
 *   the person left on a question ("Note on <header>: …"); "Dismiss all stale" sends exactly the ones the person saw;
 * - **withdrawn** by the agent that asked (ForceTheQuestion `action: 'cancel'`) — nothing is mailed: the agent knows;
 * - **updated** by the agent that asked (`action: 'update'`) — not a leaving: same id, same place in the queue, new
 *   content, and a new `revision`. The versions before it are kept (`earlier`): a person who had begun on one of them may
 *   answer that one, and the agent is told which wording was answered (Tynn #1250).
 *
 * Only the asking agent, in its own workspace, may withdraw or update its question. Before this, nothing removed a
 * question but an answer, and the Deck kept eight from the day before that the person had never been shown (the owner,
 * 2026-10-15: "some look really old").
 *
 * ## A Done on the person's list is told to the agent that put it there
 *
 * `lists.done` is the one place every Done goes through — the Deck's Done (feature IPC `list-done`) and the `lists` MCP
 * tool alike — and it takes WHO marked it. When the person marks done an item an agent asked for, the asker is mailed
 * from the human, the way an answer reaches it. Before, it only flipped `done` and the asker never heard (B23).
 */

export interface HandoffSaved {
    readonly saved: true;
    readonly path: string;
}
export interface HandoffNotSaved {
    readonly saved: false;
    readonly reason: string;
}

export interface ImDoneInput {
    readonly agentId: AgentId;
    readonly agentName: string | null;
    readonly workspacePath: string | null;
    readonly workspaceId?: string;
    readonly handoff?: string;
    /** The caller is no agent but a flow or an app: how its note is filed (core/handoff-name.ts). */
    readonly noAgent?: { readonly homes?: AgentHomes | undefined };
}

export interface ImDoneResult {
    readonly ok: true;
    readonly handoff: HandoffSaved | HandoffNotSaved;
    /** The agent's own open checklist — it rides every imDone. */
    readonly checklist: readonly ListItem[];
}

export interface Finished {
    readonly id: string;
    readonly agentId: AgentId;
    readonly agentName: string | null;
    readonly handoff: string | null;
    readonly at: string;
    // No `seen` (Tynn #658): a handoff is for agents, and nobody marks one read. A record written with it still loads.
}

export interface AskInput {
    readonly agentId: AgentId;
    readonly agentName: string;
    readonly workspaceId: string;
    readonly questions: readonly Question[];
    readonly priority?: 'low' | 'normal' | 'high' | 'urgent';
}

export interface AskResult {
    readonly ok: true;
    readonly questionId: string;
    readonly userActive: boolean;
    /** True when an identical open question already existed and this call joined it. */
    readonly rejoined: boolean;
    /** DND (§6.3): the person's configured reply, said at once; `null` when DND is off. */
    readonly dndReply: string | null;
}

export interface PendingQuestion {
    readonly id: string;
    readonly key: string;
    readonly agentId: AgentId;
    readonly agentName: string;
    readonly workspaceId: string;
    readonly questions: readonly Question[];
    readonly priority: 'low' | 'normal' | 'high' | 'urgent';
    readonly askedAt: string;
    /** How many times its agent updated it; absent (a question never updated, or filed before updates existed) = 0. */
    readonly revision?: number;
    /** What it asked before each update, oldest first (the last EARLIER_KEPT): an answer may be to one of these. */
    readonly earlier?: readonly { readonly revision: number; readonly questions: readonly Question[] }[];
    /** How many times its agent asked it AGAIN (a rejoined repeat); absent = never. */
    readonly asks?: number;
    /** When it was last asked again (ISO); absent = never. Its agent's liveness is judged from this ask. */
    readonly reaskedAt?: string;
}

/** How many earlier versions of a question are kept: an answer to one older than these is refused, and the person keeps their text. */
const EARLIER_KEPT = 10;

/** What `q` asked at `revision`; `null` when that version is not kept (or never was). */
export function questionsAt(q: Pick<PendingQuestion, 'questions' | 'revision' | 'earlier'>, revision: number): readonly Question[] | null {
    if ((q.revision ?? 0) === revision) return q.questions;
    return q.earlier?.find((e) => e.revision === revision)?.questions ?? null;
}

/** The asking agent, as the MCP caller resolves it: a question is withdrawn or updated only by the agent that asked it. */
export interface QuestionOwner {
    readonly agentId: AgentId;
    readonly workspaceId: string;
}

export interface UpdateInput extends QuestionOwner {
    readonly questionId: string;
    readonly questions: readonly Question[];
    readonly priority?: 'low' | 'normal' | 'high' | 'urgent';
}

/** Writes a decided question onto the ArtBoard posts it showed (Tynn #835; main/question-visuals.ts recordQuestionOnBoard). */
export type VisualBoardHook = (workspaceId: string, record: { questionId: string; outcome: 'answered' | 'dismissed'; questions: readonly Question[]; selections: readonly (readonly string[])[] }, at: string) => Promise<void>;

/** How a question left (genie#1204): what a waiting flow branches on. */
export type QuestionLeft = { readonly kind: 'answered'; readonly answer: Answer } | { readonly kind: 'dismissed'; readonly notes: readonly string[] } | { readonly kind: 'withdrawn' };

export interface Answer {
    /** One array of chosen labels per question, in order. */
    readonly selections: readonly (readonly string[])[];
    /**
     * One note per question, in order ('' where none). The form offers a note under every question (Genie 1's FTQ did;
     * the owner asked for it back, 2026-10-14), and a note alone answers its question. Optional for callers that only
     * ever had the overall note; missing means no question carries one.
     */
    readonly notes?: readonly string[];
    /** The overall note. Always present; may be empty. The form no longer shows one — a caller other than it may still send it. */
    readonly note: string;
    /**
     * Images the person pasted or dropped into a question's note (Tynn #1105), already checked by the caller
     * (core/question-images.ts `questionImagesOf`): they go to the agent as attachments of the answer, under names the
     * host gives them. Never kept in the record, never in what a waiting flow or a window is told.
     */
    readonly images?: readonly QuestionImage[];
    /** The version answered, when it is not the current one (Tynn #1250; `questionsAt`). The answer is then to that wording. */
    readonly revision?: number;
    /** A guest answered (the host's word for who called); absent, the owner did. */
    readonly by?: 'guest';
}

interface ListRecord {
    readonly list: ListKind;
    readonly workspaceId: string;
    readonly item: ListItem;
}

/**
 * A QUESTION THAT WAS DECIDED, kept so its answer in the AgentInbox can show what was asked (the owner, 2026-11-01: "for
 * FTQ responses in the inbox, the id should be a link that expands to show the questions asked."). Answered or dismissed
 * by the person — the two that mail the asker an id. Every question with all its options, what was chosen and the notes.
 */
export interface AskedRecord {
    readonly id: string;
    readonly agentId: AgentId;
    readonly agentName: string;
    readonly askedAt: string;
    /** When the person decided. */
    readonly at: string;
    readonly outcome: 'answered' | 'dismissed';
    readonly questions: readonly Question[];
    /** One array of chosen labels per question; empty for a dismissal. */
    readonly selections: readonly (readonly string[])[];
    /** One note per question ('' where none). */
    readonly notes: readonly string[];
    /** The overall note; '' when none. */
    readonly note: string;
    /** How many images went with each question (Tynn #1763), where any did; the images themselves are in the agent's mail. */
    readonly images?: readonly number[];
    /** As in {@link Answer}. */
    readonly by?: 'guest';
}

/** How many decided questions are kept (oldest go first): a year of heavy use, a few hundred kB. */
export const ASKED_KEPT = 2_000;

/** What attention keeps (its files), and what genie-host sends the window's replica whole (P3.1: it is bounded). */
export type AttentionData = AttentionFile;

/**
 * HOW MUCH FINISHED HISTORY IS KEPT (Tynn #549; settings `finished_kept_per_agent`, `finished_seen_days`, `handoff_kept_kb`).
 * The owner's history on 2026-11-08 was 713 handoffs, 8.1 MB, rewritten whole on every question asked. A handoff goes
 * past the agent's newest `keptPerAgent`, or `seenDays` old — except each agent's newest HANDOFF, which its next run reads; a
 * handoff's text is kept up to `handoffKb` (the whole text is the agent's handoff file, `.ai/handoff/<agent>.md`). There
 * is no "seen" (Tynn #658): a handoff is for agents, never read by the person, so "unseen is always kept" kept all.
 */
export interface AttentionLimits {
    readonly keptPerAgent: number;
    readonly seenDays: number;
    readonly handoffKb: number;
}
export const DEFAULT_ATTENTION_LIMITS: AttentionLimits = { keptPerAgent: 20, seenDays: 14, handoffKb: 8 };

/** The limits from the settings' values (strings, as their enums are); a missing or odd value is its default. */
export function attentionLimitsFrom(values: Readonly<Record<string, unknown>>): AttentionLimits {
    const num = (key: string, fallback: number): number => {
        const n = Number(values[key]);
        return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    return {
        keptPerAgent: num('finished_kept_per_agent', DEFAULT_ATTENTION_LIMITS.keptPerAgent),
        seenDays: num('finished_seen_days', DEFAULT_ATTENTION_LIMITS.seenDays),
        handoffKb: num('handoff_kept_kb', DEFAULT_ATTENTION_LIMITS.handoffKb),
    };
}

/** A handoff's text kept up to `kb`; a longer one is cut on a character and says where the whole text is. */
export function cutHandoff(text: string | null, kb: number): string | null {
    if (text === null) return null;
    const cap = Math.floor(kb * 1024);
    if (Buffer.byteLength(text, 'utf8') <= cap) return text;
    const kept = Buffer.from(text, 'utf8').subarray(0, cap).toString('utf8').replace(/\uFFFD+$/, '');
    return `${kept}\n… (cut at ${kb} KB; the whole handoff is in the agent's handoff file)`;
}

/** The finished history within the limits: an agent's newest HANDOFF always; the rest only among its agent's newest, and not too old. */
export function boundFinished(finished: readonly Finished[], limits: AttentionLimits, nowMs: number): Finished[] {
    return boundWithArchive(finished, limits, nowMs).kept;
}

/**
 * The bound, and what it takes away: every record it DROPS, and every record whose handoff it CUTS, whole as it was —
 * what is archived before the history that no longer has it is written (nothing the bound takes is lost).
 */
export function boundWithArchive(finished: readonly Finished[], limits: AttentionLimits, nowMs: number): { kept: Finished[]; archive: Array<{ record: Finished; reason: 'dropped' | 'cut' }> } {
    const kept = boundKept(finished, limits, nowMs);
    const keptById = new Map(kept.map((f) => [f.id, f]));
    const archive: Array<{ record: Finished; reason: 'dropped' | 'cut' }> = [];
    for (const f of finished) {
        const k = keptById.get(f.id);
        if (!k) archive.push({ record: f, reason: 'dropped' });
        else if (k.handoff !== f.handoff) archive.push({ record: f, reason: 'cut' });
    }
    return { kept, archive };
}

function boundKept(finished: readonly Finished[], limits: AttentionLimits, nowMs: number): Finished[] {
    const rank = new Map<string, number>();
    const perAgent = new Map<string, number>();
    // Each agent's newest record that CARRIES a handoff: what its next run reads. A newer finish with none (imDone
    // without a note) must not push it out.
    const newestHandoff = new Set<string>();
    const hasHandoff = new Set<string>();
    for (let i = finished.length - 1; i >= 0; i -= 1) {
        const f = finished[i]!;
        const n = perAgent.get(f.agentId) ?? 0;
        rank.set(f.id, n);
        perAgent.set(f.agentId, n + 1);
        if (f.handoff !== null && !hasHandoff.has(f.agentId)) {
            hasHandoff.add(f.agentId);
            newestHandoff.add(f.id);
        }
    }
    const maxAge = limits.seenDays * 86_400_000;
    const kept: Finished[] = [];
    for (const f of finished) {
        const keep = newestHandoff.has(f.id) || ((rank.get(f.id) ?? 0) < limits.keptPerAgent && nowMs - Date.parse(f.at) <= maxAge);
        if (!keep) continue;
        const handoff = cutHandoff(f.handoff, limits.handoffKb);
        kept.push(handoff === f.handoff ? f : { ...f, handoff });
    }
    return kept;
}

interface AttentionFile {
    lists: ListRecord[];
    questions: PendingQuestion[];
    finished: Finished[];
    /** Absent in a file written before records were kept. */
    asked?: AskedRecord[];
}

export type ListAddResult =
    | { kind: 'added'; item: ListItem }
    | { kind: 'full'; limit: number }
    | { kind: 'question'; reason: string };

export class AttentionStore {
    /** Questions and lists: what a question asked rewrites (Tynn #549: kilobytes, not the history's megabytes). */
    readonly #file: string;
    /** The history — finished handoffs and decided questions — written only when it changes. */
    readonly #historyFile: string;
    /** What each file last held, by part: a part that is the same array did not change (every change makes a new one). */
    #written: Partial<Record<keyof AttentionFile, unknown>> = {};
    #limits: () => AttentionLimits = () => DEFAULT_ATTENTION_LIMITS;
    /**
     * What the bound took, whole (`attention-archive.jsonl`): appended off the thread, never read at start, read on
     * demand (`readArchive`). Every history write waits for the appends before it, so a record leaves the history only
     * once it is in the archive.
     */
    readonly #archiveFile: string;
    #archiving: Promise<void> = Promise.resolve();
    #archiveFailed = false;
    readonly #inbox: InboxStore;
    readonly #now: () => string;
    #data: AttentionFile;

    readonly lists: {
        add(input: { list: ListKind; workspaceId: string; agentId: AgentId; text: string }): Promise<ListAddResult>;
        show(input: { list: ListKind; workspaceId: string; agentId: AgentId }): ListItem[];
        /**
         * Marks an item done. `by` is who did it — the person (`HUMAN`) or the calling agent — and is required, so no
         * path can mark an item done without saying who: when the PERSON marks done an item an agent asked for, that
         * agent is mailed (see `#mailListDone`). False when no such item is in that workspace.
         */
        done(input: { workspaceId: string; id: string; by: Participant }): Promise<boolean>;
        clear(input: { list: ListKind; workspaceId: string; agentId: AgentId }): Promise<number>;
    };

    private constructor(file: string, inbox: InboxStore, data: AttentionFile, now: () => string) {
        this.#file = file;
        this.#historyFile = join(dirname(file), 'attention-history.json');
        this.#archiveFile = join(dirname(file), 'attention-archive.jsonl');
        this.#inbox = inbox;
        this.#data = data;
        this.#now = now;
        this.lists = {
            add: (input) => this.#addToList(input),
            show: (input) => this.#scoped(input).map((r) => r.item),
            done: async ({ workspaceId, id, by }) => {
                const record = this.#data.lists.find((r) => r.workspaceId === workspaceId && r.item.id === id);
                if (!record) return false;
                // Already done: still true, nothing written, nobody mailed again.
                if (record.item.done) return true;
                if (by === HUMAN && record.item.askedBy !== HUMAN) this.#canTell('The item was not marked done.');
                this.#data.lists = this.#data.lists.map((r) => (r === record ? { ...r, item: { ...r.item, done: true } } : r));
                await this.#flush();
                // The item is done whatever happens to the mail: it is written before anyone is told.
                if (by === HUMAN && record.item.askedBy !== HUMAN) await this.#mailListDone(record.item);
                return true;
            },
            clear: async (input) => {
                const gone = this.#scoped(input);
                this.#data.lists = this.#data.lists.filter((r) => !gone.includes(r));
                await this.#flush();
                return gone.length;
            },
        };
    }

    static async open(userData: string, inbox: InboxStore, now: () => string = () => new Date().toISOString(), limits?: () => AttentionLimits): Promise<AttentionStore> {
        const file = join(runtimeDir(userData), 'attention.json');
        const main = await readJson<Partial<AttentionFile>>(file, {});
        // The history file, once there, is the history; an older Genie's single file still holds it until the first write here.
        const history = await readJson<Partial<Pick<AttentionFile, 'finished' | 'asked'>> | null>(join(dirname(file), 'attention-history.json'), null);
        const data: AttentionFile = {
            lists: main.lists ?? [],
            questions: main.questions ?? [],
            finished: history?.finished ?? main.finished ?? [],
            asked: history?.asked ?? main.asked ?? [],
        };
        const store = new AttentionStore(file, inbox, data, now);
        // The owner's limits BEFORE the first bound: a default must never drop what a larger setting keeps.
        if (limits) store.useLimits(limits);
        await store.#bound(history === null || main.finished !== undefined || main.asked !== undefined);
        return store;
    }

    /**
     * The limits, read at each bound (genie-host hands in its settings: `finished_kept_per_agent`, `finished_seen_days`,
     * `handoff_kept_kb`). A changed setting is what the next handoff, or the next open, keeps.
     */
    useLimits(limits: () => AttentionLimits): void {
        this.#limits = limits;
    }

    /** The finished history within the limits; written (both files) when it changed, or when `rewrite` (a split to make). */
    async #bound(rewrite = false): Promise<void> {
        // The split of an older single file comes FIRST and loses nothing: the history as it was, then the questions and
        // lists without it. Only then is anything bounded (and archived before the history without it is written).
        if (rewrite) {
            this.#written = {};
            await this.#write();
        }
        this.#written = { lists: this.#data.lists, questions: this.#data.questions, finished: this.#data.finished, asked: this.#data.asked };
        const { kept: bounded, archive } = boundWithArchive(this.#data.finished, this.#limits(), Date.parse(this.#now()));
        const changed = bounded.length !== this.#data.finished.length || bounded.some((f, i) => f !== this.#data.finished[i]);
        if (!changed) return;
        this.#archive(archive);
        this.#data.finished = bounded;
        await this.#write();
    }

    async imDone(input: ImDoneInput): Promise<ImDoneResult> {
        const handoff = await this.#saveHandoff(input);
        // A new array, never a push in place: a part that is the same array did not change (#flush writes what did).
        this.#data.finished = this.#boundArchiving([...this.#data.finished, {
            id: `fin_${randomUUID()}`,
            agentId: input.agentId,
            agentName: input.agentName,
            handoff: input.handoff ?? null,
            at: this.#now(),
        }]);
        await this.#flush();

        const checklist = this.#data.lists
            .filter((r) => r.list === 'agent' && r.item.askedBy === input.agentId && !r.item.done)
            .filter((r) => input.workspaceId === undefined || r.workspaceId === input.workspaceId)
            .map((r) => r.item);
        return { ok: true, handoff, checklist };
    }

    /** Every user-list item in every workspace, with its workspace — the Deck's user-list source. */
    allUserItems(): Array<{ workspaceId: string; item: ListItem }> {
        return allUserItemsOf(this.#data);
    }

    /** Every finish, oldest first — for agents (Tynn #658): the agent row's "Last finished", a delete's landed handoff. */
    finished(): readonly Finished[] {
        return finishedOf(this.#data);
    }

    /**
     * An agent's LAST handoff, read or not — the workspace dashboard's "Last finished" (q_09d1f4a0): its first line, and
     * when. A finish without a handoff is skipped; none at all = `null`.
     */
    lastHandoff(agentId: AgentId): { text: string; at: number } | null {
        return lastHandoffOf(this.#data, agentId);
    }

    async ask(input: AskInput, context: { userActive: boolean; dnd?: { on: boolean; reply: string } | undefined }): Promise<AskResult> {
        const dndReply = context.dnd?.on ? context.dnd.reply : null;
        const refusal = validateQuestions(input.questions);
        if (refusal !== null) throw new Error(refusal);

        const key = questionKey(input.agentId, input.questions);
        const existing = this.#data.questions.find((q) => q.key === key);
        if (existing) {
            // Asked again: the same question, and the agent waiting on it NOW. Recorded and announced (the flush fires the
            // change), so a question the person put off comes back to the window; content and revision untouched, so the
            // draft for it stays good. Before, a rejoin wrote nothing and fired nothing: put off once, never seen again.
            const again: PendingQuestion = { ...existing, asks: (existing.asks ?? 0) + 1, reaskedAt: this.#now() };
            this.#data.questions = this.#data.questions.map((q) => (q.id === existing.id ? again : q));
            await this.#flush();
            return { ok: true, questionId: existing.id, userActive: context.userActive, rejoined: true, dndReply };
        }

        const pending: PendingQuestion = {
            id: `q_${randomUUID()}`,
            key,
            agentId: input.agentId,
            agentName: input.agentName,
            workspaceId: input.workspaceId,
            questions: input.questions,
            priority: input.priority ?? 'normal',
            askedAt: this.#now(),
        };
        this.#data.questions = [...this.#data.questions, pending];
        await this.#flush();
        return { ok: true, questionId: pending.id, userActive: context.userActive, rejoined: false, dndReply };
    }

    /** A decided question's record, by the id its mail names; `null` when none is kept (decided before records were). */
    asked(questionId: string): AskedRecord | null {
        return askedOf(this.#data, questionId);
    }

    /** Keep a decided question (written by the caller's flush). */
    #keep(q: PendingQuestion, outcome: AskedRecord['outcome'], selections: readonly (readonly string[])[], notes: readonly string[], note: string, by?: 'guest', images: ReadonlyArray<{ readonly question: number }> = []): void {
        const record: AskedRecord = {
            id: q.id, agentId: q.agentId, agentName: q.agentName, askedAt: q.askedAt, at: this.#now(), outcome,
            questions: q.questions, selections, notes: q.questions.map((_, i) => notes[i] ?? ''), note, ...(by ? { by } : {}),
            ...(images.length > 0 ? { images: q.questions.map((_, i) => images.filter((x) => x.question === i).length) } : {}),
        };
        const kept = [...(this.#data.asked ?? []).filter((r) => r.id !== q.id), record];
        this.#data.asked = kept.length > ASKED_KEPT ? kept.slice(kept.length - ASKED_KEPT) : kept;
    }

    pending(): readonly PendingQuestion[] {
        return pendingOf(this.#data);
    }

    /**
     * The human's answer. Removes the question and mails the asker FROM the human, so the
     * agent's ordinary `receive` carries the decision and the record shows who made it.
     */
    async answer(questionId: string, answer: Answer): Promise<void> {
        const pending = this.#data.questions.find((x) => x.id === questionId);
        if (!pending) throw new Error(`no pending question ${questionId}`);
        // THE WORDING THAT WAS ANSWERED (Tynn #1250): from here on, the question is what the person read.
        const now = pending.revision ?? 0;
        const answered = answer.revision ?? now;
        const read = questionsAt(pending, answered);
        if (!read) throw new Error(`no version ${answered + 1} of question ${questionId} is kept`);
        const q: PendingQuestion = { ...pending, questions: read };
        this.#canTell('Your answer was not sent. The question stays, with what you wrote.');
        this.#data.questions = this.#data.questions.filter((x) => x.id !== questionId);
        // How it left is known the moment it leaves the queue — before the write — so nothing can look in between.
        this.#keep(q, 'answered', answer.selections, answer.notes ?? [], answer.note.trim(), answer.by, answer.images);
        // The images' bytes stay out of what leaves: every window hears this (agent-stores-host.ts), and a flow needs none.
        const { images: _bytes, ...told } = answer;
        void _bytes;
        this.#left(questionId, { kind: 'answered', answer: told });
        await this.#flush();

        // The images (Tynn #1105), named by the host: question-<n>-image-<k>.<ext>, counted per question in the order sent.
        const perQuestion = new Map<number, number>();
        const files = (answer.images ?? []).map((image) => {
            const k = perQuestion.get(image.question) ?? 0;
            perQuestion.set(image.question, k + 1);
            return { question: image.question, name: questionImageName(image.question, k, image.bytes), bytes: image.bytes };
        });

        // Each question, what was chosen, and — right under it — that question's own note. "(no option chosen)" says a
        // note answered it instead; the overall Note line is only there when an overall note was given.
        const lines = q.questions.map((question, i) => {
            const chosen = answer.selections[i] ?? [];
            const own = (answer.notes?.[i] ?? '').trim();
            const images = files.filter((f) => f.question === i).map((f) => f.name);
            // An image alone is an answer (Tynn #1763), and the agent is told to look at it for one.
            const picked = chosen.length > 0 ? chosen.join(', ') : own ? '(no option chosen)' : images.length > 0 ? `(no option chosen: the answer is the ${images.length === 1 ? 'image' : `${images.length} images`})` : '(no option chosen, no note)';
            // A chosen option that IS a visual (Tynn #835): which ArtBoard post, at which version, so the agent knows what was picked.
            const visuals = question.options.filter((o) => o.visual && chosen.includes(o.label)).map((o) => `\n  ${chosenVisualLine(o.visual!)}`).join('');
            return `- **${question.header}** — ${question.question}\n  → ${picked}${visuals}${own ? `\n  Note: ${own}` : ''}${images.length > 0 ? `\n  Images: ${images.join(', ')}` : ''}`;
        });
        const overall = answer.note.trim();
        const text = [
            ...(answered === now ? [`Answer to your question ${questionId}:`] : [
                `Answer to version ${answered + 1} of your question ${questionId}, which is at version ${now + 1} now.`,
                'The person had begun before you changed it, and answered the wording below:',
            ]),
            ...lines,
            ...(overall ? [`\nNote: ${overall}`] : []),
            ...(files.length > 0 ? [`\nThe images are attachments of this message: fetch one with agentinbox saveAttachment.`] : []),
        ].join('\n');
        await this.#recordVisuals(q, 'answered', answer.selections);
        await this.#inbox.send({ from: HUMAN, to: q.agentId, text, ...(files.length > 0 ? { files: files.map(({ name, bytes }) => ({ name, bytes })) } : {}) });
    }

    /**
     * The person DISMISSES a question without answering it. It leaves the Deck and the question window, and the asker is
     * mailed — from the human, like an answer — that it was dismissed, so it stops waiting. Once: a second dismiss of the
     * same id finds nothing and throws, mailing nobody.
     *
     * `notes` — one per question, as the form holds them — travel with the dismissal (the owner, 2026-10-15: "I NEED THE
     * ABILITY TO ADD NOTES TO ANY AND ALL QUESTIONS"): a person putting a question aside can still say why, or what to do.
     */
    async dismiss(questionId: string, notes: readonly string[] = [], revision?: number): Promise<void> {
        const pending = this.#data.questions.find((x) => x.id === questionId);
        if (!pending) throw new Error(`no pending question ${questionId}`);
        // Each note is under the question it was written for: the version the person read, when that is an older one.
        const read = revision === undefined ? null : questionsAt(pending, revision);
        const q: PendingQuestion = read ? { ...pending, questions: read } : pending;
        this.#canTell('The question was not dismissed.');
        this.#data.questions = this.#data.questions.filter((x) => x.id !== questionId);
        this.#keep(q, 'dismissed', [], notes, '');
        this.#left(questionId, { kind: 'dismissed', notes });
        await this.#flush();
        await this.#recordVisuals(q, 'dismissed', []);
        await this.#mailDismissed(q, notes);
    }

    /**
     * "Dismiss all stale": exactly these questions leave — the ones the person SAW marked stale — each asker mailed once.
     * An id no longer pending is skipped, never a reason to stop. One write for all of them. Returns how many left.
     */
    async dismissMany(questionIds: readonly string[]): Promise<number> {
        const gone = this.#data.questions.filter((q) => questionIds.includes(q.id));
        if (gone.length === 0) return 0;
        this.#canTell('No question was dismissed.');
        this.#data.questions = this.#data.questions.filter((q) => !gone.includes(q));
        for (const q of gone) this.#keep(q, 'dismissed', [], [], '');
        for (const q of gone) this.#left(q.id, { kind: 'dismissed', notes: [] });
        await this.#flush();
        for (const q of gone) await this.#recordVisuals(q, 'dismissed', []);
        for (const q of gone) await this.#mailDismissed(q);
        return gone.length;
    }

    /**
     * "Dismiss all older than 1 day": every question asked more than `ms` ago leaves, each asker mailed once. Returns
     * how many. One write for all of them, so the Deck and the window move once.
     */
    async dismissOlderThan(ms: number): Promise<number> {
        const cutoff = Date.parse(this.#now()) - ms;
        const old = this.#data.questions.filter((q) => Date.parse(q.askedAt) < cutoff);
        if (old.length === 0) return 0;
        this.#canTell('No question was dismissed.');
        this.#data.questions = this.#data.questions.filter((q) => !old.includes(q));
        for (const q of old) this.#keep(q, 'dismissed', [], [], '');
        for (const q of old) this.#left(q.id, { kind: 'dismissed', notes: [] });
        await this.#flush();
        for (const q of old) await this.#recordVisuals(q, 'dismissed', []);
        for (const q of old) await this.#mailDismissed(q);
        return old.length;
    }

    /**
     * The ASKING agent withdraws its question (ForceTheQuestion `action: 'cancel'`): it leaves the Deck and the window and
     * the person is not asked any more. Nothing is mailed — the agent that withdrew it knows. Another agent's question,
     * or one from another workspace, is refused with no change (and is not distinguished from a missing one).
     */
    async withdraw(owner: QuestionOwner, questionId: string): Promise<{ ok: true; questionId: string; withdrawn: true }> {
        const { id } = this.#owned(owner, questionId);
        this.#data.questions = this.#data.questions.filter((x) => x.id !== id);
        this.#left(id, { kind: 'withdrawn' });
        await this.#flush();
        return { ok: true, questionId: id, withdrawn: true };
    }

    /**
     * The ASKING agent replaces its question's content (and, if given, its priority). Same id, same `askedAt` — so it
     * keeps its place in the queue — and `revision` + 1. What it asked until now is kept (`earlier`), so a person who had
     * begun to answer can still answer that.
     * Validated like an ask; an update identical to another of the agent's pending questions is refused.
     */
    async update(input: UpdateInput): Promise<{ ok: true; questionId: string; revision: number }> {
        const q = this.#owned(input, input.questionId);
        const refusal = validateQuestions(input.questions);
        if (refusal !== null) throw new Error(refusal);
        const key = questionKey(input.agentId, input.questions);
        const twin = this.#data.questions.find((x) => x.key === key && x.id !== q.id);
        if (twin) throw new Error(`that is the same as your pending question ${twin.id}; cancel one of them instead`);
        const revision = (q.revision ?? 0) + 1;
        // The asking agent changed it, so it waits for it NOW (2026-11-08): judged from this, not the first ask. Without it a
        // question an earlier run asked stayed "earlier run" after its update: stale, out of the window and the count.
        const earlier = [...(q.earlier ?? []), { revision: q.revision ?? 0, questions: q.questions }].slice(-EARLIER_KEPT);
        const next: PendingQuestion = { ...q, key, questions: input.questions, priority: input.priority ?? q.priority, revision, earlier, reaskedAt: this.#now() };
        this.#data.questions = this.#data.questions.map((x) => (x.id === q.id ? next : x));
        await this.#flush();
        return { ok: true, questionId: q.id, revision };
    }

    #owned(owner: QuestionOwner, questionId: string): PendingQuestion {
        // The id as the agent was shown it may be short (Tynn #600: prism withdrew `q_dd6bedde` and was refused): a unique
        // prefix of at least 8 characters after `q_`, among this agent's OWN pending questions in this workspace, is that one.
        const mine = this.#data.questions.filter((x) => x.agentId === owner.agentId && x.workspaceId === owner.workspaceId);
        const prefixed = questionId.startsWith('q_') && questionId.length >= 10 ? mine.filter((x) => x.id.startsWith(questionId)) : [];
        const q = this.#data.questions.find((x) => x.id === questionId) ?? (prefixed.length === 1 ? prefixed[0] : undefined);
        // One refusal for "missing" and "not yours": an agent learns nothing about another agent's questions from it.
        if (!q || q.agentId !== owner.agentId || q.workspaceId !== owner.workspaceId) {
            throw new Error(`no pending question ${questionId} asked by you in this workspace`);
        }
        return q;
    }

    /**
     * What the person decides leaves here only when its agent can be told: while the mail cannot be opened (Tynn #1257) it is refused
     * BEFORE anything changes, with why and `kept`, what became of it.
     */
    #canTell(kept: string): void {
        const closed = this.#inbox.closed?.() ?? null;
        if (closed !== null) throw new Error(`The agents’ mail cannot be opened now: ${closed.why}. ${kept}`);
    }

    async #mailDismissed(q: PendingQuestion, notes: readonly string[] = []): Promise<void> {
        // Each note the person left, under the header of the question it is about; blank ones say nothing.
        const noted = q.questions.flatMap((question, i) => {
            const own = (notes[i] ?? '').trim();
            return own ? [`Note on ${question.header}: ${own}`] : [];
        });
        await this.#inbox.send({
            from: HUMAN,
            to: q.agentId,
            text: [
                `${questionTitle(q.questions)}: dismissed by the person, without an answer.`,
                `(Your question ${q.id}. Nothing was chosen; decide without it, or ask again if it still matters.)`,
                ...noted,
            ].join('\n'),
        });
    }

    /**
     * The person marked done something an agent put on their list. The asker is told the way an answer reaches it —
     * mail FROM the human (`answer` above) — so its ordinary `receive` carries it and main's `inbox.onSend` wiring
     * reminds it if it is idle. Mail to an agent this Genie no longer knows is kept like any other and wakes nobody.
     * Only the person's Done is mailed: an agent marking its own item knows, and the same item done twice is mailed once.
     */
    async #mailListDone(item: ListItem): Promise<void> {
        await this.#inbox.send({
            from: HUMAN,
            to: item.askedBy as AgentId,
            text: [`The person marked done the item you put on their list: ${item.text}`, `(Your list item ${item.id}.)`].join('\n'),
        });
    }

    async #saveHandoff(input: ImDoneInput): Promise<HandoffSaved | HandoffNotSaved> {
        if (input.handoff === undefined) return { saved: false, reason: 'no handoff was passed' };
        if (!input.agentName) return { saved: false, reason: 'no agent name to file the handoff under' };
        if (!input.workspacePath) return { saved: false, reason: 'no workspace to write the handoff into' };

        const dir = join(input.workspacePath, '.ai', 'handoff');
        const name = input.noAgent ? handoffFileName(input.agentName, input.agentId) : `${input.agentName}.md`, path = join(dir, name);
        try {
            if (input.noAgent) {
                // Nobody is asked about this one, so it goes where a received file may (saved-attachment.ts), and through no link.
                await savePlaced({ root: input.workspacePath, given: `.ai/handoff/${name}`, target: path, bytes: Buffer.from(`${input.handoff.trimEnd()}\n`, 'utf8'), overwrite: true, homes: input.noAgent.homes ?? mainHomes(), words: NOTES, noLinks: true });
                return { saved: true, path };
            }
            await mkdir(dir, { recursive: true });
            const tmp = `${path}.${randomUUID()}.tmp`;
            await writeFile(tmp, `${input.handoff.trimEnd()}\n`, 'utf8');
            await renameOver(tmp, path);
            return { saved: true, path };
        } catch (error) {
            return { saved: false, reason: `writing ${path} failed: ${(error as Error).message}` };
        }
    }

    #scoped(input: { list: ListKind; workspaceId: string; agentId: AgentId }): ListRecord[] {
        return scopedListOf(this.#data, input);
    }

    /**
     * The data as it is (the host split, P3.1): what genie-host sends the window's replica. Read-only. Every change gives
     * the part it changes a NEW array (never a push in place), so a part that is the same array did not change (Tynn #546).
     */
    snapshot(): Readonly<AttentionData> {
        return this.#data;
    }

    async #addToList(input: { list: ListKind; workspaceId: string; agentId: AgentId; text: string }): Promise<ListAddResult> {
        const item: ListItem = { id: `li_${randomUUID()}`, text: input.text, askedBy: input.agentId, createdAt: this.#now(), done: false };
        const current = this.#scoped(input).map((r) => r.item);
        const result = addToList(input.list, current, item);
        if (result.kind === 'full') return { kind: 'full', limit: result.limit };
        if (result.kind === 'question') return { kind: 'question', reason: result.reason };
        this.#data.lists = [...this.#data.lists, { list: input.list, workspaceId: input.workspaceId, item }];
        await this.#flush();
        return { kind: 'added', item };
    }

    async #flush(): Promise<void> {
        await this.#write();
        // Every change lands here, so here is where it is announced: the Deck reads questions, the person's list and
        // finished agents from this store, and a Deck that is not told shows nothing (the owner, 2026-10-14: "I have not
        // seen FTQ modals pop up at all").
        for (const listener of this.#changeListeners) listener();
    }

    /**
     * Each file only when a part of it changed (Tynn #549): a question asked writes `attention.json` (questions and lists,
     * kilobytes); a handoff or a decided question writes `attention-history.json`. The history first, so a crash between
     * the two leaves the history whole and the older single file's copy of it unread.
     */
    /** The bound of `finished`, its takings queued for the archive first. */
    #boundArchiving(finished: readonly Finished[]): Finished[] {
        const { kept, archive } = boundWithArchive(finished, this.#limits(), Date.parse(this.#now()));
        this.#archive(archive);
        return kept;
    }

    /** Appended in order, off the thread; a history write waits for it (#write). */
    #archive(records: ReadonlyArray<{ record: Finished; reason: 'dropped' | 'cut' }>): void {
        if (records.length === 0) return;
        const at = this.#now();
        const lines = records.map(({ record, reason }) => `${JSON.stringify({ ...record, reason, archivedAt: at })}\n`).join('');
        const file = this.#archiveFile;
        this.#archiving = this.#archiving.then(async () => {
            await mkdir(dirname(file), { recursive: true });
            await appendFile(file, lines, 'utf8');
        }).catch((error: unknown) => {
            // Not archived: the history keeps what it has on disk (#write writes it no more until a restart), so nothing
            // the bound took is lost; the questions and lists are still written.
            this.#archiveFailed = true;
            console.error(`[genie] the attention archive could not be written, so the history is not trimmed: ${error instanceof Error ? error.message : String(error)}`);
        });
    }

    /** Every archive append so far has landed (or failed: then the history is not trimmed on disk until a restart). */
    archived(): Promise<void> {
        return this.#archiving;
    }

    /** What the bound took, read on demand (never at start); a line that is not a record is skipped. */
    async readArchive(): Promise<Array<Finished & { reason: 'dropped' | 'cut'; archivedAt: string }>> {
        const text = await readFile(this.#archiveFile, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
        const out: Array<Finished & { reason: 'dropped' | 'cut'; archivedAt: string }> = [];
        for (const line of text.split('\n')) {
            if (!line.trim()) continue;
            try {
                const r = JSON.parse(line) as Finished & { reason: 'dropped' | 'cut'; archivedAt: string };
                if (r && typeof r.id === 'string') out.push(r);
            } catch { /* a torn or foreign line: skipped */ }
        }
        return out;
    }

    async #write(): Promise<void> {
        const d = this.#data;
        // A record leaves the history only once it is in the archive; an archive that failed leaves the history as it is.
        await this.#archiving;
        const historyChanged = this.#written.finished !== d.finished || this.#written.asked !== d.asked;
        const mainChanged = this.#written.lists !== d.lists || this.#written.questions !== d.questions || historyChanged && this.#written.finished === undefined;
        if (historyChanged && !this.#archiveFailed) await writeJsonAtomic(this.#historyFile, { finished: d.finished, asked: d.asked ?? [] });
        if (mainChanged) await writeJsonAtomic(this.#file, { lists: d.lists, questions: d.questions });
        this.#written = { lists: d.lists, questions: d.questions, finished: d.finished, asked: d.asked };
    }

    /**
     * THE ARTBOARD PAPER TRAIL (Tynn #835): a question that showed visuals writes its decision onto each of their posts.
     * The store knows the question's workspace, not where it is on disk, so the writer is handed in (mcp-tools.ts sets it,
     * and setting it again replaces it). Absent: nothing is written, and the answer is unaffected.
     */
    #visualBoard: VisualBoardHook | null = null;

    useVisualBoard(hook: VisualBoardHook | null): void {
        this.#visualBoard = hook;
    }

    async #recordVisuals(q: PendingQuestion, outcome: 'answered' | 'dismissed', selections: readonly (readonly string[])[]): Promise<void> {
        const hook = this.#visualBoard;
        if (!hook || !q.questions.some((x) => (x.visuals?.length ?? 0) > 0 || x.options.some((o) => o.visual))) return;
        // The trail is a record beside the decision, never a condition of it: a board that cannot be written costs the
        // record, not the answer.
        try { await hook(q.workspaceId, { questionId: q.id, outcome, questions: q.questions, selections }, this.#now()); } catch (error) {
            console.warn(`[genie] question ${q.id}: its decision could not be written on the ArtBoard: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    readonly #changeListeners = new Set<() => void>();
    readonly #leaveListeners = new Set<(questionId: string, outcome: QuestionLeft) => void>();

    /**
     * A question LEFT — answered, dismissed or withdrawn — with how (genie#1204): what a flow waiting on its own
     * ForceTheQuestion step listens for, to go on down the answer's port. Told after the change is written.
     */
    onLeave(listener: (questionId: string, outcome: QuestionLeft) => void): () => void {
        this.#leaveListeners.add(listener);
        return () => this.#leaveListeners.delete(listener);
    }

    #left(questionId: string, outcome: QuestionLeft): void {
        // Kept a while too: a waiter that looks just after the question left (answered in the same moment it was asked)
        // still learns how, rather than finding it gone and guessing.
        this.#recentlyLeft.set(questionId, outcome);
        if (this.#recentlyLeft.size > 200) this.#recentlyLeft.delete(this.#recentlyLeft.keys().next().value as string);
        for (const l of this.#leaveListeners) l(questionId, outcome);
    }

    readonly #recentlyLeft = new Map<string, QuestionLeft>();

    /** How a question that recently left, left (genie#1204); undefined for one still pending or long gone. */
    leftOutcome(questionId: string): QuestionLeft | undefined {
        return this.#recentlyLeft.get(questionId);
    }

    /** Something the Deck shows changed: a question asked or answered, a list item, a finished agent. */
    onChange(listener: () => void): () => void {
        this.#changeListeners.add(listener);
        return () => this.#changeListeners.delete(listener);
    }
}
