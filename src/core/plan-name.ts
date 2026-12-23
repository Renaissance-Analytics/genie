/**
 * A PLAN'S NAME, FOR EVERYTHING THAT SHOWS ONE (Tynn #1236). Measured with Claude Code 2.1.357: an Ultra account says
 * `subscriptionType: max` with `planTier: max_20x`, and never the word Ultra; the 5x one says `max_5x` and is called Max. So Genie
 * names them here, once, and a raw value (`max_20x`, or the "max 20x" Genie itself used to record) is never shown.
 */

/** A Max plan nobody told apart: the CLI gave no tier, and there is no display name. It says the two it can be; it is no guess. */
export const MAX_UNSURE = 'Max or Ultra';

/** What the CLIs say, and what Genie recorded before it used these names, each with the plan's name. Codex's are `planType`'s. */
const NAMES: Readonly<Record<string, string>> = {
    max: MAX_UNSURE, max_5x: 'Max', max_20x: 'Ultra', ultra: 'Ultra',
    free: 'Free', go: 'Go', plus: 'Plus', pro: 'Pro', prolite: 'Pro Lite', team: 'Team', business: 'Business', enterprise: 'Enterprise', edu: 'Edu',
    self_serve_business_usage_based: 'Business', enterprise_cbp_usage_based: 'Enterprise',
};
/** "Max" with a capital is a NAME (the 5x plan); `max` is what the CLI says of both, and names neither. */
const NAMED: ReadonlySet<string> = new Set(['Max', ...Object.values(NAMES)]);

/** The name of a plan as a provider said it or as Genie recorded it, or `null` when there is none. A name stays as it is. */
export function planName(value: string | null | undefined): string | null {
    const said = value?.trim();
    if (!said) return null;
    if (NAMED.has(said)) return said;
    const key = said.toLowerCase().replace(/[\s-]+/g, '_');
    if (key === 'unknown') return null;
    if (Object.hasOwn(NAMES, key)) return NAMES[key]!;
    return key.split('_').filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ') || null;
}

/** What is known of a Claude account's plan: the CLI's own two fields, and the display name Claude Code keeps beside them. */
export interface ClaudePlanFacts {
    readonly subscriptionType?: string | null | undefined;
    readonly planTier?: string | null | undefined;
    readonly planDisplayName?: string | null | undefined;
}

/** The tier first (asked now); then the display name (kept by Claude Code, so it may be of an earlier plan: only Max's two count). */
export function claudePlanName({ subscriptionType, planTier, planDisplayName }: ClaudePlanFacts): string | null {
    const plan = planName(subscriptionType);
    if (plan !== MAX_UNSURE) return plan;
    if (planTier === 'max_20x' || planTier === 'max_5x') return planName(planTier);
    const shown = planDisplayName?.trim();
    return shown === 'Ultra' || shown === 'Max' ? shown : MAX_UNSURE;
}
