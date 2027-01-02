import type { TynnMismatchKind } from './tynn-api-version.js';
import { apartWords, isApart } from './tynn-apart.js';
import { tynnKeyWords } from './tynn-key-state.js';

/**
 * AN AGENT DELETED HERE IS ARCHIVED IN TYNN FOR EVERYONE (Tynn #1275), and can be restored. The words of that, for the question
 * before it, for the list of the workspace's agents, and for the button that brings one back.
 */

/** What a Delete does in Tynn, as far as Tynn says now. `null`: nothing, the agent has no place there. */
export type ArchiveOutlook =
    | 'archives'
    /** It waits: nobody is signed in, no answer, or a Tynn whose archive is final. */
    | 'signed-out' | 'no-answer' | TynnMismatchKind | 'cannot-restore'
    /** Tynn has said that this person may not. */
    | 'not-allowed'
    | null;

/** Where a deleted agent stands that is not archived yet. */
export type LeavingState =
    | 'sending' | 'signed-out' | 'no-answer' | TynnMismatchKind | 'cannot-restore'
    /** Somebody has used it since it was deleted here: the person decides. */
    | 'used-again'
    | 'not-allowed';

/** One of them, as its row in the workspace's list has it. */
export interface LeavingAgent { readonly id: string; readonly name: string; readonly provider: string; readonly state: LeavingState }
/** An agent archived in Tynn that can be restored. */
export interface ArchivedAgent { readonly remoteId: string; readonly name: string; readonly provider: string | null }
/** `keep`: the delete is taken back. `archive`: archive it all the same. `dismiss`: leave Tynn as it is and say no more of it. */
export type LeavingChoice = 'keep' | 'archive' | 'dismiss';
export const LEAVING_CHOICES: readonly LeavingChoice[] = ['keep', 'archive', 'dismiss'];

export type ArchiveAnswer = { readonly ok: true; readonly note?: string } | { readonly ok: false; readonly reason: string };

/** The project's agents after another look. One Tynn did not answer leaves what is on screen: a Restore can be pressed again (Tynn #1275). */
export function lookedAgain<A, B>(was: { readonly inTynn: readonly A[]; readonly archived: readonly B[] }, now: { readonly inTynn?: readonly A[]; readonly archived?: readonly B[]; readonly unanswered?: true }): { readonly inTynn: readonly A[]; readonly archived: readonly B[]; readonly unanswered: boolean } {
    return now.unanswered ? { inTynn: was.inTynn, archived: was.archived, unanswered: true } : { inTynn: now.inTynn ?? [], archived: now.archived ?? [], unanswered: false };
}
/** Looked at again after this long while Tynn does not answer and the list is on screen. */
export const LOOK_AGAIN_MS = 15_000;

const LATER = 'It waits in this workspace’s list of agents, where you can cancel.';
/** What the question before a Delete says about Tynn, under what goes and what stays. */
export function outlookWords(outlook: ArchiveOutlook): string | null {
    if (isApart(outlook)) return `${apartWords(outlook).why}, so it is archived there ${apartWords(outlook).until}. ${LATER}`;
    switch (outlook) {
        case 'archives': return 'You can restore it under Archived in this workspace’s list of agents.';
        case 'signed-out': return `Nobody is signed in to Tynn here, so it is archived there after you sign in. ${LATER}`;
        case 'no-answer': return `Tynn does not answer now, so it is archived there once it does. ${LATER}`;
        case 'cannot-restore': return `Tynn cannot restore an agent yet, so it is archived there once it can. ${LATER}`;
        case 'not-allowed': return 'It is deleted on this computer only. Tynn has no such project for your account, or your account may not change its agents.';
        default: return null;
    }
}
/** A delete by somebody who may not use the owner's Tynn (core/owners-tynn.ts) leaves the agent there: said before it, and after it. */
export const STAYS_IN_TYNN = 'It stays in Tynn and its files stay here, so the owner of this computer can mount it again.';
export const leftInTynnWords = (name: string): string => `${name} is off this computer now; it stays in Tynn, and the owner of this computer can mount it again.`;
/** Does everyone lose it, now or later? */
export const forEveryone = (outlook: ArchiveOutlook): boolean => outlook !== null && outlook !== 'not-allowed';

export function leavingWords(state: LeavingState): string {
    if (isApart(state)) return `Deleted here. ${apartWords(state).why}, so it is archived in Tynn ${apartWords(state).until}.`;
    switch (state) {
        case 'sending': return 'Deleted here. It is being archived in Tynn.';
        case 'signed-out': return 'Deleted here. It is archived in Tynn once the account that deleted it is signed in.';
        case 'no-answer': return 'Deleted here. It is archived in Tynn once Tynn answers.';
        case 'cannot-restore': return 'Deleted here. It is archived in Tynn once Tynn can restore agents.';
        case 'used-again': return 'Deleted here, but somebody has set it up again since, so it is not archived.';
        case 'not-allowed': return 'Deleted on this computer only. Tynn has no such project for your account, or your account may not change its agents.';
    }
}
/** What can be pressed on its row. */
export function leavingChoices(state: LeavingState): readonly { readonly choice: LeavingChoice; readonly label: string }[] {
    // Asked for this moment: its row says that it works.
    if (state === 'sending') return [];
    if (state === 'used-again') return [{ choice: 'archive', label: 'Archive it for everyone' }, { choice: 'dismiss', label: 'Leave it' }];
    if (state === 'not-allowed') return [{ choice: 'dismiss', label: 'OK' }];
    return [{ choice: 'keep', label: 'Cancel' }];
}

/** A name that waits to be archived, to who may not decide about that (Tynn #1832): a guest who makes or mounts one, and an agent that asks for one. */
export const nameIsLeaving = (name: string): string => `An agent named ${name} is being archived. The owner of this computer decides about that first.`;
export const RESTORE_SIGN_IN = 'Sign in to Tynn first (Settings → Accounts).';
export const RESTORE_NO_ANSWER = 'Tynn did not answer. Try again.';
export const restoreApart = (kind: TynnMismatchKind): string => `${apartWords(kind).why}. You can restore it ${apartWords(kind).until}.`;
export const RESTORE_REFUSED = tynnKeyWords('not-allowed').split(' So ')[0]!;
