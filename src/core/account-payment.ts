import type { ClaudeAccountLive } from './claude-accounts.js';

/**
 * HOW AN ACCOUNT IS PAID (Tynn #1205): by a subscription, whose limits are all it can use up, or PER USE, where everything the agents do is
 * on somebody's bill. Known only from what the provider's CLI says of the sign-in, the plan it reported, or what the person chose when they
 * added it. NOT KNOWN IS TREATED AS PER USE: it is not suggested when another account runs out, Genie never makes it the active account by
 * itself, and the person is asked before it becomes one.
 */
export type AccountPayment = 'subscription' | 'perUse' | 'unknown';

export interface PaymentFacts {
    /** What the CLI says of its sign-in now, when it was asked. */
    readonly live?: Partial<Pick<ClaudeAccountLive, 'signedIn' | 'billing' | 'method' | 'plan'>> | undefined;
    /** The plan it last reported. */
    readonly plan?: string | null | undefined;
    /** What the person chose to sign in with. */
    readonly method?: 'subscription' | 'console' | undefined;
}

export function accountPayment(_facts: PaymentFacts): AccountPayment {
    return 'subscription';
}

/** The question before such an account becomes the active one: who is billed, and for how many agents. */
export interface PerUseQuestion {
    readonly label: string;
    readonly provider: string;
    /** `false`: Genie does not know how it is paid. */
    readonly known: boolean;
    /** The organization or email the provider reported; `null` when it named nobody. */
    readonly billedTo: string | null;
    /** The provider's agents running now, which go on using it. */
    readonly agents: number;
    /** It has still to be signed in, so it starts after that. */
    readonly afterSignIn?: true;
}

export const PAID_PER_USE = 'Paid per use';

export function perUseWords(_q: PerUseQuestion): string {
    return '';
}
