import { exceeds, type BillChange, type Money } from './deploy-estimate.js';

/**
 * WHAT AGENTS MAY DEPLOY WITHOUT THE PERSON (Tynn #874; the owner, 2026-12-30: "this is a HITL rule, not a hardcoded workflow. Different
 * projects and devs will use different rules."). The person sets these. They hold for a workspace, and a repository or one service may
 * have its own. What is not set is as in the wider one, and at last as in `USUAL`.
 *
 * `alone`, `ask` and `never` mean what Tynn's rules mean by "agents (audited)", "human confirm" and "humans only". They are kept apart from
 * Tynn's: Tynn's are for its own approvals, by repository and agent, and know no service and no amount, and Genie deploys without Tynn too.
 * An agent that works without asking does not get past these: they are asked of every agent.
 *
 * Not a rule, and so not here: that no agent changes them, that the host judges, that all is written down, that secrets stay hidden.
 */
export type Leave = 'alone' | 'ask' | 'never';
/**
 * What a plan does, step by step. `tidy` is Genie's own: destroying what a deploy had made before it failed. It is `alone` or `ask`, for the
 * person gets that plan in any case. Alone it takes only what that very deploy made and wrote down, never anything older.
 */
export type Deed = 'again' | 'back' | 'first' | 'make' | 'change' | 'set' | 'destroy' | 'tidy';
/** Each rule there is, by what it is about. */
export type RuleName = Deed | 'notKnown' | 'over';
export interface DeployRules {
    readonly deeds: Readonly<Record<Deed, Leave>>;
    /** Whatever it is, when a price is not known, or may be stale. */
    readonly notKnown: Leave;
    /** Whatever it is, when it changes the bill by more than `amount` a month, or once. */
    readonly over: { readonly amount: Money; readonly then: Leave };
}
/** Only what differs. */
export interface OwnRules { readonly deeds?: Readonly<Partial<Record<Deed, Leave>>>; readonly notKnown?: Leave; readonly over?: DeployRules['over'] }

export const DEEDS: readonly Deed[] = ['again', 'back', 'first', 'make', 'change', 'set', 'destroy', 'tidy'];
/** How it is until the person says otherwise: every kind of step asks (the owner, 2026-12-30). */
export const USUAL: DeployRules = {
    deeds: { again: 'ask', back: 'ask', first: 'ask', make: 'ask', change: 'ask', set: 'ask', destroy: 'ask', tidy: 'ask' },
    notKnown: 'ask',
    over: { amount: { amount: '0', currency: 'USD' }, then: 'ask' },
};
/** When the rules cannot be read: nothing goes alone, for nobody knows what the person had said. */
export const ASK_ALWAYS: DeployRules = USUAL;

/** The same rules, in whatever order they were written down. */
export function sameRules(a: OwnRules, b: OwnRules): boolean {
    const flat = ({ deeds, notKnown, over }: OwnRules): string => JSON.stringify([DEEDS.map((d) => deeds?.[d] ?? null), notKnown ?? null, over ? [over.amount.amount, over.amount.currency, over.then] : null]);
    return flat(a) === flat(b);
}

/** From the widest to the closest: the closest that says something holds. */
export function rulesFrom(own: readonly (OwnRules | undefined)[]): DeployRules {
    return own.reduce<DeployRules>((now, next) => ({ deeds: { ...now.deeds, ...next?.deeds }, notKnown: next?.notKnown ?? now.notKnown, over: next?.over ?? now.over }), USUAL);
}

const STRICT: Readonly<Record<Leave, number>> = { alone: 0, ask: 1, never: 2 };

/** The strictest of all that hold for it, and what it is that makes it so. */
export function leaveFor(rules: DeployRules, deeds: readonly Deed[], bill: BillChange): { readonly leave: Leave; readonly by: Deed | 'notKnown' | 'over' | null } {
    const hold: { leave: Leave; by: Deed | 'notKnown' | 'over' }[] = [
        ...(bill.notKnown ? [{ leave: rules.notKnown, by: 'notKnown' as const }] : []),
        ...(exceeds(bill, rules.over.amount) ? [{ leave: rules.over.then, by: 'over' as const }] : []),
        ...deeds.map((deed) => ({ leave: rules.deeds[deed], by: deed })),
    ];
    return hold.reduce<{ leave: Leave; by: Deed | 'notKnown' | 'over' | null }>((a, b) => (STRICT[b.leave] > STRICT[a.leave] ? b : a), { leave: 'alone', by: null });
}

/** What can happen without a question when the person lets agents do it alone. Said before it holds. */
export const LOOSER_WORDS: Readonly<Record<Deed | 'notKnown' | 'over', string>> = {
    again: 'Agents can put new versions live without asking you.',
    back: 'Agents can put an older version live without asking you.',
    first: 'Agents can put a service live for the first time without asking you.',
    make: 'Agents can make services that cost money without asking you.',
    change: 'Agents can change size and settings of services without asking you. A service may stop while it changes.',
    set: 'Agents can change variables without asking you. A service may stop working.',
    destroy: 'Agents can destroy services and databases without asking you. The data in them can be lost for good.',
    tidy: 'Genie can destroy what a deploy had made before it failed without asking you. It never touches anything older.',
    notKnown: 'Agents can do things whose price nobody knows without asking you.',
    over: 'Agents can change the bill by any amount without asking you.',
};
/** `first` and `tidy` are not here: it is live already, and `tidy` is Genie's own. */
const MAY: readonly (readonly [Deed, string])[] = [['again', 'deploy it again'], ['back', 'put an older version live'], ['make', 'make services'], ['change', 'change its size and settings'], ['set', 'change its variables'], ['destroy', 'destroy it and its data']];
/** What Genie managing a service that was there already means from then on, by the rules that hold for it now. */
export function managedWords(rules: DeployRules): string {
    const may = MAY.filter(([deed]) => rules.deeds[deed] === 'alone').map(([, words]) => words);
    return may.length === 0 ? 'The rules here then hold for it too: agents do nothing there without you.' : `The rules here then hold for it too. Agents may then, without asking you: ${may.join(', ')}.`;
}
/** A higher amount is for each plan, and an agent may make many. */
export const EACH_PLAN = 'It counts for each plan. Several plans together can cost more.';

const isLeave = (value: unknown): value is Leave => value === 'alone' || value === 'ask' || value === 'never';
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, names: readonly string[]): boolean => Object.keys(value).every((name) => names.includes(name));

/** Null: it is not what a person can have set. */
export function readOwnRules(value: unknown): OwnRules | null {
    if (!isRecord(value) || !only(value, ['deeds', 'notKnown', 'over'])) return null;
    const { deeds, notKnown, over } = value;
    if (deeds !== undefined && !(isRecord(deeds) && only(deeds, DEEDS) && Object.values(deeds).every(isLeave) && deeds['tidy'] !== 'never')) return null;
    if (notKnown !== undefined && !isLeave(notKnown)) return null;
    if (over !== undefined) {
        const amount = isRecord(over) && only(over, ['amount', 'then']) && isLeave(over['then']) ? over['amount'] : null;
        if (!isRecord(amount) || !only(amount, ['amount', 'currency']) || typeof amount['amount'] !== 'string' || !/^[0-9]+(?:[.][0-9]+)?$/.test(amount['amount']) || typeof amount['currency'] !== 'string' || !/^[A-Z]{3}$/.test(amount['currency'])) return null;
    }
    return value as OwnRules;
}
