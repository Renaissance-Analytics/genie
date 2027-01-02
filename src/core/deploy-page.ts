import type { AccountWarning, CapabilityReading, CloudName, ConnectHow } from './deploy-account.js';
import { moneyWords, sumMoney, type Money } from './deploy-estimate.js';
import type { Stack } from './deploy-stack.js';
import type { OwnRules } from './deploy-rules.js';
import { deployLines, type DeployPlanView } from './deploy-view.js';

/**
 * THE DEPLOYMENT TAB, AS ITS HOST TELLS IT (Tynn #883). `page` is what the host has by itself and answers at once; what a provider has to be
 * asked for (how a service is, what it costs, a log) is asked for each by itself, so a provider that does not answer holds up nothing else.
 *
 * It holds no sign-in. A key goes one way, into `act`, and never comes back.
 */
export type Said<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly reason: string };

/** One repository of the workspace. `url` null: it has no address that Genie can read. */
export interface PageRepo { readonly name: string; readonly url: string | null; readonly branch: string | null }
export interface PageAccount {
    readonly id: string;
    readonly provider: CloudName;
    readonly label: string;
    readonly how: ConnectHow;
    readonly status: 'ok' | 'sign-in-again';
    /** Its sign-in is for this other account now. */
    readonly other: string | null;
    readonly may: readonly CapabilityReading[];
    readonly warnings: readonly AccountWarning[];
    readonly expiresAt: string | null;
    readonly workspaces: readonly string[];
    /** The provider tells Genie what it costs. */
    readonly costs: boolean;
    /** What the person wants it to cost a month at most. Genie tells them, and stops nothing. */
    readonly budget?: Money | null;
}
export interface PagePlace {
    readonly id: string;
    readonly accountId: string;
    readonly provider: CloudName;
    readonly name: string;
    readonly environment: string | null;
    /** `name` and `url`: as the workspace has them, so the rules of a repository are found by its address; else its own address and the end of it. */
    readonly repo: { readonly name: string; readonly url: string; readonly branch: string; readonly folder: string | null } | null;
    /** It is at the provider. */
    readonly made: boolean;
    /** Of one that was there already and that Genie manages: since when. `null`: Genie made it, or does not manage it. */
    readonly managed: { readonly since: number; readonly by: string } | null;
    /** It was there already and Genie does not manage it: each change asks. */
    readonly unmanaged: boolean;
    /** What is done to it now. */
    readonly working: boolean;
    /** What it is, as it was last asked for here. Null: not known. */
    readonly kind: ServiceKind | null;
}
/** A plan that waits for the person. */
export interface PagePlan { readonly id: string; readonly placeId: string; readonly at: number; readonly title: string; readonly said: string | null; readonly mine: boolean; /** The agent of this workspace that asked for it, by name. */ readonly agent: string | null; readonly view: DeployPlanView }
/** How the last plan of a place ended, while it did not end well. */
export interface PageEnded { readonly placeId: string; readonly at: number; readonly state: 'failed' | 'unknown'; readonly said: string }

export type PageWay =
    | { readonly how: 'browser'; readonly allows: string }
    | { readonly how: 'tool'; readonly allows: string }
    | { readonly how: 'key'; readonly allows: string; readonly pageUrl: string; readonly scopes: readonly string[] };
/** `variables`: one sentence where the provider keeps them otherwise than a person would think. */
export interface PageProvider { readonly provider: CloudName; readonly ways: readonly PageWay[]; readonly variables: string | null; /** They are not sent from here: no field for them. */ readonly noVariables?: true; /** Whether a worker can stand beside a site there. Null: it is not offered. */ readonly workers?: { readonly can: true } | { readonly can: false; readonly why: string } | null; /** What it does not run, by what runs it: why, in words. */ readonly cannotRun?: Readonly<Record<string, string>>; /** What is said where only the repository's own container makes it run there. */ readonly container?: string | null }
/** A sign-in under way in the browser, or how the last one ended. */
export type PageConnecting =
    | { readonly state: 'waiting'; readonly provider: CloudName }
    | { readonly state: 'done'; readonly provider: CloudName; readonly accountId: string }
    | { readonly state: 'failed'; readonly provider: CloudName; readonly reason: string };

/** What was set at each place itself. Null: the rules cannot be read, and agents ask for everything. */
export interface PageRules { readonly workspace: OwnRules; readonly repos: Readonly<Record<string, OwnRules>>; readonly places: Readonly<Record<string, OwnRules>> }

export interface DeployPage {
    readonly places: readonly PagePlace[];
    readonly accounts: readonly PageAccount[];
    readonly repos: readonly PageRepo[];
    /** Why it is not known which they are. Null: it is. */
    readonly reposProblem: string | null;
    readonly plans: readonly PagePlan[];
    readonly ended: readonly PageEnded[];
    readonly providers: readonly PageProvider[];
    /** Every workspace of this Genie, for who may use an account. */
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    readonly connecting: PageConnecting | null;
    readonly rules: PageRules | null;
    /** Why none of them counts. Null: they do. */
    readonly rulesWhy: 'stopped' | 'elsewhere' | 'keychain' | 'file' | null;
    /** What stands there and does not count, until the person has gone through it again. Null: nothing of the kind. */
    readonly rulesFound: PageRules | null;
    /** The accounts cannot be read just now: why. */
    readonly problem: string | null;
}
export type PageReply = Said<{ readonly page: DeployPage; /** This window is at the host's own computer: a sign-in in the browser opens where the person sits. */ readonly here: boolean; /** Shared with this one workspace alone: it sees how its places are, and no more. */ readonly guest: boolean; /** The owner of that computer, here or at another of theirs: nobody else changes anything. */ readonly owner: boolean }>;

export type Light = 'green' | 'amber' | 'red' | 'grey';
export interface SeenDeploy { readonly id: string; readonly commit: string | null; readonly state: 'waiting' | 'building' | 'live' | 'failed' | 'cancelled' | 'replaced' | 'unknown'; readonly at: number | null; readonly why: string | null; readonly goBack: boolean }
/** A place, as its provider tells it. A part the provider did not give is not known, with why. */
export interface PlaceNow {
    readonly health: { readonly state: Light; readonly why: string; readonly at: number };
    readonly deploys: readonly SeenDeploy[] | null;
    readonly url: string | null;
    readonly pageUrl: string | null;
    readonly logs: { readonly build: boolean; readonly run: boolean };
    /** What can be destroyed: itself and what is its own there. */
    readonly own: readonly { readonly id: string; readonly kind: string; readonly name: string }[];
    /** Its site and a worker of it run different commits. `commit`: what one press brings them all to. */
    readonly apart?: { readonly commit: string; readonly says: string } | null;
}
export interface LogLines { readonly lines: readonly { readonly at: number | null; readonly text: string }[]; readonly next: string | null }

/** An account's month so far. `places`: what of it is known to be for one place, by the place's id; `days`: day by day, oldest first. */
export interface AccountCosts {
    readonly spent: readonly Money[];
    /** About this much by the month's end, by the days so far. Null: too few days to say. */
    readonly end: readonly Money[] | null;
    /** The day or time the provider's numbers are of; null: it does not say. */
    readonly asOf: string | null;
    readonly readAt: number;
    /** What of the account could not be read, in words: then it is at least this much. */
    readonly notRead?: readonly string[] | undefined;
    readonly places: Readonly<Record<string, { readonly spent: readonly Money[]; readonly days: readonly number[] }>>;
}

/* ---------- what is asked of a provider before there is a plan ---------- */

export interface FoundService { readonly id: string; readonly name: string; readonly environment: string | null; readonly live: boolean; readonly repo: { readonly url: string; readonly branch: string | null; readonly folder: string | null } | null }
export type ServiceKind = 'web' | 'worker' | 'static';
/** What can stand beside a service. */
export type BesideKind = 'database' | 'cache' | 'domain';
export interface PageBeside { readonly id: string; readonly kind: string; readonly name: string; readonly says: string | null; readonly asks: readonly PageField[] }
/** What can be made new beside a service, in one plan with it. */
export type FreshKind = Exclude<BesideKind, 'domain'>;
export interface PageFresh { readonly kind: FreshKind; readonly name: string; readonly fields: Readonly<Record<string, string>> }
export interface PageWorker { readonly name: string; readonly start: string; readonly fields: Readonly<Record<string, string>> }
export type DeployQuestion =
    /** What the repository is, so the form starts filled in. */
    | { readonly ask: 'stack'; readonly repo: string; readonly branch: string; readonly folder: string | null }
    | { readonly ask: 'services'; readonly accountId: string }
    | { readonly ask: 'beside'; readonly accountId: string }
    | { readonly ask: 'fields'; readonly accountId: string; readonly kind: ServiceKind | FreshKind; readonly picked: Readonly<Record<string, string>> }
    | { readonly ask: 'choices'; readonly accountId: string; readonly field: string; readonly picked: Readonly<Record<string, string>> };
export interface PageField { readonly field: string; readonly label: string; readonly kind: 'choice' | 'number' | 'text' | 'yes-no'; readonly needed: boolean; /** What it means to leave it empty, where that is more than the default. */ readonly empty?: string }
export interface PageChoice { readonly value: string; readonly label: string }
export type DeployAnswer = Said<{ readonly stack: Stack } | { readonly services: readonly FoundService[]; readonly notRead?: readonly string[] } | { readonly fields: readonly PageField[] } | { readonly choices: readonly PageChoice[] | null; readonly source: string | null } | { /** What an agent can have made there. */ readonly makes: readonly BesideKind[]; readonly there: readonly PageBeside[] }>;

/* ---------- what the person does ---------- */

export type RulesOf = { readonly of: 'workspace' } | { readonly of: 'repo'; readonly repo: string } | { readonly of: 'place'; readonly placeId: string };
export interface NewPlace {
    readonly accountId: string;
    readonly repo: string;
    readonly branch: string;
    readonly folder: string | null;
    /** One that is there: its id. Null: a new one, by `name` and `environment`. */
    readonly serviceId: string | null;
    readonly name: string;
    readonly environment: string;
    readonly kind: ServiceKind;
    /** The commands that build and start it. Null: as the provider finds them itself. */
    readonly build: string | null;
    readonly start: string | null;
    readonly fields: Readonly<Record<string, string>>;
    /** Databases and caches that are there, to connect: by id, with what that one asks for. */
    readonly beside: readonly { readonly id: string; readonly fields: Readonly<Record<string, string>> }[];
    /** New ones, made in the same plan. */
    readonly fresh?: readonly PageFresh[];
    /** Its queue workers, in the same plan. */
    readonly workers?: readonly PageWorker[];
    /** Settings and passwords its code reads. They go to the provider with the plan, and are held in memory only until then. */
    readonly variables: Readonly<Record<string, string>>;
}
export type Change = Pick<NewPlace, 'kind' | 'build' | 'start' | 'fields' | 'beside' | 'fresh' | 'workers' | 'variables'>;
export type DeployAct =
    | { readonly do: 'connect'; readonly provider: CloudName; readonly how: ConnectHow; readonly key?: string; readonly expiresAt?: string; readonly workspaces: readonly string[] }
    | { readonly do: 'stop-connecting' }
    | { readonly do: 'check' | 'disconnect'; readonly accountId: string }
    | { readonly do: 'share'; readonly accountId: string; readonly workspaces: readonly string[] }
    /** Null: none any more. */
    | { readonly do: 'budget'; readonly accountId: string; readonly budget: Money | null }
    | { readonly do: 'add'; readonly place: NewPlace }
    /** One that is there comes on the list, and goes on running as it does. */
    | { readonly do: 'take'; readonly accountId: string; readonly serviceId: string }
    /** Only what is given is another; the rest stays as it is. */
    | { readonly do: 'change'; readonly placeId: string; readonly change: Change }
    | { readonly do: 'forget' | 'stop-managing'; readonly placeId: string }
    /** `commit` null: the newest of its branch. */
    | { readonly do: 'deploy'; readonly placeId: string; readonly commit: string | null }
    | { readonly do: 'go-back'; readonly placeId: string; readonly deployId: string }
    | { readonly do: 'destroy'; readonly placeId: string; readonly ids: readonly string[] }
    | { readonly do: 'approve'; readonly planId: string; readonly typed: readonly string[]; readonly manage: boolean }
    | { readonly do: 'reject'; readonly planId: string }
    /** `was`: what the window showed as set there. When it is another by now, nothing is set. */
    | { readonly do: 'rules-again' }
    | { readonly do: 'rules'; readonly for: RulesOf; readonly was: OwnRules; readonly own: OwnRules };
/** `says`: what the person has to know of it. `planId`: it waits for their yes. `accountId`: the account it was about. */
export type Acted = Said<{ readonly says?: string; readonly pageUrl?: string | null; readonly planId?: string; readonly accountId?: string }>;

export interface DeployBridge {
    page(workspaceId: string): Promise<PageReply>;
    place(workspaceId: string, placeId: string): Promise<Said<{ readonly now: PlaceNow }>>;
    costs(workspaceId: string, accountId: string): Promise<Said<{ readonly costs: AccountCosts }>>;
    /** `deployId` null: what it writes while it runs. */
    logs(workspaceId: string, placeId: string, deployId: string | null, after: string | null): Promise<Said<{ readonly page: LogLines }>>;
    /** What was done here, as a table for a spreadsheet. */
    record(workspaceId: string): Promise<Said<{ readonly csv: string }>>;
    ask(workspaceId: string, question: DeployQuestion): Promise<DeployAnswer>;
    act(workspaceId: string, act: DeployAct): Promise<Acted>;
    onChange(listener: (workspaceId: string) => void): () => void;
}

/* ---------- in words ---------- */

/** "a/b" for "/a/b/": how a folder is typed does not make it another. */
export const folderWords = (folder: string | null): string => (folder ?? '').trim().replaceAll('\\', '/').replace(/^(?:[.]?[/])+|[/]+$/g, '');
/** One that runs this folder of this repository now. */
export const runsHere = (service: FoundService, repo: string, folder: string): boolean => service.repo !== null && service.repo.url === repo && folderWords(service.repo.folder) === folderWords(folder);

/** The lines of a settings file (`NAME=value`), as somebody pastes them. What is no such line is left out. */
export function settingLines(text: string): [string, string][] {
    return text.split(/\r?\n/).flatMap((line): [string, string][] => {
        const [, name, raw] = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line) ?? [];
        if (name === undefined || raw === undefined) return [];
        const quoted = /^(["'])(.*)\1$/.exec(raw);
        return [[name, quoted ? quoted[2]! : raw.replace(/\s+#.*$/, '')]];
    });
}

export interface PlaceState { readonly light: Light; readonly says: string; readonly failed: SeenDeploy | null; readonly down: boolean }
const isGoing = (d: SeenDeploy | undefined): boolean => d?.state === 'waiting' || d?.state === 'building';
/** How a place is, in one light and two words. What nobody knows is grey, and never green for the lack of bad news. */
export function placeState(place: Pick<PagePlace, 'made' | 'working'>, now: PlaceNow | null, waits: boolean): PlaceState {
    const [last] = now?.deploys ?? [], say = (light: Light, says: string, failed: SeenDeploy | null = null, down = false): PlaceState => ({ light, says, failed, down });
    if (place.working || isGoing(last)) return say('amber', 'Deploying');
    if (!place.made) return waits ? say('amber', 'Waits for you') : say('grey', 'Not made yet');
    // What is live and does not answer matters more than a newer one that did not get there.
    if (now?.health.state === 'red' && last?.state !== 'failed') return say('red', 'Does not answer', null, true);
    if (last?.state === 'failed') return say('red', 'Deploy failed', last, now?.health.state === 'red');
    if (waits) return say('amber', 'Waits for you');
    if (now?.apart) return say('amber', 'Two versions');
    if (now?.health.state === 'green') return say('green', 'Healthy');
    return now?.health.state === 'amber' ? say('amber', 'Unsteady') : say('grey', now?.deploys?.length === 0 ? 'Not deployed' : 'Not known');
}

/** Where a worker is a service of its own, one of them can be left behind. What nobody knows, or is still on its way, is not said to differ. */
export function apartOf(site: readonly SeenDeploy[], workers: readonly { readonly name: string; readonly deploys: readonly SeenDeploy[] }[]): NonNullable<PlaceNow['apart']> | null {
    const runs = (all: readonly SeenDeploy[]): string | null => all.find((d) => d.state === 'live')?.commit ?? null, short = (commit: string): string => commit.slice(0, 7);
    const live = runs(site), theirs = workers.flatMap(({ name, deploys }) => { const commit = runs(deploys); return commit === null || commit === live ? [] : [{ name, commit }]; });
    if (live === null || theirs.length === 0 || [site, ...workers.map((w) => w.deploys)].some((all) => isGoing(all[0]))) return null;
    const failed = site[0]?.state === 'failed' ? site[0].commit : null, commit = failed ?? live;
    const them = theirs.map((w) => `${workers.length === 1 ? 'its worker' : `its worker ${w.name}`} ${short(w.commit)}`).join(', ');
    return { commit, says: `The site runs ${short(live)}, ${them}. Press ${failed === null ? 'Deploy again' : 'Try again'} to bring ${workers.length === 1 ? 'both' : 'all'} to ${short(commit)}.` };
}

/** The one that is live, newest first. */
export const liveDeploy = (now: PlaceNow | null): SeenDeploy | null => now?.deploys?.find((d) => d.state === 'live') ?? null;
/** The one a person means by "the last deploy": the newest, when it failed or is on its way; else what is live now, also after going back. */
export function lastDeploy(now: PlaceNow | null): SeenDeploy | null {
    const newest = now?.deploys?.[0];
    return newest?.state === 'failed' || isGoing(newest) ? newest! : liveDeploy(now) ?? newest ?? null;
}
/** What can be put live again: the newest older one that the provider can go back to. */
export function backTo(now: PlaceNow | null): SeenDeploy | null {
    const all = now?.deploys ?? [], at = all.findIndex((d) => d.state === 'live');
    return at < 0 ? null : all.slice(at + 1).find((d) => d.goBack) ?? null;
}

/** "engines / pricing-and-quotation". */
export const repoWords = (repo: NonNullable<PagePlace['repo']>): string => (repo.folder === null || repo.folder === '' ? repo.name : `${repo.name} / ${repo.folder}`);

/* ---------- what an agent is asked to prepare ---------- */

export const BESIDE_NEW: Readonly<Record<BesideKind, string>> = { database: 'a new database', cache: 'a new cache', domain: 'a domain of its own' };
export interface AskedFor { readonly name: string; readonly environment: string | null; readonly at: string; readonly accountId: string; readonly account: string; /** Null: it is not there yet. */ readonly placeId: string | null; readonly repo: { readonly url: string; readonly branch: string; readonly folder: string | null } | null }
const ofWords = (of: AskedFor): string => `${of.name}${of.environment === null ? '' : `, ${of.environment}`}, at ${of.at}${of.account === '' ? '' : ` (${of.account})`}`;
const idWords = (of: AskedFor): string[] => [
    of.placeId === null ? `It is not there yet: add it to the account ${of.accountId}.` : `Its target is ${of.placeId}.`,
    ...(of.repo === null ? [] : [`It runs ${of.repo.url}, branch ${of.repo.branch}${of.repo.folder === null ? '' : `, folder ${of.repo.folder}`}.`]),
];
/** The person reads it and sends it. No setting of the service is in it, by name or by value. `set`: what is picked in the form so far. */
export const askForBeside = (kind: BesideKind, of: AskedFor, set: readonly (readonly [string, string])[] = []): string => [
    `Prepare ${BESIDE_NEW[kind]} for ${ofWords(of)}.`, ...idWords(of), ...(set.length === 0 ? [] : [`Picked so far: ${set.map(([k, v]) => `${k} ${v}`).join(', ')}.`]),
    kind === 'domain' ? 'Ask me for the domain.' : 'Show me what there is to pick, with its price, and ask me.', 'Then make one plan with the `deploy` tool. I approve it. Passwords I type myself on the Deployment tab.',
].join('\n');
/** A question on a plan that waits; the person writes theirs under it. An agent cannot read a waiting plan, so its steps are here, as the card says them: no value of a setting is among them. */
export const askAboutPlan = (plan: PagePlan): string => [
    `About this plan, which waits for me: ${plan.title}.`, ...deployLines(plan.view).map((line) => `- ${line.text}`), `Its target is ${plan.placeId}.`,
    'Change nothing yet. Answer what I ask here, or make another plan with the `deploy` tool.', '',
].join('\n');
export const askForVersion = (of: AskedFor): string => [`Deploy another version of ${ofWords(of)}.`, ...idWords(of), 'Show me the last commits of that branch and ask me which. Then deploy it with the `deploy` tool.'].join('\n');

/** What stands first: what is broken, then what is under way or waits, then the rest as it was added. */
const RANK: Readonly<Record<Light, number>> = { red: 0, amber: 1, green: 2, grey: 2 };
/** The order of the first look is kept while the page is open (`had`), so nothing moves under the mouse. */
export function inOrder<T extends { readonly id: string }>(places: readonly T[], light: (place: T) => Light, had: readonly string[]): T[] {
    const at = new Map(had.map((id, i) => [id, i]));
    return places.map((place, i) => ({ place, i })).sort((a, b) => {
        const x = at.get(a.place.id), y = at.get(b.place.id);
        if (x !== undefined && y !== undefined) return x - y;
        if (x !== undefined || y !== undefined) return x === undefined ? 1 : -1;
        return RANK[light(a.place)] - RANK[light(b.place)] || a.i - b.i;
    }).map(({ place }) => place);
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export function agoWords(at: number | null, now: number): string {
    if (at === null) return '';
    const left = Math.max(0, now - at), many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more} ago`;
    if (left < MINUTE) return 'just now';
    if (left < HOUR) return many(Math.floor(left / MINUTE), 'min', 'min');
    return left < DAY ? many(Math.floor(left / HOUR), 'h', 'h') : many(Math.floor(left / DAY), 'day', 'days');
}

export const moneyList = (all: readonly Money[]): string => all.map(moneyWords).join(' + ');
/** Whole amounts: a guess with cents would look like a bill. */
export const aboutWords = (all: readonly Money[]): string => all.map((m) => new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency, maximumFractionDigits: 0 }).format(Number(m.amount))).join(' + ');

/** Fewer days than this say nothing of a month. */
export const FORECAST_DAYS = 5;
/**
 * What the month will come to, by its days so far. `through`: the last day the numbers hold (year-month-day). Null: too few days. It is a
 * guess and is only ever shown as one ("about").
 */
export function monthEnd(spent: readonly Money[], through: string): Money[] | null {
    const day = Number(through.slice(8, 10)), days = new Date(Date.UTC(Number(through.slice(0, 4)), Number(through.slice(5, 7)), 0)).getUTCDate();
    if (!(day >= FORECAST_DAYS) || !(days >= day)) return null;
    return spent.map(({ amount, currency }) => ({ amount: String(Math.round((Number(amount) / day) * days * 100) / 100), currency }));
}

/** All accounts together, and how many of them are not in it. */
export function allCosts(costs: readonly (AccountCosts | null)[]): { readonly spent: Money[]; readonly end: Money[] | null; readonly notKnown: number; /** Of some a part is missing. */ readonly atLeast: boolean } {
    // One that has nothing but a part that could not be read is not known.
    const known = costs.filter((c) => c !== null).filter((c) => c.spent.length > 0 || !c.notRead);
    return { atLeast: known.some((c) => c.notRead !== undefined), spent: sumMoney(known.flatMap((c) => c.spent)), end: known.length > 0 && known.every((c) => c.end !== null) ? sumMoney(known.flatMap((c) => c.end!)) : null, notKnown: costs.length - known.length };
}
export function allCostsWords(costs: readonly (AccountCosts | null)[]): string {
    const { spent, end, notKnown, atLeast } = allCosts(costs), missing = notKnown === 0 ? [] : [`${notKnown} ${notKnown === 1 ? 'cost' : 'costs'} not known`];
    if (spent.length === 0) return missing.join('');
    return [`${atLeast ? 'At least ' : ''}${moneyList(spent)} this month`, ...(end === null || notKnown > 0 ? [] : [`about ${aboutWords(end)} by month end`]), ...missing].join(', ');
}

/** The provider's numbers are often a day old; older ones are said. */
export const COSTS_OLD_MS = DAY;
