import type { TynnMismatchKind } from './tynn-api-version.js';
import { apartWords, isApart } from './tynn-apart.js';

/**
 * WHAT IS THE MATTER WITH AN AGENT'S TYNN KEY ON THIS COMPUTER (Tynn #1289), as Tynn last said it when the agent started or
 * was looked at again. A key somebody revoked is never made new by itself: only the person's click on the agent's page does it.
 */
export type TynnKeyState =
    /** Tynn lists the key this computer holds as not active: revoked, expired or changed. */
    | 'revoked'
    /** A key was asked for and the answer never came: Tynn may have made one that is not here. */
    | 'unconfirmed'
    /**
     * ...and Tynn has a key (several) for this agent that nobody has used and that was not there before. Tynn does not say whose
     * a key is, so it may be the one that never arrived, or one another computer just got.
     */
    | 'unused-key' | 'unused-keys'
    /** Tynn has the agent put away: it gets no key at all. */
    | 'suspended' | 'archived'
    /** The person signed in here may not change the project's agents, or Tynn has no such project for them: it answers both with the same 404, so the words are true for both (Tynn #1016). */
    | 'not-allowed'
    /** Mounted with no key yet (Tynn #1016): nobody is signed in to Tynn here, or Tynn did not answer. It comes by itself. */
    | 'signed-out' | 'no-answer'
    /** The same, while Genie and Tynn are too far apart in version, and which has to be updated, or Tynn's version could not be checked (Tynn #1313). */
    | TynnMismatchKind
    /** What Genie keeps of its keys could not be read or saved on this computer (Tynn #1338). The keychain is not what failed. */
    | 'not-kept'
    /** That record can be read and is not one: every agent of this computer goes without, until the person starts a new one (Tynn #1277). */
    | 'damaged';

export const RENEW_BUSY = 'Making a new key…';

/** Does the button revoke what is unused first? Then its name says so: the click is the person's yes to both. */
export const revokesUnused = (state: TynnKeyState): boolean => state === 'unused-key' || state === 'unused-keys';
export const renewLabel = (state: TynnKeyState): string =>
    state === 'damaged' ? 'Start a new record' : revokesUnused(state) ? `Revoke the unused ${state === 'unused-key' ? 'key' : 'keys'} and make a new one` : 'Make a new key';

/** Is a new key the answer? Not while Tynn has the agent put away. */
export const renewable = (state: TynnKeyState): boolean => state !== 'suspended' && state !== 'archived' && state !== 'not-allowed' && state !== 'signed-out' && state !== 'no-answer' && state !== 'not-kept' && !isApart(state);

/** The agent's page. */
export function tynnKeyWords(state: TynnKeyState): string {
    if (state === 'revoked') return 'This agent’s Tynn key on this computer no longer works, so it has no Tynn tools.';
    if (state === 'unconfirmed') return 'Genie asked Tynn for a new key for this agent and got no answer, so it has no Tynn tools.';
    if (state === 'unused-key') return 'This agent has no Tynn tools. Genie got no answer to its request for a key, and Tynn has an unused key for this agent: that one, or one another computer just got.';
    if (state === 'unused-keys') return 'This agent has no Tynn tools. Genie got no answer to its request for a key, and Tynn has unused keys for this agent: that one, or ones another computer just got.';
    if (state === 'not-allowed') return 'Tynn has no such project for your account, or your account may not change its agents. So this agent has no Tynn key here and no Tynn tools.';
    if (state === 'signed-out') return 'This agent gets its Tynn key when you sign in to Tynn (Settings → Accounts).';
    if (state === 'no-answer') return 'Tynn did not answer. This agent gets its Tynn key as soon as it does.';
    if (state === 'not-kept') return 'Genie could not read or save its record of this agent’s Tynn key, so it has no Tynn tools. Restart Genie, then start this agent again.';
    if (state === 'damaged') return 'Genie’s record of this computer’s Tynn keys is damaged, so its agents have no Tynn tools. A new record asks Tynn for new keys. The old ones still work in Tynn until you revoke them there: Genie no longer knows which were its own.';
    if (isApart(state)) return `${apartWords(state).why}, so this agent has no Tynn tools. It gets its Tynn key ${apartWords(state).until}.`;
    return `This agent is ${state} in Tynn, so it has no Tynn tools.`;
}

/** The agent's chat, when it started without its tools: what is the matter, and where the button is. */
export function tynnKeyNote(state: TynnKeyState): string {
    if (state === 'revoked') return `This agent’s Tynn key on this computer no longer works, so it started without its Tynn tools. Press “${renewLabel(state)}” on this agent’s page.`;
    if (state === 'unconfirmed') return `An earlier request for a Tynn key is unconfirmed, so this agent started without its Tynn tools. Press “${renewLabel(state)}” on this agent’s page.`;
    if (state === 'damaged') return `Genie’s record of this computer’s Tynn keys is damaged, so this agent started without its Tynn tools. Press “${renewLabel(state)}” on this agent’s page.`;
    if (revokesUnused(state)) return `Genie got no answer to its request for a Tynn key, so this agent started without its Tynn tools. Press “${renewLabel(state)}” on this agent’s page.`;
    if (state === 'not-allowed') return 'Tynn has no such project for your account, or your account may not change its agents. So this agent started without its Tynn tools.';
    if (state === 'signed-out' || state === 'no-answer' || state === 'not-kept' || isApart(state)) return tynnKeyWords(state);
    return `This agent is ${state} in Tynn, so it started without its Tynn tools.`;
}

/** After the click. `made` false: the key it has turned out to work. */
export const renewedWords = (made: boolean): string =>
    `${made ? 'New key made.' : 'This agent’s Tynn key works.'} This agent has its Tynn tools from its next session.`;

/** Where a person sees and revokes their agents' keys. */
export const AGENT_KEYS_PAGE = '/account/security';

/** `state`: what was the matter when it was answered, so the page shows the reason beside that and nothing later. */
export type RenewTynnKeyAnswer = { readonly ok: true; readonly made: boolean } | { readonly ok: false; readonly reason: string; readonly state?: TynnKeyState };
