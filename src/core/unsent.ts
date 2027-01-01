import { readChatDraft, type ChatDraft } from './chat-drafts.js';
import type { HeldFile, HeldSend, SendSeen } from './send-grace.js';
import type { Attachment } from './prompt-content.js';

/**
 * WHAT WAS SENT IS NEVER LOST (Tynn #1718; the owner: typed text is never lost). From the press on, a message is on this device's disk, and
 * it goes from there only when the host has it or the person takes it away. The page loaded again in the middle, its process gone, Genie
 * closed: the message stands in its chat again, and says what is known of it. It is never in the message box as if new, and never sent by
 * itself: an hour later that may not be what the person wants.
 *
 * Kept BY MACHINE and agent: Genie's own agent has the same id on every machine, and a message to one never goes to another's.
 *
 * PURE: the disk is a port (main/unsent-store.ts in Genie's windows, renderer/unsent-device.ts in a browser).
 */
/** Not gone yet; gone, and no answer; not sent, and why; its agent did not run. */
export type UnsentState = 'here' | 'going' | 'refused' | 'kept';
export interface UnsentFile {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly size: number;
    /** Its bytes in this device's own store. Absent = not read, or too large to keep. */
    readonly kept?: string | undefined;
    /** Its bytes in the store of the message box's drafts (main/chat-draft-store.ts). */
    readonly ref?: string | undefined;
}
export interface UnsentMessage {
    readonly id: string;
    readonly chat: string;
    readonly text: string;
    readonly pressedAt: number;
    readonly state: UnsentState;
    readonly reason?: string | undefined;
    readonly startHeld?: true | undefined;
    readonly unknown?: true | undefined;
    readonly seen?: SendSeen | undefined;
    readonly draft?: ChatDraft | undefined;
    readonly files?: readonly UnsentFile[] | undefined;
}

export interface UnsentPort {
    /** What this machine's chats have unsent, less what another open window has. */
    take(machine: string): Promise<unknown>;
    save(machine: string, message: UnsentMessage): void;
    drop(machine: string, id: string): void;
    /** `null` = not kept: too large, or no room. */
    putFile(bytes: Uint8Array): Promise<string | null>;
    readFile(kept: string): Promise<Uint8Array | null>;
}

const str = (v: unknown): v is string => typeof v === 'string';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const STATES: readonly unknown[] = ['here', 'going', 'refused', 'kept'];

/** One as it came over a channel or from a file, field by field; `null` = none. What is not a message's is left out, and its words stay. */
export function readUnsent(raw: unknown): UnsentMessage | null {
    if (!isObject(raw) || !str(raw.id) || raw.id === '' || !str(raw.chat) || !str(raw.text)) return null;
    const draft = readChatDraft(raw.draft), seen = isObject(raw.seen) && Array.isArray(raw.seen.same) ? raw.seen : null;
    const files = Array.isArray(raw.files) ? raw.files.filter(isObject).flatMap((f): UnsentFile[] => (str(f.id) && str(f.name) ? [{
        id: f.id, name: f.name, type: str(f.type) ? f.type : '', size: typeof f.size === 'number' ? f.size : 0,
        ...(str(f.kept) ? { kept: f.kept } : {}), ...(str(f.ref) ? { ref: f.ref } : {}),
    }] : [])) : [];
    return {
        id: raw.id, chat: raw.chat, text: raw.text, pressedAt: typeof raw.pressedAt === 'number' ? raw.pressedAt : 0,
        // One it cannot tell of may have gone.
        state: STATES.includes(raw.state) ? raw.state as UnsentState : 'going',
        ...(str(raw.reason) ? { reason: raw.reason } : {}),
        ...(raw.startHeld === true ? { startHeld: true as const } : {}),
        ...(raw.unknown === true ? { unknown: true as const } : {}),
        ...(seen ? { seen: { last: str(seen.last) ? seen.last : null, at: typeof seen.at === 'number' ? seen.at : null, same: (seen.same as unknown[]).filter(str) } } : {}),
        ...(draft ? { draft } : {}),
        ...(files.length > 0 ? { files } : {}),
    };
}

export const NOT_GONE = 'Genie was closed or loaded again before it went.';
export const NO_ANSWER = 'Genie was closed or loaded again before the answer came.';

const report = (what: string) => (error: unknown): void => { console.warn(`[genie] an unsent message: ${what} failed: ${error instanceof Error ? error.message : String(error)}`); };

/** One machine's unsent messages, as a window writes them down and takes them up again. */
export class UnsentKeeper {
    readonly #port: UnsentPort;
    readonly #machine: string;
    readonly #now = new Map<string, UnsentMessage>();
    /** Where the bytes of a file are, by message and file; `null` while they are being written. */
    readonly #files = new Map<string, string | null>();

    constructor(port: UnsentPort, machine: string) { this.#port = port; this.#machine = machine; }

    /** As it is now: written before the press that made it has ended. Its files follow when they have been read. */
    saved(h: HeldSend): void {
        const files = (h.attachments ?? []).map((a): UnsentFile => {
            const kept = this.#files.get(`${h.id} ${a.id}`);
            return { id: a.id, name: a.name, type: a.file?.type ?? a.type ?? '', size: a.file?.size ?? a.bytes ?? 0, ...(kept ? { kept } : {}), ...(a.ref ? { ref: a.ref } : {}) };
        });
        this.#write({
            id: h.id, chat: h.chat, text: h.text, pressedAt: h.pressedAt ?? 0,
            state: h.stage === 'refused' ? 'refused' : h.sending && h.left === true ? 'going' : 'here',
            ...(h.reason !== undefined ? { reason: h.reason } : {}), ...(h.startHeld ? { startHeld: true as const } : {}), ...(h.unknown ? { unknown: true as const } : {}),
            ...(h.seen ? { seen: h.seen } : {}), ...(h.draft ? { draft: h.draft } : {}), ...(files.length > 0 ? { files } : {}),
        });
        for (const a of h.attachments ?? []) if (a.file) this.#keepFile(h.id, a.id, a.file);
    }

    /** Its agent did not run: it stands in the thread as not delivered (App.tsx `drafts`), and is as little lost. */
    keptBack(id: string): void {
        const m = this.#now.get(id);
        if (m) this.#write({ ...m, state: 'kept' });
    }

    gone(id: string): void {
        if (!this.#now.delete(id)) return;
        for (const key of [...this.#files.keys()]) if (key.startsWith(`${id} `)) this.#files.delete(key);
        this.#port.drop(this.#machine, id);
    }

    /** What was there before this page: what it was sending, as not sent or as not known, and what waits for its agent to run. */
    async load(): Promise<{ sends: HeldSend[]; kept: Array<{ id: string; chat: string; text: string; at: number; attachments: Attachment[] }> }> {
        const sends: HeldSend[] = [], kept: Array<{ id: string; chat: string; text: string; at: number; attachments: Attachment[] }> = [];
        let raw: unknown;
        try { raw = await this.#port.take(this.#machine); }
        catch (error) { report('read')(error); return { sends, kept }; }
        for (const one of Array.isArray(raw) ? raw : []) {
            const m = readUnsent(one);
            if (!m || this.#now.has(m.id)) continue;
            this.#now.set(m.id, m);
            const files = await Promise.all((m.files ?? []).map(async (f) => {
                if (f.kept) this.#files.set(`${m.id} ${f.id}`, f.kept);
                return { f, bytes: f.kept ? await this.#port.readFile(f.kept).catch((error: unknown) => { report('read a file')(error); return null; }) : null };
            }));
            if (m.state === 'kept' && files.every(({ bytes }) => bytes !== null)) {
                kept.push({ id: m.id, chat: m.chat, text: m.text, at: m.pressedAt, attachments: files.map(({ f, bytes }) => ({ name: f.name, type: f.type, bytes: bytes! })) });
                continue;
            }
            const attachments = files.map(({ f, bytes }): HeldFile => ({ id: f.id, name: f.name, type: f.type, bytes: f.size, ...(f.ref ? { ref: f.ref } : {}), ...(bytes ? { file: new File([bytes as Uint8Array<ArrayBuffer>], f.name, { type: f.type }) } : {}) }));
            sends.push({
                id: m.id, chat: m.chat, text: m.text, until: m.pressedAt, pressedAt: m.pressedAt, sending: false, stage: 'refused',
                reason: m.state === 'refused' ? m.reason ?? '' : m.state === 'going' ? NO_ANSWER : m.state === 'here' ? NOT_GONE : 'A file of it could not be kept. Attach it again.',
                ...(m.state === 'going' || (m.state === 'refused' && m.unknown) ? { unknown: true as const } : {}),
                ...(m.state === 'refused' && m.startHeld ? { startHeld: true as const } : {}),
                ...(m.seen ? { seen: m.seen } : {}), ...(m.draft ? { draft: m.draft } : {}), ...(attachments.length > 0 ? { attachments } : {}),
            });
        }
        return { sends, kept };
    }

    #write(m: UnsentMessage): void {
        this.#now.set(m.id, m);
        this.#port.save(this.#machine, m);
    }

    #keepFile(id: string, fileId: string, file: File): void {
        const key = `${id} ${fileId}`;
        if (this.#files.has(key)) return;
        this.#files.set(key, null);
        void file.arrayBuffer().then((bytes) => this.#port.putFile(new Uint8Array(bytes))).then((kept) => {
            const m = this.#now.get(id);
            if (!kept || !m) return;
            this.#files.set(key, kept);
            this.#write({ ...m, files: (m.files ?? []).map((f) => (f.id === fileId ? { ...f, kept } : f)) });
        }).catch(report('keep a file'));
    }
}
