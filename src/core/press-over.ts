import { turnStopOffered } from './agent-view.js';
import type { HostActionName } from './host-actions.js';
import type { LiveSession } from './roster.js';

/** What the host says now, as much of it as ends a press. Anything not there is not known, and ends nothing. */
export interface HostSays {
    /** The agents on screen, by id. */
    readonly sessions?: ReadonlyMap<string, LiveSession | null> | undefined;
    /** Every agent's row: what holds it. */
    readonly rows?: readonly { readonly id: string; readonly limit?: { readonly state: string } | null | undefined; readonly accountPaused?: unknown }[] | undefined;
    /** The runs under way: when each started tells one from the next. `null` = not known. */
    readonly flows?: readonly { readonly flowId: string; readonly at: string }[] | null | undefined;
    /** The switch offers standing. `null` = not known. */
    readonly offers?: readonly { readonly id: string }[] | null | undefined;
    /** Why Genie's own tools do not serve. `null` = they do; absent = not known. */
    readonly mcp?: { readonly trying: boolean } | null | undefined;
    readonly update?: { readonly phase: string; readonly installing?: { readonly step: string } | undefined } | null | undefined;
}

export function pressOver(_action: HostActionName, _of: string, _before: HostSays | null, _now: HostSays): boolean {
    return false;
}
