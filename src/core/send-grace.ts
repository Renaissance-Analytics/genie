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
 * refused stays with the reason, to be sent again or taken back. A send that tells no outcome is over when it ends; one that fails with an
 * error was refused. All that time it is on this device's disk too (`keep`, core/unsent.ts).
 *
 * IN THE ORDER PRESSED (Tynn #1718). A message with files takes as long as its files take, so what was pressed after it waits until the host
 * has answered it: `behind`, which can still be taken back. Words alone need no such wait: they leave at once, one after the other. One
 * pressed while an earlier one can still be taken back waits out the same seconds.
 *
 * TAKEN BACK INTO A MESSAGE BOX THAT IS KEPT NOWHERE (a window on another computer, a phone): out of the thread, and on the disk until the
 * edited one is sent or the person empties the box (`boxDone`). A page loaded again before that has it in the thread, as it was.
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
    /** It goes once the one with files before it has been answered: nothing of it has left. */
    readonly behind?: true | undefined;
    /** It has been handed over: from here on it may have arrived. Until then its files are read. */
    readonly left?: true | undefined;
    /** What the host said: it has it, or it was not sent. Absent = nothing yet. */
    readonly stage?: 'sent' | 'refused' | undefined;
    /** Why it was not sent. */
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
    /** The machine its agent is on ('' = this one): it goes to no other. */
    readonly machine?: string | undefined;
    /** The files picked with it (react-fancy `PromptAttachment`s): what goes when the window ends. */
    readonly attachments?: readonly HeldFile[] | undefined;
}

/** The chat as a message goes: its last message, the newest time of the host's own rows, and the rows that have the same words already. */
export interface SendSeen {
    readonly last: string | null;
    readonly at: number | null;
    readonly same: readonly string[];
}

/** Sends it. `leaves` is called as it is handed over: what ends before that has not been sent. */
type Deliver = (h: HeldSend, leaves: () => void) => void | Promise<unknown>;

/** What `undo` does with one: `false` = there is nowhere to put it, it stays; `'box'` = it is in a box whose text is kept nowhere. */
type PutBack = (h: HeldSend) => unknown;

/** Where messages are written down until their host has them (core/unsent.ts). */
export interface SendKeep {
    saved(h: HeldSend): void;
    keptBack(id: string): void;
    gone(id: string): void;
}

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
    /** The machine all of these go to. */
    machine?: string;
    keep?: SendKeep;
}

/** Why one stands in the thread again whose message box was closed. */
const BOX_CLOSED = 'The message box was closed before it was sent.';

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
    /** In a message box that is kept nowhere: not drawn, and still written down. */
    #box: HeldSend[] = [];
    readonly #timers = new Map<string, unknown>();
    readonly #listeners = new Set<() => void>();
    readonly #machine: string | undefined;
    readonly #keep: SendKeep | undefined;
    /** As each was last written down. */
    readonly #written = new Map<string, HeldSend>();
    /** What goes, in that order, until it is answered; and which of them are on their way. */
    #line: string[] = [];
    readonly #out = new Set<string>();

    constructor(send: Deliver, options: SendGraceOptions = {}) {
        this.#send = send;
        this.#machine = options.machine;
        this.#keep = options.keep;
        this.#newId = options.newId ?? newSendId;
        this.#ms = options.ms ?? UNDO_SEND_MS;
        this.#now = options.now ?? Date.now;
        this.#setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
        this.#clearTimer = options.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    }

    hold(chat: string, text: string, more: HoldMore = {}): HeldSend {
        return this.#wait(this.#add(chat, text, more, this.#ms), this.#ms);
    }

    /** Send it at once: what an idle agent is sent, drawn from the press on as a held one is. After one that still waits, with that one. */
    send(chat: string, text: string, more: HoldMore = {}): HeldSend {
        const before = this.#items.findLast((x) => x.chat === chat && waits(x));
        const ms = before ? Math.max(0, before.until - this.#now()) : 0;
        const h = this.#add(chat, text, more, ms);
        if (before) return this.#wait(h, ms);
        this.#go(h.id);
        return h;
    }

    #wait(h: HeldSend, ms: number): HeldSend {
        this.#timers.set(h.id, this.#setTimer(() => {
            // Those before it whose time is up too, whichever timer comes first.
            for (const x of this.#items.filter((o) => o.chat === h.chat && waits(o) && o.until <= h.until)) this.#go(x.id);
        }, ms));
        this.#changed();
        return h;
    }

    /** What was unsent when the page went (core/unsent.ts), before what is here. */
    restore(sends: readonly HeldSend[]): void {
        const back = sends.filter((x) => !this.#items.some((o) => o.id === x.id));
        if (back.length === 0) return;
        this.#items = [...back.map((x) => (this.#machine === undefined ? x : { ...x, machine: this.#machine })), ...this.#items];
        this.#changed();
    }

    /** The host has it, by another way than from here (a kept one sent by the chat's Restart): drawn until its row is there. */
    hostHas(id: string, chat: string, text: string, more: Pick<HoldMore, 'seen' | 'attachments'> = {}): void {
        if (this.#items.some((x) => x.id === id)) return;
        this.#items = [...this.#items, { ...this.#made(id, chat, text, more, 0), stage: 'sent' }];
        this.#changed();
    }

    #add(chat: string, text: string, more: HoldMore, ms: number): HeldSend {
        const h = this.#made(this.#newId(), chat, text, more, ms);
        if (more.deliver) this.#delivers.set(h.id, more.deliver);
        this.#items = [...this.#items, h];
        return h;
    }

    #made(id: string, chat: string, text: string, more: HoldMore, ms: number): HeldSend {
        return {
            id, chat, text, until: this.#now() + ms, sending: false, pressedAt: this.#now(),
            ...(this.#machine === undefined ? {} : { machine: this.#machine }),
            ...(more.seen ? { seen: more.seen } : {}),
            ...(more.draft ? { draft: more.draft } : {}),
            ...(more.attachments && more.attachments.length > 0 ? { attachments: more.attachments } : {}),
        };
    }

    /**
     * Take it back before it went, or once it was refused: answers what was held, or `null` when the host has it. `put` has it first: it is
     * never in neither place.
     */
    undo(id: string, put?: PutBack): HeldSend | null {
        const h = this.#items.find((x) => x.id === id && !x.sending && (x.stage === undefined || x.stage === 'refused'));
        if (!h) return null;
        const to = put?.(h);
        if (to === false) return null;
        if (to === 'box') this.#box.push(h);
        this.#drop([id]);
        return h;
    }

    /** Esc (Tynn #1029): take back the NEWEST message of this chat still waiting, or `null` when none is. */
    unsendLatest(chat: string, put?: PutBack): HeldSend | null {
        const h = this.#items.findLast((x) => x.chat === chat && !x.sending && x.stage === undefined);
        return h ? this.undo(h.id, put) : null;
    }

    /** The edited one was sent, or the person emptied the box. */
    boxDone(chat: string): void {
        if (!this.inBox(chat)) return;
        this.#box = this.#box.filter((x) => x.chat !== chat);
        this.#changed();
    }

    inBox(chat: string): boolean { return this.#box.some((x) => x.chat === chat); }

    /** The boxes are closed, and their text with them: what came back into them is in the thread again. */
    unbox(): void {
        if (this.#box.length === 0) return;
        this.#items = [...this.#box.map((x): HeldSend => ({ ...x, stage: 'refused', reason: x.reason ?? BOX_CLOSED })), ...this.#items];
        this.#box = [];
        this.#changed();
    }

    /** Every chat with something of it unsent. */
    chats(): readonly string[] { return [...new Set([...this.#items, ...this.#box].map((x) => x.chat))]; }

    /** Its agent was deleted: what was unsent to it goes with it. */
    forget(chat: string): void {
        this.boxDone(chat);
        this.#drop(this.#items.filter((x) => x.chat === chat).map((x) => x.id));
    }

    /** A refused one that could not be sent again either, and why now (Tynn #1728). */
    notSent(id: string, reason: string): void {
        if (this.#items.some((x) => x.id === id && !x.sending && x.stage === 'refused')) this.#set(id, { reason });
    }

    /** Send it now, without waiting out the window; one that was refused, once more. `false` when it is not held. */
    sendNow(id: string, deliver?: Deliver): boolean {
        if (!this.#items.some((x) => x.id === id && !x.behind && !x.sending && (x.stage === undefined || x.stage === 'refused'))) return false;
        if (deliver) this.#delivers.set(id, deliver);
        const at = this.#items.findIndex((x) => x.id === id), h = this.#items[at]!;
        // What was pressed before it goes before it.
        if (waits(h)) for (const x of this.#items.slice(0, at).filter((o) => o.chat === h.chat && waits(o))) this.#go(x.id);
        this.#go(id);
        return true;
    }

    /** Send everything still held, in order (the chat is going away: nothing typed is lost). */
    flush(): void {
        for (const h of this.#items.filter(waits)) this.#go(h.id);
    }

    /** What the chat showed as it went (`send` functions call this first: it may have changed since the press). */
    note(id: string, seen: SendSeen): void {
        this.#items = this.#items.map((x) => (x.id === id ? { ...x, seen } : x));
        this.#write();
    }

    /** The host's rows of these are in the chat: the copies go. */
    arrived(ids: Iterable<string>): void {
        this.#drop(ids);
    }

    held(chat?: string): readonly HeldSend[] {
        return chat === undefined ? this.#items : this.#items.filter((x) => x.chat === chat);
    }

    subscribe(fn: () => void): () => void {
        this.#listeners.add(fn);
        return () => { this.#listeners.delete(fn); };
    }

    /** It goes now, or as soon as the one with files before it is answered. */
    #go(id: string): void {
        const h = this.#items.find((x) => x.id === id && !x.sending && !x.behind);
        if (!h) return;
        this.#stopTimer(id);
        const { stage: _stage, reason: _reason, startHeld: _held, unknown: _unknown, left: _left, ...plain } = h;
        this.#items = this.#items.map((x) => (x.id === id ? { ...plain, behind: true } : x));
        this.#line.push(id);
        this.#pass(h.chat);
        this.#changed();
    }

    /** Lets go what may go of this chat. */
    #pass(chat: string): void {
        for (const id of [...this.#line]) {
            const h = this.#items.find((x) => x.id === id);
            if (h?.chat !== chat || !this.#line.includes(id)) continue;
            if (!this.#out.has(id)) this.#leave(h);
            if ((h.attachments?.length ?? 0) > 0 && this.#line.includes(id)) return;
        }
    }

    #leave(h: HeldSend): void {
        const id = h.id, { behind: _behind, ...plain } = h, going: HeldSend = { ...plain, sending: true };
        this.#out.add(id);
        this.#items = this.#items.map((x) => (x.id === id ? going : x));
        this.#changed();
        const answered = (): void => { this.#out.delete(id); this.#line = this.#line.filter((x) => x !== id); };
        const done = (outcome?: unknown): void => {
            answered();
            this.#settle(h, (outcome ?? {}) as Outcome);
            this.#pass(h.chat);
        };
        let result: void | Promise<unknown>;
        try {
            result = (this.#delivers.get(id) ?? this.#send)(going, () => this.#set(id, { left: true }));
        } catch (error) {
            done({ kind: 'failed', reason: errorWords(error) });
            return;
        }
        if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).then(done, (error: unknown) => done({ kind: 'failed', reason: errorWords(error) }));
        else done();
    }

    #settle({ id, text }: HeldSend, o: Outcome): void {
        if (o.kind === 'failed') { this.#set(id, { sending: false, stage: 'refused', reason: o.reason ?? '', ...(o.held ? { startHeld: true } : {}), ...(o.unknown ? { unknown: true } : {}) }); return; }
        // The thread has it as not delivered, and so has the disk.
        if (o.kind === 'kept') { this.#written.delete(id); this.#keep?.keptBack(id); }
        // No outcome: nothing more will be heard of it.
        if (o.kind !== 'sent') { this.#drop([id]); return; }
        this.#set(id, { sending: false, stage: 'sent' });
        if (text.trim().startsWith('/')) this.#timers.set(id, this.#setTimer(() => this.#drop([id]), COMMAND_SHOWN_MS));
    }

    #set(id: string, change: Partial<HeldSend>): void {
        if (!this.#items.some((x) => x.id === id)) return;
        this.#items = this.#items.map((x) => (x.id === id ? { ...x, ...change } : x));
        this.#changed();
    }

    #drop(ids: Iterable<string>): void {
        const gone = new Set(ids), left = this.#items.filter((x) => !gone.has(x.id));
        if (left.length === this.#items.length) return;
        const chats = new Set(this.#items.filter((x) => gone.has(x.id)).map((x) => x.chat));
        for (const id of gone) { this.#stopTimer(id); this.#delivers.delete(id); this.#out.delete(id); }
        this.#line = this.#line.filter((id) => !gone.has(id));
        this.#items = left;
        for (const chat of chats) this.#pass(chat);
        this.#changed();
    }

    #stopTimer(id: string): void {
        const t = this.#timers.get(id);
        if (t !== undefined) this.#clearTimer(t);
        this.#timers.delete(id);
    }

    /** What changed since it was last written down. One the host has is not unsent any more. */
    #write(): void {
        if (!this.#keep) return;
        const unsent = [...this.#items.filter((x) => x.stage !== 'sent'), ...this.#box], here = new Set(unsent.map((x) => x.id));
        for (const id of [...this.#written.keys()]) if (!here.has(id)) { this.#written.delete(id); this.#keep.gone(id); }
        for (const h of unsent) if (this.#written.get(h.id) !== h) { this.#written.set(h.id, h); this.#keep.saved(h); }
    }

    #changed(): void {
        this.#write();
        for (const fn of this.#listeners) fn();
    }
}

/** What a send came to, as far as it is read here (core/chat-send.ts `ChatSendOutcome`, or nothing). */
type Outcome = Partial<{ kind: ChatSendOutcome['kind']; reason: string; held: true; unknown: true }>;
/** In the seconds it can be taken back. */
const waits = (x: HeldSend): boolean => !x.sending && x.behind === undefined && x.stage === undefined;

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
export function unsendOnEscape(e: UnsendKey, grace: Pick<SendGrace, 'unsendLatest'>, chat: string | null, putBack: PutBack): boolean {
    if (e.key !== 'Escape' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.isComposing === true || e.nativeEvent?.isComposing === true || chat === null) return false;
    if (!grace.unsendLatest(chat, putBack)) return false;
    e.preventDefault();
    e.stopPropagation();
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
