/**
 * WHY ONE OF THE PERSON'S WORKSTATIONS CANNOT BE REACHED, IN WORDS (Tynn #1574). The one source of them: the list a person opens
 * and the `agentinbox list` of an agent say the same. For the machine's owner only (`mine`), and never a guess: without a reason
 * from Tynn (an older Genie there does not report it) only what is known is said.
 */
export const NOT_REACHABLE = ['signed_out', 'remote_access_off', 'not_running'] as const;
export type NotReachable = (typeof NOT_REACHABLE)[number];

export const notReachableOf = (raw: unknown): NotReachable | null => NOT_REACHABLE.find((why) => why === raw) ?? null;

export const NOT_REACHABLE_UNKNOWN = 'Genie is not reachable there.';
export const tooOldWords = (name: string): string => `Too old to connect. Update Genie on ${name}.`;

export interface MaybeNotReachable {
    readonly name: string;
    /** A desktop, whose person is at it; else a cloud machine, where nobody is. */
    readonly local: boolean;
    readonly mine?: boolean | undefined;
    readonly online?: boolean | null | undefined;
    readonly notReachable?: NotReachable | undefined;
    /** This Genie met it and it speaks an older version than this one can. */
    readonly tooOld?: boolean | undefined;
}

/** Which of them it is; `null` = nothing keeps it from being reached, or this is not its owner. */
export function whyNotReachable(w: MaybeNotReachable): NotReachable | 'too_old' | 'unknown' | null {
    if (w.mine !== true) return null;
    if (w.online !== false) return w.tooOld === true ? 'too_old' : null;
    return w.notReachable ?? (w.tooOld === true ? 'too_old' : 'unknown');
}

export function notReachableWords(w: MaybeNotReachable): string | null {
    switch (whyNotReachable(w)) {
        case null: return null;
        case 'too_old': return tooOldWords(w.name);
        case 'remote_access_off': return `Remote access is off. Turn it on in Genie on ${w.name}.`;
        case 'signed_out': return w.local ? `Signed out of Tynn. Sign in with Genie on ${w.name}.` : 'Signed out of Tynn.';
        case 'not_running': return 'Genie is not running there.';
        default: return NOT_REACHABLE_UNKNOWN;
    }
}
