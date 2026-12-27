import { isUnchecked, tynnApiRefusal, uncheckedWords, type TynnMismatchKind } from './tynn-api-version.js';
import { isTynnTooOld } from './tynn-too-old.js';

/**
 * GENIE AND TYNN TOO FAR APART (Tynn #1313): a call that was not made, since the two share no API date or Tynn no longer takes
 * this Genie. It is not a Tynn that did not answer: what cures it is an update, of the side this names, unless Tynn's version could
 * not be read at all. By the errors' names, not their words.
 */
export function tynnApart(error: unknown): TynnMismatchKind | null {
    if (isTynnTooOld(error)) return 'update-genie';
    if (!(error instanceof Error) || error.name !== 'TynnVersionMismatch') return null;
    const { kind } = error as { kind?: unknown };
    return isApart(kind) ? kind : null;
}

export const isApart = (code: unknown): code is TynnMismatchKind => code === 'update-genie' || code === 'update-tynn' || isUnchecked(code);

/** Tynn's own answer that it does not serve this Genie: the account refuses only the calls after it. */
export async function answeredApart(response: { readonly status: number; json(): Promise<unknown> }): Promise<TynnMismatchKind | null> {
    if (response.status !== 400 && response.status !== 426) return null;
    const kind = tynnApiRefusal(response.status, await response.json().catch(() => null))?.kind;
    return isApart(kind) ? kind : null;
}

/** Which side is too old, and what is waited for. */
export function apartWords(kind: TynnMismatchKind): { readonly why: string; readonly until: string } {
    if (kind === 'update-genie') return { why: 'This Genie is too old for Tynn', until: 'once Genie is updated' };
    if (kind === 'update-tynn') return { why: 'Tynn is too old for this Genie', until: 'once Tynn is updated' };
    return { why: uncheckedWords(kind), until: 'once that works' };
}
