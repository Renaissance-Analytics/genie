import type { BesideKind } from '../core/deploy-page.js';
import type { Shown } from '../core/deploy-view.js';
import type { AccountIdentity, ConnectHow, ScopeReading } from '../core/deploy-account.js';
import type { Money, StepPrice } from '../core/deploy-estimate.js';
import type { Runs } from '../core/deploy-stack.js';
import type { CloudProvider, PlanStep, ResourceKind } from './deploy-plan.js';

export type { AccountIdentity, Capability, CapabilityReading, ConnectHow, ScopeReading } from '../core/deploy-account.js';
export type { Money, StepPrice } from '../core/deploy-estimate.js';

/**
 * DEPLOYMENT: WHAT A PROVIDER IS TO GENIE (Tynn #874; spec parts 3, 4 and 7). One adapter per provider implements this.
 *
 * AN ADAPTER ONLY TALKS TO ITS PROVIDER. It keeps nothing, asks nobody, approves nothing, writes no log and opens no keychain. The host
 * gives it a session for one account, and decides before every `apply` that the person has approved exactly these steps.
 *
 * READ AND WRITE ARE APART: `apply` is the only call that may change anything, and every other call is safe to repeat. The host holds an
 * adapter to it: outside `apply` it sends GET and HEAD, and of the other methods only what the adapter lists in `reads`.
 *
 * NOTHING IS MADE UP. What the provider did not say is `null` ("unknown"), never 0, never green, never today's date. What a person picks
 * from (regions, sizes, runtimes, versions) is read from the provider when asked for: no list, no maximum and no default in Genie.
 */

export type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

/* ---------- the way to the provider ---------- */

/** `read`: the name in the adapter's `reads` of a call that is no GET and changes nothing (a query by POST, a trial run). */
export interface HttpRequest { readonly method: string; readonly url: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string | Uint8Array; readonly read?: string; /** A link that carries its own right (a log's, a deploy hook's): the sign-in is never sent there. To change something with one, see `ProviderAdapter.hook`. */ readonly ownRight?: true }
export interface ReadByPost { readonly name: string; readonly method: string; /** The path from its start to its end; `*` stands for one part. */ readonly path: string; /** Where one path serves many actions: the header or form field, and the only value it may have. */ readonly action?: { readonly in: 'header' | 'form'; readonly field: string; readonly value: string }; readonly why: string }
export interface HttpAnswer { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly text: string }

/**
 * One account, for one call. `http` adds the sign-in itself (a bearer token, SigV4, an Azure token), sends only to the hosts the adapter
 * names in `hosts`, over https, and follows no redirect. So an adapter sees no sign-in but in a way's `open`. When there is
 * no answer to give, `http` throws a `ProviderProblem`: an adapter lets it through, and the host makes the reply of it.
 */
export interface ProviderSession {
    readonly accountId: string;
    http(request: HttpRequest): Promise<HttpAnswer>;
    /** The host's digest of an env var's value, as in `TargetSpec.env[].mark`: for a provider that answers with the values themselves. */
    mark(name: string, value: string): string;
    /** What `OpenSignIn.granted` said, for a provider that says it nowhere else. Null: not known. */
    granted(): Promise<readonly string[] | null>;
    /** A log file at an address that the provider gave in an answer, at a host it does not publish. No sign-in and nothing of Genie goes along. Null: it could not be read. */
    logFile(address: string): Promise<{ readonly text: string; readonly cut: boolean } | null>;
    readonly signal: AbortSignal;
    now(): number;
}

/** Why a call gave nothing. `reason` is for the person: plain words, no token, no whole answer of the provider. */
export type Failure = {
    readonly ok: false;
    readonly why:
        | 'sign-in-again'   // the sign-in is refused or over (401)
        | 'no-access'       // signed in, and not allowed this (403)
        | 'not-found'
        | 'too-many'        // `retryAt` when the provider says it
        | 'busy'            // another change is under way there; nothing was sent
        | 'refused'         // the provider says no to what was asked
        | 'unreachable'     // no answer: of a change nobody knows whether it was made
        | 'not-understood'; // an answer that is not what its API publishes
    readonly reason: string;
    readonly retryAt?: number;
    /** `no-access`: the scopes it wants, in the provider's own names, when it says them. */
    readonly needs?: readonly string[];
    readonly requestId?: string;
    /** `sign-in-again`: it was not refused, it is for another account now. The name of that one. */
    readonly other?: string;
};
export type Reply<T> = ({ readonly ok: true } & T) | Failure;

/** No answer to give. `sent`: the request had left, so of a change nobody knows whether it was made. */
export class ProviderProblem extends Error {
    constructor(readonly failure: Failure, readonly sent: boolean) {
        super(failure.reason);
        this.name = 'ProviderProblem';
    }
}

/* ---------- connecting ---------- */

/**
 * THE ONE PLACE THAT SEES A SIGN-IN. `kept` is what the keychain holds for the account: one text in the provider's own shape (a key, or a
 * pair with its registration). The host calls `open` for one account at a time, and writes a new `kept` to the keychain and reads it back
 * BEFORE anything is sent with it: a refresh token that works once is lost otherwise. `kept: null`: Genie keeps nothing, and the provider's
 * own program answers through `run`, which the host gives: the program it manages, with fixed arguments and no shell. Each sign-in has a
 * folder of its own for it, which is its home (main/deploy-program.ts): the person's own sign-in with the same program is neither read nor
 * changed, and two accounts never meet. An adapter reads no variable and no home itself.
 */
/** A program that ran to its end. `ok` says only that it ran: `exit` other than 0 is its refusal, and `errors` is where it says why. */
export interface Ran { readonly text: string; readonly errors: string; readonly exit: number }
export interface SignInPorts { http(request: HttpRequest): Promise<HttpAnswer>; /** `input`: its standard input. What is secret goes there, never into the arguments, which every program can see. */ run(args: readonly string[], input?: string): Promise<Reply<Ran>>; now(): number }
export interface OpenSignIn { readonly kept: string | null; readonly until: number | null; /** The scopes the provider named when it gave this sign-in; null or left out: it named none. */ readonly granted?: readonly string[] | null; /** The headers that sign this one request. */ sign(request: HttpRequest): Promise<Readonly<Record<string, string>>>; /** For a provider's own program that sends a request with its own sign-in, which Genie never sees: it goes out this way, after the same checks. */ send?(request: HttpRequest, ports: Pick<SignInPorts, 'run'>): Promise<Reply<{ readonly answer: HttpAnswer }>> }

/**
 * ONE SIGN-IN ON THE PROVIDER'S PAGE, IN THE PERSON'S BROWSER. The host makes all of it anew each time and catches the answer: the browser is
 * where the person sits, which may be another computer than the host's, and an adapter is not to know. `ask` opens the page (https, and only
 * at `pageHost`) and gives the code of the one answer with this `state`; it ends when the person stops it, and after a time.
 */
export interface BrowserSignIn {
    /** An address on 127.0.0.1 at a port of its own. */
    readonly redirectUri: string;
    readonly state: string;
    /** PKCE, S256. */
    readonly challenge: string;
    readonly verifier: string;
    ask(pageUrl: string): Promise<Reply<{ readonly code: string }>>;
}
/** `http`: as in `open`, held to the adapter's hosts and without a sign-in. */
export interface BrowserPorts extends Pick<SignInPorts, 'http' | 'now'> { readonly page: BrowserSignIn; readonly signal: AbortSignal }

/** Pure: it is told the folder, and touches nothing. */
export type ProgramPlace = (folder: string) => { readonly env: Readonly<Record<string, string>>; readonly args: readonly string[] };

/** A way an account can be connected. `allows`: one plain sentence, shown before the person picks it. */
export type ConnectWay = { readonly allows: string; open(kept: string | null, ports: SignInPorts): Promise<Reply<OpenSignIn>> } & (
    | { readonly how: 'browser'; readonly registerUrl: string | null; readonly scopes: readonly string[]; /** The one host of the provider's sign-in page. Name it in `hosts` only when Genie itself must call it too; `sign` gives the sign-in to the API's host alone. */ readonly pageHost: string; /** Registers when the provider asks for it, asks the person, and changes the code for what is kept. */ signIn(ports: BrowserPorts): Promise<Reply<{ readonly kept: string }>>; /** The person disconnects: the access is ended at the provider too. `pageUrl`: where the person can do it when this fails. */ readonly end?: { readonly pageUrl: string; now(kept: string, ports: Pick<SignInPorts, 'http' | 'now'>): Promise<Reply<object>> } }
    | { readonly how: 'tool'; readonly tool: string; readonly login: readonly string[]; /** Where the program has a setting of its own for its folder: the variables, and the arguments that stand first. */ readonly place?: ProgramPlace }
    | { readonly how: 'key'; readonly pageUrl: string; readonly scopes: readonly string[] });

/* ---------- what is there ---------- */

export interface ProviderRef { readonly id: string; readonly kind: ResourceKind; readonly name: string }
/** `grey` is "not known", with why. Never guessed from the lack of bad news. */
export interface HealthReading { readonly state: 'green' | 'amber' | 'red' | 'grey'; readonly why: string; readonly at: number }
export interface DeployReading { readonly id: string; readonly commit: string | null; readonly branch: string | null; readonly state: 'waiting' | 'building' | 'live' | 'failed' | 'cancelled' | 'replaced' | 'unknown'; readonly startedAt: number | null; readonly endedAt: number | null; readonly why: string | null; /** `why` it cannot, for the person; then no such button is shown. */ readonly goBack: { readonly can: true } | { readonly can: false; readonly why: string } }

/** One deployable thing at the provider: an app and environment, a project, a web app, a stack. */
export interface ServiceReading {
    readonly ref: ProviderRef;
    readonly environment: string | null;
    readonly production: boolean | null;
    readonly repo: { readonly url: string; readonly branch: string | null; readonly folder: string | null } | null;
    readonly url: string | null;
    /** Its page at the provider. */
    readonly pageUrl: string | null;
    readonly region: string | null;
    readonly resources: readonly ProviderRef[];
    readonly lastDeploy: DeployReading | null;
}

/**
 * The state a plan is made against. It goes into the plan's hash, so only what a change depends on, in the provider's own words, in a fixed
 * order: no time of reading, no counter, no usage. Env vars by name and by the provider's version of them, never by value.
 */
export interface LiveState { readonly service: ProviderRef | null; readonly state: Json }

/* ---------- what is wanted ---------- */

/** Asked for one field, given what is picked so far. Always from the provider, with the time it was read. */
export interface ChoiceQuestion { readonly field: string; readonly picked: Readonly<Record<string, string>> }
export interface Choice { readonly value: string; readonly label: string; readonly price: Money | null; readonly priceUnit: string | null }
/** `listed: false`: the provider has no such list, so the person types it. */
export type Choices = { readonly listed: true; readonly choices: readonly Choice[]; readonly source: string; readonly readAt: number } | { readonly listed: false };
/**
 * THE NAMES THAT ARE THE SAME AT EVERY PROVIDER, so that the form can start filled in from the repository (core/deploy-stack.ts): `runtime`,
 * `framework`, `php_version`, `node_version` (each `<what runs>_version`), and `variable`, the variable that gets the address of a database or cache.
 */
export interface FieldAsked { readonly field: string; readonly label: string; readonly kind: 'choice' | 'number' | 'text' | 'yes-no'; readonly needed: boolean; /** What it means to leave it empty, where that is more than the default. */ readonly empty?: string }

export interface WantedResource { readonly kind: ResourceKind; readonly name: string; readonly fields: Readonly<Record<string, string>> }
/** A queue worker beside a site or API, of the same repository, branch and folder, with the same variables. `fields`: as `fields(s, 'worker')` asked for them. */
export interface WantedWorker { readonly name: string; readonly start: string; readonly fields: Readonly<Record<string, string>> }
export interface TargetSpec {
    readonly name: string;
    readonly environment: string;
    /** `commit`: the newest of the branch, in full length, read by the host for this plan; null: it could not be read. Never the asker's word. */
    readonly repo: { readonly url: string; readonly branch: string; readonly folder: string | null; readonly commit?: string | null };
    readonly kind: 'web' | 'worker' | 'static';
    readonly build: string | null;
    readonly start: string | null;
    /** The provider's own fields, as `fields()` asked for them and `choices()` gave them. */
    readonly fields: Readonly<Record<string, string>>;
    readonly resources: readonly WantedResource[];
    /** Beside `web` only, and only where the adapter says it can (`ProviderAdapter.workers`). */
    readonly workers?: readonly WantedWorker[];
    /** By name only, for the provider's part. The values wait in the host, which says them on the card; `mark` is a keyed digest, so another value is another plan. */
    readonly env: readonly { readonly name: string; readonly mark: string; readonly secret: boolean }[];
}

/**
 * `workers`: the services of their own that run its workers, put there by the host from what it wrote down when they were made; never the
 * asker's word. A deploy, a change and going back are of all of them, a step for each. Left out: there are none, or the service itself has them.
 */
export type Want =
    | { readonly kind: 'be'; readonly spec: TargetSpec; readonly workers?: readonly ProviderRef[] | undefined }
    | { readonly kind: 'deploy'; readonly commit: string; readonly workers?: readonly ProviderRef[] | undefined }
    | { readonly kind: 'go-back'; readonly deployId: string; readonly workers?: readonly ProviderRef[] | undefined }
    | { readonly kind: 'destroy'; readonly refs: readonly ProviderRef[] };

/**
 * One thing that was asked for and that a step sends, as it stands in the `TargetSpec`. `resource`: a field of that wanted resource. `worker`: of that wanted worker.
 * The host says each on the card, name and value, from what was asked. A variable is said by `asks`.
 */
export type Given = { readonly of: 'build' } | { readonly of: 'start'; readonly worker?: string } | { readonly of: 'field'; readonly field: string; readonly resource?: string; readonly worker?: string };
/**
 * `with`: exactly what `apply` sends, without secret values. It is part of the hash: what the person approved is what is sent.
 * `gives`: every command and field of the want that this step sends, in whatever words the provider has for it. It is not optional: a plan
 * that holds one of them and does not say so is refused (main/deploy-shown.ts), and so is a provider's part in its own tests
 * (test/helpers/deploy-says-all.ts). So no `detail` needs to say them again. `shows` is the host's: what a part puts there is replaced.
 */
export interface ProviderStep extends PlanStep { readonly with: Json; /** It makes a service that is a worker of this one, and not the service itself. */ readonly worker?: true; readonly gives: readonly Given[]; readonly shows?: readonly Shown[]; /** The variables whose values `apply` asks for with `secret`. All of them must be there before the first step of the plan is sent. Left out counts as every variable of the plan; one that is not named here is not given. */ readonly asks?: readonly string[]; /** The ids of what goes with it when it is destroyed. */ readonly takes?: readonly string[]; /** What goes with it when it is destroyed, in plain words. */ readonly loses?: string; /** What else it brings about there ("It stops deploying by itself"), shown before the approval. */ readonly alsoMeans?: readonly string[]; readonly price: StepPrice }
/** What only the person can do, at the provider's page. The plan cannot be approved before it is done, and reading again says so. */
export interface PersonFirst { readonly what: string; readonly pageUrl: string | null }
/** A step as an adapter plans it: one that destroys says whether data goes with it. */
export type PlannedStep = ProviderStep & ({ readonly kind: Exclude<ProviderStep['kind'], 'destroy'> } | { readonly kind: 'destroy'; readonly data: boolean });
export interface PlanReading { readonly steps: readonly PlannedStep[]; /** What the provider's own trial run said, for the person. */ readonly trial: string | null; readonly first: readonly PersonFirst[] }

/**
 * An asker's text in what the person reads (a step's `detail`, `alsoMeans` and `loses`, a `first`, a reason) goes through `quote`
 * (core/deploy-words.ts), so that it never reads as Genie's own. A name that is taken there is `NAME_TAKEN`: Genie says the same of a name that
 * another workspace has, and nobody learns from it whose it is.
 */
export const NAME_TAKEN = 'This name is taken at this account. Take another one.';

/* ---------- doing it ---------- */

export interface ApplyPorts {
    /** The value of an env var of this plan, for the one request that sends it. Never kept, never logged, never in a reason. */
    secret(name: string): Promise<string>;
    /**
     * The newest commit of a branch at the repository itself, read now, in full length. For a provider that takes no commit: a step
     * that builds the branch, be it a deploy or the making of a service, has `with.repo: { url, branch }`, and the host sends no change of such a step before this was asked and gave the approved
     * `with.commit`. Never `sign-in-again`: that is the cloud account's.
     */
    newestCommit(repo: { readonly url: string; readonly branch: string }): Promise<Reply<{ readonly commit: string }>>;
    /** The same for every try of the same step: sent where the provider takes such a key. */
    readonly operationKey: string;
    /** What earlier steps of this plan made, by their place. */
    readonly made: ReadonlyMap<number, ProviderRef>;
}
/**
 * `begun`: the provider took it and works on it; `follow` says how it ends. A failed change says whether anything was made: `nothing`, or
 * `unknown` (no answer came). The host never sends an `unknown` one again by itself: it reads first.
 */
export type Applied =
    | { readonly ok: true; readonly state: 'done' | 'begun'; readonly made: ProviderRef | null; readonly requestId: string | null; /** After a destroy: what stays there, and may cost. */ readonly stays?: readonly string[]; /** What serves the place from now on, when that is not `made` itself: the environment an application came with. */ readonly serves?: ProviderRef }
    | (Failure & { readonly made: 'nothing' | 'unknown' });
export type Followed = { readonly state: 'working' | 'done' } | { readonly state: 'failed'; readonly reason: string };

/* ---------- money and logs ---------- */

/**
 * The parts of the account that the sign-in may not see, a plain sentence each with the reason; absent: all of it was read. A total is then at least so
 * much, and what is not in a list is not known to be gone. Everything else that goes wrong fails the whole reading; so does it when no part was read.
 */
export type NotRead = readonly string[];

export interface CostReading {
    readonly from: string;
    readonly to: string;
    readonly lines: readonly { readonly ref: ProviderRef | null; readonly day: string | null; readonly cost: Money }[];
    /** The time the provider's own numbers are from, or null when it does not say. */
    readonly asOf: string | null;
    /** `estimate`: worked out by Genie, and always said so. */
    readonly kind: 'billed' | 'running' | 'estimate';
    readonly notRead?: NotRead;
}
export interface LogPage { readonly lines: readonly { readonly at: number | null; readonly text: string }[]; readonly next: string | null }

/** What the provider's API has. False: the host shows no such button (no option that does nothing). */
export interface ProviderCan { readonly goBack: 'own' | 'redeploy' | false; readonly costs: boolean; readonly trialRun: boolean; readonly buildLogs: boolean; readonly runLogs: boolean }

/**
 * What stands beside a service (Tynn #883). `there` lists the databases and caches of the account; `fields` name one so that a plan with it
 * makes none, and connects this one. `asks`: what has to be said to connect it, such as the name of the variable that gets its address.
 */
export interface BesideThere { readonly ref: ProviderRef; /** "Postgres 17, Frankfurt". */ readonly says: string | null; readonly fields: Readonly<Record<string, string>>; readonly asks: readonly FieldAsked[] }
export interface ProviderBeside {
    /** What a plan can make there. */
    readonly makes: readonly BesideKind[];
    there(s: ProviderSession): Promise<Reply<{ readonly there: readonly BesideThere[] }>>;
}

export interface ProviderAdapter {
    readonly provider: CloudProvider;
    /** The only hosts its session may reach. A pattern has one leading "*.". */
    readonly hosts: readonly string[];
    /** Every call that is no GET or HEAD and may be sent outside `apply`. Read by the reviewer, one by one. */
    readonly reads: readonly ReadByPost[];
    readonly ways: readonly ConnectWay[];
    /**
     * A deploy by a link with its own right. THE LINK IS A CREDENTIAL, and Genie keeps it nowhere: `field` is its name in the provider's
     * answers, and the host takes it out of every answer but one: the approved deploy's own reading of its own target. `commitIn`: the query
     * name the provider reads the commit from. The host sends the link once, with the approved commit and with nothing else.
     */
    readonly hook?: { readonly field: string; readonly commitIn: string };
    readonly can: ProviderCan;
    /** What the service of a place is there, when it is neither an app nor a service: what is deployed, read and destroyed afterwards. */
    readonly serviceIs?: ResourceKind;
    /** Workers beside a site or API, in one plan with it. `can: false`: said to the person, in words. Absent: it is not offered. */
    readonly workers?: { readonly can: true } | { readonly can: false; readonly why: string };
    /** What no site, API or worker there can run without a container of its own in the repository (a Dockerfile), each in one sentence for the person, with what to do instead. */
    readonly cannotRun?: Readonly<Partial<Record<Runs, string>>>;
    /** What the person has to know where only the repository's own container makes it run there: that the provider calls it a beta. One sentence. */
    readonly container?: string;
    /** Absent: a service stands there alone. */
    readonly beside?: ProviderBeside;
    /** One plain sentence where variables are typed, when the provider keeps them otherwise than a person would think, as when it does not hide them. */
    readonly variables?: string;
    /** What a person types there is never sent, so no field is shown for it. `variables` says where it is set. */
    readonly noVariables?: true;
    /** The least time between two readings of the costs, as the provider's own refresh and price ask for, and what one reading costs. */
    /** `per`: whom the provider counts the questions of, when that is more than the one account: its tenant, its account number. */
    readonly costsEvery: { readonly ms: number; readonly price: Money | null; readonly per?: (identity: AccountIdentity) => string };

    identity(s: ProviderSession): Promise<Reply<{ readonly identity: AccountIdentity }>>;
    probeScopes(s: ProviderSession): Promise<Reply<{ readonly scopes: ScopeReading }>>;

    services(s: ProviderSession): Promise<Reply<{ readonly services: readonly ServiceReading[]; readonly notRead?: NotRead }>>;
    live(s: ProviderSession, service: ProviderRef | null, want: Want): Promise<Reply<{ readonly live: LiveState }>>;
    deploys(s: ProviderSession, service: ProviderRef): Promise<Reply<{ readonly deploys: readonly DeployReading[] }>>;
    health(s: ProviderSession, service: ProviderRef): Promise<Reply<{ readonly health: HealthReading }>>;
    logs(s: ProviderSession, service: ProviderRef, of: { readonly deployId: string } | 'running', after: string | null): Promise<Reply<{ readonly page: LogPage }>>;
    costs(s: ProviderSession, from: string, to: string): Promise<Reply<{ readonly costs: CostReading }>>;

    fields(s: ProviderSession, kind: TargetSpec['kind'] | ResourceKind, picked: Readonly<Record<string, string>>): Promise<Reply<{ readonly fields: readonly FieldAsked[] }>>;
    choices(s: ProviderSession, question: ChoiceQuestion): Promise<Reply<{ readonly choices: Choices }>>;

    /** The same want against the same live state gives the same steps in the same order. An empty list: it is so already. */
    plan(s: ProviderSession, want: Want, live: LiveState): Promise<Reply<{ readonly plan: PlanReading }>>;
    /** One approved step. THE ONLY CALL THAT CHANGES ANYTHING. It does this step and nothing more, and never cleans up. */
    apply(s: ProviderSession, step: ProviderStep, ports: ApplyPorts): Promise<Applied>;
    /** How a begun step stands. A read. */
    follow(s: ProviderSession, step: ProviderStep, made: ProviderRef | null): Promise<Reply<{ readonly followed: Followed }>>;
}
