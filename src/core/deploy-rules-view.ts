import type { DeployPage, PagePlace, PageRules, RulesOf } from './deploy-page.js';
import { exceeds, moneyWords, type Money } from './deploy-estimate.js';
import { DEEDS, EACH_PLAN, LOOSER_WORDS, USUAL, type Deed, type DeployRules, type Leave, type OwnRules, type RuleName } from './deploy-rules.js';

/**
 * THE RULES PAGE, WORKED OUT (Tynn #883; pictures g1 to g3, picked by the owner, 2026-12-30). What holds at a place, where it was set, what
 * the wider place says, and whether a change lets agents do more than before: that one holds only after the person allowed it.
 */
export type Over = DeployRules['over'];
export type RuleValue = Leave | Over;
export const LEAVE_WORDS: Readonly<Record<Leave, string>> = { alone: 'Alone', ask: 'Ask me', never: 'Never' };

/** One place that rules can be set for, and what it is called in a sentence. */
export interface RuleLayer { readonly of: RulesOf['of']; readonly name: string; readonly own: OwnRules }
export interface Holds<V extends RuleValue> {
    readonly now: V;
    /** It was set at the place looked at. */
    readonly here: boolean;
    /** What the place it comes from is called: "engines", "the workspace". */
    readonly from: string;
    /** What would hold without the place's own rule, and by whom. */
    readonly wider: { readonly value: V; readonly name: string };
}

export const placeName = (place: Pick<PagePlace, 'name' | 'environment'>): string => (place.environment === null ? place.name : `${place.name}, ${place.environment}`);
export const sameRulesOf = (a: RulesOf, b: RulesOf): boolean => (a.of === 'repo' ? b.of === 'repo' && a.repo === b.repo : a.of === 'place' ? b.of === 'place' && a.placeId === b.placeId : b.of === 'workspace');
const isSet = (own: OwnRules): boolean => own.notKnown !== undefined || own.over !== undefined || Object.keys(own.deeds ?? {}).length > 0;

/** The repositories that rules can be set for: the workspace's, and those only a service names. */
export function ruleRepos(page: Pick<DeployPage, 'repos' | 'places'>): readonly { readonly url: string; readonly name: string }[] {
    const all = new Map<string, string>();
    for (const { url, name } of page.repos) if (url !== null) all.set(url, name);
    for (const { repo } of page.places) if (repo !== null && !all.has(repo.url)) all.set(repo.url, repo.name);
    return [...all].map(([url, name]) => ({ url, name }));
}

/** The place itself, or the workspace when it is not there any more. */
export function rulesPlace(page: Pick<DeployPage, 'repos' | 'places'>, of: RulesOf): RulesOf {
    if (of.of === 'repo') return ruleRepos(page).some((repo) => repo.url === of.repo) ? of : { of: 'workspace' };
    if (of.of === 'place') return page.places.some((place) => place.id === of.placeId) ? of : { of: 'workspace' };
    return of;
}

/** From the widest to the place itself. Null: the rules cannot be read. */
export function ruleLayers(page: Pick<DeployPage, 'repos' | 'places' | 'rules'>, of: RulesOf): readonly RuleLayer[] | null {
    const { rules } = page;
    if (rules === null) return null;
    const place = of.of === 'place' ? page.places.find((one) => one.id === of.placeId) : undefined, url = of.of === 'repo' ? of.repo : place?.repo?.url;
    return [
        { of: 'workspace', name: 'the workspace', own: rules.workspace },
        ...(url === undefined ? [] : [{ of: 'repo' as const, name: ruleRepos(page).find((repo) => repo.url === url)?.name ?? url, own: rules.repos[url] ?? {} }]),
        ...(place === undefined ? [] : [{ of: 'place' as const, name: placeName(place), own: rules.places[place.id] ?? {} }]),
    ];
}

const valueIn = (own: OwnRules, rule: RuleName): RuleValue | undefined => (rule === 'over' ? own.over : rule === 'notKnown' ? own.notKnown : own.deeds?.[rule]);
const usual = (rule: RuleName): RuleValue => (rule === 'over' ? USUAL.over : rule === 'notKnown' ? USUAL.notKnown : USUAL.deeds[rule]);

export function ruleAt(layers: readonly RuleLayer[], rule: 'over'): Holds<Over>;
export function ruleAt(layers: readonly RuleLayer[], rule: Exclude<RuleName, 'over'>): Holds<Leave>;
export function ruleAt(layers: readonly RuleLayer[], rule: RuleName): Holds<RuleValue>;
export function ruleAt(layers: readonly RuleLayer[], rule: RuleName): Holds<RuleValue> {
    const closest = (among: readonly RuleLayer[]): { readonly value: RuleValue; readonly name: string } => {
        const layer = among.findLast(({ own }) => valueIn(own, rule) !== undefined);
        return layer === undefined ? { value: usual(rule), name: 'the workspace' } : { value: valueIn(layer.own, rule)!, name: layer.name };
    };
    const now = closest(layers), mine = layers.at(-1);
    return { now: now.value, here: mine !== undefined && valueIn(mine.own, rule) !== undefined, from: now.name, wider: closest(layers.slice(0, -1)) };
}

/** The place's own rules once this one is set there. */
export function ownWith(own: OwnRules, rule: RuleName, value: RuleValue): OwnRules {
    if (rule === 'over') return { ...own, over: value as Over };
    return rule === 'notKnown' ? { ...own, notKnown: value as Leave } : { ...own, deeds: { ...own.deeds, [rule]: value as Leave } };
}
/** The place's own rules once it takes the wider one again for this. */
export function ownWithout(own: OwnRules, rule: RuleName): OwnRules {
    const { deeds, notKnown, over } = own, left = Object.fromEntries(Object.entries(deeds ?? {}).filter(([deed]) => deed !== rule)) as Partial<Record<Deed, Leave>>;
    return { ...(Object.keys(left).length === 0 ? {} : { deeds: left }), ...(notKnown === undefined || rule === 'notKnown' ? {} : { notKnown }), ...(over === undefined || rule === 'over' ? {} : { over }) };
}

const STRICT: Readonly<Record<Leave, number>> = { alone: 0, ask: 1, never: 2 };
const MAY_ASK = 'Agents can then ask you for it. Nothing is done before you say yes.';
const more = (amount: Money): string => `Agents can change the bill by up to ${moneyWords(amount)}, a month or once, and this rule does not stop them. ${EACH_PLAN}`;

/** What can happen that could not before. Null: the change lets nobody do more, so it holds at once. */
export function looserWords(rule: RuleName, was: RuleValue, to: RuleValue): string | null {
    if (typeof was === 'string' || typeof to === 'string') {
        if (typeof was !== 'string' || typeof to !== 'string' || STRICT[to] >= STRICT[was]) return null;
        return to === 'alone' && rule !== 'destroy' ? LOOSER_WORDS[rule] : MAY_ASK;
    }
    // At "Alone" it held nothing back, whatever the amount.
    if (was.then === 'alone') return null;
    if (to.then === 'alone') return LOOSER_WORDS.over;
    // Another currency cannot be compared, so it counts as more.
    const words = [...(exceeds({ notKnown: false, monthly: [to.amount], once: [] }, was.amount) ? [more(to.amount)] : []), ...(STRICT[to.then] < STRICT[was.then] ? [MAY_ASK] : [])];
    return words.length === 0 ? null : words.join(' ');
}

const RULES: readonly RuleName[] = [...DEEDS, 'over', 'notKnown'];
/** What of a place's own rules lets agents do more than at the start. */
export function looserOf(own: OwnRules): readonly { readonly rule: RuleName; readonly value: RuleValue; readonly words: string }[] {
    return RULES.flatMap((rule) => { const value = valueIn(own, rule), words = value === undefined ? null : looserWords(rule, usual(rule), value); return value === undefined || words === null ? [] : [{ rule, value, words }]; });
}
/** One rule for the person to allow again. */
export interface RuleAgain { readonly of: RulesOf; readonly name: string; readonly rule: RuleName; readonly value: RuleValue; readonly words: string }
export function rulesAgain(page: Pick<DeployPage, 'repos' | 'places'>, found: PageRules): readonly RuleAgain[] {
    const each = (of: RulesOf, name: string, own: OwnRules | undefined): RuleAgain[] => looserOf(own ?? {}).map((one) => ({ of, name, ...one }));
    return [
        ...each({ of: 'workspace' }, 'The whole workspace', found.workspace),
        ...ruleRepos(page).flatMap(({ url, name }) => each({ of: 'repo', repo: url }, name, found.repos[url])),
        ...page.places.flatMap((place) => each({ of: 'place', placeId: place.id }, place.repo === null ? placeName(place) : `${place.repo.name}: ${placeName(place)}`, found.places[place.id])),
    ];
}

const overWords = ({ amount, then }: Over): string => `${LEAVE_WORDS[then]} over ${moneyWords(amount)}`;
export const valueWords = (value: RuleValue): string => (typeof value === 'string' ? LEAVE_WORDS[value] : overWords(value));
/** Where it comes from, for the line under a rule. At the workspace itself there is nothing to say. */
export function fromWords(layers: readonly RuleLayer[], holds: Holds<RuleValue>): string | null {
    if (layers.length < 2) return null;
    return holds.here ? `Set here, ${holds.wider.name} says ${valueWords(holds.wider.value)}` : `From ${holds.from}`;
}

/** What was typed as an amount of money. Null: it is none. */
export function typedAmount(amount: string, currency: string): Money | null {
    const text = amount.trim(), of = currency.trim().toUpperCase();
    return /^[0-9]+(?:[.][0-9]+)?$/.test(text) && /^[A-Z]{3}$/.test(of) ? { amount: text, currency: of } : null;
}

/** The places with rules of their own, for the way there from the workspace's. */
export function ownPlaces(page: Pick<DeployPage, 'repos' | 'places' | 'rules'>): readonly { readonly of: RulesOf; readonly name: string }[] {
    const { rules } = page;
    if (rules === null) return [];
    return [
        ...ruleRepos(page).filter(({ url }) => isSet(rules.repos[url] ?? {})).map(({ url, name }) => ({ of: { of: 'repo' as const, repo: url }, name })),
        ...page.places.filter(({ id }) => isSet(rules.places[id] ?? {})).map((place) => ({ of: { of: 'place' as const, placeId: place.id }, name: placeName(place) })),
    ];
}

/** What the rules on prices do to a kind of step that agents may do alone. Null: none may, so there is nothing to explain. */
export function priceWords(layers: readonly RuleLayer[]): { readonly deed: Deed; readonly leave: 'ask' | 'never' } | null {
    const leave = ruleAt(layers, 'notKnown').now, deed = DEEDS.find((one) => one !== 'tidy' && ruleAt(layers, one).now === 'alone');
    return deed === undefined || leave === 'alone' ? null : { deed, leave };
}
