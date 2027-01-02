import { overBudget, type BudgetNow } from './deploy-budget.js';
import { keyLines, keysSaid, type KeyLine, type KeysRead } from './deploy-keys.js';
import { CLOUD_NAMES, type CloudName } from './deploy-account.js';
import { quote, quoted, seen } from './deploy-words.js';
import { planPriceWords, estimateOf, sourceWords, stepCosts, stepPriceShort, stepPriceWords, type StepPrice } from './deploy-estimate.js';

/**
 * A DEPLOYMENT PLAN AS THE PERSON READS IT (Tynn #874): the same on the Deck, in a notice, on the phone and on the Deployment tab. Pure, and
 * in words, so no window works anything out again. It holds no secret: a plan has none (main/deploy-runner.ts). In a sentence, what somebody
 * else wrote stands in “ ” (deploy-words.ts).
 */

/** Its own prefix on the Deck: the approval queue holds none of these, so nothing that resolves that queue can approve a plan. */
export const DEPLOY_DECK_PREFIX = 'deploy_';
export const DEPLOY_APPROVE = 'approve';
export const DEPLOY_REJECT = 'reject';
/** Approve, and from then on Genie manages the service. `DEPLOY_APPROVE` alone is always this one time only. */
export const DEPLOY_APPROVE_MANAGE = 'approve-manage';

export { CLOUD_NAMES, type CloudName };

export interface DeployStepView {
    readonly icon: string;
    /** "Make database". */
    readonly does: string;
    readonly name: string;
    readonly detail: string | null;
    /** "$15.00 more a month"; and `short`, "+ $15.00". */
    readonly price: string;
    readonly short: string;
    readonly destroys: boolean;
    /** Whether it may add to the bill. An older host sends none. */
    readonly costs?: 'yes' | 'not-known' | null;
    /** What goes with it, and what else it brings about. */
    readonly also: readonly string[];
    /** What was asked for and is sent by it: each command, field and variable with its value. An older host sends none. */
    readonly sets?: readonly string[];
}
export interface DeployPlanView {
    readonly provider: CloudName;
    readonly account: string;
    readonly service: string;
    readonly environment: string | null;
    /** Whose code runs there: repository, branch and folder. Null: it is not known, or nothing of it runs. An older host sends none. */
    readonly from?: string | null;
    /** The commit is not on the branch, or Genie could not see whether it is. */
    readonly fromDoubt?: boolean;
    readonly steps: readonly DeployStepView[];
    /** All of it on the bill. */
    readonly price: string;
    /** It goes over the budget of its account: how far. Null: it does not, or that is not known. An older host sends none. */
    readonly budget?: string | null;
    /** Where the prices are from, and of when. */
    readonly sources: readonly string[];
    readonly pricesUrls: readonly string[];
    /** What only the person can do, at the provider's page. */
    readonly first: readonly { readonly what: string; readonly pageUrl: string | null }[];
    /** What the provider's own trial run said. */
    readonly trial: string | null;
    /** Why it waits. */
    readonly why: string;
    /** What looks like a key in it: file, line and kind; and what was not looked through. `found`: whether there is one at all. */
    readonly keys: { readonly looked: boolean; readonly found?: boolean; readonly lines: readonly string[]; /** The same, each with what it is. An older host sends none. */ readonly said?: readonly KeyLine[] } | null;
    /** A service that was there already and that Genie does not manage: what is done now, and what the person may let go on from now. */
    readonly manage: { readonly now: string; readonly on: string; readonly means: string } | null;
    /** The names to type before it can be approved: data that would be lost. */
    readonly type: readonly string[];
    /** Those of them that may hold data: the plan does not say. An older host sends none. */
    readonly mayHold?: readonly string[];
}

/**
 * One thing that was asked for and that a step sends (Tynn #875), said by the host from what was asked, never by the provider's part. `value`
 * null: it is hidden, and `hidden` says why: it is marked as a secret, it looks like a key, or Genie does not have it any more. `from`: the
 * agent that gave it; null: the person.
 */
export type Shown = ({ readonly what: 'build' | 'start' } | { readonly what: 'field' | 'variable'; readonly name: string }) & { /** The worker beside it that it is for. */ readonly of?: string } & ({ readonly value: string } | { readonly value: null; readonly hidden: 'secret' | 'looks' | 'gone'; readonly from: string | null });
/** Which code it puts there, as Genie saw it at the repository. `before`: a version that was deployed there already. `commit` null: it is not known. */
export interface CodeRead { readonly commit: string | null; readonly on: 'branch' | 'not' | 'unknown' | 'before' }

/** What of a step is read here; main/deploy-provider.ts `ProviderStep` has more. */
interface StepRead {
    readonly kind: 'create' | 'update' | 'destroy' | 'deploy' | 'rollback' | 'set-env' | 'set-budget';
    readonly resource: { readonly kind: string; readonly name: string };
    readonly detail?: string;
    readonly loses?: string;
    readonly alsoMeans?: readonly string[];
    readonly shows?: readonly Shown[];
    readonly price: StepPrice;
}
export interface DeployPlanRead {
    readonly target: { readonly provider: CloudName; readonly account: string; readonly service: string; readonly environment: string | null; readonly repo: { readonly url: string; readonly branch: string; readonly folder: string | null } | null; readonly deployedBefore: boolean };
    readonly steps: readonly StepRead[];
    readonly first: DeployPlanView['first'];
    readonly trial: string | null;
    readonly why: string;
    readonly type: readonly string[];
    readonly mayHold?: readonly string[];
    readonly keys?: KeysRead | undefined;
    readonly budget?: BudgetNow | null;
    readonly code?: CodeRead | undefined;
    /** The service is not managed by Genie, and the person can let it. `means`: what the rules let agents do from then on. */
    readonly unmanaged?: { readonly means: string } | undefined;
}

const DOES: Readonly<Record<StepRead['kind'], readonly [icon: string, words: string]>> = {
    create: ['plus', 'Make'], update: ['settings', 'Change'], destroy: ['trash-2', 'Destroy'], deploy: ['rocket', 'Deploy'],
    rollback: ['undo-2', 'Go back to an older version of'], 'set-env': ['key-round', 'Set'], 'set-budget': ['gauge', 'Set a budget for'],
};
/** A kind this Genie knows; a file of another Genie's may hold one that it does not. */
export const isStepKind = (kind: unknown): boolean => typeof kind === 'string' && Object.hasOwn(DOES, kind);
/** A deploy and a variable say what they are by themselves. */
const NAMES_KIND: ReadonlySet<StepRead['kind']> = new Set(['create', 'update', 'destroy']);

/** The address as it is read: without how it is reached, and never cut. */
export const addressWords = (url: string): string => quote(url.replace(/^[a-z]+:[/][/]/i, '').replace(/^[^@/]*@/, '').replace(/^([^/:]+):(?![0-9]+[/])/, '$1/').replace(/[.]git$/, ''));
/** Whose code it is. The branch is named as where it is from only when Genie saw the commit there; the whole commit when it did not. */
function fromWords(repo: DeployPlanRead['target']['repo'], code: CodeRead | undefined): { readonly says: string; readonly doubt: boolean } | null {
    if (repo === null) return code?.commit ? { says: `Commit ${code.commit}. Genie does not know its repository.`, doubt: true } : null;
    const { url, branch, folder } = repo, from = `From ${addressWords(url)}`, inside = folder === null || folder === '' ? '' : `, folder ${quote(folder)}`;
    if (code === undefined) return { says: `${from}${inside}`, doubt: false };
    if (code.on === 'before') return { says: `${from}${inside}, as it was deployed before`, doubt: false };
    if (code.commit === null) return { says: `${from}${inside}. Genie could not see which commit branch ${quote(branch)} has.`, doubt: true };
    if (code.on === 'branch') return { says: `${from}, branch ${quote(branch)}${inside}, commit ${code.commit.slice(0, 7)}`, doubt: false };
    return { says: `${from}${inside}, commit ${code.commit}. ${code.on === 'not' ? `It is not on branch ${quote(branch)}.` : `Genie could not see whether it is on branch ${quote(branch)}.`}`, doubt: true };
}

const HIDDEN = { secret: 'It is a secret.', looks: 'It looks like a key.' } as const;
function shownWords(shown: Shown, alone: string | null): string {
    const whose = shown.of === undefined ? '' : ` of ${quote(shown.of)}`;
    const name = shown.what === 'build' ? 'Build command' : shown.what !== 'field' && shown.what !== 'variable' ? 'Start command' : shown.what === 'variable' && shown.name === alone ? 'Value' : `${shown.what === 'field' ? 'Field' : 'Variable'} ${quote(shown.name)}`;
    if (shown.value !== null) return `${name}${whose}: ${shown.value === '' ? 'empty' : quote(shown.value)}`;
    return shown.hidden === 'gone' ? `${name}${whose}: hidden. Genie does not have it any more.` : `${name}${whose}: hidden. ${HIDDEN[shown.hidden]} ${shown.from === null ? 'You typed it.' : `${quote(shown.from)} gave it.`}`;
}

export function deployPlanView({ target, steps, first, trial, why, type, mayHold = [], keys, code, unmanaged, budget }: DeployPlanRead, now: number): DeployPlanView {
    const prices = steps.map((step) => step.price), estimate = estimateOf(prices, now), lines = keyLines(keys), from = steps.every((step) => step.kind === 'destroy') ? null : fromWords(target.repo, code);
    return {
        provider: target.provider, account: target.account, service: target.service, environment: target.environment,
        from: from?.says ?? null, fromDoubt: from?.doubt ?? false,
        steps: steps.map(({ kind, resource, detail, loses, alsoMeans, shows = [], price }) => ({
            icon: DOES[kind][0], does: `${DOES[kind][1]}${NAMES_KIND.has(kind) ? ` ${resource.kind}` : ''}`, name: resource.name, detail: detail ?? null,
            price: stepPriceWords(price), short: stepPriceShort(price), destroys: kind === 'destroy', costs: stepCosts(price), also: [...(loses === undefined ? [] : [loses]), ...(alsoMeans ?? [])],
            sets: shows.map((one) => shownWords(one, kind === 'set-env' && shows.length === 1 ? resource.name : null)),
        })),
        price: planPriceWords(prices), budget: budget ? overBudget(prices, budget) : null, sources: estimate.sources.map(sourceWords), pricesUrls: estimate.pricesUrls, first, trial: trial === null ? null : seen(trial, true), why, type, mayHold, keys: keys === undefined || lines.length === 0 ? null : { looked: keys.looked, found: keys.looked && keys.found.some((k) => !k.own), lines, said: keysSaid(keys) },
        manage: unmanaged === undefined ? null : { now: deployTitle({ target, steps }, null, false), on: `From now on Genie manages ${quote(target.service)}`, means: unmanaged.means },
    };
}

/** One line for all of it. `who`: null is the person. `cleansUp`: 'unknown' when nobody knows how that deploy ended. */
export function deployTitle({ target, steps }: { readonly target: Pick<DeployPlanRead['target'], 'service' | 'environment' | 'deployedBefore'>; readonly steps: DeployPlanRead['steps'] }, who: string | null, cleansUp: boolean | 'unknown'): string {
    const { service, environment, deployedBefore } = target, [only] = steps, one = steps.length === 1 && only ? only.kind : null;
    // Of several steps: what they come to, where nothing ran there before.
    const first = deployedBefore ? 'change' : steps.some((step) => step.kind === 'deploy') ? 'deploy' : steps.some((step) => step.kind === 'create' && (step.resource.kind === 'app' || step.resource.kind === 'environment')) ? 'make' : 'change';
    if (cleansUp) return `Clean up after the ${cleansUp === 'unknown' ? '' : 'failed '}deploy of ${quote(service)}`;
    const does = steps.every((step) => step.kind === 'destroy') ? `destroy ${quoted(steps.map((step) => step.resource.name))}`
        : one === 'deploy' ? `deploy ${quote(service)} ${deployedBefore ? 'again' : 'for the first time'}`
        : one === 'rollback' ? `put an older version of ${quote(service)} live`
        : `${first === 'deploy' ? `deploy ${quote(service)} for the first time` : `${first} ${quote(service)}`}${environment === null ? '' : `, ${quote(environment)}`}`;
    return who === null ? `${does[0]!.toUpperCase()}${does.slice(1)}` : `${who} wants to ${does}`;
}

/** Each step in one line, for what draws no card of a plan: a window of an older Genie, a notice of the system. */
export const deployLines = (view: DeployPlanView): { readonly text: string }[] => [
    ...view.steps.map((step) => ({ text: [`${step.does} ${quote(step.name)}`, step.detail, ...(step.sets ?? []), ...step.also, step.price].filter((part) => part !== null && part !== '').map((part) => part!.replace(/[.]$/, '')).join('. ') })),
    { text: [view.price, ...view.sources].join('. ') },
    ...(view.budget ? [{ text: view.budget }] : []),
    ...(view.from ? [{ text: view.from }] : []),
    ...(view.keys?.lines ?? []).map((text) => ({ text })),
    { text: view.why },
    ...(view.manage ? [{ text: view.manage.now }, { text: `${view.manage.on}. ${view.manage.means}` }] : []),
];
