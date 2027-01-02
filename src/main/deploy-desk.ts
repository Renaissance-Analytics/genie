import { randomUUID } from 'node:crypto';
import { CAPABILITY_WORDS, accountWarnings } from '../core/deploy-account.js';
import type { AccountCosts, SeenDeploy } from '../core/deploy-page.js';
import { cannotRunIt, type Stack } from '../core/deploy-stack.js';
import { branchProblem, folderProblem, lineProblem, variableProblem } from '../core/deploy-words.js';
import type { CloudAccount, CloudAccountBook } from './deploy-accounts.js';
import type { AuditActor } from './deploy-audit.js';
import { repositoryAt, repositoryKey } from '../core/repo-address.js';
import { handleOf } from './deploy-connect.js';
import type { CloudProvider, ResourceKind } from './deploy-plan.js';
import { NAME_TAKEN } from './deploy-provider.js';
import type { BesideThere, ChoiceQuestion, Choices, DeployReading, FieldAsked, HealthReading, LogPage, NotRead, ProviderAdapter, ProviderBeside, ProviderRef, ProviderSession, Reply, ServiceReading, TargetSpec, Want } from './deploy-provider.js';
import { costsOf, type CostBook, type CostsRead } from './deploy-costs.js';
import type { DeployItem, DeployRunner, Looked, Proposed } from './deploy-runner.js';
import type { ProviderSessions } from './deploy-session.js';
import type { KeptTarget, TargetBook } from './deploy-targets.js';

/**
 * WHAT A WORKSPACE CAN ASK OF ITS DEPLOYMENTS (Tynn #875): one place for its agents and for its Deployment tab. Every question names the
 * workspace, and only its own places and the accounts the person gave it are found. Nothing here changes anything at a provider: what
 * would goes to the runner as a want, where the person's rules say who decides.
 *
 * WHAT WAS READ IS USED AGAIN for a short while, by all who ask: several agents and a page that is open are one reading. The costs are
 * read as seldom as the provider's own refresh and price ask for.
 */
export interface DeskPorts {
    readonly accounts: CloudAccountBook;
    readonly targets: TargetBook;
    readonly costs: CostBook;
    readonly sessions: ProviderSessions;
    readonly runner: Pick<DeployRunner, 'propose' | 'look' | 'items'>;
    adapter(provider: CloudProvider): ProviderAdapter | null;
    newestCommit(repo: { readonly url: string; readonly branch: string }): Promise<Reply<{ readonly commit: string }>>;
    /** What is in the repository at this commit. */
    stackAt(of: { readonly url: string; readonly commit: string; readonly folder: string | null }): Promise<Reply<{ readonly stack: Stack }>>;
    now?(): number;
}
export type Said<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly reason: string };

export interface NewTarget { readonly accountId: string; readonly name: string; readonly environment: string; readonly repo: string; readonly branch: string; readonly folder: string | null }
/** What an asker says of a service; the name, the environment and the repository are the target's. */
export type Asked = Omit<TargetSpec, 'name' | 'environment' | 'repo'>;
interface Reached { readonly ok: true; readonly account: CloudAccount; readonly adapter: ProviderAdapter; call<T extends object>(ask: (s: ProviderSession) => Promise<Reply<T>>): Promise<Reply<T>> }

/** Several who look at the same moment, and a page that looks again, are one reading. */
const FRESH_MS = 15_000;
/** A deploy as the page and the notices see it. */
export const seenDeploy = (d: DeployReading): SeenDeploy => ({ id: d.id, commit: d.commit, state: d.state, at: d.endedAt ?? d.startedAt, why: d.why, goBack: d.goBack.can });
const no = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });
const NO_ADDRESS = 'Genie cannot read this address of the repository. It is https, or git@ with a key.';
/** What a service runs from stands in Genie's own sentences too. */
const runsProblem = ({ branch, folder }: { readonly branch: string; readonly folder: string | null }): string | null => branchProblem(branch) ?? (folder === null ? null : folderProblem(folder));
/** A folder however it is written: "/api/", "api"; the root is none. */
const folderOf = (folder: string | null): string => (folder ?? '').replace(/^[./]+|[/]+$/g, '');
const WORST: readonly HealthReading['state'][] = ['red', 'amber', 'grey', 'green'];
/** What is not in a list of which a part is missing is not known to be gone. */
export const notSeen = (gone: string, notRead: NotRead | undefined): string => (notRead ? `Genie does not see it now, and that does not say it is gone. ${notRead.join(' ')}` : gone);
/** So long a command or the value of a field may be, and a variable: all of it stands on the card. */
const LONG = 500, LONGEST_VALUE = 2_000;
const NO_TARGET = 'There is no such place to deploy to in this workspace.';
/** The month so far, by the days of the provider's bills. */
const month = (now: number): { from: string; to: string } => { const to = new Date(now).toISOString().slice(0, 10); return { from: `${to.slice(0, 8)}01`, to }; };

/** Whatever of it can stand on the card. */
function askedProblem({ build, start, fields, resources, env, workers = [] }: Asked, values: Readonly<Record<string, string>>): string | null {
    const lines: (string | null)[] = [
        build === null ? null : lineProblem('The build command', build, LONG), start === null ? null : lineProblem('The start command', start, LONG),
        ...[fields, ...[...resources, ...workers].map((r) => r.fields)].flatMap((of) => Object.entries(of)).flatMap(([name, value]) => [lineProblem('The name of a field', name), value === '' ? null : lineProblem('The value of a field', value, LONG)]),
        ...workers.flatMap((w) => [lineProblem('The name of a worker', w.name), lineProblem('The command of a worker', w.start, LONG)]),
        ...resources.map((r) => lineProblem('The name of what is made', r.name)), ...env.map((v) => variableProblem(v.name) ?? (!v.secret && (values[v.name]?.length ?? 0) > LONGEST_VALUE ? `The value of ${v.name} has more than ${LONGEST_VALUE} characters.` : null)),
    ];
    return lines.find((line) => line !== null) ?? null;
}

export class DeployDesk {
    readonly #ports: DeskPorts;
    readonly #now: () => number;
    readonly #read = new Map<string, { readonly at: number; readonly for: number; readonly reply: Promise<Reply<object>> }>();

    constructor(ports: DeskPorts) { this.#ports = ports; this.#now = () => ports.now?.() ?? Date.now(); }

    /* ---------- what there is ---------- */

    accounts(workspaceId: string): { readonly id: string; readonly provider: CloudProvider; readonly label: string; readonly allows: string[]; readonly warnings: string[] }[] {
        return this.#ports.accounts.forWorkspace(workspaceId).map((a) => ({
            id: a.id, provider: a.provider, label: a.label, allows: a.capabilities.filter((c) => c.access === 'allowed').map((c) => CAPABILITY_WORDS[c.capability]), warnings: accountWarnings(a, this.#now()).map((w) => w.says),
        }));
    }
    targets(workspaceId: string): KeptTarget[] { return this.#ports.targets.forWorkspace(workspaceId); }
    target(workspaceId: string, targetId: string): KeptTarget | null { return this.targets(workspaceId).find((t) => t.id === targetId) ?? null; }

    /** What is at the account and is a place of no workspace yet: what another one has is not offered, nor taken from it. */
    async found(workspaceId: string, accountId: string): Promise<Said<{ readonly services: readonly ServiceReading[]; readonly notRead?: NotRead }>> {
        const at = this.#reach(workspaceId, accountId);
        if (!at.ok) return at;
        const read = await this.#fresh(`services/${accountId}`, FRESH_MS, () => at.call((s) => at.adapter.services(s)));
        if (!read.ok) return no(read.reason);
        // Whose the others are is not known then, so none is offered.
        const unread = this.#ports.targets.problem();
        if (unread !== null) return no(unread);
        const known = new Set(this.#ports.targets.atAccount(accountId).flatMap((t) => [t.service?.id, ...(t.workers ?? []).map((w) => w.id)]));
        return { ok: true, services: read.services.filter((s) => !known.has(s.ref.id)), ...(read.notRead ? { notRead: read.notRead } : {}) };
    }

    /**
     * The person says so, here or to an agent that asked (deploy-take.ts). One that is there becomes a place of this workspace. Nothing is changed
     * at the provider, and each change to it asks the person until they let Genie manage it. `other`: what it is to run from now on, once a plan
     * that says so was approved. `asked`: the repository it had when an agent asked.
     */
    async adopt(workspaceId: string, accountId: string, serviceId: string, { other, asked: then }: { readonly other?: NonNullable<KeptTarget['repo']> | undefined; readonly asked?: string | undefined } = {}): Promise<Said<{ readonly target: KeptTarget; /** It runs what was asked for already. */ readonly asItWas: boolean }>> {
        const found = await this.found(workspaceId, accountId);
        if (!found.ok) return found;
        const service = found.services.find((s) => s.ref.id === serviceId), at = this.#reach(workspaceId, accountId);
        if (!at.ok) return at;
        if (!service) return no(notSeen('There is no such service at this account, or it is a place of a workspace already.', found.notRead));
        const url = service.repo === null ? null : repositoryAt(service.repo.url), now = url === null || service.repo === null || service.repo.branch === null ? null : { url, branch: service.repo.branch, folder: service.repo.folder };
        if (then !== undefined && url !== then) return no('It is built from another repository now than when this was asked. Say no, and let the agent ask again.');
        const asked = other === undefined ? undefined : repositoryAt(other.url);
        if (asked === null) return no(NO_ADDRESS);
        const bad = other === undefined ? null : runsProblem(other);
        if (bad !== null) return no(bad);
        const repo = other === undefined ? now : { url: asked!, branch: other.branch, folder: other.folder };
        const asItWas = repo === now || (repo !== null && now !== null && repositoryKey(repo.url) === repositoryKey(now.url) && repo.branch === now.branch && folderOf(repo.folder) === folderOf(now.folder));
        // Nothing runs there now, and something may have: one that was stopped on purpose is not a first deploy.
        const ran = service.lastDeploy !== null ? null : await at.call((s) => at.adapter.deploys(s, service.ref));
        if (ran?.ok === false) return no(`Genie could not read whether anything ran there before. ${ran.reason}`);
        const put = this.#put({
            id: randomUUID(), workspaceId, accountId, provider: at.account.provider, name: service.ref.name, environment: service.environment, service: service.ref, deployedBefore: ran === null || ran.deploys.length > 0, adopted: true, managed: false, repo,
        });
        return put.ok ? { ...put, asItWas } : put;
    }

    /** A new one: it is made at the provider by its first plan. */
    add(workspaceId: string, given: NewTarget): Said<{ readonly target: KeptTarget }> {
        const at = this.#reach(workspaceId, given.accountId), url = repositoryAt(given.repo);
        if (!at.ok) return at;
        if (url === null) return no(NO_ADDRESS);
        // These stand in Genie's own sentences where the person approves.
        const wrong = lineProblem('The name', given.name) ?? lineProblem('The environment', given.environment) ?? runsProblem(given);
        if (wrong !== null) return no(wrong);
        const same = this.#ports.targets.atAccount(given.accountId).find((t) => t.name === given.name && t.environment === given.environment);
        // Whose it is stays with whom it is.
        if (same) return no(same.workspaceId === workspaceId ? 'There is a place of this name and environment at this account already.' : NAME_TAKEN);
        return this.#put({ id: randomUUID(), workspaceId, accountId: given.accountId, provider: at.account.provider, name: given.name, environment: given.environment, repo: { url, branch: given.branch, folder: given.folder }, service: null, deployedBefore: false, adopted: false, managed: true });
    }

    /* ---------- how it is ---------- */

    plans(workspaceId: string, targetId: string): readonly DeployItem[] { return this.#ports.runner.items(workspaceId).filter((i) => i.targetId === targetId); }
    async deploys(workspaceId: string, targetId: string): Promise<Said<{ readonly deploys: readonly DeployReading[] }>> { return this.#ofService(workspaceId, targetId, 'deploys', (a, s, ref) => a.deploys(s, ref)); }
    /** The deploys of each worker that is a service of its own there. One that the provider does not tell is left out. */
    async workerDeploys(workspaceId: string, targetId: string): Promise<{ readonly name: string; readonly deploys: readonly DeployReading[] }[]> {
        const all = await Promise.all((this.target(workspaceId, targetId)?.workers ?? []).map(async (w) => ({ name: w.name, its: await this.#ofService(workspaceId, targetId, `deploys/${w.id}`, (a, s) => a.deploys(s, w)) })));
        return all.flatMap(({ name, its }) => (its.ok ? [{ name, deploys: its.deploys }] : []));
    }
    /** The worst of the service and its workers: a site whose queue stands still is not well. What a worker's provider does not say is not known, never green. */
    async health(workspaceId: string, targetId: string): Promise<Said<{ readonly health: HealthReading }>> {
        const read = await this.#ofService(workspaceId, targetId, 'health', (a, s, ref) => a.health(s, ref));
        if (!read.ok) return read;
        const theirs = await Promise.all((this.target(workspaceId, targetId)?.workers ?? []).map(async (w): Promise<HealthReading> => {
            const its = await this.#ofService(workspaceId, targetId, `health/${w.id}`, (a, s) => a.health(s, w));
            return its.ok ? { ...its.health, why: `${w.name}: ${its.health.why}` } : { state: 'grey', why: `${w.name}: ${its.reason}`, at: this.#now() };
        }));
        return { ok: true, health: theirs.reduce((worst, one) => (WORST.indexOf(one.state) < WORST.indexOf(worst.state) ? one : worst), read.health) };
    }
    /** Itself, as the provider lists it: its address, its page there, and what is its own. */
    async service(workspaceId: string, targetId: string): Promise<Said<{ readonly service: ServiceReading }>> {
        const target = this.target(workspaceId, targetId), at = target === null ? this.#noTarget() : this.#reach(workspaceId, target.accountId);
        if (!at.ok) return at;
        const read = await this.#fresh(`services/${target!.accountId}`, FRESH_MS, () => at.call((s) => at.adapter.services(s)));
        if (!read.ok) return no(read.reason);
        const service = read.services.find((s) => s.ref.id === target!.service?.id);
        return service ? { ok: true, service: { ...service, resources: [...service.resources, ...(target!.workers ?? [])] } } : no(notSeen('It is not at the provider any more.', read.notRead));
    }
    /** `deployId` null: what it writes while it runs. */
    async logs(workspaceId: string, targetId: string, deployId: string | null, after: string | null): Promise<Said<{ readonly page: LogPage }>> {
        const of = deployId === null ? 'running' as const : { deployId }, its = deployId === null ? null : await this.#ownDeploy(workspaceId, targetId, deployId);
        if (its !== null && !its.ok) return its;
        return this.#ofService(workspaceId, targetId, `logs/${JSON.stringify([deployId, after])}`, (a, s, ref) => a.logs(s, ref, of, after), (a) => (deployId === null ? a.can.runLogs : a.can.buildLogs) ? null : 'This provider gives no such log to Genie.');
    }
    /** The month so far. It is the account's: it can hold what other workspaces run there. */
    async costs(workspaceId: string, accountId: string): Promise<Said<CostsRead>> {
        const at = this.#reach(workspaceId, accountId);
        if (!at.ok) return at;
        if (!at.adapter.can.costs) return no('This provider gives no costs to Genie.');
        const { from, to } = month(this.#now()), { ms, per } = at.adapter.costsEvery;
        return this.#ports.costs.read({ accountId, limit: `${at.account.provider}/${per?.(at.account.identity) ?? accountId}`, from, every: Math.max(FRESH_MS, ms) }, () => at.call((s) => at.adapter.costs(s, from, to)));
    }
    /** What was last read of this month, without asking anybody. */
    lastCosts(accountId: string): AccountCosts | null {
        const read = this.#ports.costs.last(accountId, month(this.#now()).from);
        return read && costsOf(read.reading, read.readAt, []);
    }

    /* ---------- what can be chosen ---------- */

    async fields(workspaceId: string, accountId: string, kind: TargetSpec['kind'] | ResourceKind, picked: Readonly<Record<string, string>>): Promise<Said<{ readonly fields: readonly FieldAsked[] }>> {
        const at = this.#reach(workspaceId, accountId);
        return at.ok ? this.#fresh(`fields/${accountId}/${JSON.stringify([kind, picked])}`, FRESH_MS, () => at.call((s) => at.adapter.fields(s, kind, picked))) : at;
    }
    async choices(workspaceId: string, accountId: string, question: ChoiceQuestion): Promise<Said<{ readonly choices: Choices }>> {
        const at = this.#reach(workspaceId, accountId);
        return at.ok ? this.#fresh(`choices/${accountId}/${JSON.stringify([question.field, question.picked])}`, FRESH_MS, () => at.call((s) => at.adapter.choices(s, question))) : at;
    }

    /** What can stand beside a service at this account, and what of that is there. */
    async beside(workspaceId: string, accountId: string): Promise<Said<{ readonly makes: ProviderBeside['makes']; readonly there: readonly BesideThere[] }>> {
        const at = this.#reach(workspaceId, accountId);
        if (!at.ok) return at;
        const { beside } = at.adapter;
        if (!beside) return { ok: true, makes: [], there: [] };
        const read = await this.#fresh(`beside/${accountId}`, FRESH_MS, () => at.call((s) => beside.there(s)));
        return read.ok ? { ok: true, makes: beside.makes, there: read.there } : no(read.reason);
    }

    /* ---------- wants ---------- */

    /** The newest commit of its branch; the whole of one that is given. */
    async deployWant(workspaceId: string, targetId: string, commit: string | null): Promise<Said<{ readonly want: Want }>> {
        const target = this.target(workspaceId, targetId);
        if (!target) return this.#noTarget();
        if (commit !== null) return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) ? { ok: true, want: { kind: 'deploy', commit } } : no('Give the whole name of the commit.');
        if (target.repo === null) return no('Genie does not know the repository of this service.');
        const now = await this.#ports.newestCommit(target.repo);
        return now.ok ? { ok: true, want: { kind: 'deploy', commit: now.commit } } : no(now.reason);
    }
    /** Only to a deploy of this very service. */
    async backWant(workspaceId: string, targetId: string, deployId: string): Promise<Said<{ readonly want: Want }>> {
        const its = await this.#ownDeploy(workspaceId, targetId, deployId);
        return its.ok ? { ok: true, want: { kind: 'go-back', deployId } } : its;
    }
    beWant(workspaceId: string, targetId: string, asked: Asked, values: Readonly<Record<string, string>> = {}): Said<{ readonly want: Want }> {
        const target = this.target(workspaceId, targetId);
        if (!target) return this.#noTarget();
        if (target.repo === null) return no('Genie does not know the repository of this service.');
        const { workers = [] } = asked, can = workers.length === 0 ? undefined : this.#ports.adapter(target.provider)?.workers;
        if (workers.length > 0) {
            if (!can?.can) return no(can?.why ?? 'Genie cannot set up a worker beside it here.');
            if (asked.kind !== 'web') return no('A worker stands only beside a site or API.');
            if (new Set([target.name, ...workers.map((w) => w.name)]).size !== workers.length + 1) return no('Give each worker a name of its own.');
            if (workers.some((w) => w.start.trim() === '')) return no('A worker needs the command it runs.');
        }
        const wrong = askedProblem(asked, values);
        if (wrong !== null) return no(wrong);
        return { ok: true, want: { kind: 'be', spec: { ...asked, name: target.name, environment: target.environment ?? 'production', repo: target.repo } } };
    }
    /** What it is and what is its own at the provider, as the provider names it: an id of anything else is refused, and nobody can give it a harmless name. */
    async destroyWant(workspaceId: string, targetId: string, ids: readonly string[]): Promise<Said<{ readonly want: Want }>> {
        const target = this.target(workspaceId, targetId), at = target === null ? this.#noTarget() : this.#reach(workspaceId, target.accountId);
        if (!at.ok) return at;
        const read = await this.#fresh(`services/${target!.accountId}`, FRESH_MS, () => at.call((s) => at.adapter.services(s)));
        if (!read.ok) return no(read.reason);
        const service = read.services.find((s) => s.ref.id === target!.service?.id), workers = target!.workers ?? [], own: readonly ProviderRef[] = [...(service?.resources ?? []), ...workers, ...(service ? [service.ref] : [])];
        // Its workers go with it: they are nothing without it, and would cost on.
        const wanted = new Set([...ids, ...(service && ids.includes(service.ref.id) ? workers.map((w) => w.id) : [])]), refs = own.filter((r) => wanted.has(r.id));
        return ids.length > 0 && refs.length === wanted.size ? { ok: true, want: { kind: 'destroy', refs } } : no(service === undefined && read.notRead ? notSeen('', read.notRead) : `Only what belongs to this service can be destroyed: ${own.map((r) => `${r.kind} ${r.name} (${r.id})`).join(', ') || 'nothing of it is there'}.`);
    }

    /** What the repository is, by its own files at the newest commit of the branch. */
    async stack(repo: { readonly url: string; readonly branch: string; readonly folder: string | null }): Promise<Said<{ readonly stack: Stack }>> {
        const newest = await this.#fresh(`newest/${JSON.stringify([repo.url, repo.branch])}`, FRESH_MS, () => this.#ports.newestCommit(repo));
        if (!newest.ok) return no(newest.reason);
        const { commit } = newest, read = await this.#fresh(`stack/${JSON.stringify([repo.url, commit, repo.folder])}`, FRESH_MS, () => this.#ports.stackAt({ url: repo.url, commit, folder: repo.folder }));
        return read.ok ? read : no(read.reason);
    }
    /** Why the provider cannot run it, in its own words. What could not be read is not refused: the provider's build says what is wrong then. */
    async #cannotRun(workspaceId: string, targetId: string, want: Want): Promise<string | null> {
        const target = this.target(workspaceId, targetId), cannotRun = target ? this.#ports.adapter(target.provider)?.cannotRun : undefined;
        if (want.kind !== 'be' || want.spec.kind === 'static' || cannotRun === undefined || !target?.repo) return null;
        const read = await this.stack(target.repo);
        return read.ok ? cannotRunIt(read.stack, target.provider, cannotRun) : null;
    }

    async look(workspaceId: string, targetId: string, want: Want, by: AuditActor, values: Readonly<Record<string, string>> = {}): Promise<Looked> {
        const cannot = await this.#cannotRun(workspaceId, targetId, want);
        return cannot === null ? this.#ports.runner.look({ workspaceId, targetId, want, by, values }) : no(cannot);
    }
    async propose(workspaceId: string, targetId: string, want: Want, by: AuditActor, values: Readonly<Record<string, string>> = {}, hash?: string): Promise<Proposed> {
        const cannot = await this.#cannotRun(workspaceId, targetId, want);
        if (cannot !== null) return { kind: 'refused', reason: cannot };
        const done = await this.#ports.runner.propose({ workspaceId, targetId, want, by, values }, hash);
        this.#forgetTarget(targetId);
        return done;
    }

    /** No sign-in of this workspace's accounts and nothing shaped like one stands in it any more. For what an agent reads: refused while one of them cannot be read. */
    async withoutSecrets<T>(workspaceId: string, answer: T): Promise<Said<{ readonly answer: T }>> {
        const unread = this.#ports.accounts.problem();
        if (unread !== null) return no(unread);
        let out = answer;
        for (const account of this.#ports.accounts.forWorkspace(workspaceId)) {
            const clean = await this.#ports.sessions.without(handleOf(this.#ports.accounts, account), out);
            if (!clean.ok) return no(`Genie could not read the sign-in of ${account.label} on this computer, so it cannot be sure that it does not stand in the answer.`);
            out = clean.answer;
        }
        return { ok: true, answer: out };
    }

    /* ---------- */

    /** Not found, or not known: a list that cannot be read is said so. */
    #noTarget(): { readonly ok: false; readonly reason: string } { return no(this.#ports.targets.problem() ?? NO_TARGET); }
    /** Null, or why there seem to be no accounts or no places. */
    problem(): string | null { return this.#ports.accounts.problem() ?? this.#ports.targets.problem(); }
    #put(target: KeptTarget): Said<{ readonly target: KeptTarget }> { const kept = this.#ports.targets.put(target); return kept.ok ? { ok: true, target } : kept; }

    #reach(workspaceId: string, accountId: string): Reached | { readonly ok: false; readonly reason: string } {
        const account = this.#ports.accounts.forWorkspace(workspaceId).find((a) => a.id === accountId);
        if (!account) return no('This workspace has no such cloud account.');
        if (account.status === 'sign-in-again') return no(`The person has to sign in to ${account.label} again.`);
        const adapter = this.#ports.adapter(account.provider);
        if (!adapter) return no('Genie does not deploy to this provider.');
        const handle = handleOf(this.#ports.accounts, account);
        return {
            ok: true, account, adapter,
            call: async (ask) => {
                const reply = await this.#ports.sessions.call(adapter, handle, ask);
                if (!reply.ok && reply.why === 'sign-in-again') this.#ports.accounts.markSignInAgain(accountId, account.signIn, reply.other);
                return reply;
            },
        };
    }

    async #ofService<T extends object>(workspaceId: string, targetId: string, what: string, ask: (a: ProviderAdapter, s: ProviderSession, ref: ProviderRef) => Promise<Reply<T>>, cannot: (a: ProviderAdapter) => string | null = () => null): Promise<Said<T>> {
        const target = this.target(workspaceId, targetId);
        if (!target) return this.#noTarget();
        const { service } = target, at = this.#reach(workspaceId, target.accountId);
        if (!at.ok) return at;
        if (service === null) return no('It is not made at the provider yet.');
        const refused = cannot(at.adapter);
        if (refused !== null) return no(refused);
        const read = await this.#fresh(`of/${targetId}/${what}`, FRESH_MS, () => at.call((s) => ask(at.adapter, s, service)));
        return read.ok ? read : no(read.reason);
    }

    /** An id is what an agent typed: the provider would answer for any deploy of the account, another workspace's too. */
    async #ownDeploy(workspaceId: string, targetId: string, deployId: string): Promise<Said<object>> {
        const read = await this.deploys(workspaceId, targetId);
        return !read.ok || read.deploys.some((d) => d.id === deployId) ? read : no('There is no such deploy of this service.');
    }

    /** Only an answer is used again: after a failure the next one asks anew. */
    #fresh<T extends object>(key: string, ms: number, ask: () => Promise<Reply<T>>): Promise<Reply<T>> {
        const now = this.#now();
        for (const [k, had] of this.#read) if (now - had.at >= had.for) this.#read.delete(k);
        const had = this.#read.get(key);
        if (had) return had.reply as Promise<Reply<T>>;
        const reply = ask(), mine = { at: now, for: ms, reply };
        this.#read.set(key, mine);
        const drop = (): void => { if (this.#read.get(key) === mine) this.#read.delete(key); };
        reply.then((r) => { if (!r.ok) drop(); }, drop);
        return reply;
    }
    #forgetTarget(targetId: string): void { for (const key of [...this.#read.keys()]) if (key.startsWith(`of/${targetId}/`) || key.startsWith('services/')) this.#read.delete(key); }
}
