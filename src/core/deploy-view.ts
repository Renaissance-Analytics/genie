import { keyLines, type KeysRead } from './deploy-keys.js';
import { CLOUD_NAMES, type CloudName } from './deploy-account.js';
import { quote, quoted } from './deploy-words.js';
import { planPriceWords, estimateOf, sourceWords, stepPriceShort, stepPriceWords, type StepPrice } from './deploy-estimate.js';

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
    /** What goes with it, and what else it brings about. */
    readonly also: readonly string[];
}
export interface DeployPlanView {
    readonly provider: CloudName;
    readonly account: string;
    readonly service: string;
    readonly environment: string | null;
    /** Whose code runs there: repository, branch and folder. Null: it is not known, or nothing of it runs. An older host sends none. */
    readonly from?: string | null;
    readonly steps: readonly DeployStepView[];
    /** All of it on the bill. */
    readonly price: string;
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
    readonly keys: { readonly looked: boolean; readonly found?: boolean; readonly lines: readonly string[] } | null;
    /** A service that was there already and that Genie does not manage: what is done now, and what the person may let go on from now. */
    readonly manage: { readonly now: string; readonly on: string; readonly means: string } | null;
    /** The names to type before it can be approved: data that would be lost. */
    readonly type: readonly string[];
}

/** What of a step is read here; main/deploy-provider.ts `ProviderStep` has more. */
interface StepRead {
    readonly kind: 'create' | 'update' | 'destroy' | 'deploy' | 'rollback' | 'set-env' | 'set-budget';
    readonly resource: { readonly kind: string; readonly name: string };
    readonly detail?: string;
    readonly loses?: string;
    readonly alsoMeans?: readonly string[];
    readonly price: StepPrice;
}
export interface DeployPlanRead {
    readonly target: { readonly provider: CloudName; readonly account: string; readonly service: string; readonly environment: string | null; readonly repo: { readonly url: string; readonly branch: string; readonly folder: string | null } | null; readonly deployedBefore: boolean };
    readonly steps: readonly StepRead[];
    readonly first: DeployPlanView['first'];
    readonly trial: string | null;
    readonly why: string;
    readonly type: readonly string[];
    readonly keys?: KeysRead | undefined;
    /** The service is not managed by Genie. `means`: what the rules let agents do once it is. `commit`: the one that is deployed. */
    readonly unmanaged?: { readonly means: string; readonly commit: string | null } | undefined;
}

const DOES: Readonly<Record<StepRead['kind'], readonly [icon: string, words: string]>> = {
    create: ['plus', 'Make'], update: ['settings', 'Change'], destroy: ['trash-2', 'Destroy'], deploy: ['rocket', 'Deploy'],
    rollback: ['undo-2', 'Go back to an older version of'], 'set-env': ['key-round', 'Set'], 'set-budget': ['gauge', 'Set a budget for'],
};
/** A deploy and a variable say what they are by themselves. */
const NAMES_KIND: ReadonlySet<StepRead['kind']> = new Set(['create', 'update', 'destroy']);

/** The address as it is read: without how it is reached, and never cut. */
function fromWords({ url, branch, folder }: NonNullable<DeployPlanRead['target']['repo']>): string {
    const at = url.replace(/^[a-z]+:[/][/]/i, '').replace(/^[^@/]*@/, '').replace(/^([^/:]+):(?![0-9]+[/])/, '$1/').replace(/[.]git$/, '');
    return `From ${quote(at)}, branch ${quote(branch)}${folder === null || folder === '' ? '' : `, folder ${quote(folder)}`}`;
}

export function deployPlanView({ target, steps, first, trial, why, type, keys, unmanaged }: DeployPlanRead, now: number): DeployPlanView {
    const prices = steps.map((step) => step.price), estimate = estimateOf(prices, now), lines = keyLines(keys);
    return {
        provider: target.provider, account: target.account, service: target.service, environment: target.environment,
        from: target.repo === null || steps.every((step) => step.kind === 'destroy') ? null : fromWords(target.repo),
        steps: steps.map(({ kind, resource, detail, loses, alsoMeans, price }) => ({
            icon: DOES[kind][0], does: `${DOES[kind][1]}${NAMES_KIND.has(kind) ? ` ${resource.kind}` : ''}`, name: resource.name, detail: detail ?? null,
            price: stepPriceWords(price), short: stepPriceShort(price), destroys: kind === 'destroy', also: [...(loses === undefined ? [] : [loses]), ...(alsoMeans ?? [])],
        })),
        price: planPriceWords(prices), sources: estimate.sources.map(sourceWords), pricesUrls: estimate.pricesUrls, first, trial, why, type, keys: keys === undefined || lines.length === 0 ? null : { looked: keys.looked, found: keys.looked && keys.found.some((k) => !k.own), lines },
        manage: unmanaged === undefined ? null : { now: unmanaged.commit === null ? deployTitle({ target, steps }, null, false) : `Deploy ${unmanaged.commit.slice(0, 7)} to ${quote(target.service)}`, on: `From now on Genie manages ${quote(target.service)}`, means: unmanaged.means },
    };
}

/** One line for all of it. `who`: null is the person. `cleansUp`: 'unknown' when nobody knows how that deploy ended. */
export function deployTitle({ target, steps }: { readonly target: Pick<DeployPlanRead['target'], 'service' | 'environment' | 'deployedBefore'>; readonly steps: DeployPlanRead['steps'] }, who: string | null, cleansUp: boolean | 'unknown'): string {
    const { service, environment, deployedBefore } = target, [only] = steps, one = steps.length === 1 && only ? only.kind : null;
    if (cleansUp) return `Clean up after the ${cleansUp === 'unknown' ? '' : 'failed '}deploy of ${quote(service)}`;
    const does = steps.every((step) => step.kind === 'destroy') ? `destroy ${quoted(steps.map((step) => step.resource.name))}`
        : one === 'deploy' ? `deploy ${quote(service)} ${deployedBefore ? 'again' : 'for the first time'}`
        : one === 'rollback' ? `put an older version of ${quote(service)} live`
        : `change ${quote(service)}${environment === null ? '' : `, ${quote(environment)}`}`;
    return who === null ? `${does[0]!.toUpperCase()}${does.slice(1)}` : `${who} wants to ${does}`;
}

/** Each step in one line, for what draws no card of a plan: a window of an older Genie, a notice of the system. */
export const deployLines = (view: DeployPlanView): { readonly text: string }[] => [
    ...view.steps.map((step) => ({ text: [`${step.does} ${quote(step.name)}`, step.detail, ...step.also, step.price].filter((part) => part !== null && part !== '').map((part) => part!.replace(/[.]$/, '')).join('. ') })),
    { text: [view.price, ...view.sources].join('. ') },
    ...(view.from ? [{ text: view.from }] : []),
    ...(view.keys?.lines ?? []).map((text) => ({ text })),
    { text: view.why },
    ...(view.manage ? [{ text: view.manage.now }, { text: `${view.manage.on}. ${view.manage.means}` }] : []),
];
