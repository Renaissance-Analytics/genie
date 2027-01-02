import { CLOUD_NAMES, accountWarnings, type CloudName } from '../core/deploy-account.js';
import { apartOf, type AccountCosts, type Acted, type Change, type DeployAct, type DeployAnswer, type DeployPage, type DeployQuestion, type LogLines, type NewPlace, type PageAccount, type PageConnecting, type PageEnded, type PagePlace, type PagePlan, type PageRepo, type PageRules, type PlaceNow, type RulesOf, type Said } from '../core/deploy-page.js';
import type { OwnRules } from '../core/deploy-rules.js';
import { deployPlanView, deployTitle } from '../core/deploy-view.js';
import type { CloudAccount } from './deploy-accounts.js';
import { withoutKeyBlocks, type AuditActor } from './deploy-audit.js';
import { connectInBrowser, type BrowserAt } from './deploy-browser.js';
import { checkAccount, connectAccount, disconnectAccount } from './deploy-connect.js';
import { planRead } from './deploy-deck.js';
import { budgetOf, costsOf } from './deploy-costs.js';
import { seenDeploy } from './deploy-desk.js';
import type { DeployHost } from './deploy-host.js';
import type { ProviderAdapter, TargetSpec, Want } from './deploy-provider.js';
import type { Proposed } from './deploy-runner.js';
import type { RulePlace } from './deploy-rule-book.js';
import type { KeptTarget } from './deploy-targets.js';
import { repoAt } from '../core/repo-address.js';
import { repoNamed, type ReposRead } from './workspace-repos.js';

/**
 * THE DEPLOYMENT TAB'S HALF ON THE HOST (Tynn #883). What it shows is what the desk, the runner and the rule book say; it decides nothing.
 *
 * THE PERSON ONLY APPROVES. What they ask for here becomes a plan that waits for their yes, as an agent's does. `act` is for the owner of
 * this computer alone (deploy-protocol.ts); no agent has a way to it, and an agent's rules are changed nowhere else.
 *
 * A KEY GOES IN AND NEVER OUT: it is handed to the connecting, and no answer, log line or word of this file has it.
 */
export interface DeployPagePorts {
    readonly deployment: Pick<DeployHost, 'accounts' | 'targets' | 'rules' | 'budgets' | 'sessions' | 'runner' | 'desk' | 'record'>;
    readonly adapters: readonly ProviderAdapter[];
    workspaces(): readonly { readonly id: string; readonly name: string }[];
    repos(workspaceId: string): Promise<ReposRead>;
    /** Waits on this computer for the answer of a sign-in in the browser. */
    readonly listen: BrowserAt['listen'];
    changed(): void;
    now?(): number;
}
/** `open`: the browser of the person who asks, who sits at this host's own computer. Null: they are somewhere else, or no window of Genie is here. */
export interface Asker { readonly open: BrowserAt['open'] | null }

const PERSON = { kind: 'person' } as const;
const no = (reason: string): { readonly ok: false; readonly reason: string } => ({ ok: false, reason });
const NOT_HERE = 'There is no such place to deploy to in this workspace.';
const WRITTEN: ReadonlySet<DeployAct['do']> = new Set(['disconnect', 'share', 'budget', 'add', 'take', 'forget']);
/** A connection's end is shown this long, for a window that was away meanwhile. */
const CONNECTED_FOR_MS = 60_000;

/** A cell that a spreadsheet takes for text, whatever it starts with. */
const cell = (value: string): string => `"${(/^[=+@\t\r-]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
const whoWords = (by: AuditActor): string => (by.kind === 'person' ? 'You' : by.kind === 'genie' ? 'Genie' : by.name);

/** Every typed setting is taken for a secret: its name is in the plan, its value never. */
const asked = ({ kind, build, start, fields, workers, variables }: Change, resources: TargetSpec['resources']) => ({ kind, build, start, fields, resources, ...(workers?.length ? { workers } : {}), env: Object.keys(variables).map((name) => ({ name, mark: '', secret: true })) });

export class DeployPageHost {
    readonly #ports: DeployPagePorts;
    readonly #now: () => number;
    readonly #adapters: ReadonlyMap<CloudName, ProviderAdapter>;
    #connecting: { readonly workspaceId: string; readonly stop: AbortController; readonly now: PageConnecting; readonly at: number } | null = null;

    constructor(ports: DeployPagePorts) {
        this.#ports = ports;
        this.#now = () => ports.now?.() ?? Date.now();
        this.#adapters = new Map(ports.adapters.map((a) => [a.provider, a]));
    }

    /* ---------- what is there ---------- */

    async page(workspaceId: string): Promise<Said<{ readonly page: DeployPage }>> {
        const { deployment, adapters, workspaces } = this.#ports, { accounts, targets, rules, runner, desk } = deployment, now = this.#now();
        await rules.ready(workspaceId);
        const read = await this.#ports.repos(workspaceId), repos = read.ok ? read.repos : [], mine = targets.forWorkspace(workspaceId), items = runner.items(workspaceId);
        const connecting = this.#connecting?.workspaceId === workspaceId && (this.#connecting.now.state === 'waiting' || now - this.#connecting.at < CONNECTED_FOR_MS) ? this.#connecting.now : null;
        const ended = mine.flatMap((t): PageEnded[] => {
            const last = items.filter((i) => i.targetId === t.id && i.state !== 'waiting').sort((a, b) => b.at - a.at)[0];
            return last && (last.state === 'failed' || last.state === 'unknown') ? [{ placeId: t.id, at: last.endedAt ?? last.at, state: last.state, said: last.said ?? last.steps.find((s) => s.reason !== null)?.reason ?? 'It did not end well.' }] : [];
        });
        return {
            ok: true,
            page: {
                places: mine.map((t): PagePlace => ({
                    id: t.id, accountId: t.accountId, provider: t.provider, name: t.name, environment: t.environment, made: t.service !== null,
                    repo: t.repo === null ? null : { ...repoNamed(repos, t.repo.url), branch: t.repo.branch, folder: t.repo.folder },
                    managed: t.adopted && t.managed && t.managedSince ? { since: t.managedSince.at, by: whoWords(t.managedSince.by) } : null,
                    kind: items.filter((i) => i.targetId === t.id).sort((a, b) => b.at - a.at).flatMap((i) => (i.want.kind === 'be' ? [i.want.spec.kind] : []))[0] ?? null, unmanaged: t.adopted && !t.managed, working: items.some((i) => i.targetId === t.id && i.state === 'running'),
                })),
                accounts: accounts.forWorkspace(workspaceId).map((a) => this.#account(a, now)),
                repos, reposProblem: read.ok ? null : read.reason,
                plans: items.filter((i) => i.state === 'waiting').map((item): PagePlan => {
                    const plan = planRead(item, { accounts, targets, rulesFor: (t) => rules.rulesFor(t), budgetOf: budgetOf(deployment), canStopManaging: true });
                    return { id: item.id, placeId: item.targetId, at: item.at, title: deployTitle(plan, item.by.kind === 'person' ? null : whoWords(item.by), item.cleans !== null && item.unsure ? 'unknown' : item.cleans !== null), said: item.said, mine: item.by.kind === 'person', agent: item.by.kind === 'agent' && item.by.workspace === workspaceId ? item.by.name : null, view: deployPlanView(plan, now) };
                }),
                ended,
                providers: adapters.map((a) => ({ provider: a.provider, ways: a.ways.map((w) => (w.how === 'key' ? { how: 'key' as const, allows: w.allows, pageUrl: w.pageUrl, scopes: w.scopes } : { how: w.how, allows: w.allows })), variables: a.variables ?? null, ...(a.noVariables ? { noVariables: a.noVariables } : {}), workers: a.workers ?? null, cannotRun: a.cannotRun ?? {}, container: a.container ?? null })),
                workspaces: [...workspaces()], connecting, rules: this.#rules(workspaceId, repos, mine, (place) => rules.own(place)), rulesWhy: rules.doubt(workspaceId), rulesFound: this.#rules(workspaceId, repos, mine, (place) => rules.found(place)), problem: desk.problem() ?? runner.problem() ?? deployment.budgets.problem(),
            },
        };
    }

    async place(workspaceId: string, placeId: string): Promise<Said<{ readonly now: PlaceNow }>> {
        const { desk } = this.#ports.deployment, target = desk.target(workspaceId, placeId);
        if (!target) return no(NOT_HERE);
        const can = this.#adapters.get(target.provider)?.can, logs = { build: can?.buildLogs === true, run: can?.runLogs === true };
        if (target.service === null) return { ok: true, now: { health: { state: 'grey', why: 'It is not made at the provider yet.', at: this.#now() }, deploys: [], url: null, pageUrl: null, logs: { build: false, run: false }, own: [] } };
        const [health, deploys, service, workers] = await Promise.all([desk.health(workspaceId, placeId), desk.deploys(workspaceId, placeId), desk.service(workspaceId, placeId), desk.workerDeploys(workspaceId, placeId)]);
        const list = deploys.ok ? deploys.deploys.map(seenDeploy) : null;
        return {
            ok: true,
            now: {
                health: health.ok ? health.health : { state: 'grey', why: health.reason, at: this.#now() },
                deploys: list, apart: list === null ? null : apartOf(list, workers.map((w) => ({ name: w.name, deploys: w.deploys.map(seenDeploy) }))),
                url: service.ok ? service.service.url : null, pageUrl: service.ok ? service.service.pageUrl : null, logs,
                own: service.ok ? [service.service.ref, ...service.service.resources].map(({ id, kind, name }) => ({ id, kind, name })) : [],
            },
        };
    }

    async logs(workspaceId: string, placeId: string, deployId: string | null, after: string | null): Promise<Said<{ readonly page: LogLines }>> {
        const { desk } = this.#ports.deployment, read = await desk.logs(workspaceId, placeId, deployId, after);
        if (!read.ok) return read;
        const clean = await desk.withoutSecrets(workspaceId, withoutKeyBlocks(read.page.lines.map((l) => l.text)));
        return clean.ok ? { ok: true, page: { next: read.page.next, lines: read.page.lines.map(({ at }, i) => ({ at, text: clean.answer[i]! })) } } : clean;
    }

    async costs(workspaceId: string, accountId: string): Promise<Said<{ readonly costs: AccountCosts }>> {
        const { desk } = this.#ports.deployment, read = await desk.costs(workspaceId, accountId);
        if (!read.ok) return read;
        const mine = desk.targets(workspaceId).filter((t) => t.accountId === accountId && t.service !== null);
        const places = await Promise.all(mine.map(async (t) => { const s = await desk.service(workspaceId, t.id); return { id: t.id, own: s.ok ? [s.service.ref, ...s.service.resources].map((r) => r.id) : [t.service!.id] }; }));
        return { ok: true, costs: costsOf(read.reading, read.readAt, places) };
    }

    /** Only this workspace's own, with no hash and no id that says nothing to a person. */
    async record(workspaceId: string): Promise<Said<{ readonly csv: string }>> {
        const { accounts, targets, record } = this.#ports.deployment, mine = targets.forWorkspace(workspaceId), names = new Map(mine.map((t) => [t.id, [t.name, t.environment].filter((x) => x !== null).join(', ')]));
        const lines = await record.read();
        if (lines === null) return no('Genie cannot read its record just now.');
        const rows = lines.filter((l) => l.workspaceId === workspaceId || (l.actor.kind === 'agent' && l.actor.workspace === workspaceId))
            .map((l) => [l.at, whoWords(l.actor), l.action, names.get(l.target ?? '') ?? l.name ?? '', accounts.list().find((a) => a.id === l.accountId)?.label ?? '', l.result]);
        return { ok: true, csv: [['Time', 'Who', 'What', 'Service', 'Account', 'Result'], ...rows].map((row) => row.map(cell).join(',')).join('\r\n') };
    }

    async ask(workspaceId: string, q: DeployQuestion): Promise<DeployAnswer> {
        const { desk } = this.#ports.deployment;
        if (q.ask === 'stack') {
            // Only what this workspace has: the form is no way to have any address fetched.
            const read = await this.#ports.repos(workspaceId);
            if (!read.ok) return no(read.reason);
            const repo = repoAt(read.repos, q.repo);
            return repo?.url ? desk.stack({ url: repo.url, branch: q.branch, folder: q.folder }) : no('This workspace has no such repository.');
        }
        if (q.ask === 'services') {
            const [found, read] = await Promise.all([desk.found(workspaceId, q.accountId), this.#ports.repos(workspaceId)]), repos = read.ok ? read.repos : [];
            return found.ok ? { ok: true, services: found.services.map((s) => ({ id: s.ref.id, name: s.ref.name, environment: s.environment, live: s.lastDeploy !== null, repo: s.repo === null ? null : { ...s.repo, url: repoNamed(repos, s.repo.url).url } })), ...(found.notRead ? { notRead: found.notRead } : {}) } : found;
        }
        if (q.ask === 'beside') { const read = await desk.beside(workspaceId, q.accountId); return read.ok ? { ok: true, makes: read.makes, there: read.there.map(({ ref, says, asks }) => ({ id: ref.id, kind: ref.kind, name: ref.name, says, asks })) } : read; }
        if (q.ask === 'fields') { const read = await desk.fields(workspaceId, q.accountId, q.kind, q.picked); return read.ok ? { ok: true, fields: read.fields } : read; }
        const read = await desk.choices(workspaceId, q.accountId, { field: q.field, picked: q.picked });
        return !read.ok ? read : read.choices.listed ? { ok: true, choices: read.choices.choices.map(({ value, label }) => ({ value, label })), source: read.choices.source } : { ok: true, choices: null, source: null };
    }

    /* ---------- what the person does ---------- */

    async act(workspaceId: string, act: DeployAct, asker: Asker): Promise<Acted> {
        // What becomes a plan is written down by the runner, and the rules by their book: here only what is neither.
        const own = 'accountId' in act ? { accountId: act.accountId } : 'placeId' in act ? { target: act.placeId } : {}, name = 'target' in own ? this.#ports.deployment.targets.get(own.target)?.name : undefined;
        const done = await this.#act(workspaceId, act, asker);
        if (WRITTEN.has(act.do) && done.ok) await this.#write(workspaceId, act.do, { ...own, ...(act.do === 'add' ? { accountId: act.place.accountId, name: act.place.name } : name === undefined ? {} : { name }) });
        this.#ports.changed();
        return done;
    }

    async #act(workspaceId: string, act: DeployAct, asker: Asker): Promise<Acted> {
        const { accounts, runner, sessions, rules, targets, desk } = this.#ports.deployment;
        const mineAccount = (id: string): CloudAccount | null => accounts.forWorkspace(workspaceId).find((a) => a.id === id) ?? null;
        switch (act.do) {
            case 'connect': return this.#connect(workspaceId, act, asker);
            case 'stop-connecting': this.#connecting?.stop.abort(); this.#connecting = null; return { ok: true };
            case 'check': case 'disconnect': {
                const account = mineAccount(act.accountId), adapter = account === null ? undefined : this.#adapters.get(account.provider);
                if (!account || !adapter) return no('This workspace has no such cloud account.');
                if (act.do === 'check') { const done = await checkAccount(sessions, accounts, adapter, account.id); return done.ok ? { ok: true } : no(done.reason); }
                const done = await disconnectAccount(sessions, accounts, adapter, account.id);
                return done.ok ? { ok: true, ...(done.stays === null ? {} : { says: done.stays.reason, pageUrl: done.stays.pageUrl }) } : done;
            }
            case 'share': {
                const account = mineAccount(act.accountId);
                if (!account) return no('This workspace has no such cloud account.');
                // A workspace that sleeps is not on the page, so nobody took it away there.
                const known = this.#ports.workspaces().map((w) => w.id), workspaces = [...act.workspaces.filter((id) => known.includes(id)), ...account.workspaces.filter((id) => !known.includes(id))];
                return accounts.update(act.accountId, { workspaces }) === null ? no('This account is not connected any more.') : { ok: true };
            }
            case 'budget': return mineAccount(act.accountId) ? this.#ports.deployment.budgets.set(act.accountId, act.budget) : no('This workspace has no such cloud account.');
            case 'add': return this.#add(workspaceId, act.place);
            case 'take': { const made = await desk.adopt(workspaceId, act.accountId, act.serviceId); return made.ok ? { ok: true } : made; }
            case 'change': {
                const target = desk.target(workspaceId, act.placeId), beside = target === null ? no(NOT_HERE) : await this.#beside(workspaceId, target.accountId, act.change);
                if (!beside.ok) return beside;
                const want = desk.beWant(workspaceId, act.placeId, asked(act.change, beside.resources));
                return want.ok ? this.#propose(workspaceId, act.placeId, want.want, act.change.variables) : want;
            }
            case 'forget': {
                if (!desk.target(workspaceId, act.placeId)) return no(NOT_HERE);
                if (runner.items(workspaceId).some((i) => i.targetId === act.placeId && i.state === 'running')) return no('Genie is working on it. Wait until that ends.');
                for (const item of runner.items(workspaceId).filter((i) => i.targetId === act.placeId && i.state === 'waiting')) await runner.reject(item.id, PERSON);
                targets.remove(act.placeId);
                return { ok: true };
            }
            case 'stop-managing': return runner.stopManaging(workspaceId, act.placeId, PERSON);
            case 'deploy': { const want = await desk.deployWant(workspaceId, act.placeId, act.commit); return want.ok ? this.#propose(workspaceId, act.placeId, want.want) : want; }
            case 'go-back': { const want = await desk.backWant(workspaceId, act.placeId, act.deployId); return want.ok ? this.#propose(workspaceId, act.placeId, want.want) : want; }
            case 'destroy': { const want = await desk.destroyWant(workspaceId, act.placeId, act.ids); return want.ok ? this.#propose(workspaceId, act.placeId, want.want) : want; }
            case 'approve': return this.#waits(workspaceId, act.planId) ? runner.approve(act.planId, PERSON, act.typed, act.manage) : no('This is not waiting any more.');
            case 'reject': {
                const item = this.#waits(workspaceId, act.planId);
                if (!item) return no('This is not waiting any more.');
                const done = await runner.reject(act.planId, PERSON), target = targets.get(item.targetId);
                // A place that was only ever asked for here is none, once the person says no to it.
                if (done.ok && item.by.kind === 'person' && target && target.service === null && !runner.items(workspaceId).some((i) => i.targetId === target.id)) targets.remove(target.id);
                return done;
            }
            case 'rules-again': return rules.startAgain(workspaceId, PERSON);
            case 'rules': {
                const place = this.#rulePlace(workspaceId, act.for);
                return place === null ? no(NOT_HERE) : rules.set(place, act.own, PERSON, act.was);
            }
        }
    }

    /* ---------- */

    /** What was done is done, whether or not it can be written down: nothing here changes a provider. */
    async #write(workspaceId: string, action: string, about: { readonly accountId?: string; readonly target?: string; readonly name?: string }): Promise<void> {
        await this.#ports.deployment.record.append({ actor: PERSON, action, result: 'done', workspaceId, ...about }).catch(() => undefined);
    }
    #waits(workspaceId: string, planId: string) { return this.#ports.deployment.runner.items(workspaceId).find((i) => i.id === planId && i.state === 'waiting') ?? null; }

    async #propose(workspaceId: string, placeId: string, want: Want, values: Readonly<Record<string, string>> = {}): Promise<Acted> {
        const done: Proposed = await this.#ports.deployment.desk.propose(workspaceId, placeId, want, PERSON, values);
        switch (done.kind) {
            case 'nothing': return { ok: true, says: 'It is so already. There is nothing to do.' };
            case 'refused': return no(done.reason);
            case 'waiting': return { ok: true, planId: done.itemId };
            case 'running': return { ok: true };
        }
    }

    /** The picked ones as the provider names them now. Of what was typed only what that one asks for is taken: it cannot be made another. */
    async #beside(workspaceId: string, accountId: string, { beside: picked, fresh = [] }: Pick<Change, 'beside' | 'fresh'>): Promise<Said<{ readonly resources: TargetSpec['resources'] }>> {
        if (picked.length + fresh.length === 0) return { ok: true, resources: [] };
        const read = await this.#ports.deployment.desk.beside(workspaceId, accountId);
        if (!read.ok) return read;
        const found = picked.map(({ id, fields }) => ({ one: read.there.find((b) => b.ref.id === id), fields }));
        if (found.some(({ one }) => one === undefined)) return no('A database or cache you picked is not there any more. Pick again.');
        // A new one of a name that is there would be that one: what is somebody else's is only connected on purpose.
        for (const { kind, name } of fresh) {
            if (!read.makes.includes(kind)) return no(`Genie cannot make a ${kind} there. Make it at the provider, then connect it here.`);
            if (read.there.some((b) => b.ref.kind === kind && b.ref.name === name)) return no(`There is a ${kind} called ${name} already. Connect it, or take another name.`);
        }
        return { ok: true, resources: [...fresh, ...found.map(({ one, fields }) => ({ kind: one!.ref.kind as TargetSpec['resources'][number]['kind'], name: one!.ref.name, fields: { ...one!.fields, ...Object.fromEntries(one!.asks.flatMap((a) => (fields[a.field] ? [[a.field, fields[a.field]!]] : []))) } }))] };
    }

    async #add(workspaceId: string, place: NewPlace): Promise<Acted> {
        const { desk, targets } = this.#ports.deployment, { accountId, repo, branch, folder, serviceId, name, environment, build, start, fields, beside: picked, fresh = [], workers = [], variables } = place;
        const beside = await this.#beside(workspaceId, accountId, place);
        if (!beside.ok) return beside;
        const made: Said<{ readonly target: KeptTarget; readonly asItWas?: boolean }> = serviceId === null ? desk.add(workspaceId, { accountId, name, environment, repo, branch, folder }) : await desk.adopt(workspaceId, accountId, serviceId, { other: { url: repo, branch, folder } });
        if (!made.ok) return made;
        // One that runs this repository already is only deployed; anything else has to become it.
        const want = serviceId !== null && made.asItWas === true && Object.keys(variables).length === 0 && picked.length + fresh.length + workers.length === 0 && build === null && start === null && Object.keys(fields).length === 0 ? await desk.deployWant(workspaceId, made.target.id, null)
            : desk.beWant(workspaceId, made.target.id, asked(place, beside.resources));
        const done = want.ok ? await this.#propose(workspaceId, made.target.id, want.want, variables) : want;
        // What could not even be planned leaves nothing in the list; the person mends the form and asks again.
        if (!done.ok) targets.remove(made.target.id);
        return done;
    }

    async #connect(workspaceId: string, act: Extract<DeployAct, { do: 'connect' }>, asker: Asker): Promise<Acted> {
        const { accounts, sessions } = this.#ports.deployment, adapter = this.#adapters.get(act.provider), known = this.#ports.workspaces().map((w) => w.id);
        if (!adapter?.ways.some((w) => w.how === act.how)) return no('Genie cannot connect this provider that way.');
        const workspaces = [...new Set([workspaceId, ...act.workspaces.filter((id) => known.includes(id))])];
        if (act.how === 'key') {
            const key = act.key?.trim() ?? '';
            if (key === '') return no('Paste the key first.');
            const done = await connectAccount(sessions, accounts, adapter, { how: 'key', kept: key, workspaces, ...(act.expiresAt === undefined ? {} : { expiresAt: act.expiresAt }) });
            if (!done.ok) return no(done.reason);
            await this.#write(workspaceId, 'connect', { accountId: done.account.id });
            return { ok: true, accountId: done.account.id };
        }
        const { listen } = this.#ports, { open } = asker;
        // The answer comes back to the computer whose browser it is (Tynn #883): from elsewhere only once two Genies have shown it to work.
        if (act.how !== 'browser' || open === null) return no(`Connect ${CLOUD_NAMES[act.provider]} in Genie on a computer: on the one this Genie runs on.`);
        this.#connecting?.stop.abort();
        const stop = new AbortController(), { provider } = act;
        const say = (now: PageConnecting): void => { if (stop.signal.aborted) return; this.#connecting = { workspaceId, stop, now, at: this.#now() }; };
        say({ state: 'waiting', provider });
        void connectInBrowser(sessions, accounts, adapter, workspaces, { listen, open }, stop.signal)
            .then(async (done) => {
                if (done.ok) await this.#write(workspaceId, 'connect', { accountId: done.account.id });
                say(done.ok ? { state: 'done', provider, accountId: done.account.id } : { state: 'failed', provider, reason: done.reason });
            }).catch(() => say({ state: 'failed', provider, reason: 'The sign-in did not work. Try again.' }))
            .finally(() => { this.#ports.changed(); });
        return { ok: true };
    }

    #account(a: CloudAccount, now: number): PageAccount {
        return { id: a.id, provider: a.provider, label: a.label, how: a.how, status: a.status, other: a.other, may: a.capabilities, warnings: accountWarnings(a, now), expiresAt: a.expiresAt, workspaces: a.workspaces, costs: this.#adapters.get(a.provider)?.can.costs === true, budget: this.#ports.deployment.budgets.get(a.id) };
    }

    #rules(workspaceId: string, repos: readonly PageRepo[], places: readonly KeptTarget[], at: (place: RulePlace) => OwnRules | null): PageRules | null {
        const workspace = at({ workspaceId, of: 'workspace' });
        if (workspace === null) return null;
        const set = <T>(all: readonly T[], key: (one: T) => string, place: (one: T) => RulePlace) => Object.fromEntries(all.map((one) => [key(one), at(place(one)) ?? {}] as const).filter(([, own]) => Object.keys(own).length > 0));
        const urls = [...new Set([...repos.flatMap((r) => (r.url === null ? [] : [r.url])), ...places.flatMap((t) => (t.repo === null || repoAt(repos, t.repo.url) !== null ? [] : [t.repo.url]))])];
        return { workspace, repos: set(urls, (url) => url, (repo) => ({ workspaceId, of: 'repo', repo })), places: set(places, (t) => t.id, (t) => ({ workspaceId, of: 'target', targetId: t.id })) };
    }
    #rulePlace(workspaceId: string, of: RulesOf): RulePlace | null {
        if (of.of === 'workspace') return { workspaceId, of: 'workspace' };
        if (of.of === 'repo') return { workspaceId, of: 'repo', repo: of.repo };
        return this.#ports.deployment.desk.target(workspaceId, of.placeId) ? { workspaceId, of: 'target', targetId: of.placeId } : null;
    }
}

