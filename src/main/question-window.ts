import type { DeckItem } from '../core/deck.js';
import type { QuestionImage } from '../core/question-images.js';
import { draftHeld, draftWritten, dropDraft, noLongerAsked, pruneDrafts, putDraft, type QuestionDraft, type QuestionDrafts } from '../core/question-drafts.js';
import { draftAs } from '../core/kept-question-draft.js';
import { isWindowQuestion, isWindowStale, nextQuestion, waitingBehind, windowQueue } from '../core/question-queue.js';
import { isRemoteQuestionId } from '../core/remote-question-id.js';

/**
 * THE FORCETHEQUESTION WINDOW — the logic (the Electron window is `question-window-electron.ts`, behind a port so this is
 * tested without one). The owner, 2026-10-14: "the FTQ window is a window that opens on top of all other windows to
 * ForceTheQuestion". And 2026-10-15: "The FTQ window should have its own queue so I can answer any and all questions of
 * all agents just like genie 1 had … FTQ does not care what screen or app I have open. If DnD is not turned on then FTQ
 * always opens for every agent." Genie 1's rules (genie main/ask/force-question.ts, renderer/pages/ask.tsx), carried over:
 *
 * - Only LIVE questions take the window (core/question-queue.ts): a stale one stays in the Deck, marked, with Dismiss.
 * - THE WINDOW NEVER CLOSES UNDER THE PERSON (Tynn #1085; the owner, 2026-11-27: "I will have an FTQ window open and then
 *   suddenly it closes"). The question on screen that goes stale (its agent removed) is HELD: it stays selected, in the
 *   queue, with its draft, and carries its `stale` reason so the window says so and offers "Answer anyway". It is let go
 *   when the person moves on (another question, Later, Dismiss, an answer, closing the window), or when it leaves the
 *   store (answered elsewhere, withdrawn by its agent).
 * - ONE shared window holding ITS OWN QUEUE: every live question from every agent, in every workspace — the view
 *   carries all of them, so a second agent's question is in front of the person, not a count in a corner while the
 *   question is only in the Deck. The person answers any of them, in any order (`select`, and an id on answer/dismiss).
 * - A question arriving opens the window — whichever agent asked, whatever screen or app the person has open. Nothing
 *   here knows which agent is on screen, and nothing may. Unless DO NOT DISTURB is on: then no window opens, the question
 *   waits in Pending Questions (the Deck) until DND is turned off, which opens it (below).
 * - An arrival while the window is up is LISTED in its queue; the question the person is answering stays where it is,
 *   and what they typed stays with the question it was typed for (drafts, keyed by question id — kept here as well, so a
 *   window closed and reopened loses nothing). The window is shown without taking focus (question-window-electron.ts).
 * - Answering sends the answer; with none left the window closes.
 * - Later, or closing the window, PARKS the question THAT WAS SHOWN: it stays in Pending Questions and in the queue (the
 *   person can still pick it), the agent keeps waiting, and it does not bring the window back on its own. Only that one:
 *   a question queued behind it, which the person never saw, still gets the window — it reopens for the next at once.
 * - Turning DND OFF (by hand or on its schedule; Tynn #721) opens what waited: the questions put off BY DND — not ones the
 *   person put off with Later — come up in the usual window, one at a time, highest priority first then oldest. Answered,
 *   dismissed and withdrawn ones are gone from the list and are not reopened; with none pending nothing opens. Main calls
 *   `changed()` when the setting changes, and the one shared window is the one the person is using.
 * - Its agent ASKING IT AGAIN is a new ask (the item's `asks` count goes up — attention-store.ts): the park is lifted and
 *   the window opens for it — unless Do Not Disturb is on — with the draft the person had started still in it. A park
 *   holds for the ask it was made on, never for the agent's later asks.
 * - A question arriving at ANY moment ends up shown, including while a window is closing: a window we are closing is
 *   let go at once, and its late `closed` is not taken as the person closing the window that replaced it.
 * - Every change to the questions (asked, answered elsewhere) re-checks: a question answered in Pending Questions
 *   leaves the window too — the two are one workflow.
 * - Dismiss (beside Later) puts the question aside for good, WITHOUT an answer: it leaves Pending Questions too, its
 *   agent is told, and the next is shown. A question its agent withdrew leaves the same way; one its agent updated stays
 *   on screen, with the version the person began on while they have written anything (core/question-drafts.ts).
 * - WHAT THE PERSON WROTE IS NEVER DROPPED BY SOMEBODY ELSE (Tynn #1250). A question that leaves the Deck (withdrawn, or
 *   answered or dismissed elsewhere) while it holds something they wrote stays in the queue, marked `no-longer-asked`, until
 *   they close it (`done`). One they had put off comes back up for it, so their words are never out of reach; another
 *   machine's does not, because its questions also leave when that machine is only disconnected.
 * - AND IT OUTLIVES GENIE (`kept`, main/question-draft-store.ts): every draft is kept on this device, and is taken up again
 *   when its question is seen again, or, once the host has said what it asks, shown as one no longer asked.
 */
export interface QuestionView {
    /** The question selected: the one the window shows the form of. */
    readonly item: DeckItem;
    /** How many more wait behind it (not counting ones put off). */
    readonly waiting: number;
    /** THE WINDOW'S QUEUE: every live question from every agent, oldest first, the selected one included. */
    readonly queue: readonly DeckItem[];
    /** Which of the queue were put off (Later, or a closed window): still listed, still answerable. */
    readonly parked: readonly string[];
    /** The part-written answers main keeps, by question id (only questions still in the queue). */
    readonly drafts: QuestionDrafts;
}

export interface QuestionWindowPort {
    show(view: QuestionView): void;
    close(): void;
}

export interface QuestionWindowDeps {
    /** The Deck's items — the same list Pending Questions shows. */
    readonly items: () => readonly DeckItem[];
    /** Opens the window; the controller calls `show` on it right after. `onClosed` fires on ANY close (ours or the person's). */
    readonly open: (onClosed: () => void) => QuestionWindowPort;
    /** Sends an answer the way Pending Questions does (`deck.answerForm`): labels and one note per question. A refusal throws, with the reason. */
    readonly answer: (item: DeckItem, selections: string[][], notes: string[], images: readonly QuestionImage[]) => Promise<void>;
    /** Dismisses it the way Pending Questions does (`deck.dismiss`): removed, and its agent mailed with the notes. A refusal throws. */
    readonly dismiss: (item: DeckItem, notes: string[]) => Promise<void>;
    /** Do Not Disturb (Settings → General, `do_not_disturb`), read at every change. Absent = off. */
    readonly dnd?: () => boolean;
    /** The drafts on this device (main/question-draft-store.ts). Absent = they live as long as Genie does. */
    readonly kept?: {
        /** What was kept, by name. */
        readonly all: () => QuestionDrafts;
        readonly save: (name: string, draft: QuestionDraft | null) => void;
        /** The name a shown question's draft is kept under; `null` = its own id. */
        readonly nameOf: (id: string) => string | null;
        /** Has this machine's host said what it asks? Until it has, a question that is not there is not gone. */
        readonly known: () => boolean;
    };
}

type Outcome = { ok: true } | { ok: false; reason: string };

const LEFT_REMEMBERED = 20;

export class QuestionWindow {
    readonly #deps: QuestionWindowDeps;
    /**
     * Put off this session — Later, a closed window, or asked while Do Not Disturb was on — by question id, with the
     * item's `asks` count at the time: the park holds only while that count is unchanged (a re-ask lifts it).
     */
    readonly #parkedAt = new Map<string, number>();
    /** The ones among them put off by Do Not Disturb (not by Later): turning it off lets exactly these come up. */
    readonly #byDnd = new Set<string>();
    /** Was Do Not Disturb on at the last check? Its going off is what opens the backlog. */
    #dndWas = false;
    /** The window on screen. One WE are closing is not it any more: it is let go the moment we ask it to close. */
    #window: QuestionWindowPort | null = null;
    #current: string | null = null;
    #drafts: QuestionDrafts = {};
    /** What the window's queue held at the last check, to see what left it. */
    #queued: readonly DeckItem[] = [];
    /** Questions that left the Deck, as last seen, by id: shown while they hold something the person wrote. */
    readonly #left = new Map<string, DeckItem>();
    /** Answered, dismissed or closed by the person here: their going is no loss. */
    readonly #settled = new Set<string>();
    /** The question whose answer the page says is kept (Tynn #1771): with nothing left to ask, the window stays for those words. */
    #says: string | null = null;

    /** Drafts from the last run whose question has not been seen in this one, by the name they are kept under. */
    readonly #waiting: Map<string, QuestionDraft>;
    /** The name each question seen is kept under. */
    readonly #names = new Map<string, string>();

    constructor(deps: QuestionWindowDeps) {
        this.#deps = deps;
        this.#waiting = new Map(Object.entries(deps.kept?.all() ?? {}));
    }

    /** Call on every change to the questions, and once at boot. */
    changed(): void {
        const items = this.#deps.items();
        this.#takeUp(items);
        this.#noteLeft(items);
        const kept = [...this.#left.values()].filter((i) => draftHeld(this.#drafts[i.id])).map(noLongerAsked);
        // A stale one (its agent removed) that is on screen, or that holds something the person wrote.
        const stale = items.filter((i) => isWindowStale(i) && ((this.#window !== null && i.id === this.#current) || draftWritten(this.#drafts[i.id])));
        const queue = [...stale, ...windowQueue(items), ...kept].sort((a, b) => a.at - b.at);
        this.#queued = queue.filter((i) => i.stale !== 'no-longer-asked');
        this.#drafts = pruneDrafts(this.#drafts, [...items.map((i) => i.id), ...this.#left.keys()]);
        // A park made on an earlier ask is lifted: its agent asked again (or the question is gone).
        for (const [id, asks] of this.#parkedAt) {
            const item = queue.find((i) => i.id === id);
            if (!item || (item.asks ?? 0) !== asks) { this.#parkedAt.delete(id); this.#byDnd.delete(id); }
        }
        // DO NOT DISTURB turned OFF: what it put off comes up now.
        const dndOn = this.#deps.dnd?.() === true;
        if (this.#dndWas && !dndOn) {
            for (const id of this.#byDnd) this.#parkedAt.delete(id);
            this.#byDnd.clear();
        }
        this.#dndWas = dndOn;
        // DO NOT DISTURB: no window opens. What arrives meanwhile is put off — it waits in Pending Questions until DND is
        // turned off, which opens it (above). A window the person already has open keeps working.
        if (!this.#window && dndOn) {
            for (const item of queue) {
                if (this.#parkedAt.has(item.id)) continue;
                this.#park(item);
                this.#byDnd.add(item.id);
            }
            this.#current = null;
            return;
        }
        const parked = new Set(this.#parkedAt.keys());
        // What the person has in front of them stays; then the live ones by priority; then one that only holds their words.
        const next = queue.find((i) => i.id === this.#current) ?? nextQuestion(items, parked, null) ?? kept.find((i) => !parked.has(i.id) && !this.#waiting.has(i.id)) ?? null;
        if (next === null) {
            if (this.#says !== null && this.#says === this.#current && this.#window) return;
            this.#current = null;
            const closing = this.#window;
            // Let go FIRST: a question arriving before this window's `closed` opens a new one instead of being shown in
            // the dying one (and then forgotten when `closed` cleared what was "current").
            this.#window = null;
            closing?.close();
            return;
        }
        const view: QuestionView = {
            item: next,
            waiting: waitingBehind(items, parked, next.id),
            queue,
            parked: queue.filter((i) => parked.has(i.id)).map((i) => i.id),
            drafts: this.#drafts,
        };
        if (!this.#window) {
            let port: QuestionWindowPort | null = null;
            port = this.#deps.open(() => this.#closed(port));
            this.#window = port;
        }
        this.#current = next.id;
        this.#window.show(view);
    }

    /** The person picked a question from the window's queue — any of them, parked ones included. */
    select(id: string): void {
        if (!this.#left.has(id) && !this.#deps.items().some((i) => i.id === id && this.#answerable(i))) { this.changed(); return; }
        this.#current = id;
        this.changed();
    }

    /**
     * What the person has written so far in one question's form. Kept here so a window closed (or a question parked)
     * loses nothing; never pushed back while they type — the window's own copy is what they are typing into.
     */
    draft(id: string, draft: QuestionDraft): void {
        const left = this.#left.has(id);
        if (!left && !this.#deps.items().some((i) => i.id === id && this.#answerable(i))) return;
        const before = this.#drafts[id];
        const had = draftWritten(before);
        // Its images come only when they change (question-main.tsx): a draft without them leaves the ones kept.
        this.#drafts = putDraft(this.#drafts, id, draft.images === undefined && before?.images ? { ...draft, images: before.images } : draft);
        this.#keep(id, this.#drafts[id]!);
        // The first of it was on its way when the question left: it is shown after all.
        if (left && !had && draftWritten(this.#drafts[id])) this.changed();
    }

    /**
     * The person is done with a question: their answer or Dismiss went through (the page sends those to genie-host itself),
     * their words went to its agent as a message, or they closed one no longer asked. Its draft goes, by their own hand.
     * `says`: the page goes on to say that the answer is kept; called again without it once that is put away.
     */
    done(id: string, says = false): void {
        const putAway = this.#says === id && !says;
        this.#says = says ? id : null;
        if (putAway) { if (this.#current === id) this.#current = null; this.changed(); return; }
        this.#drafts = dropDraft(this.#drafts, id);
        this.#keep(id, null);
        // Still in the Deck until the host says otherwise: its leaving is expected then.
        if (!this.#left.delete(id)) { this.#settled.add(id); return; }
        if (this.#current === id && !says) this.#current = null;
        this.changed();
    }

    /** The person answered a question — the one named, or the one shown. A refusal comes back as the reason; it stays. */
    /** `revision`: the older version they answered (Tynn #1250); absent = the question as it is now. */
    async answer(selections: string[][], notes: string[], id?: string, images: readonly QuestionImage[] = [], revision?: number): Promise<Outcome> {
        return this.#settle(id, (item) => this.#deps.answer(revision === undefined ? item : { ...item, revision }, selections, notes, images), true);
    }

    /**
     * Dismiss: the question (named, or shown) is removed WITHOUT an answer (its agent is told, with the person's notes —
     * one per question) and the next is shown, or the window closes.
     */
    async dismiss(notes: string[] = [], id?: string, revision?: number): Promise<Outcome> {
        return this.#settle(id, (item) => this.#deps.dismiss(revision === undefined ? item : { ...item, revision }, notes));
    }

    /** Later: park the shown question (it stays in Pending Questions and in the queue) and show the next, or close. */
    later(): void {
        this.#parkCurrent();
        this.#current = null;
        this.changed();
    }

    /** Is a question on screen now — for tests and the tray. */
    get showing(): string | null {
        return this.#window ? this.#current : null;
    }

    async #settle(id: string | undefined, act: (item: DeckItem) => Promise<void>, answered = false): Promise<Outcome> {
        const target = id ?? this.#current;
        const item = this.#deps.items().find((i) => i.id === target);
        if (!item) { this.changed(); return { ok: false, reason: 'that question was already answered' }; }
        try {
            await act(item);
        } catch (error) {
            return { ok: false, reason: error instanceof Error ? error.message : String(error) };
        }
        this.#drafts = dropDraft(this.#drafts, item.id);
        this.#keep(item.id, null);
        if (!this.#left.delete(item.id)) this.#settled.add(item.id);
        // Answering ANOTHER question in the queue leaves the one the person is on where it is.
        this.#says = answered && item.stoppedByYou === true ? item.id : null;
        if (this.#current === item.id && this.#says === null) this.#current = null;
        this.changed();
        return { ok: true };
    }

    #closed(port: QuestionWindowPort | null): void {
        // A window we closed was let go already: its `closed` says nothing about the window on screen now.
        if (port === null || port !== this.#window) return;
        this.#says = null;
        // The PERSON closed it: Later for the question they were shown — that one only. The ones queued behind it were
        // never seen, so the window comes back for the next at once.
        this.#window = null;
        this.#parkCurrent();
        this.#current = null;
        this.changed();
    }

    /** One draft, to this device. */
    #keep(id: string, draft: QuestionDraft | null): void {
        const name = this.#names.get(id) ?? id;
        const named = draft && draftAs(name, draft);
        // Another machine's, written in while that machine is away, is still waiting for it.
        if (this.#waiting.has(name)) { if (named) this.#waiting.set(name, named); else this.#waiting.delete(name); }
        this.#deps.kept?.save(name, named);
    }

    /** What was kept from the last run finds its question again; one whose question is not asked any more is one that left. */
    #takeUp(items: readonly DeckItem[]): void {
        const kept = this.#deps.kept;
        if (!kept) return;
        for (const item of items) {
            const name = kept.nameOf(item.id) ?? item.id;
            this.#names.set(item.id, name);
            const draft = this.#waiting.get(name);
            if (!draft) continue;
            this.#waiting.delete(name);
            if (name !== item.id) { this.#left.delete(name); this.#drafts = dropDraft(this.#drafts, name); }
            if (!draftWritten(this.#drafts[item.id])) this.#drafts = putDraft(this.#drafts, item.id, draftAs(item.id, draft));
        }
        for (const [name, draft] of this.#waiting) {
            // Another machine's stays in `waiting`: listed with its words, never brought up by itself, and taken up when that
            // machine is connected again.
            const remote = isRemoteQuestionId(name);
            if (!draft.item || this.#left.has(name) || (!remote && !kept.known())) continue;
            if (!remote) this.#waiting.delete(name);
            this.#left.set(name, draft.item);
            this.#drafts = putDraft(this.#drafts, name, draft);
        }
    }

    /** What was in the queue and is not in the Deck any more, unless the person themselves is done with it. */
    #noteLeft(items: readonly DeckItem[]): void {
        const now = new Set(items.map((i) => i.id));
        for (const id of this.#left.keys()) if (now.has(id)) this.#left.delete(id);
        for (const was of this.#queued) {
            if (now.has(was.id) || this.#left.has(was.id)) continue;
            if (this.#settled.delete(was.id)) continue;
            this.#left.set(was.id, was);
            if (!isRemoteQuestionId(was.id) && draftWritten(this.#drafts[was.id])) { this.#parkedAt.delete(was.id); this.#byDnd.delete(was.id); }
        }
        // One without a word in it is only remembered in case the first of them is on its way: the last few are enough.
        const empty = [...this.#left.keys()].filter((id) => !draftHeld(this.#drafts[id]));
        for (const id of empty.slice(0, Math.max(0, empty.length - LEFT_REMEMBERED))) this.#left.delete(id);
    }

    /** A question the window can act on now: a live one, or a stale one it holds (on screen, or with something written in it). */
    #answerable(item: DeckItem): boolean {
        return isWindowQuestion(item) || (isWindowStale(item) && ((this.#window !== null && item.id === this.#current) || draftWritten(this.#drafts[item.id])));
    }

    #parkCurrent(): void {
        const item = this.#current === null ? undefined : this.#deps.items().find((i) => i.id === this.#current) ?? this.#left.get(this.#current);
        if (item) { this.#park(item); this.#byDnd.delete(item.id); }
    }

    #park(item: DeckItem): void {
        this.#parkedAt.set(item.id, item.asks ?? 0);
    }
}
