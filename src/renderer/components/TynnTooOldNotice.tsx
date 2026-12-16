import { createContext } from 'react';
import type { TynnTooOld } from '../../core/tynn-too-old.js';
import type { TynnUpdateControls } from '../../core/tynn-update-notice.js';

/** Genie too old for Tynn, as every surface that shows Tynn reads it, with Genie's own update controls (set by Shell). */
export interface TynnTooOldView {
    readonly tooOld: TynnTooOld | null;
    readonly updates: TynnUpdateControls | null;
}

export const TynnTooOldContext = createContext<TynnTooOldView>({ tooOld: null, updates: null });

/** RED stub (Tynn #1106): the notice is drawn nowhere yet. */
export function TynnTooOldNotice(_props: { tooOld: TynnTooOld; updates: TynnUpdateControls | null; compact?: boolean }) {
    return null;
}
