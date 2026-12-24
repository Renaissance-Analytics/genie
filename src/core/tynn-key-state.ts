/**
 * WHAT IS THE MATTER WITH AN AGENT'S TYNN KEY ON THIS COMPUTER (Tynn #1289), as Tynn last said it when the agent started or
 * was looked at again. A key somebody revoked is never made new by itself: only the person's click on the agent's page does it.
 */
export type TynnKeyState =
    /** Tynn lists the key this computer holds as not active: revoked, expired or changed. */
    | 'revoked'
    /** A key was asked for and the answer never came: Tynn may have made one that is not here. */
    | 'unconfirmed'
    /** Tynn has the agent put away: it gets no key at all. */
    | 'suspended' | 'archived';

export const RENEW_LABEL = 'Make a new key';
export const RENEW_BUSY = 'Making a new key…';

/** Is a new key the answer? Not while Tynn has the agent put away. */
export const renewable = (state: TynnKeyState): boolean => state === 'revoked' || state === 'unconfirmed';

/** The agent's page. */
export function tynnKeyWords(state: TynnKeyState): string {
    if (state === 'revoked') return 'This agent’s Tynn key on this computer no longer works, so it has no Tynn tools.';
    if (state === 'unconfirmed') return 'Genie asked Tynn for a new key for this agent and got no answer, so it has no Tynn tools.';
    return `This agent is ${state} in Tynn, so it has no Tynn tools.`;
}

/** The agent's chat, when it started without its tools: what is the matter, and where the button is. */
export function tynnKeyNote(state: TynnKeyState): string {
    if (state === 'revoked') return `This agent’s Tynn key on this computer no longer works, so it started without its Tynn tools. Press “${RENEW_LABEL}” on this agent’s page.`;
    if (state === 'unconfirmed') return `An earlier request for a Tynn key is unconfirmed, so this agent started without its Tynn tools. Press “${RENEW_LABEL}” on this agent’s page.`;
    return `This agent is ${state} in Tynn, so it started without its Tynn tools.`;
}

/** After the click. `made` false: the key it has turned out to work. */
export const renewedWords = (made: boolean): string =>
    `${made ? 'New key made.' : 'This agent’s Tynn key works.'} This agent has its Tynn tools from its next session.`;

export type RenewTynnKeyAnswer = { readonly ok: true; readonly made: boolean } | { readonly ok: false; readonly reason: string };
