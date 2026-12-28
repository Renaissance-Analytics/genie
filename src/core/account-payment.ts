import { withoutSignIn, type AccountMethod } from './accounts.js';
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
    readonly method?: AccountMethod | undefined;
}

/** A plan as the provider names it. Some of Codex's business plans are billed by use, and say so in their name. */
function planPayment(plan: string | null | undefined): AccountPayment | null {
    const name = plan?.trim().toLowerCase() ?? '';
    if (name === '' || name === 'unknown') return null;
    return /usage[ _-]?based/.test(name) ? 'perUse' : 'subscription';
}

export function accountPayment({ live, plan, method }: PaymentFacts): AccountPayment {
    // A cloud account (Tynn #752) and one with an API key (Tynn #1452) bill by use, whoever is signed in anywhere else.
    if (method === 'cloud' || withoutSignIn({ method })) return 'perUse';
    // Signed in: what the CLI says of THIS sign-in alone. What was chosen or reported before may have been another one.
    if (live?.signedIn === true) {
        if (live.billing === 'apiUsage' || live.method === 'console') return 'perUse';
        if (live.billing === 'subscription') return 'subscription';
        return planPayment(live.plan) ?? 'unknown';
    }
    if (method === 'console') return 'perUse';
    return planPayment(plan) ?? (method === 'subscription' ? 'subscription' : 'unknown');
}

/**
 * WHETHER READING AN ACCOUNT'S USAGE IS ITSELF PAID FOR (Tynn #1205). Claude Code reports an account's limits only in a turn, so a read is a
 * small turn; Codex answers with no turn. Not known how it is paid: treated as paid for.
 */
export function usageReadCosts(provider: string, payment: AccountPayment): boolean {
    return provider !== 'codex' && payment !== 'subscription';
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
    /** What else changes for the agents (Tynn #752), a sentence each. */
    readonly notes?: readonly string[] | undefined;
}

export const PAID_PER_USE = 'Paid per use';
/** Treated as paid per use, but never called so: Genie says only what it knows. */
export const PAYMENT_UNKNOWN = 'Payment not known';

/** What is known of accounts that are kept apart from the subscriptions, one or several: `undefined` for none. */
export function apartOf(perUse: readonly ('known' | 'unknown')[]): 'known' | 'unknown' | undefined {
    return perUse.length === 0 ? undefined : perUse.includes('unknown') ? 'unknown' : 'known';
}
/** What there is none of ("No other Claude ... has room"), when such accounts were left out of the looking. */
export function noneWords(apart: 'known' | 'unknown' | undefined): string {
    return apart === undefined ? 'account' : apart === 'known' ? 'subscription' : 'account known to be a subscription';
}

const NAMES: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex' };

export function perUseWords(q: PerUseQuestion): string {
    const name = NAMES[q.provider] ?? q.provider;
    const who = q.billedTo ?? 'its owner';
    const paid = q.known
        ? `${q.label} is paid per use: everything your ${name} agents do on it is billed to ${who}.`
        : `Genie does not know how ${q.label} is paid, so it treats it as paid per use: what your ${name} agents do on it may be billed to ${who}.`;
    const starts = q.afterSignIn ? 'This starts once you are signed in' : 'This starts now';
    return `${paid} ${q.agents === 0 ? `No ${name} agent is running now; it starts with the next one.` : `${starts}, for ${q.agents} ${q.agents === 1 ? 'agent' : 'agents'}.`}`;
}
