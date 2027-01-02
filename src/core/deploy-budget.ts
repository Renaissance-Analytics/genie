import { estimateOf, moneyWords, type Money, type StepPrice } from './deploy-estimate.js';

/**
 * A BUDGET ON A CLOUD ACCOUNT (Tynn #884): what the person wants it to cost a month at most. Genie tells them at 80% and at 100%, and in a plan
 * that goes over it. It never stops anything for it.
 */
export type Used = 0 | 80 | 100;

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
export const isBudget = (v: unknown): v is Money => isRecord(v) && Object.keys(v).length === 2 && typeof v.amount === 'string' && /^[0-9]{1,12}(?:[.][0-9]{1,4})?$/.test(v.amount) && Number(v.amount) > 0 && typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency);

/** One money is never turned into another, so what is spent in another one is not in it. */
const inMoney = (all: readonly Money[], currency: string): number => Number(all.find((m) => m.currency === currency)?.amount ?? 0);
export function budgetUsed(spent: readonly Money[], budget: Money): Used {
    const share = inMoney(spent, budget.currency) / Number(budget.amount);
    return share >= 1 ? 100 : share >= 0.8 ? 80 : 0;
}

/** `spent` null: nobody knows it. `end`: about this much by the end of the month; null: too few days to say. */
export interface BudgetNow { readonly budget: Money; readonly spent: readonly Money[] | null; readonly end: readonly Money[] | null; /** A part of the account could not be read. */ readonly atLeast?: boolean }
/** What a plan does to the budget, when it goes over it. Null: it does not, or nobody can say. */
export function overBudget(prices: readonly StepPrice[], { budget, spent, end, atLeast = false }: BudgetNow): string | null {
    const { currency } = budget, more = estimateOf(prices, 0).monthly.find((m) => m.currency === currency);
    if (more === undefined || Number(more.amount) <= 0) return null;
    const now = end ?? spent, so = now === null ? 0 : inMoney(now, currency);
    if (so + Number(more.amount) <= Number(budget.amount)) return null;
    const adds = `adds ${moneyWords(more)} a month`;
    return `Over your budget of ${moneyWords(budget)} a month: ${so === 0 ? `this alone ${adds}` : `this account ${end === null ? `has cost${atLeast ? ' at least' : ''}` : 'comes to about'} ${moneyWords({ amount: String(so), currency })} this month, and this ${adds}`}.`;
}
