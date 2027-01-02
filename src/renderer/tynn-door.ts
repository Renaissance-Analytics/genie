import { ownersTynnOnly, tynnUse } from '../core/owners-tynn.js';
import type { ControlHolder } from '../core/full-control.js';
import { CAP_TYNN_LIVE, supports, type Negotiated } from '../core/protocol-version.js';

/** What a window knows of the other computer it shows. */
export interface TynnWindow extends ControlHolder {
    readonly connected: boolean;
    readonly host: string | null;
    readonly protocol?: Negotiated | null | undefined;
}

/**
 * WHICH WINDOW HAS THE TYNN TAB (Tynn #1832): this computer's own (`there` = null), and a window on another computer for
 * whoever may use the Tynn of that one (core/owners-tynn.ts; that computer asks the same rule at its door). A Genie there
 * that cannot send what changes still has the tab: it is read when it is opened, and it is not live.
 */
export function tynnDoor<H extends object>(there: TynnWindow | null, host: H | undefined): H | undefined {
    if (there === null || host === undefined) return host;
    if (tynnUse(there) === 'none') return undefined;
    if (supports(there.protocol, CAP_TYNN_LIVE)) return host;
    const { changes: _changes, watch: _watch, featuresWatch: _featuresWatch, ...read } = host as H & { changes?: unknown; watch?: unknown; featuresWatch?: unknown };
    return read as unknown as H;
}

/** Why a window does not have it; `null` = it does, or the other computer has not said yet who this is. */
export function tynnClosedFor(there: TynnWindow | null): string | null {
    if (there === null || !there.connected || tynnUse(there) !== 'none') return null;
    return `${ownersTynnOnly(there.host ?? 'the other computer')}.`;
}
