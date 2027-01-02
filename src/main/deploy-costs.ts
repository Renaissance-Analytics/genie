import { isBudget, type BudgetNow } from '../core/deploy-budget.js';
import { sumMoney, type Money } from '../core/deploy-estimate.js';
import { monthEnd, type AccountCosts, type Said } from '../core/deploy-page.js';
import { keptList, notRead } from './deploy-kept.js';
import type { CostReading, Reply } from './deploy-provider.js';

/**
 * WHAT THE ACCOUNTS COST, AND THE BUDGETS ON THEM (Tynn #884). Some providers take money for the question or allow a few in a day, so when each
 * was last asked is kept on disk: a restart of Genie asks none of them earlier.
 */
export interface CostsRead { readonly reading: CostReading; readonly readAt: number }
export interface CostsAsked {
    readonly accountId: string;
    /** Accounts with the same one are counted together by the provider. */
    readonly limit: string;
    /** The first day of the month. */
    readonly from: string;
    readonly every: number;
}
export interface CostBook {
    read(of: CostsAsked, ask: () => Promise<Reply<{ readonly costs: CostReading }>>): Promise<Said<CostsRead>>;
    last(accountId: string, from: string): CostsRead | null;
}

interface Row { readonly accountId: string; readonly limit: string; readonly from: string; /** Asked last, whatever came of it. */ readonly triedAt: number; readonly answered: boolean; readonly readAt: number | null; readonly reading: CostReading | null }
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRow = (v: unknown): v is Row => isRecord(v) && [v.accountId, v.limit, v.from].every((x) => typeof x === 'string') && typeof v.triedAt === 'number' && typeof v.answered === 'boolean'
    && (v.reading === null ? v.readAt === null : typeof v.readAt === 'number' && isRecord(v.reading) && Array.isArray(v.reading.lines));

/** A question that failed is asked again after this long, or after the provider's own time where that is less. */
const AFTER_FAILURE_MS = 10 * 60_000, HOUR = 3_600_000;
const no = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });
const inWords = (ms: number): string => { const [n, one] = ms >= HOUR ? [Math.ceil(ms / HOUR), 'hour'] : [Math.max(1, Math.ceil(ms / 60_000)), 'minute']; return `${n} ${one}${n === 1 ? '' : 's'}`; };

export function costBook(file: string, now: () => number): CostBook {
    const kept = keptList(file, 'costs', isRow), going = new Map<string, Promise<Said<CostsRead>>>();
    const last: CostBook['last'] = (accountId, from) => { const row = kept.get()?.find((r) => r.accountId === accountId && r.from === from); return row?.reading && row.readAt !== null ? { reading: row.reading, readAt: row.readAt } : null; };
    const put = (row: Row): void => kept.set([...(kept.get() ?? []).filter((r) => r.accountId !== row.accountId), row]);
    async function read({ accountId, limit, from, every }: CostsAsked, ask: () => Promise<Reply<{ readonly costs: CostReading }>>): Promise<Said<CostsRead>> {
        const rows = kept.get(), at = now(), had = last(accountId, from);
        // When it was last asked is not known, so it is not asked now: that could cost, or be one too many.
        if (rows === null) return no(notRead('what the cloud accounts cost', file));
        // A time that is still to come is of a clock that was wrong.
        const next = Math.max(0, ...rows.filter((r) => r.limit === limit && r.from === from && r.triedAt <= at).map((r) => r.triedAt + (r.answered ? every : Math.min(every, AFTER_FAILURE_MS))));
        if (at < next) return had ? { ok: true, ...had } : no(`The provider lets Genie ask for costs only now and then. The next time is in about ${inWords(next - at)}.`);
        const tried: Row = { accountId, limit, from, triedAt: at, answered: false, readAt: had?.readAt ?? null, reading: had?.reading ?? null };
        try { put(tried); } catch { return no('Genie could not write down that it asks for the costs, so it did not ask.'); }
        const answer = await ask();
        if (!answer.ok) {
            // A sign-in that was refused is no answer about costs: with a new one it is asked at once.
            if (answer.why === 'sign-in-again') try { kept.set([...(kept.get() ?? []).filter((r) => r.accountId !== accountId), ...rows.filter((r) => r.accountId === accountId)]); } catch { /* it waits a few minutes then */ }
            return had ? { ok: true, ...had } : no(answer.reason);
        }
        // Not written down: it is asked again after a restart, and no worse.
        try { put({ ...tried, answered: true, readAt: at, reading: answer.costs }); } catch { /* as said */ }
        return { ok: true, reading: answer.costs, readAt: at };
    }
    return {
        last,
        read: (of, ask) => {
            const key = JSON.stringify([of.accountId, of.from]), one = going.get(key) ?? read(of, ask).finally(() => { going.delete(key); });
            going.set(key, one);
            return one;
        },
    };
}

export interface BudgetBook {
    get(accountId: string): Money | null;
    set(accountId: string, budget: Money | null): { readonly ok: true } | { readonly ok: false; readonly reason: string };
    /** Why the budgets cannot be read just now, or null. */
    problem(): string | null;
}
interface BudgetRow { readonly accountId: string; readonly budget: Money }
export function budgetBook(file: string): BudgetBook {
    const kept = keptList(file, 'budgets', (v): v is BudgetRow => isRecord(v) && typeof v.accountId === 'string' && isBudget(v.budget)), problem = (): string | null => (kept.get() === null ? notRead('the budgets', file) : null);
    return {
        problem,
        get: (accountId) => kept.get()?.find((r) => r.accountId === accountId)?.budget ?? null,
        set: (accountId, budget) => {
            const reason = problem();
            if (reason !== null) return no(reason);
            try { kept.set([...kept.get()!.filter((r) => r.accountId !== accountId), ...(budget === null ? [] : [{ accountId, budget }])]); return { ok: true }; } catch { return no('Genie could not write the budget down. Nothing was changed.'); }
        },
    };
}

/** For a plan: the budget on its account, and what was last read of the month. */
export const budgetOf = ({ budgets, desk }: { readonly budgets: Pick<BudgetBook, 'get'>; readonly desk: { lastCosts(accountId: string): AccountCosts | null } }) => (accountId: string): BudgetNow | null => {
    const budget = budgets.get(accountId), costs = budget && desk.lastCosts(accountId);
    return budget && { budget, spent: costs?.spent ?? null, end: costs?.end ?? null, atLeast: costs?.notRead !== undefined };
};

/** The account's month, and what of it is for each place: its service and what is the service's own. */
export function costsOf(reading: CostReading, readAt: number, places: readonly { readonly id: string; readonly own: readonly string[] }[]): AccountCosts {
    const through = [reading.asOf?.slice(0, 10), ...reading.lines.map((l) => l.day)].filter((d): d is string => typeof d === 'string' && d.slice(0, 7) === reading.to.slice(0, 7)).sort().at(-1) ?? null;
    const spent = sumMoney(reading.lines.map((l) => l.cost));
    const one = (own: readonly string[]) => {
        const mine = reading.lines.filter((l) => l.ref !== null && own.includes(l.ref.id)), days = [...new Set(mine.flatMap((l) => (l.day === null ? [] : [l.day])))].sort();
        return { spent: sumMoney(mine.map((l) => l.cost)), days: days.map((day) => mine.filter((l) => l.day === day).reduce((sum, l) => sum + Number(l.cost.amount), 0)) };
    };
    return {
        // An estimate of the provider is one of the whole month already.
        spent, ...(reading.notRead ? { notRead: reading.notRead } : {}), end: reading.kind === 'estimate' || through === null || reading.notRead ? null : monthEnd(spent, through), asOf: reading.asOf, readAt,
        places: Object.fromEntries(places.map(({ id, own }) => [id, one(own)] as const).filter(([, { spent: some }]) => some.length > 0)),
    };
}
