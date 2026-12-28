/**
 * A PART-WRITTEN ANSWER BELONGS TO ITS QUESTION, NOT TO THE WINDOW (the owner, 2026-10-15: "no data should be lost in the
 * forms a user is filling out if another agent sends an ftq request while they are filling it out"). Genie 1's rule,
 * carried over (genie renderer/lib/ask-state.ts, main/ask/draft-store.ts):
 *
 * - **A draft is keyed by question id.** Whatever happens to the queue — another agent asks, one is answered in the
 *   Deck, the person looks at another question and comes back — the options picked and the notes written stay with
 *   the question they were written for.
 * - **The person owns their pick.** The question they chose to answer stays in front of them until it is gone; an
 *   arrival is listed, never swapped in.
 * - **A pushed view never overwrites what the person is typing.** Main also keeps every draft (so a closed window
 *   loses nothing), but the window's own copy is what they are typing into: main's copy only fills a question the
 *   window has no draft for.
 *
 * - **An update never swaps the form under a person who has begun** (Tynn #1250; the owner, 2026-12-23: "I was just typing
 *   in the FTQ and the agent updated the question and I lost everything I was typing"). A draft carries the question as it
 *   was read (`item`); that version stays in front of them until they ask for the new one, and their notes go with them.
 * - **A question that leaves keeps its draft.** Withdrawn, or answered or dismissed elsewhere, it stays, saying so, until
 *   the person closes it; also when they empty it, because somebody who clears a note is about to write in it.
 *
 * PURE: no React, no Electron. The question window (renderer/question-main.tsx) is a thin shell over it.
 */
import type { DeckItem } from './deck.js';
import type { Question } from './attention.js';
import type { QuestionImageDraft } from './question-images.js';

export interface QuestionDraft {
    /** Chosen labels, one array per question. */
    readonly selections: readonly (readonly string[])[];
    /** One note per question ('' where none). */
    readonly notes: readonly string[];
    /** The question's revision it was written for. */
    readonly revision?: number;
    /** THE QUESTION AS THE PERSON READ IT when they wrote this (Tynn #1250): it stays in front of them, whatever its agent does. */
    readonly item?: DeckItem;
    /** Written in after the question was no longer asked: it stays in front of them until they close it, emptied or not. */
    readonly held?: true;
    /**
     * Images pasted or dropped into the notes. Handed to main only when they change, never with every key: a draft that
     * says nothing of images leaves main's as they are.
     */
    readonly images?: readonly QuestionImageDraft[];
    /** Picks an updated question no longer offers, by name. */
    readonly gone?: readonly { readonly header: string; readonly label: string }[];
    /** What was written under a question that an update took out: it belongs to no question any more, and is still the person's. */
    readonly left?: readonly { readonly header: string; readonly picks: readonly string[]; readonly note: string }[];
}

export type QuestionDrafts = Readonly<Record<string, QuestionDraft>>;

/** Record one question's draft. REPLACES (un-ticking an option must be able to remove it). */
export function putDraft(drafts: QuestionDrafts, id: string, draft: QuestionDraft): QuestionDrafts {
    return { ...drafts, [id]: draft };
}

/** Forget one question's draft — it was answered, dismissed or withdrawn. */
export function dropDraft(drafts: QuestionDrafts, id: string): QuestionDrafts {
    if (!(id in drafts)) return drafts;
    const next = { ...drafts };
    delete next[id];
    return next;
}

/** Keep only the drafts of questions that are still asked (a recycled id must never hand over a stranger's answer). */
export function pruneDrafts(drafts: QuestionDrafts, stillAsked: readonly string[]): QuestionDrafts {
    const keep = new Set(stillAsked);
    const ids = Object.keys(drafts);
    if (ids.every((id) => keep.has(id))) return drafts;
    return Object.fromEntries(ids.filter((id) => keep.has(id)).map((id) => [id, drafts[id]!]));
}

/**
 * A view pushed by main, merged into what the window holds: the window's own drafts win (they are what the person is
 * typing), main's fill only the questions the window has none for. A question no longer in the queue keeps its draft when
 * the person wrote one (`leftQuestions` still shows it), and drops an empty one.
 */
export function mergeDrafts(local: QuestionDrafts, fromMain: QuestionDrafts, queue: readonly string[]): QuestionDrafts {
    const merged: Record<string, QuestionDraft> = {};
    for (const id of queue) {
        const draft = local[id] ?? fromMain[id];
        if (draft) merged[id] = draft;
    }
    for (const [id, draft] of Object.entries(local)) if (draft.item && draftHeld(draft)) merged[id] ??= draft;
    return merged;
}

/**
 * Which question the window shows: the person's pick while it is still asked; otherwise main's choice; otherwise the
 * first in the queue. A question arriving never moves it.
 */
export function activeQuestion(input: { picked: string | null; shown: string | null; queue: readonly string[] }): string | null {
    const { picked, shown, queue } = input;
    if (picked !== null && queue.includes(picked)) return picked;
    if (shown !== null && queue.includes(shown)) return shown;
    return queue[0] ?? null;
}

const versionOf = (item: { readonly revision?: number | undefined }): number => item.revision ?? 0;
const questionsOf = (item: DeckItem): readonly Question[] => (item.answer.kind === 'form' ? item.answer.questions ?? [] : []);

/** Whether the person has put anything of their own in it: a pick, a character, an image, or what an update left over. */
export function draftWritten(draft: QuestionDraft | null | undefined): boolean {
    if (!draft) return false;
    return draft.selections.some((s) => s.length > 0) || draft.notes.some((n) => n.length > 0) || (draft.images?.length ?? 0) > 0 || (draft.left?.length ?? 0) > 0;
}

/** Whether a question that is no longer asked stays in front of the person: they wrote in it, before or since. */
export function draftHeld(draft: QuestionDraft | null | undefined): boolean {
    return draft?.held === true || draftWritten(draft);
}

/** Its agent changed the question since the person began this draft: they are reading the version they began on. */
export function questionChanged(item: DeckItem, draft: QuestionDraft | null | undefined): boolean {
    return draft?.item !== undefined && versionOf(draft.item) !== versionOf(item);
}

/** THE VERSION IN FRONT OF THE PERSON: the one their draft was written on, else the question as it is now. */
export function questionRead(item: DeckItem, draft: QuestionDraft | null | undefined): DeckItem {
    if (!draft?.item || !questionChanged(item, draft)) return item;
    return { ...item, title: draft.item.title, answer: draft.item.answer, revision: versionOf(draft.item) };
}

/**
 * What the person has now, written on `read` (the version in front of them) while the question is at `latest`. Emptied
 * again, a draft on the current version is no draft, so the next update shows at once; one on an older version stays
 * held, because somebody who clears a note is about to write in it. So does one whose question is no longer asked.
 */
export function writeDraft(before: QuestionDraft | null | undefined, latest: DeckItem, read: DeckItem, now: Pick<QuestionDraft, 'selections' | 'notes' | 'images'>): QuestionDraft {
    const draft: QuestionDraft = {
        selections: now.selections, notes: now.notes, revision: versionOf(read), item: read,
        ...(now.images && now.images.length > 0 ? { images: now.images } : {}),
        ...(before?.gone ? { gone: before.gone } : {}),
        ...(before?.left ? { left: before.left } : {}),
        ...(latest.stale === 'no-longer-asked' ? { held: true as const } : {}),
    };
    if (draftHeld(draft) || versionOf(latest) !== versionOf(read)) return draft;
    return { selections: now.selections, notes: now.notes, revision: versionOf(read) };
}

/** Which question of the new version each old one is (`null` = it was taken out): the same text, then the same header, then its place in a list as long as before. */
function matched(from: readonly Question[], to: readonly Question[]): Array<number | null> {
    const free = new Set(to.map((_, i) => i));
    const at: Array<number | null> = from.map(() => null);
    const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
    const take = (i: number, by: (q: Question, k: number) => boolean): void => {
        if (at[i] !== null) return;
        const k = [...free].find((n) => by(to[n]!, n));
        if (k !== undefined) { at[i] = k; free.delete(k); }
    };
    from.forEach((q, i) => take(i, (t) => same(t.question, q.question)));
    from.forEach((q, i) => take(i, (t) => same(t.header, q.header)));
    if (from.length === to.length) from.forEach((_, i) => take(i, (_t, k) => k === i));
    return at;
}

/**
 * THE PERSON GOES TO THE NEW VERSION: every note goes along, a pick goes along where its option is still offered, and one
 * that is not is named (`gone`). What was written under a question the update took out is kept beside the form (`left`);
 * its images go under the first question, where they can be seen and removed.
 */
export function carryDraft(draft: QuestionDraft, latest: DeckItem): QuestionDraft {
    const to = questionsOf(latest);
    // A draft without its question (an older one): each answer stays in its place.
    const from = draft.item ? questionsOf(draft.item) : null;
    const count = Math.max(draft.selections.length, draft.notes.length);
    const at = from ? matched(from, to) : Array.from({ length: count }, (_, i) => (i < to.length ? i : null));
    const selections: string[][] = to.map(() => []);
    const notes: string[] = to.map(() => '');
    const gone = [...(draft.gone ?? [])];
    const left = [...(draft.left ?? [])];
    at.forEach((k, i) => {
        const picks = draft.selections[i] ?? [];
        const note = draft.notes[i] ?? '';
        const target = k === null ? undefined : to[k];
        if (k === null || !target) {
            if (picks.length > 0 || note.length > 0) left.push({ header: from?.[i]?.header ?? `Question ${i + 1}`, picks, note });
            return;
        }
        notes[k] = note;
        for (const label of picks) {
            const offered = target.options.some((o) => o.label === label) && (target.multiSelect === true || selections[k]!.length === 0);
            if (offered) selections[k]!.push(label);
            else gone.push({ header: target.header, label });
        }
    });
    const images = (draft.images ?? []).map((image) => ({ ...image, question: at[image.question] ?? 0 }));
    return {
        selections, notes, revision: versionOf(latest), item: latest,
        ...(images.length > 0 ? { images } : {}), ...(gone.length > 0 ? { gone } : {}), ...(left.length > 0 ? { left } : {}),
    };
}

/** A question nobody asks any more, as it is still shown to the person who had begun to answer it. */
export function noLongerAsked(item: DeckItem): DeckItem {
    return { ...item, blocking: false, stale: 'no-longer-asked' };
}

/** The questions no longer asked (not among `asked`) that the person wrote in, oldest first. */
export function leftQuestions(drafts: QuestionDrafts, asked: ReadonlySet<string>): DeckItem[] {
    return Object.entries(drafts)
        .filter(([id, draft]) => !asked.has(id) && draft.item !== undefined && draftHeld(draft))
        .map(([, draft]) => noLongerAsked(draft.item!))
        .sort((a, b) => a.at - b.at);
}

/** The window's queue with the questions that left while the person was writing in them. */
export function queueWithLeft(queue: readonly DeckItem[], drafts: QuestionDrafts): readonly DeckItem[] {
    const left = leftQuestions(drafts, new Set(queue.map((q) => q.id)));
    return left.length === 0 ? queue : [...queue, ...left].sort((a, b) => a.at - b.at);
}

/** What was written, as words: to copy, or to send its agent as a message once the question is no longer asked. */
export function draftMessage(item: DeckItem, draft: QuestionDraft): string {
    const lines = questionsOf(questionRead(item, draft)).flatMap((q, i) => {
        const picks = draft.selections[i] ?? [];
        const note = (draft.notes[i] ?? '').trim();
        if (picks.length === 0 && note === '') return [];
        return [`- **${q.header}** — ${q.question}`, ...(picks.length > 0 ? [`  → ${picks.join(', ')}`] : []), ...(note ? [`  Note: ${note}`] : [])];
    });
    const left = (draft.left ?? []).flatMap((l) => [`- **${l.header}**`, ...(l.picks.length > 0 ? [`  → ${l.picks.join(', ')}`] : []), ...(l.note.trim() ? [`  Note: ${l.note.trim()}`] : [])]);
    return [`About your question “${draft.item?.title ?? item.title}”, which was no longer asked when I sent this:`, ...lines, ...left].join('\n');
}
