import { createContext, useContext } from 'react';
import { NO_CUES, type CueNames, type SoundCue, type SoundCues } from '../core/sound-cues.js';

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
    /** Open what a chip is about (its newest cue: its agent, else its workspace); opening marks every cue in the chip seen. */
    readonly onOpen?: ((cue: SoundCue, ids: readonly string[]) => void) | undefined;
    /** Mark a chip's cues seen, where it is shown (the Deck's rule: cleared without navigating). */
    readonly onSee?: ((ids: readonly string[]) => void) | undefined;
    /** Mark every cue seen. */
    readonly onSeeAll?: (() => void) | undefined;
}

export const NO_SOUND_CUES: SoundCuesView = Object.freeze({ cues: NO_CUES, osAgentId: null });

export const SoundCuesContext = createContext<SoundCuesView>(NO_SOUND_CUES);

export function useSoundCues(): SoundCuesView {
    return useContext(SoundCuesContext);
}
