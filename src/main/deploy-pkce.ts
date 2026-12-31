import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * DEPLOYMENT: WHAT ONLY THE HOST KNOWS OF A SIGN-IN IN THE BROWSER (Tynn #880; RFC 7636, PKCE). Apart from the listener (`deploy-loopback.ts`),
 * which may run in a client on another computer: that one hands an answer on and never learns which one would be right.
 */
export interface NewSignIn { readonly state: string; /** Redeems the code. It leaves the host only to the provider, with the code. */ readonly verifier: string; readonly challenge: string }

const secret = (): string => randomBytes(32).toString('base64url');

export function newSignIn(): NewSignIn {
    const verifier = secret();
    return { state: secret(), verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** Says yes to this sign-in's `state`, and only the first time. */
export function answersOnce(state: string): (given: string) => boolean {
    const digest = (text: string): Buffer => createHash('sha256').update(text).digest(), right = digest(state);
    let used = false;
    return (given) => {
        if (used || !timingSafeEqual(digest(given), right)) return false;
        used = true;
        return true;
    };
}
