import type { AccountPayment } from './account-payment.js';
import type { Headroom } from './headroom.js';
import { nearlyUsed, windowsOf } from './switch-back.js';

/**
 * WHETHER AN AGENT IS TOLD TO SAVE ITS LIMIT (Tynn #1441; the owner: "based on total available accounts"). With 10% or less left the
 * agent works in tiny steps from then on, for nothing when Genie moves it to another account at the limit. So by default the note goes
 * only when no other account takes over: automatic switching is on for the provider, and another account of it, signed in and paid by
 * subscription, has more than 10% left in EVERY window it reports, the rule by which Genie goes back to one (core/switch-back.ts). A
 * reading Genie does not have is no room. Decided when the prompt goes, never when the note was due, so what changed in between counts.
 */
export const SAVE_NOTE_SETTING = 'tell_agents_to_save';
export type SaveNoteChoice = 'no-room' | 'always' | 'never';
export const SAVE_NOTE_CHOICES: ReadonlyArray<{ readonly value: SaveNoteChoice; readonly label: string }> = [
    { value: 'no-room', label: 'Only when no other account has room' },
    { value: 'always', label: 'Always' },
    { value: 'never', label: 'Never' },
];
export const saveNoteChoice = (value: unknown): SaveNoteChoice => (value === 'always' || value === 'never' ? value : 'no-room');

export interface SaveNoteAccount {
    readonly id: string;
    readonly provider: string;
    readonly signedIn?: boolean | null;
    /** Absent is not known: as if paid per use, and Genie never goes to one of those by itself. */
    readonly payment?: AccountPayment;
}

/** `null`: no note. `nobody`: automatic switching is on, and no account can take over; `firstResetAtMs` is when the first one can again. */
export type SaveNote = null | { readonly nobody: false } | { readonly nobody: true; readonly firstResetAtMs: number | null };

export interface SaveNoteInput {
    readonly choice: SaveNoteChoice;
    /** Genie switches this provider's accounts by itself. Asked first, or not at all: nothing takes over. */
    readonly switches: boolean;
    readonly provider: string;
    /** The account the agent is on, and its own reading. */
    readonly accountId: string;
    readonly room: Headroom | null;
    readonly known: readonly SaveNoteAccount[];
    readonly reading: (accountId: string) => Headroom | null;
    readonly refusedUntil: (accountId: string) => number | null;
    readonly now: number;
}

/** When the last of its nearly used limits resets; `null`: none is known. */
function canGoOnAt(room: Headroom | null, refusedUntil: number | null, now: number): number | null {
    const resets = [...windowsOf(room).filter(nearlyUsed).map((w) => w.resetsAtMs), ...(refusedUntil === null ? [] : [refusedUntil])].filter((at) => at > now);
    return resets.length > 0 ? Math.max(...resets) : null;
}

export function saveNote({ choice, switches, provider, accountId, room, known, reading, refusedUntil, now }: SaveNoteInput): SaveNote {
    if (choice === 'never') return null;
    if (!switches) return { nobody: false };
    const others = known.filter((a) => a.provider === provider && a.id !== accountId && a.signedIn !== false && a.payment === 'subscription')
        .map((a) => ({ room: reading(a.id), refused: refusedUntil(a.id) }));
    if (others.some((o) => (o.refused === null || o.refused <= now) && windowsOf(o.room).length > 0 && !windowsOf(o.room).some(nearlyUsed))) return choice === 'always' ? { nobody: false } : null;
    const first = [canGoOnAt(room, null, now), ...others.map((o) => canGoOnAt(o.room, o.refused, now))].filter((at): at is number => at !== null);
    return { nobody: true, firstResetAtMs: first.length > 0 ? Math.min(...first) : null };
}
