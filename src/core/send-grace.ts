import type { ChatDraft } from './chat-drafts.js';
import { errorWords, type ChatSendOutcome } from './chat-send.js';
import type { DraftHandle } from './plan-pill.js';
import { newSendId } from './send-id.js';

/**
 * UNDO SEND (Tynn #745, client onboarding call 00:31: "Once it's sent, it's sent. I don't have a way to back out").
 *
 * A Claude run takes a message mid-turn at once (`AgentSession.deliver` hands it to the provider, which reads it at its
 * next step), so once the host has it there is nothing left to take back. The window therefore holds a message typed to
 * a BUSY agent for `UNDO_SEND_MS` before it sends it, with Undo (the words go back into the composer) and Send now. An
 * idle agent's message starts a turn the person is waiting for, and goes at once.
 *
 * ESC UNSENDS (Tynn #1029; the owner: "the esc key should unsend while it's in the buffer time"). A bare Esc in the chat
 * takes back that chat's newest held message (`unsendOnEscape`). The window is the ONLY hold: nothing reaches the host
 * until it ends, so unsending cancels delivery at its source and no other window or client ever saw the message. A
 * message with files is held too, with the composer's whole draft (`HeldSend.draft`) and its picks (`attachments`), so it
 * comes back files and all; its stored files are released only once it really goes.
 *
 * AND KEPT UNTIL THE CHAT HAS IT (Tynn #1718). An answer that it was sent does not end it: the host's row is in the next picture of the
 * agent, which may take a while. It stays here, drawn in the thread (core/sent-rows.ts), until that row is seen (`arrived`). One that was
 * refused stays with the reason, to be sent again or taken back; one that waits (`waiting`) says what for. A send that tells no outcome
 * is over when it ends; one that fails with an error was refused.
 *
 * PURE: timers and the clock are injected.
 */
export const UNDO_SEND_MS = 5_000;

export interface HeldSend {
    readonly id: string;
    /** The chat it was typed in: the agent it goes to. */
    readonly chat: string;
    readonly text: string;
    /** When it goes on its own (epoch ms). */
    readonly until: number;
    /** It has gone to the host and the answer is not back: drawn, with nothing left to undo. */
    readonly sending: boolean;
    /** What the host said: it has it, it waits for something there, or it was not sent. Absent = nothing yet. */
    readonly stage?: 'sent' | 'waiting' | 'refused' | undefined;
    /** Why it waits, or was not sent. */
    readonly reason?: string | undefined;
    /** Not sent because its agent is held, and starts by itself (core/start-refused.ts). */
    readonly startHeld?: true | undefined;
    /** Refused, and it may have arrived all the same: its answer was lost. */
    readonly unknown?: true | undefined;
    /** What the chat showed as it went (core/sent-rows.ts). */
    readonly seen?: SendSeen | undefined;
    /** When it was pressed (epoch ms). */
    readonly pressedAt?: number | undefined;
    /** The composer's draft as it was sent (text, pills, attachments): what an unsend puts back. Absent: the text alone. */
    readonly draft?: ChatDraft | null | undefined;
    /** The files picked with it (react-fancy `PromptAttachment`s): what goes when the window ends. */
    readonly attachments?: readonly HeldFile[] | undefined;
}

/** The chat as a message goes: its last message, the newest time of the host's own rows, and the rows that have the same words already. */
export interface SendSeen {
    readonly last: string | null;
    readonly at: number | null;
    readonly same: readonly string[];
}

type Deliver = (h: HeldSend) => void | Promise<unknown>;

/** One file held with a message: react-fancy's `PromptAttachment`, by shape. */
export interface HeldFile {
    readonly id: string;
    readonly name: string;
    readonly bytes?: number;
    readonly type?: string;
    readonly file?: File;
    readonly ref?: string;
}

/** Whether this send is held for the grace window: a busy agent's, files and all (Tynn #1029). */
export function holdsSend(o: { busy: boolean; files: number }): boolean {
    return o.busy;
}

export interface SendGraceOptions {
    ms?: number;
    now?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (t: unknown) => void;
    newId?: () => string;
}

/** A provider's command makes no message in the chat: from a host that does not say it ran, its copy goes after this. */
export const COMMAND_SHOWN_MS = 60_000;

export interface HoldMore {
    readonly draft?: ChatDraft | null;
    readonly attachments?: readonly HeldFile[];
    readonly seen?: SendSeen;
    /** Sends this one, in place of the function given to all. */
    readonly deliver?: Deliver;
}

export class SendGrace {
    readonly #send: Deliver;
    readonly #delivers = new Map<string, Deliver>();
    readonly #newId: () => string;
    readonly #ms: number;
    readonly #now: () => number;
    readonly #setTimer: (fn: () => void, ms: number) => unknown;
    readonly #clearTimer: (t: unknown) => void;
    #items: HeldSend[] = [];
    readonly #timers = new Map<string, unknown>();
    readonly #listeners = new Set<() => void>();

    constructor(send: Deliver, options: SendGraceOptions = {}) {
        this.#send = send;
        this.#newId = options.newId ?? newSendId;
        this.#ms = options.ms ?? UNDO_SEND_MS;
        this.#now = options.now ?? Date.now;
        this.#setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
        this.#clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    }

    hold(chat: string, text: string, more: HoldMore = {}): HeldSend {
        const h = this.#add(chat, text, more, this.#ms);
        this.#timers.set(h.id, this.#setTimer(() => this.#go(h.id), this.#ms));
        this.#changed();
        return h;
    }

    /** Send it at once: what an idle agent is sent, drawn from the press on as a held one is. */
    send(chat: string, text: string, more: HoldMore = {}): HeldSend {
        const h = this.#add(chat, text, more, 0);
        this.#go(h.id);
        return h;
    }

    #add(chat: string, text: string, more: HoldMore, ms: number): HeldSend {
        const h: HeldSend = {
            id: this.#newId(), chat, text, until: this.#now() + ms, sending: false, pressedAt: this.#now(),
            ...(more.seen ? { seen: more.seen } : {}),
            ...(more.draft ? { draft: more.draft } : {}),
            ...(more.attachments && more.attachments.length > 0 ? { attachments: more.attachments } : {}),
        };
        if (more.deliver) this.#delivers.set(h.id, more.deliver);
        this.#items = [...this.#items, h];
        return h;
    }

    /**
     * Take it back before it went, or once it was refused: answers what was held, or `null` when the host has it. `put` has it first, and
     * `false` from it (there is nowhere to put it) leaves it here: it is never in neither place.
     */
    undo(id: string, put?: (h: HeldSend) => boolean): HeldSend | null {
        const h = this.#items.find((x) => x.id === id && !x.sending && (x.stage === undefined || x.stage === 'refused'));
        if (!h || put?.(h) === false) return null;
        this.#drop([id]);
        return h;
    }

    /** Esc (Tynn #1029): take back the NEWEST message of this chat still waiting, or `null` when none is. */
    unsendLatest(chat: string): HeldSend | null {
        const h = this.#items.filter((x) => x.chat === chat && !x.sending && x.stage === undefined).at(-1);
        return h ? this.undo(h.id) : null;
    }

    /** Send it now, without waiting out the window; one that was refused, once more. `false` when it is not held. */
    sendNow(id: string, deliver?: Deliver): boolean {
        if (!this.#items.some((x) => x.id === id && !x.sending && (x.stage === undefined || x.stage === 'refused'))) return false;
        if (deliver) this.#delivers.set(id, deliver);
        this.#go(id);
        return true;
    }

    /** Send everything still held, in order (the chat is going away: nothing typed is lost). */
    flush(): void {
        for (const h of this.#items.filter((x) => !x.sending && x.stage === undefined)) this.#go(h.id);
    }

    /** What the chat showed as it went (`send` functions call this first: it may have changed since the press). */
    note(id: string, seen: SendSeen): void {
        this.#items = this.#items.map((x) => (x.id === id ? { ...x, seen } : x));
    }

    /** The host's rows of these are in the chat: the copies go. */
    arrived(ids: Iterable<string>): void {
        this.#drop(ids);
    }

    /** What the host says of one later: it waits there, for this reason; `null` = no longer, it has it. */
    waits(id: string, reason: string | null): void {
        this.#set(id, reason === null ? { stage: 'sent', reason: undefined } : { stage: 'waiting', reason });
    }

    held(chat?: string): readonly HeldSend[] {
        return chat === undefined ? this.#items : this.#items.filter((x) => x.chat === chat);
    }

    subscribe(fn: () => void): () => void {
        this.#listeners.add(fn);
        return () => { this.#listeners.delete(fn); };
    }

    #go(id: string): void {
        const h = this.#items.find((x) => x.id === id && !x.sending);
        if (!h) return;
        this.#stopTimer(id);
        const { stage: _stage, reason: _reason, startHeld: _held, unknown: _unknown, ...plain } = h;
        const going: HeldSend = { ...plain, sending: true };
        this.#items = this.#items.map((x) => (x.id === id ? going : x));
        this.#changed();
        const done = (outcome?: unknown): void => {
            const o = (outcome ?? {}) as Partial<{ kind: ChatSendOutcome['kind']; reason: string; held: true; unknown: true }>;
            if (o.kind === 'failed') { this.#set(id, { sending: false, stage: 'refused', reason: o.reason ?? '', ...(o.held ? { startHeld: true } : {}), ...(o.unknown ? { unknown: true } : {}) }); return; }
            if (o.kind === 'waiting') { this.#set(id, { sending: false, stage: 'waiting', reason: o.reason ?? '' }); return; }
            // `kept`: the thread has it as not delivered. No outcome: nothing more will be heard of it.
            if (o.kind !== 'sent') { this.#drop([id]); return; }
            this.#set(id, { sending: false, stage: 'sent' });
            if (h.text.trim().startsWith('/')) this.#timers.set(id, this.#setTimer(() => this.#drop([id]), COMMAND_SHOWN_MS));
        };
        let result: void | Promise<unknown>;
        try {
            result = (this.#delivers.get(id) ?? this.#send)(going);
        } catch (error) {
            done({ kind: 'failed', reason: errorWords(error) });
            return;
        }
        if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).then(done, (error: unknown) => done({ kind: 'failed', reason: errorWords(error) }));
        else done();
    }

    #set(id: string, change: Partial<HeldSend>): void {
        if (!this.#items.some((x) => x.id === id)) return;
        this.#items = this.#items.map((x) => (x.id === id ? { ...x, ...change } : x));
        this.#changed();
    }

    #drop(ids: Iterable<string>): void {
        const gone = new Set(ids), left = this.#items.filter((x) => !gone.has(x.id));
        if (left.length === this.#items.length) return;
        for (const id of gone) { this.#stopTimer(id); this.#delivers.delete(id); }
        this.#items = left;
        this.#changed();
    }

    #stopTimer(id: string): void {
        const t = this.#timers.get(id);
        if (t !== undefined) this.#clearTimer(t);
        this.#timers.delete(id);
    }

    #changed(): void {
        for (const fn of this.#listeners) fn();
    }
}

/** A key press, as React or the DOM hands it over. */
export interface UnsendKey {
    readonly key: string;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
    readonly defaultPrevented: boolean;
    readonly isComposing?: boolean | undefined;
    /** React keeps the IME state on the native event. */
    readonly nativeEvent?: { readonly isComposing?: boolean } | undefined;
    preventDefault(): void;
    stopPropagation(): void;
}

/**
 * ESC UNSENDS (Tynn #1029). A bare Esc in a chat holding a message still in its window takes the newest one back, hands
 * it to `putBack`, and consumes the key. Anything else (a modifier, an IME composition, an Esc something inside already
 * handled, such as the composer closing its command menu, a chat with nothing waiting, a message already Sending) is
 * left alone, so Esc keeps its normal meaning: in the Agent view, blur the field, then the Inspector, then the Dashboard.
 */
export function unsendOnEscape(e: UnsendKey, grace: Pick<SendGrace, 'unsendLatest'>, chat: string | null, putBack: (h: HeldSend) => void): boolean {
    if (e.key !== 'Escape' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.isComposing === true || e.nativeEvent?.isComposing === true || chat === null) return false;
    const h = grace.unsendLatest(chat);
    if (!h) return false;
    e.preventDefault();
    e.stopPropagation();
    putBack(h);
    return true;
}

/**
 * The composer's draft with the undone message back in it, ahead of anything typed since: its words, and (a whole draft,
 * Tynn #1029) its pills and attachments before the ones added since.
 */
export function draftWithUndone(current: ChatDraft | null, undone: string | ChatDraft): ChatDraft {
    const base = current ?? { v: 1 as const, text: '', pills: [], attachments: [] };
    const back: Pick<ChatDraft, 'text' | 'pills' | 'attachments'> = typeof undone === 'string' ? { text: undone, pills: [], attachments: [] } : undone;
    return {
        ...base,
        text: base.text.trim() === '' ? back.text : back.text.trim() === '' ? base.text : `${back.text}\n${base.text}`,
        pills: [...back.pills, ...base.pills.filter((p) => !back.pills.some((q) => q.id === p.id))],
        attachments: [...back.attachments, ...base.attachments.filter((a) => !back.attachments.some((b) => b.id === a.id))],
    };
}

/**
 * Put an undone (or refused) message back in its chat's composer (its words, or its whole draft), ahead of what was typed since, and in its kept draft. The
 * caret moves only when `focus` — the person's own Undo click; a send refused after the window never takes it (genie#1235).
 */
export function putBackUndone(
    handles: ReadonlyMap<string, DraftHandle>,
    chat: string,
    undone: string | ChatDraft,
    focus: boolean,
    keep: { initial: (chat: string) => ChatDraft | null; change: (chat: string, draft: ChatDraft) => void } | null,
): ChatDraft {
    const handle = handles.get(chat);
    const next = draftWithUndone(handle?.getDraft() ?? keep?.initial(chat) ?? null, undone);
    handle?.setDraft(next, { focus });
    keep?.change(chat, next);
    return next;
}

/**
 * The window goes (a reload, a quit): what was refused and not sent again is back in its chat's kept draft, for the next one. What was sent
 * is not: the host has it, or may.
 */
export function keepRefused(grace: Pick<SendGrace, 'held'>, keep: { initial: (chat: string) => ChatDraft | null | undefined; change: (chat: string, draft: ChatDraft) => void }): void {
    for (const h of [...grace.held()].reverse()) if (h.stage === 'refused') putBackUndone(new Map(), h.chat, h.draft ?? h.text, false, { initial: (c) => keep.initial(c) ?? null, change: (c, d) => { keep.change(c, d); } });
}
