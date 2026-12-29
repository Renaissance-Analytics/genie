import { createContext, useContext } from 'react';
import type { ActivityCleared } from '../core/activity-log.js';
import { waitsOnPerson, type DeckItem } from '../core/deck.js';
import { NO_CUES, type CueNames, type SoundCue, type SoundCues } from '../core/sound-cues.js';

/** What is said beside a security alert, whether GitHub itself says it is closed, and whether it asks nothing of the person. */
export interface CueHandled { readonly line: string; readonly closed: boolean; readonly quiet?: boolean | undefined }

/** An alert's line as its Deck item has it; `null` = nothing said. */
export function cueHandledOf(item: DeckItem): CueHandled | null {
    return item.handled ? { line: item.handled, closed: item.closedOnGitHub === true, quiet: !waitsOnPerson(item) } : null;
}

/** The line a row shows of several alerts: one that needs the person, else one still open, else the first. */
export function rowHandled(lines: readonly CueHandled[]): CueHandled | undefined {
    return lines.find((l) => !l.closed && l.quiet !== true) ?? lines.find((l) => !l.closed) ?? lines[0];
}

/**
 * WHAT SOUNDED, FOR EVERY SURFACE THAT SHOWS IT (Tynn #1057): the sidebar's rows, the Dashboard's activity and each
 * workspace dashboard's read the one list App keeps (core/sound-cues.ts), through this context, so no surface is handed
 * it through a chain of props it could drop.
 */
export interface SoundCuesView {
    readonly cues: SoundCues;
    /** Genie's own agent (its rail row is `genie`); `null` = none here. */
    readonly osAgentId: string | null;
    /** The agents' and workspaces' names a chip's subject is read from (Tynn issue #771). */
    readonly names?: CueNames | undefined;
    /**
     * Go to what a chip is about (its newest cue: its agent, else its workspace). Opening clears NOTHING (Tynn #1118: only a
     * chip's × does); a chip with nowhere to go, or one about a security alert, opens its detail in place instead.
     */
    readonly onOpen?: ((cue: SoundCue, ids: readonly string[]) => void) | undefined;
    /** Open a link a chip's detail shows (a security alert's GitHub page) in the person's browser. */
    readonly onOpenLink?: ((url: string) => void) | undefined;
    /** Who handled the thing a chip is about, by its notice's id ("tynn dismissed: test-only false positive"); `null` = nobody. */
    /** What the alert's notice says about it: the agent's word and GitHub's. `closed` only when GitHub says so (Tynn #1118). */
    readonly handledOf?: ((deckId: string) => CueHandled | null) | undefined;
    /** Mark a chip's cues seen, where it is shown (the Deck's rule: cleared without navigating). */
    readonly onSee?: ((ids: readonly string[]) => void) | undefined;
    /** Take these off the person's Activity list (Tynn #1481): asked of the host, whose answer the button shows. */
    readonly onClear?: ((ids: readonly string[]) => Promise<ActivityCleared>) | undefined;
}

export const NO_SOUND_CUES: SoundCuesView = Object.freeze({ cues: NO_CUES, osAgentId: null });

export const SoundCuesContext = createContext<SoundCuesView>(NO_SOUND_CUES);

export function useSoundCues(): SoundCuesView {
    return useContext(SoundCuesContext);
}
