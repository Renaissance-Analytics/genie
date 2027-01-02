/**
 * WHAT A PLAN COSTS, AS A PERSON READS IT (Tynn #873; spec section 5.3). Pure: the prices come from the provider with each step
 * (`StepPrice`), and Genie has no price list of its own.
 *
 * A PRICE THAT IS NOT KNOWN IS NEVER 0. It is said, the sum says that it is only a part, and the plan waits for the person. Neither is an
 * amount added that costs by use, nor one currency to another.
 */

/** Money is a decimal string in the provider's currency, as the provider said it: "12.50". Never a float, never converted. */
export interface Money { readonly amount: string; readonly currency: string }

/**
 * WHAT A STEP CHANGES ON THE BILL (less is "-5.00"). `not-known` is an answer of its own: never 0, and a plan with one always waits for the
 * person, with the link to the provider's prices. `rounded`: the provider itself gives whole dollars only. `estimate`: worked out from its
 * price list. `usage`: it also costs by use, which is said and never added up. `asOf`: the ISO date the price is from. `pricesUrl` is with every
 * price: one that is stale, or whose amount cannot be read, is not known either.
 */
export type StepPrice =
    | { readonly known: true; readonly monthly: Money | null; readonly once: Money | null; readonly usage: boolean; readonly how: 'exact' | 'rounded' | 'estimate'; readonly source: string; readonly asOf: string; readonly pricesUrl: string }
    | { readonly known: false; readonly why: string; readonly pricesUrl: string };

export interface PriceSource { readonly source: string; readonly asOf: string; /** See `isStale`. */ readonly stale: boolean }
export interface Estimate {
    /** One sum for each currency, in the order they came. */
    readonly monthly: readonly Money[];
    readonly once: readonly Money[];
    readonly usage: boolean;
    /** Steps whose price is not known. More than 0: the sums are only a part. */
    readonly notKnown: number;
    /** Of what is not known, and of what may have changed since. */
    readonly pricesUrls: readonly string[];
    readonly sources: readonly PriceSource[];
}

const DAY = 86_400_000;
export const STALE_AFTER_DAYS = 60;
const AMOUNT = /^(-?)([0-9]+)(?:[.]([0-9]+))?$/;

/** The amount in units of 10^-places, exactly. Null: it is no amount. */
function units(amount: string, places: number): bigint | null {
    const found = AMOUNT.exec(amount);
    if (!found) return null;
    const value = BigInt(found[2]! + (found[3] ?? '').padEnd(places, '0'));
    return found[1] === '-' ? -value : value;
}
const placesOf = (amount: string): number => amount.split('.')[1]?.length ?? 0;

function plus(a: string, b: string): string {
    const places = Math.max(placesOf(a), placesOf(b)), sum = units(a, places)! + units(b, places)!;
    const digits = (sum < 0n ? -sum : sum).toString().padStart(places + 1, '0'), at = digits.length - places;
    return `${sum < 0n ? '-' : ''}${digits.slice(0, at)}${places > 0 ? `.${digits.slice(at)}` : ''}`;
}

const isMoney = (money: Money | null): boolean => money === null || (AMOUNT.test(money.amount) && /^[A-Z]{3}$/.test(money.currency));
const isZero = (money: Money | null): boolean => money === null || units(money.amount, placesOf(money.amount)) === 0n;

/** Known, and it says something: an amount that cannot be read, or no word at all, is no price. */
const isPrice = (price: StepPrice): price is Extract<StepPrice, { known: true }> =>
    price.known && isMoney(price.monthly) && isMoney(price.once) && (price.monthly !== null || price.once !== null || price.usage);

function sums(amounts: readonly (Money | null)[]): Money[] {
    const by = new Map<string, string>();
    for (const money of amounts) if (money) by.set(money.currency, plus(by.get(money.currency) ?? '0', money.amount));
    return [...by].map(([currency, amount]) => ({ amount, currency }));
}

/** Older than `STALE_AFTER_DAYS`, of no date that can be read, or of one still to come: more than a day ahead is no other time zone. */
export function isStale(asOf: string, now: number): boolean {
    const at = Date.parse(asOf);
    return Number.isNaN(at) || now - at > STALE_AFTER_DAYS * DAY || at - now > DAY;
}

export function estimateOf(prices: readonly StepPrice[], now: number): Estimate {
    const known = prices.filter(isPrice), sources = new Map<string, PriceSource>();
    for (const { source, asOf } of known) sources.set(JSON.stringify([source, asOf]), { source, asOf, stale: isStale(asOf, now) });
    return {
        monthly: sums(known.map((p) => p.monthly)),
        once: sums(known.map((p) => p.once)),
        usage: known.some((p) => p.usage),
        notKnown: prices.length - known.length,
        pricesUrls: [...new Set(prices.flatMap((p) => (isPrice(p) && !isStale(p.asOf, now) ? [] : [p.pricesUrl])))],
        sources: [...sources.values()],
    };
}

/**
 * WHAT A PLAN DOES TO THE BILL, for the rules (core/deploy-rules.ts). More and less are added up without their sign: what makes 0 together
 * changes the bill all the same. `notKnown`: a price nobody knows, one that is stale, what costs by use, or a 0 that is
 * rounded or worked out and may be cents. What a stale one was still counts for the amount that asks.
 */
export interface BillChange { readonly notKnown: boolean; readonly monthly: readonly Money[]; readonly once: readonly Money[] }

const size = (money: Money | null): Money | null => (money === null || isZero(money) ? null : { ...money, amount: money.amount.replace('-', '') });

export function billChange(prices: readonly StepPrice[], now: number): BillChange {
    const known = prices.filter(isPrice);
    return {
        notKnown: known.length < prices.length || known.some((p) => p.usage || isStale(p.asOf, now) || (p.how !== 'exact' && isZero(p.monthly) && isZero(p.once))),
        monthly: sums(known.map((p) => size(p.monthly))),
        once: sums(known.map((p) => size(p.once))),
    };
}

/** One sum for each currency. */
export const sumMoney = (all: readonly Money[]): Money[] => sums(all);

/** Whether the provider says that something is to be paid for it: a snapshot, a term that is not over. What only gets less is no cost. */
export const costsMore = (price: StepPrice): boolean => isPrice(price) && [price.monthly, price.once].some((money) => size(money) !== null && !money!.amount.startsWith('-'));

/** Whether a step may add to the bill; use and what is only about 0 may. A price nobody knows is not free. */
export const stepCosts = (price: StepPrice): 'yes' | 'not-known' | null => (!isPrice(price) ? 'not-known' : costsMore(price) || price.usage || (price.how !== 'exact' && isZero(price.monthly) && isZero(price.once)) ? 'yes' : null);

/** Whether it is more than `most`, a month or once. Another currency cannot be compared, so it is more. */
export function exceeds(bill: BillChange, most: Money): boolean {
    return [...bill.monthly, ...bill.once].some(({ amount, currency }) => {
        const places = Math.max(placesOf(amount), placesOf(most.amount)), limit = units(most.amount, places);
        return currency !== most.currency || limit === null || units(amount, places)! > limit;
    });
}

/** An amount that is not 0 is never shown as 0. */
export function moneyWords(money: Money): string {
    const show = (value: number): string => new Intl.NumberFormat('en-US', { style: 'currency', currency: money.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    const value = Number(money.amount);
    if (isZero(money)) return show(0);
    return show(Math.abs(value) < 0.01 ? Math.sign(value) * 0.01 : value);
}

/** More or less, in words: a sign is easily missed. */
const changeWords = (money: Money): string => `${moneyWords({ ...money, amount: money.amount.replace('-', '') })} ${money.amount.startsWith('-') ? 'less' : 'more'} a month`;

/** "+ $15.00", for a list that says once below it that this is a month. */
const changeShort = (money: Money): string => `${money.amount.startsWith('-') ? '-' : '+'} ${moneyWords({ ...money, amount: money.amount.replace('-', '') })}`;

/** What one step does to the bill. What is worked out or rounded says "about", also when it is nothing. */
export const stepPriceWords = (price: StepPrice): string => stepWords(price, changeWords);
/** The same as short as it can be said. */
export const stepPriceShort = (price: StepPrice): string => stepWords(price, changeShort);

function stepWords(price: StepPrice, change: (money: Money) => string): string {
    if (!isPrice(price)) return 'Price not known';
    const { monthly, once, usage, how } = price, about = how === 'exact' ? '' : 'About ';
    const parts = [...(isZero(monthly) ? [] : [change(monthly!)]), ...(isZero(once) ? [] : [`${moneyWords(once!)} once`])];
    if (parts.length === 0) return usage ? 'By use' : how === 'exact' ? 'No cost' : `About ${moneyWords(monthly ?? once!)}`;
    return `${about}${parts.join(', ')}${usage ? ', plus use' : ''}`;
}

/** What all of it does to the bill. The sum of what is known is never shown as if it were all. */
export function planPriceWords(prices: readonly StepPrice[]): string {
    const { monthly, once, usage, notKnown } = estimateOf(prices, 0), about = prices.some((p) => p.known && p.how !== 'exact') ? 'About ' : '';
    const parts = [...monthly.filter((m) => !isZero(m)).map(changeWords), ...once.filter((m) => !isZero(m)).map((m) => `${moneyWords(m)} once`)];
    const known = parts.length > 0 ? `${about}${parts.join(', ')}` : '';
    if (notKnown > 0) return known === '' ? 'Price not known' : `${known}, and ${notKnown} ${notKnown === 1 ? 'price' : 'prices'} not known`;
    return known === '' ? (usage ? 'Costs by use' : about === '' ? 'Nothing more a month' : 'About nothing more a month') : `${known}${usage ? ', plus use' : ''}`;
}

/** The one line: "≈ $12.00 / month (+ $5.00 once) + usage". */
export function estimateWords(estimate: Estimate): string {
    const { monthly, once, usage, notKnown } = estimate, list = (all: readonly Money[]): string => all.map(moneyWords).join(' + ');
    const amount = monthly.length > 0
        ? `≈ ${list(monthly)} / month${once.length > 0 ? ` (+ ${list(once)} once)` : ''}`
        : once.length > 0 ? `≈ ${list(once)} once` : '';
    const sum = amount === '' ? (usage ? '+ usage' : '') : `${amount}${usage ? ' + usage' : ''}`;
    if (notKnown === 0) return sum === '' ? 'No price' : sum;
    return sum === '' ? 'Price not known' : `${sum}, and ${notKnown} ${notKnown === 1 ? 'price' : 'prices'} not known`;
}

/** Where it is from and of when: one line for each source. */
export const sourceWords = (source: PriceSource): string => `${source.source}, ${Number.isNaN(Date.parse(source.asOf)) ? 'date not known' : source.asOf.slice(0, 10)}${source.stale ? ': prices may be stale' : ''}`;
