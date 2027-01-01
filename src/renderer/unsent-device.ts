import { readUnsent, type UnsentMessage, type UnsentPort } from '../core/unsent.js';
import { newSendId } from '../core/send-id.js';

/**
 * WHERE UNSENT MESSAGES ARE KEPT (Tynn #1718, core/unsent.ts): on this device, never on the host. Genie's own windows hand them to their main
 * process (main/unsent-store.ts); a browser (the phone) has its own storage, which holds a file too as long as it fits.
 */
export const UNSENT_PREFIX = 'genie.unsent.';
export const UNSENT_FILE_PREFIX = 'genie.unsent-file.';
/** A tab holds this lock as long as it lives, so that another one leaves what it is sending alone. */
const TAB_LOCK = 'genie-unsent-';

const toText = (bytes: Uint8Array): string => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const toBytes = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** What says which tabs are open. A page over plain http has none: then everything kept is taken. */
export interface TabLocks { request(name: string, held: () => Promise<void>): Promise<unknown>; query(): Promise<{ held?: ReadonlyArray<{ name?: string }> }> }

export function browserUnsent(storage: Storage, locks?: TabLocks | undefined): UnsentPort {
    const tab = newSendId();
    void locks?.request(`${TAB_LOCK}${tab}`, () => new Promise(() => {})).catch(() => {});
    const keyOf = (id: string): string => `${UNSENT_PREFIX}${id}`;
    const read = (key: string): { machine: string; tab: string; message: UnsentMessage } | null => {
        try {
            const raw = JSON.parse(storage.getItem(key) ?? 'null') as { machine?: unknown; tab?: unknown; message?: unknown } | null, message = readUnsent(raw?.message);
            return raw && message && typeof raw.machine === 'string' ? { machine: raw.machine, tab: String(raw.tab ?? ''), message } : null;
        } catch { return null; }
    };
    const write = (machine: string, message: UnsentMessage): void => {
        try { storage.setItem(keyOf(message.id), JSON.stringify({ machine, tab, message })); }
        catch (error) { console.warn('[genie] a message that is being sent could not be kept:', error); }
    };
    return {
        take: async (machine) => {
            let open: ReadonlySet<string> = new Set();
            try { if (locks) open = new Set((await locks.query()).held?.map((l) => l.name ?? '')); } catch { /* not told: everything */ }
            const mine: UnsentMessage[] = [];
            for (const key of Array.from({ length: storage.length }, (_, i) => storage.key(i))) {
                const one = key?.startsWith(UNSENT_PREFIX) ? read(key) : null;
                if (!one || one.machine !== machine || (one.tab !== tab && open.has(`${TAB_LOCK}${one.tab}`))) continue;
                write(machine, one.message);
                mine.push(one.message);
            }
            return mine.sort((a, b) => a.pressedAt - b.pressedAt);
        },
        save: write,
        drop: (_machine, id) => {
            for (const f of read(keyOf(id))?.message.files ?? []) if (f.kept) storage.removeItem(`${UNSENT_FILE_PREFIX}${f.kept}`);
            storage.removeItem(keyOf(id));
        },
        putFile: async (bytes) => {
            const name = newSendId();
            try { storage.setItem(`${UNSENT_FILE_PREFIX}${name}`, toText(bytes)); return name; } catch { return null; } // No room: its words are kept all the same.
        },
        readFile: async (name) => { const text = storage.getItem(`${UNSENT_FILE_PREFIX}${name}`); return text === null ? null : toBytes(text); },
    };
}

/** This device's port: Genie's own window's, else the browser's storage; `null` where there is neither. */
export function deviceUnsent(): UnsentPort | null {
    if (typeof window === 'undefined') return null;
    if (window.genie) return window.genie.unsentMessages ?? null;
    try { return browserUnsent(window.localStorage, (navigator as { locks?: TabLocks }).locks); }
    catch { return null; } // Storage refused by the browser.
}
