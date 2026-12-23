import type { DeckItem } from '../core/deck.js';
import { questionImagesOf, type QuestionImage } from '../core/question-images.js';
import { isWindowQuestion } from '../core/question-queue.js';
import { REMOTE_QUESTION_PREFIX } from '../core/remote-question-id.js';

/**
 * THE CONNECTED MACHINE'S QUESTIONS, FOR THIS MACHINE'S QUESTION WINDOW (Tynn #726 part 1; the owner's live trial,
 * 2026-11-16: connected to a client's machine, no ForceTheQuestion question reached his window).
 *
 * The question window is native, in each machine's own main process (question-window.ts), and read only this machine's
 * Deck. A host's agent asked; the window opened on the host's screen, and the client's never knew. A window driving
 * another machine already HAS that machine's Deck (its snapshot, over the remote link); it reports the live questions
 * here, by its webContents id. They join the one window and its queue under ids of their own (two machines can hold the
 * same id), with the machine named beside the workspace. An answer or a Dismiss goes back to THAT window, which sends it
 * through the host's own `features.act` — the action the host's Deck takes, with the host's own item — and its answer,
 * or its refusal in its own words, is the question window's. Nothing is answered here, and nothing is left hanging.
 */

export type RemoteQuestionAction =
    | { kind: 'deck.answerForm'; selections: string[][]; notes: string[]; images?: readonly QuestionImage[] }
    | { kind: 'deck.dismiss'; notes: string[] };

/**
 * What the window driving the host is asked to do: send an answer or a Dismiss as the host's FeatureAction, or read the
 * question's VISUALS from the host's ArtBoard (Tynn #835) — the board as that window's ArtBoard tab reads it.
 */
export type RemoteDeckAction =
    | { kind: 'deck.answerForm'; item: DeckItem; selections: string[][]; notes: string[]; note: string; images?: readonly QuestionImage[] }
    | { kind: 'deck.dismiss'; item: DeckItem; notes: string[] }
    | { kind: 'deck.visuals'; item: DeckItem };

export interface RemoteQuestionRequest {
    readonly id: string;
    readonly action: RemoteDeckAction;
}

type Outcome = { ok: true } | { ok: false; reason: string };

export interface RemoteQuestionsPorts {
    /** To the window `sender` (a webContents id): send it this request. `false` = that window is not there. */
    readonly send: (sender: number, request: RemoteQuestionRequest) => boolean;
    /** How long an answer may take to come back before it is refused. Default one minute. */
    readonly timeoutMs?: number;
}

interface Reported {
    readonly host: string;
    readonly key: string;
    /** Shown id → the host's own item. */
    readonly originals: ReadonlyMap<string, DeckItem>;
    readonly shown: readonly DeckItem[];
}

interface Pending {
    readonly sender: number;
    /** The window's outcome, once it said ok. */
    readonly resolve: (outcome: Record<string, unknown>) => void;
    readonly reject: (error: Error) => void;
    readonly timer: ReturnType<typeof setTimeout>;
    readonly host: string;
}

const PREFIX = REMOTE_QUESTION_PREFIX;
const DEFAULT_TIMEOUT_MS = 60_000;

/** A question as it can be shown: an object with an id and a form, nothing else assumed of what a window sent. */
function showable(value: unknown): value is DeckItem {
    if (typeof value !== 'object' || value === null) return false;
    const v = value as { id?: unknown; answer?: unknown };
    if (typeof v.id !== 'string' || typeof v.answer !== 'object' || v.answer === null) return false;
    return isWindowQuestion(value as DeckItem);
}

export class RemoteQuestions {
    readonly #ports: RemoteQuestionsPorts;
    readonly #byWindow = new Map<number, Reported>();
    readonly #pending = new Map<string, Pending>();
    #next = 0;

    constructor(ports: RemoteQuestionsPorts) {
        this.#ports = ports;
    }

    /** The window `sender` drives `host`, whose Deck is `items`. `true` = what the question window reads changed. */
    report(sender: number, host: string, items: readonly unknown[]): boolean {
        const live = items.filter(showable);
        const was = this.#byWindow.get(sender);
        if (live.length === 0 || host === '') {
            if (!was) return false;
            this.#byWindow.delete(sender);
            return true;
        }
        const key = JSON.stringify([host, live]);
        if (was?.key === key) return false;
        const originals = new Map<string, DeckItem>();
        const shown: DeckItem[] = [];
        for (const item of live) {
            const id = `${PREFIX}${sender}:${item.id}`;
            originals.set(id, item);
            shown.push({ ...item, id, workspaceName: item.workspaceName ? `${item.workspaceName} · ${host}` : host });
        }
        this.#byWindow.set(sender, { host, key, originals, shown });
        return true;
    }

    /** The window `sender` closed: its questions go, and an answer still on its way is refused with the reason. */
    drop(sender: number): boolean {
        const was = this.#byWindow.get(sender);
        this.#byWindow.delete(sender);
        for (const [id, p] of this.#pending) {
            if (p.sender !== sender) continue;
            clearTimeout(p.timer);
            this.#pending.delete(id);
            p.reject(new Error(`the window connected to ${p.host} closed before the answer was sent`));
        }
        return was !== undefined;
    }

    /** Every connected machine's live questions, as the question window shows them. */
    items(): DeckItem[] {
        return [...this.#byWindow.values()].flatMap((r) => r.shown);
    }

    /**
     * The name a question's draft is kept under on this device (Tynn #1250): its machine and its own id there, because the shown id
     * is made anew for each window that connects. `null` = no window shows it now.
     */
    keyOf(id: string): string | null {
        for (const r of this.#byWindow.values()) { const own = r.originals.get(id); if (own) return `${PREFIX}@${r.host}:${own.id}`; }
        return null;
    }

    /** Is this (shown) id another machine's question? */
    owns(id: string): boolean {
        return [...this.#byWindow.values()].some((r) => r.originals.has(id));
    }

    /** Answer or Dismiss another machine's question, through the window driving it. Rejects with the reason it was refused. */
    act(item: DeckItem, action: RemoteQuestionAction): Promise<void> {
        return this.#request(item, (original) => (action.kind === 'deck.answerForm'
            // Its images (Tynn #1105) go to that window as bytes; its bridge stages them on that host.
            // `item.revision`: the version the person answered (Tynn #1250), which that host checks.
            ? { kind: 'deck.answerForm', item: item.revision === original.revision ? original : { ...original, revision: item.revision }, selections: action.selections, notes: action.notes, note: '', ...(action.images && action.images.length > 0 ? { images: action.images } : {}) }
            : { kind: 'deck.dismiss', item: item.revision === original.revision ? original : { ...original, revision: item.revision }, notes: action.notes })).then(() => undefined);
    }

    /**
     * Another machine's question's VISUALS (Tynn #835): its ArtBoard posts, read through the window driving that machine —
     * the board as its ArtBoard tab reads it, so a remote driver sees what a person at that machine sees.
     */
    visuals(item: DeckItem): Promise<{ posts: readonly unknown[] }> {
        return this.#request(item, (original) => ({ kind: 'deck.visuals', item: original }))
            .then((outcome) => ({ posts: Array.isArray(outcome.posts) ? outcome.posts.filter((p) => typeof p === 'object' && p !== null) : [] }));
    }

    #request(item: DeckItem, build: (original: DeckItem) => RemoteDeckAction): Promise<Record<string, unknown>> {
        let sender: number | null = null;
        let reported: Reported | null = null;
        for (const [s, r] of this.#byWindow) if (r.originals.has(item.id)) { sender = s; reported = r; }
        if (sender === null || reported === null) return Promise.reject(new Error('that question was already answered'));
        const original = reported.originals.get(item.id)!;
        const host = reported.host;
        const remote = build(original);
        const id = `rq_${++this.#next}`;
        const to = sender;
        return new Promise<Record<string, unknown>>((resolve, reject) => {
            const timer = setTimeout(() => {
                if (!this.#pending.delete(id)) return;
                reject(new Error(`${host} did not answer in time; the question is still there`));
            }, this.#ports.timeoutMs ?? DEFAULT_TIMEOUT_MS);
            (timer as { unref?: () => void }).unref?.();
            this.#pending.set(id, { sender: to, resolve, reject, timer, host });
            if (!this.#ports.send(to, { id, action: remote })) {
                clearTimeout(timer);
                this.#pending.delete(id);
                reject(new Error(`the window connected to ${host} is not open`));
            }
        });
    }

    /** The window that was asked says how it went. Only that window can settle its request. */
    settle(sender: number, requestId: string, outcome: unknown): boolean {
        const p = this.#pending.get(requestId);
        if (!p || p.sender !== sender) return false;
        clearTimeout(p.timer);
        this.#pending.delete(requestId);
        const o = outcome as Partial<Outcome> | null;
        if (o && o.ok === true) p.resolve(o as Record<string, unknown>);
        else p.reject(new Error(o && o.ok === false && typeof o.reason === 'string' ? o.reason : `${p.host} did not say whether it took the answer`));
        return true;
    }
}

type RemoteAnswer = { ok: true } | { ok: false; reason: string };

/** What the question page asks of ANOTHER machine's question (`question:remote`), through the window driving that machine. */
export interface RemoteQuestionPorts {
    /** Is this (shown) id another machine's question? */
    owns(id: string): boolean;
    answer(selections: string[][], notes: string[], id: string, images: QuestionImage[], revision?: number): Promise<RemoteAnswer>;
    dismiss(notes: string[], id: string, revision?: number): Promise<RemoteAnswer>;
    visuals(id: string): Promise<{ posts: readonly unknown[] }>;
}

/** One note per question; anything that is not a string is no note. Picks are labels: anything else in a list is none. */
const notesOf = (raw: unknown): string[] => (Array.isArray(raw) ? raw.map((n) => (typeof n === 'string' ? n : '')) : []);
const selectionsOf = (raw: unknown): string[][] => (Array.isArray(raw) ? raw.map((s) => (Array.isArray(s) ? s.filter((x): x is string => typeof x === 'string') : [])) : []);

/**
 * THE QUESTION PAGE'S CALL FOR ANOTHER MACHINE'S QUESTION (Tynn #912, 2f-1). This machine's questions are answered by the
 * page itself over the one protocol (features.act, questions.*); only a question RemoteQuestions shows from a connected
 * machine comes here, and goes back through the window driving that machine, which holds THAT host's protocol connection.
 * Anything else is refused in words, never answered here.
 */
export async function actOnRemoteQuestion(raw: unknown, ports: RemoteQuestionPorts): Promise<RemoteAnswer | { ok: true; posts: readonly unknown[] }> {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as { kind?: unknown; id?: unknown; selections?: unknown; notes?: unknown; images?: unknown; revision?: unknown };
    // The older version they answered, when it is not the one asked now (Tynn #1250).
    const older: [number] | [] = typeof r.revision === 'number' && Number.isInteger(r.revision) ? [r.revision] : [];
    const id = typeof r.id === 'string' ? r.id : '';
    if (r.kind !== 'answer' && r.kind !== 'dismiss' && r.kind !== 'visuals') return { ok: false, reason: 'not a question action' };
    if (id === '' || !ports.owns(id)) return { ok: false, reason: 'this question is answered over Genie’s protocol, not through another machine’s window' };
    if (r.kind === 'answer') {
        // Its images (Tynn #1105): bytes only, images by their bytes, within the caps — checked here so a page cannot hand
        // main a path; the page's names for them are not kept. The host checks them again against its own question.
        let images: QuestionImage[];
        try { images = questionImagesOf(r.images, Number.MAX_SAFE_INTEGER); }
        catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
        return ports.answer(selectionsOf(r.selections), notesOf(r.notes), id, images, ...older);
    }
    if (r.kind === 'dismiss') return ports.dismiss(notesOf(r.notes), id, ...older);
    try {
        return { ok: true, posts: (await ports.visuals(id)).posts };
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
}
