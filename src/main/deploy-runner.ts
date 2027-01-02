import { randomUUID } from 'node:crypto';
import type { KeysRead } from '../core/deploy-keys.js';
import { billChange } from '../core/deploy-estimate.js';
import type { CloudAccountBook } from './deploy-accounts.js';
import { ApprovalBook, typedNamesNeeded, type Approver } from './deploy-approval.js';
import { redactSecrets, type AuditActor, type DeployAudit } from './deploy-audit.js';
import { repositoryAt } from '../core/repo-address.js';
import { isStepKind, type CodeRead } from '../core/deploy-view.js';
import { quoted } from '../core/deploy-words.js';
import { isHidden, plainValues, unsaid, withShown } from './deploy-shown.js';
import { ApartTexts, keptApart, textsWithKeys, whole, type Apart } from './deploy-apart.js';
import type { Keychain } from './keychain.js';
import { asReached } from './deploy-branch.js';
import { handleOf } from './deploy-connect.js';
import { approvalClass, canonicalJson, type ApprovalClass, makePlan, type CloudProvider, type DeployTarget, type Plan } from './deploy-plan.js';
import { keptList, notRead, type KeptList } from './deploy-kept.js';
import { ProviderProblem, type Applied, type ApplyPorts, type PersonFirst, type ProviderAdapter, type ProviderRef, type ProviderStep, type Want } from './deploy-provider.js';
import type { KeyLook } from './deploy-keys.js';
import type { AccountHandle, ProviderSessions } from './deploy-session.js';
import type { RuleName } from '../core/deploy-rules.js';
import type { RuleBook } from './deploy-rule-book.js';
import type { KeptTarget, TargetBook } from './deploy-targets.js';

/**
 * FROM A WISH TO WHAT IS CHANGED (Tynn #874; spec part 4). The only caller of `ProviderSessions.apply`, and so the only way anything is
 * changed at a cloud provider.
 *
 * - A want becomes a plan, from reads only. `approvalClass` alone decides, by the person's rules, whether it waits for the person.
 * - ONLY A PERSON APPROVES. `approve` and `reject` are for the Deck's answer; no agent's tool may reach them.
 * - EXACTLY WHAT WAS APPROVED IS DONE. Before the first step everything is read and planned again. Another plan is not carried out: it is
 *   put before the person as a new item. An item's plan never changes under its id.
 * - ONE AT A TIME for each target, step after step. At the first that fails it stops, and says what was done and what was not.
 * - CLEANING UP after a failed plan is a plan of its own, and waits for the person unless the rules let Genie do it alone. Alone it destroys
 *   only what that very plan made and wrote down, never anything that was there before.
 * - EACH STEP IS WRITTEN DOWN BEFORE IT IS SENT. When that cannot be done, it is not sent.
 * - NOT KNOWN IS NOT FAILED. No answer, or no end after a long time, is said so, and nothing is sent a second time by itself.
 *
 * The values that are hidden on the card are held in memory only; those that stand on it are kept with the plan, so after a restart it can
 * still be approved. Every value its steps ask for must be there before the first one is sent, so nothing that costs is made for a plan that
 * cannot end. A command or a field with a key in it is in the OS keychain, and an item holds a mark in its place (deploy-apart.ts).
 *
 * AFTER AN END THAT NOBODY KNOWS each later plan for that place asks the person, and says why, until Genie has seen how it ended or the person
 * has read it and approved: what was asked for may be there already, and would be made, and paid, twice. What it had made gets its plan to clean
 * up then too, however late that is; while there can be none, the doubt stays and each card names what is still there.
 *
 * WHAT IS NOT KNOWN NEVER LEADS TO DESTROYING. Genie cleans up alone only what that deploy made, when it is known how it ended and it changed
 * nothing that was there before; else the person sees why first.
 */

export type StepState = 'not-started' | 'working' | 'done' | 'failed' | 'unknown';
export interface StepResult { readonly state: StepState; readonly reason: string | null; readonly made: ProviderRef | null; /** After a destroy: what stays at the provider, and may cost. */ readonly stays: readonly string[]; /** The provider took it and worked on it, so it can be asked how it ended. */ readonly begun?: boolean; /** What it made had not been found there before. */ readonly fresh?: boolean; /** What it changed was there before this deploy, or nobody can say that it was not. */ readonly uses?: string }

export interface DeployItem {
    readonly id: string;
    readonly at: number;
    readonly by: AuditActor;
    readonly workspaceId: string;
    readonly targetId: string;
    readonly want: Want;
    readonly plan: Plan<ProviderStep>;
    /** Why it waits for the person, in words. */
    readonly why: string;
    /** What the provider's own trial run said. */
    readonly trial: string | null;
    /** What only the person can do, at the provider's page. It cannot be approved before. */
    readonly first: readonly PersonFirst[];
    readonly state: 'waiting' | 'running' | 'done' | 'failed' | 'unknown';
    /** What there is to say about it now: why it was not begun, or how it ended. */
    readonly said: string | null;
    /** One for each step of the plan, by its place. */
    readonly steps: readonly StepResult[];
    /** The item whose leftovers this one would destroy. */
    readonly cleans: string | null;
    /** Of what it cleans up: the ids of what that deploy made, wrote down, and had not found there. */
    readonly own: readonly string[];
    /** Nobody knows how the deploy ended that it cleans up after. */
    readonly unsure: boolean;
    /** Genie learned how that deploy ended only at a later look, when somebody may have gone on with what it made. */
    readonly late?: true;
    /** What that deploy changed and had not made: it may still use what this destroys. */
    readonly uses: readonly string[];
    /** Whose marks these are: the mark of nothing, with the key of the start that made this plan. */
    readonly marks: string;
    /** The values that stand on the card. */
    readonly plain?: Readonly<Record<string, string>>;
    /** Its card says that nobody knows how the last change there ended. */
    readonly warned?: boolean;
    /** Marks stand in it for texts that the keychain has. */
    readonly apart?: boolean;
    /** Of one with an end nobody knew: the person read that and approved another one. */
    readonly looked?: boolean;
    /** Of one with an end that was learnt late: what it made, by name, while Genie can make no plan to remove it. */
    readonly left?: readonly string[];
    /** Its asker was told how it ended. */
    readonly told?: boolean;
    readonly endedAt: number | null;
}

/** `values`: the env vars' values by name. They go to the provider and nowhere else. */
export interface DeployAsk { readonly workspaceId: string; readonly targetId: string; readonly want: Want; readonly by: AuditActor; readonly values?: Readonly<Record<string, string>> }
export type Proposed = { readonly kind: 'nothing' } | { readonly kind: 'refused'; readonly reason: string; /** The person's rule that refused it to an agent; absent: something else did. */ readonly rule?: RuleName } | { readonly kind: 'waiting' | 'running'; readonly itemId: string };
/** A plan that was only looked at: nothing waits, and nothing was written down of it. */
export type Looked = { readonly ok: true; readonly plan: Plan<ProviderStep>; readonly cls: ApprovalClass; readonly why: string; readonly first: readonly PersonFirst[]; readonly trial: string | null } | { readonly ok: false; readonly reason: string };
export type Answered = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface RunnerPorts {
    readonly sessions: ProviderSessions;
    readonly accounts: CloudAccountBook;
    readonly targets: TargetBook;
    readonly rules: Pick<RuleBook, 'rulesFor'> & Partial<Pick<RuleBook, 'ready'>>;
    readonly audit: Pick<DeployAudit, 'append'>;
    adapter(provider: CloudProvider): ProviderAdapter | null;
    readonly newestCommit: ApplyPorts['newestCommit'];
    /** Whether this commit is one of the branch: deploy-branch.ts `commitOnBranch`. */
    onBranch(repo: { readonly url: string; readonly branch: string }, commit: string): Promise<'branch' | 'not' | 'unknown'>;
    readonly keys: KeyLook;
    readonly keychain: Pick<Keychain, 'get' | 'set' | 'delete'>;
    /** Where the items are kept. */
    readonly file: string;
    /** Something about the items changed. */
    changed(): void;
    /** It ended, or the person said no. When this fails it is told again at the next start. */
    ended(item: DeployItem, how: 'done' | 'failed' | 'unknown' | 'rejected'): void | Promise<void>;
    log(line: string): void;
    now?(): number;
    wait?(ms: number, signal: AbortSignal): Promise<void>;
}

interface Reading { readonly ok: true; readonly plan: Plan<ProviderStep>; readonly trial: string | null; readonly first: readonly PersonFirst[]; readonly want: Want; readonly target: KeptTarget; readonly adapter: ProviderAdapter; readonly account: AccountHandle; /** Whose account it is, at the provider. */ readonly whose: string }
type Values = Readonly<Record<string, string>>;
type No = { readonly ok: false; readonly reason: string };

/** How often a begun step is looked at, and how long before Genie says that it does not know how it ended. */
const LOOK_EVERY_MS = 5_000;
const LOOK_FOR_MS = 60 * 60_000;
/** A secret text this short is a word like any other: it is not looked for. */
const HIDE_FROM = 4;
const REFUSE_FROM = 8;

const NOT_BEGUN = 'The steps after it were not begun.';
const stillThere = (names: readonly string[]): string => `What it made is still there: ${quoted(names)}.`;
const NO_RECORD = 'Genie could not write its record, so nothing was sent.';
const UNSTARTED: StepResult = { state: 'not-started', reason: null, made: null, stays: [] };
const no = (reason: string): No => ({ ok: false, reason });
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sameActor = (a: AuditActor, b: AuditActor): boolean => canonicalJson(a) === canonicalJson(b);
/** What a plan cleans up after, and what is known of it. */
type Cleans = Pick<DeployItem, 'cleans' | 'own' | 'unsure' | 'late' | 'uses'>;
const NOT_A_CLEANUP: Cleans = { cleans: null, own: [], unsure: false, uses: [] };
/** Why the person must see this cleanup first, whatever the rules say. Null: nothing speaks against it. */
const against = ({ unsure, late, uses }: Cleans): string | null => [
    ...(unsure ? ['Genie does not know how that deploy ended. Look at the provider first.'] : []),
    ...(late ? ['Genie learned only later how that deploy ended. Somebody may use what it made by now.'] : []),
    ...(uses.length > 0 ? [`That deploy changed ${uses.join(', ')}, which was there before. It may still use what this destroys.`] : []),
].join(' ') || null;
const DOUBT = 'Genie does not know how the last change here ended. Look at the provider first.';
/** All that its card must say besides, each thing once: a cleanup after such an end says so itself. */
const warning = (of: Cleans & Pick<DeployItem, 'warned'>): string | null => both(of.warned && !of.unsure ? DOUBT : null, against(of));
const both = (a: string | null, b: string | null): string | null => [a, b].filter((part) => part !== null).join(' ') || null;
const approvalPart = ({ id, accountId, provider, deployedBefore, adopted, managed }: KeptTarget): DeployTarget => ({ id, accountId, provider, deployedBefore, adopted, managed });

const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const end = (): void => { clearTimeout(timer); signal.removeEventListener('abort', end); resolve(); };
    const timer = setTimeout(end, ms);
    signal.addEventListener('abort', end);
});

/** The sign-in in use stands in the repository: whoever reads that has the account. No press lets it pass. */
function ownKeyFirst(keys: KeysRead | undefined, adapter: ProviderAdapter, how: string): PersonFirst[] {
    const own = keys?.looked ? keys.found.filter((k) => k.own) : [], way = adapter.ways.find((w) => w.how === how);
    if (own.length === 0) return [];
    const named = own.slice(0, 5), more = own.length - named.length;
    return [{ what: `The sign-in Genie uses here stands in ${named.map((k) => `${k.file}, line ${k.line}`).join('; ')}${more > 0 ? ` and ${more} more places` : ''}. Take it out, end it at the provider and connect the account again.`, pageUrl: way?.how === 'key' ? way.pageUrl : way?.how === 'browser' ? way.end?.pageUrl ?? null : null }];
}

/** The values that are hidden on the card, long enough to look for. */
const secretsIn = (want: Want, values: Values, from: number): string[] =>
    want.kind === 'be' ? want.spec.env.filter((e) => isHidden(e, values[e.name] ?? '')).map((e) => values[e.name] ?? '').filter((v) => v.length >= from) : [];

export class DeployRunner {
    readonly #ports: RunnerPorts;
    readonly #now: () => number;
    readonly #approvals: ApprovalBook;
    readonly #stop = new AbortController();
    readonly #values = new Map<string, Values>();
    readonly #looking = new Map<string, Promise<void>>();
    readonly #turns = new Map<string, Promise<void>>();
    readonly #file: KeptList<DeployItem>;
    readonly #apart: ApartTexts;
    #items: readonly DeployItem[] = [];
    /** Its file was read. Until then nothing new is taken on, for it could not be kept. */
    #loaded = false;

    constructor(ports: RunnerPorts) {
        this.#ports = ports;
        this.#now = () => ports.now?.() ?? Date.now();
        this.#approvals = new ApprovalBook(this.#now);
        this.#file = keptList(ports.file, 'items', isItem);
        this.#apart = new ApartTexts(ports.keychain, (line) => ports.log(line));
        this.#load();
    }

    /** Null, or why nothing can be planned: the list of plans is there and cannot be read. */
    problem(): string | null { return this.#load() ? null : notRead('its list of deployment plans', this.#ports.file); }

    items(workspaceId?: string): readonly DeployItem[] {
        this.#load();
        return workspaceId === undefined ? this.#items : this.#items.filter((i) => i.workspaceId === workspaceId);
    }

    /** Ends when nothing is under way at this target. */
    async quiet(targetId: string): Promise<void> { await this.#turns.get(targetId); }

    /** Genie quits. What is under way at the provider goes on there; its end is not known here. */
    close(): void { this.#stop.abort(); }

    async look(ask: DeployAsk): Promise<Looked> {
        await this.#lookAgain(ask);
        const read = await this.#read(ask, ask.values ?? {});
        return read.ok ? { ok: true, plan: read.plan, ...approvalClass(read.plan, this.#ports.rules.rulesFor(read.target), ask.by.kind, false, this.#inDoubt(ask.targetId)), first: read.first, trial: read.trial } : read;
    }

    /** From an agent or the person. Nothing is changed by it but what the person's rules let go alone. `hash`: only when it is still this plan. */
    async propose(ask: DeployAsk, hash?: string): Promise<Proposed> {
        const unread = this.problem();
        if (unread !== null) return { kind: 'refused', reason: unread };
        await this.#lookAgain(ask);
        const values = ask.values ?? {}, read = await this.#read(ask, values);
        if (read.ok && hash !== undefined && read.plan.steps.length > 0 && read.plan.hash !== hash) return { kind: 'refused', reason: 'It is not as it was when this was planned. Plan it again.' };
        return read.ok ? this.#post(ask, read, values, null) : { kind: 'refused', reason: read.reason };
    }

    /** The person's press. It answers at once; how it goes on is in the item. `manage`: they also let Genie manage a service that was there already. */
    approve(itemId: string, by: Approver, typed: readonly string[] = [], manage = false): Answered {
        const item = this.#waiting(itemId);
        if (!item) return no('This is not waiting any more.');
        const granted = this.#approvals.grant(item.plan, by, typed);
        if (!granted.ok) return granted;
        this.#start(item, granted.approvalId, manage);
        return { ok: true };
    }

    async reject(itemId: string, by: Approver): Promise<Answered> {
        if (by.kind !== 'person') return no('Only the person decides about a deployment plan.');
        const item = this.#waiting(itemId);
        if (!item) return no('This is not waiting any more.');
        this.#drop(item.id);
        // It is rejected whether or not that can be written down: nothing is sent either way.
        await this.#record(item, { kind: 'person' }, 'reject', 'rejected');
        void this.#tell(item, 'rejected');
        return { ok: true };
    }

    /** From now on each change to it waits for the person again. Nothing is changed at the provider. */
    async stopManaging(workspaceId: string, targetId: string, by: Approver): Promise<Answered> {
        const kept = this.#ports.targets.get(targetId), target = kept?.workspaceId === workspaceId ? kept : null;
        if (by.kind !== 'person') return no('Only the person decides what Genie manages.');
        if (!target) return no('There is no such place to deploy to in this workspace.');
        if (!target.adopted) return no('Genie made this service itself. Its rules say what agents may do.');
        // It is stopped whether or not that can be written down: it only takes a right away.
        this.#ports.targets.update(targetId, { managed: false, managedSince: null });
        await this.#ports.audit.append({ actor: { kind: 'person' }, action: 'manage', result: 'stopped', accountId: target.accountId, target: targetId, workspaceId, name: target.name }).catch((error: unknown) => this.#ports.log(`deploy: its record was not written: ${words(error)}`));
        this.#ports.changed();
        return { ok: true };
    }

    /* ---------- from a want to a plan ---------- */

    async #read(ask: Pick<DeployAsk, 'workspaceId' | 'targetId' | 'want' | 'by'>, values: Values): Promise<Reading | No> {
        const { sessions, accounts, targets } = this.#ports, target = targets.get(ask.targetId);
        if (!target || target.workspaceId !== ask.workspaceId) return no(targets.problem() ?? 'There is no such place to deploy to in this workspace.');
        const account = accounts.forWorkspace(ask.workspaceId).find((a) => a.id === target.accountId && a.provider === target.provider);
        if (!account) return no('This workspace may not use the cloud account of this service.');
        if (account.status === 'sign-in-again') return no(`Sign in to ${account.label} again.`);
        const adapter = this.#ports.adapter(target.provider);
        if (!adapter) return no('Genie does not deploy to this provider.');

        await sessions.ready();
        await this.#ports.rules.ready?.(ask.workspaceId);
        const want = withWorkers(this.#marked(await this.#atCommit(ask.want), account.id, values), target), hidden = [...secretsIn(want, values, HIDE_FROM), ...textsWithKeys(want).filter((t) => t.length >= HIDE_FROM)];
        const handle = handleOf(accounts, account);
        const failed = (reply: { readonly why: string; readonly reason: string; readonly other?: string }): No => {
            if (reply.why === 'sign-in-again') accounts.markSignInAgain(account.id, account.signIn, reply.other);
            return no(String(redactSecrets(reply.reason, hidden)));
        };
        const same = await this.#sameAccount(adapter, handle, account.identity.id);
        if (same !== null) return no(same);
        const live = await sessions.call(adapter, handle, (s) => adapter.live(s, target.service, want), this.#stop.signal);
        if (!live.ok) return failed(live);
        const read = await sessions.call(adapter, handle, (s) => adapter.plan(s, want, live.live), this.#stop.signal);
        if (!read.ok) return failed(read);
        const silent = unsaid(want, read.plan.steps);
        if (silent.length > 0) return no(`Genie did not make this plan: its part for this provider would send something that the plan does not show (${quoted(silent)}).`);
        const steps = withShown(want, read.plan.steps, values, ask.by), nothing = steps.length === 0;
        const keys = nothing ? undefined : await this.#keysIn(want, target, handle), code = nothing ? undefined : await this.#codeOf(want, target);
        const plan = makePlan({ target: approvalPart(target), steps, live: live.live, bill: billChange(steps.map((s) => s.price), this.#now()), keys, code });
        const text = canonicalJson(plan);
        if (secretsIn(want, values, REFUSE_FROM).some((v) => text.includes(JSON.stringify(v).slice(1, -1)))) return no('This plan would show a secret value, so Genie did not make it.');
        return { ok: true, plan, trial: read.plan.trial === null ? null : String(redactSecrets(read.plan.trial, hidden)), first: [...read.plan.first, ...ownKeyFirst(plan.keys, adapter, account.how)], want, target, adapter, account: handle, whose: account.identity.id };
    }

    /** What is built is looked through; an older version that is live again and a deletion send nothing new. */
    async #keysIn(want: Want, target: KeptTarget, account: AccountHandle): Promise<KeysRead | undefined> {
        if (want.kind !== 'be' && want.kind !== 'deploy') return undefined;
        const { keys, sessions } = this.#ports, commit = want.kind === 'deploy' ? want.commit : want.spec.repo.commit ?? '', url = want.kind === 'be' ? want.spec.repo.url : repositoryAt(target.repo?.url ?? '') ?? '';
        return keys.look({ workspaceId: target.workspaceId, url, commit, own: await sessions.ownTexts(account) });
    }

    /** Which code it is, and whether it is on the branch of this place: an agent can name any commit that the repository's host gives out. */
    async #codeOf(want: Want, target: KeptTarget): Promise<CodeRead | undefined> {
        if (want.kind === 'destroy') return undefined;
        if (want.kind === 'go-back') return { commit: null, on: 'before' };
        // The host read this one at the branch itself (`#atCommit`).
        if (want.kind === 'be') { const commit = want.spec.repo.commit ?? null; return { commit, on: commit === null ? 'unknown' : 'branch' }; }
        const url = repositoryAt(target.repo?.url ?? '');
        return { commit: want.commit, on: url === null ? 'unknown' : await this.#ports.onBranch({ url, branch: target.repo!.branch }, want.commit) };
    }

    /** The provider's own program has one sign-in, and the person may sign in there to another account at any time. Null: it is this one. */
    async #sameAccount(adapter: ProviderAdapter, account: AccountHandle, whose: string): Promise<string | null> {
        if (account.how !== 'tool') return null;
        const who = await this.#ports.sessions.call(adapter, account, (s) => adapter.identity(s), this.#stop.signal);
        if (who.ok && who.identity.id === whose) return null;
        if (who.ok || who.why === 'sign-in-again') this.#ports.accounts.markSignInAgain(account.accountId, account.signIn, who.ok ? who.identity.name : who.other);
        if (who.ok) this.#ports.sessions.forget(account.accountId);
        return who.ok ? 'The program of the provider is signed in to another account now.' : who.reason;
    }

    /** Some providers build the newest commit when they make a service, so its plan says which that is. */
    async #atCommit(want: Want): Promise<Want> {
        if (want.kind !== 'be') return want;
        const { branch, folder } = want.spec.repo, url = repositoryAt(want.spec.repo.url);
        // A remote may hold a sign-in, and the plan is shown and written down.
        if (url === null) return { kind: 'be', spec: { ...want.spec, repo: { url: '', branch, folder, commit: null } } };
        const now = await this.#ports.newestCommit({ url, branch });
        return { kind: 'be', spec: { ...want.spec, repo: { url, branch, folder, commit: now.ok ? now.commit : null } } };
    }

    /** The mark of each value that was given is made here, so it is never the asker's word. */
    #marked(want: Want, accountId: string, values: Values): Want {
        if (want.kind !== 'be') return want;
        return { kind: 'be', spec: { ...want.spec, env: want.spec.env.map((e) => (Object.hasOwn(values, e.name) ? { ...e, mark: this.#ports.sessions.mark(accountId, e.name, values[e.name]!) } : e)) } };
    }

    async #post(ask: Pick<DeployAsk, 'workspaceId' | 'targetId' | 'by'>, read: Reading, values: Values, said: string | null, { cleans, own, unsure, late, uses }: Cleans = NOT_A_CLEANUP): Promise<Proposed> {
        const known = { cleans, own, unsure, ...(late ? { late } : {}), uses, warned: unsure || this.#inDoubt(ask.targetId, cleans) }, warns = both(warning(known), cleans === null ? this.#stillThere(ask.targetId) : null);
        const { cls, why, rule } = approvalClass(read.plan, this.#ports.rules.rulesFor(read.target), ask.by.kind, onlyOwn(read.plan, own), warns !== null);
        if (cls === 'free') return { kind: 'nothing' };
        if (cls === 'refused') return { kind: 'refused', reason: why, ...(rule === undefined ? {} : { rule }) };
        const id = randomUUID(), { want, plan, apart } = this.#asKept(read), isApart = Object.keys(apart).length > 0;
        const item: DeployItem = {
            id, at: this.#now(), by: ask.by, workspaceId: ask.workspaceId, targetId: ask.targetId, want,
            plan, why, trial: read.trial, first: read.first, state: 'waiting', said: both(said, warns), steps: read.plan.steps.map(() => UNSTARTED), ...known, marks: this.#whoseMarks(), plain: plainValues(read.want, values), ...(isApart ? { apart: true } : {}), endedAt: null,
        };
        const unkept = isApart ? await this.#apart.put(id, apart) : null;
        if (unkept !== null) return { kind: 'refused', reason: unkept };
        if (!await this.#record(item, ask.by, 'plan', cls)) { if (isApart) await this.#apart.remove(id); return { kind: 'refused', reason: NO_RECORD }; }
        if (isApart) this.#apart.hold(id);
        // The same asker's newer plan stands for its older one. What would clean up after a failure is never taken away so.
        const older = cleans === null ? this.#items.filter((i) => i.state === 'waiting' && i.cleans === null && i.targetId === item.targetId && sameActor(i.by, item.by)) : [];
        for (const old of older) this.#values.delete(old.id);
        this.#values.set(item.id, values);
        this.#keep([...this.#items.filter((i) => !older.includes(i)), item]);
        if (cls !== 'alone' || item.first.length > 0) return { kind: 'waiting', itemId: item.id };
        this.#start(item, null);
        return { kind: 'running', itemId: item.id };
    }

    /** As it is kept: with a mark for each text that has a key in it. What is approved and what is compared is this. */
    #asKept({ want, plan }: Pick<DeployItem, 'want' | 'plan'>): Pick<DeployItem, 'want' | 'plan'> & { readonly apart: Apart } {
        return keptApart({ want, plan }, (text) => this.#ports.sessions.mark(plan.target.accountId, 'kept apart', text));
    }
    /** With those texts in their places again, or why it cannot be had. */
    async #whole(item: DeployItem): Promise<{ readonly ok: true; readonly item: DeployItem } | No> {
        if (!item.apart) return { ok: true, item };
        const read = await this.#apart.get(item.id);
        return read.ok ? { ok: true, item: { ...item, ...whole(item, read.apart) } } : read;
    }

    /** The mark of nothing: another one is of another key, as when the keychain did not answer at one start. */
    #whoseMarks(): string { return this.#ports.sessions.mark('', '', ''); }

    /** The variables whose value one of these steps asks for and that is not here, or is not the one that was approved. */
    #missing(want: Want, steps: readonly ProviderStep[], values: Values, accountId: string): readonly string[] {
        if (want.kind !== 'be') return [];
        return want.spec.env.filter(({ name, mark }) => steps.some((step) => step.asks?.includes(name) ?? true) && !(Object.hasOwn(values, name) && this.#ports.sessions.mark(accountId, name, values[name]!) === mark)).map((e) => e.name);
    }

    /* ---------- doing it ---------- */

    /** From here on it does not wait any more, so a second press finds nothing. `approvalId` null: it goes alone. */
    #start(item: DeployItem, approvalId: string | null, manage = false): void {
        this.#set(item.id, { state: 'running', said: null });
        const before = this.#turns.get(item.targetId) ?? Promise.resolve();
        const mine = before.then(() => this.#run(item.id, approvalId, manage)).catch((error: unknown) => {
            this.#ports.log(`deploy ${item.id}: ${error instanceof ProviderProblem ? error.failure.why : words(error)}`);
            this.#end(item.id, 'unknown', 'Something went wrong in Genie. Look at the provider for what was done.');
        }).then(() => { if (this.#turns.get(item.targetId) === mine) this.#turns.delete(item.targetId); });
        this.#turns.set(item.targetId, mine);
    }

    async #run(id: string, approvalId: string | null, manage: boolean): Promise<void> {
        const item = this.#items.find((i) => i.id === id)!, values = this.#values.get(id) ?? item.plain ?? {};
        const actor: AuditActor = approvalId === null ? item.by : { kind: 'person' };
        /** Nothing was sent: what the person approved waits again, and what would clean up waits for the person; what else went alone has ended. */
        const notBegun = (reason: string, first = item.first): void => { if (approvalId === null && item.cleans === null) this.#end(id, 'failed', reason); else this.#set(id, { state: 'waiting', said: both(reason, both(warning(item), item.cleans === null ? this.#stillThere(item.targetId) : null)), first }); };
        if (!await this.#record(item, actor, approvalId === null ? 'alone' : 'approve', 'begun', approvalId)) return notBegun(NO_RECORD);

        await this.#ports.sessions.ready();
        // With another key the marks in it say nothing, so nothing is compared with them.
        const sameMarks = item.marks === this.#whoseMarks();
        const gone = item.want.kind === 'be' ? item.want.spec.env.filter((e) => !Object.hasOwn(values, e.name)).map((e) => e.name) : [];
        if (!sameMarks && gone.length > 0) return notBegun(giveAgain(gone));
        const asked = await this.#whole(item);
        if (!asked.ok) return notBegun(asked.reason);
        const read = await this.#read(asked.item, values);
        if (this.#stop.signal.aborted) return notBegun('Genie was closed before anything was sent.');
        if (!read.ok) return notBegun(read.reason);
        if (read.first.length > 0) return notBegun('Something is to be done at the provider first.', read.first);
        const now = approvalClass(read.plan, this.#ports.rules.rulesFor(read.target), approvalId === null ? item.by.kind : 'person', onlyOwn(read.plan, item.own), against(item) !== null || this.#inDoubt(item.targetId));
        if (now.cls === 'free') return this.#end(id, 'done', 'It is so already. Nothing was changed.');
        if (now.cls === 'refused') return this.#end(id, 'failed', now.why);
        const missing = this.#missing(read.want, read.plan.steps, values, read.account.accountId);
        if (missing.length > 0) return notBegun(giveAgain(missing));
        // What nobody knows became so after it was approved: that stood on no card.
        const unwarned = this.#inDoubt(item.targetId) && !item.warned;
        const used = unwarned ? no(DOUBT) : approvalId !== null ? this.#approvals.consume(approvalId, this.#asKept(read).plan) : now.cls === 'alone' ? { ok: true } as const : no(now.why);
        if (!used.ok) {
            await this.#record(item, actor, 'apply', 'refused: the plan is not the approved one', approvalId);
            const posted = await this.#post(item, read, values, approvalId === null ? null : unwarned ? 'Nothing was done.' : sameMarks ? 'It changed since you approved it, and nothing was done. Look at it again.' : 'Genie was started again, so this plan was made anew. Nothing was done. Look at it again.', item);
            return posted.kind === 'refused' ? this.#end(id, 'failed', posted.reason) : this.#drop(id);
        }
        if (manage && approvalId !== null && read.target.adopted && !read.target.managed && await this.#record(item, actor, 'manage', 'from now on', approvalId)) this.#ports.targets.update(item.targetId, { managed: true, managedSince: { at: this.#now(), by: actor } });
        // The person saw these very ones and approved: they are not asked about again.
        if (approvalId !== null) { try { this.#ports.keys.letPass(item.workspaceId, read.plan.keys); } catch (error) { this.#ports.log(`deploy ${id}: ${words(error)}`); } }
        // They read that nobody knows how the last one ended, and go on: from here the rules hold again.
        if (approvalId !== null && item.warned) this.#keep(this.#items.map((i) => (i.targetId === item.targetId && i.state === 'unknown' ? { ...i, looked: true } : i)));
        this.#set(id, { plan: this.#asKept(read).plan });
        await this.#steps({ ...item, want: read.want, plan: read.plan }, read, values, approvalId, actor);
    }

    async #steps(item: DeployItem, read: Reading, values: Values, approvalId: string | null, actor: AuditActor): Promise<void> {
        const { sessions } = this.#ports, { id } = item, { steps } = item.plan, made = new Map<number, ProviderRef>(), leftovers: ProviderRef[] = [], own: string[] = [], uses = new Set<string>();
        const service = read.target.service, stopsAt = (reason: string | null, state: 'failed' | 'unknown' = 'failed'): Promise<void> => this.#failed(item, leftovers, { cleans: id, own, unsure: state === 'unknown', uses: [...uses] }, reason);
        const before = canonicalJson([read.plan.live, read.target.service]);
        const newestCommit: ApplyPorts['newestCommit'] = (repo) => this.#ports.newestCommit({ url: asReached(repo.url, read.target.repo?.url), branch: repo.branch });
        const hidden = [...secretsIn(item.want, values, HIDE_FROM), ...textsWithKeys(item.want).filter((t) => t.length >= HIDE_FROM)];
        /** All of them were found there before the first step (`#missing`). One that this step did not name was not looked for, so it is not given. */
        const secretOf = (step: ProviderStep): ApplyPorts['secret'] => async (name) => {
            const wanted = item.want.kind === 'be' && item.want.spec.env.some((e) => e.name === name) && (step.asks?.includes(name) ?? true);
            if (!wanted || !Object.hasOwn(values, name)) throw new ProviderProblem({ ok: false, why: 'refused', reason: `Genie did not send this: the plan did not say that this step needs the value of ${name}.` }, false);
            return values[name]!;
        };
        /** It is about what was there before this deploy, or nobody can say that it is not. */
        const wasThere = ({ resource }: ProviderStep): boolean => (resource.providerId !== undefined ? !own.includes(resource.providerId) : service !== null && ![...made.values()].some((m) => m.kind === resource.kind && m.name === resource.name && own.includes(m.id)));
        for (const [at, step] of steps.entries()) {
            const name = `${step.kind} ${step.resource.kind} ${step.resource.name}`, place = `${at + 1} of ${steps.length}`;
            const stopped = this.#stop.signal.aborted ? 'Genie was closed before this was sent.' : await this.#sameAccount(read.adapter, read.account, read.whose) ?? (await this.#record(item, actor, `${place}: ${name}`, 'sending', approvalId) ? null : NO_RECORD);
            if (stopped !== null) { this.#step(id, at, { state: 'failed', reason: stopped }); return stopsAt(stopped); }
            this.#step(id, at, { state: 'working' });
            const done = redactSecrets(await sessions.apply(read.adapter, read.account, step, { secret: secretOf(step), newestCommit, operationKey: `${id}/${at}`, made }, this.#stop.signal), hidden) as Applied;
            // Where a service is neither an app nor a service, a later step may be the first that names it.
            if (done.ok && (step.kind === 'create' || read.adapter.serviceIs !== undefined)) this.#isNow(item.targetId, step, done, read.adapter.serviceIs);
            if (done.ok && done.made) {
                made.set(at, done.made);
                if (step.kind === 'create') { leftovers.push(done.made); }
                this.#step(id, at, { made: done.made, fresh: !before.includes(JSON.stringify(done.made.id)) });
            }
            if (step.kind !== 'create' && (done.ok || done.made === 'unknown') && wasThere(step)) { const its = step.resource.providerId === undefined ? service!.name : step.resource.name; uses.add(its); this.#step(id, at, { uses: its }); }
            const end = !done.ok ? { state: done.made === 'nothing' ? 'failed' as const : 'unknown' as const, reason: done.reason }
                : done.state === 'done' ? { state: 'done' as const, reason: null }
                : (this.#step(id, at, { begun: true }), await this.#follow(read, step, done.made, hidden));
            if (!done.ok && done.why === 'sign-in-again') this.#ports.accounts.markSignInAgain(read.account.accountId, read.account.signIn, done.other);
            this.#step(id, at, { ...end, stays: done.ok ? done.stays ?? [] : [] });
            const mine = done.ok && step.kind === 'create' ? done.made : null;
            const written = await this.#record(item, actor, `${place}: ${name}`, `${end.state}${mine === null ? '' : `, made ${mine.id}`}${end.reason === null ? '' : `: ${end.reason}`}`, approvalId, done.requestId ?? undefined);
            // A provider may answer a create with what was there already.
            if (mine !== null && written && !before.includes(JSON.stringify(mine.id))) own.push(mine.id, ...(done.ok && done.serves && !before.includes(JSON.stringify(done.serves.id)) ? [done.serves.id] : []));
            if (end.state === 'done') {
                this.#stepEnded(item.targetId, step);
                if (!written && at + 1 < steps.length) return stopsAt(NO_RECORD);
                continue;
            }
            // It was begun and no end was seen: it may still come up, so nothing is said of destroying it.
            if (end.state === 'unknown' && done.ok) return this.#end(id, 'unknown', end.reason);
            return stopsAt(end.reason, end.state);
        }
        this.#allEnded(item.targetId, steps);
        this.#end(id, 'done', null);
    }

    async #follow(read: Reading, step: ProviderStep, made: ProviderRef | null, hidden: readonly string[]): Promise<{ readonly state: 'done' | 'failed' | 'unknown'; readonly reason: string | null }> {
        const until = this.#now() + LOOK_FOR_MS, { signal } = this.#stop, wait = this.#ports.wait ?? pause;
        let next = LOOK_EVERY_MS;
        for (;;) {
            await wait(next, signal);
            if (signal.aborted) return { state: 'unknown', reason: 'Genie was closed while this was under way. Look at the provider for how it ended.' };
            const reply = await this.#ports.sessions.call(read.adapter, read.account, (s) => read.adapter.follow(s, step, made), signal);
            next = LOOK_EVERY_MS;
            if (reply.ok) {
                if (reply.followed.state === 'done') return { state: 'done', reason: null };
                if (reply.followed.state === 'failed') return { state: 'failed', reason: String(redactSecrets(reply.followed.reason, hidden)) };
            } else if (reply.why === 'sign-in-again' || reply.why === 'no-access') {
                if (reply.why === 'sign-in-again') this.#ports.accounts.markSignInAgain(read.account.accountId, read.account.signIn, reply.other);
                return { state: 'unknown', reason: `It was begun, and Genie cannot see how it goes on: ${reply.reason}` };
            } else if (reply.retryAt !== undefined) next = Math.max(next, Math.min(reply.retryAt, until) - this.#now());
            if (this.#now() >= until) return { state: 'unknown', reason: 'It was begun, and Genie did not see it end. Look at the provider.' };
        }
    }

    /** A plan to destroy what one had made that stopped on the way: it is there and may cost. The rules say who decides. Null, or why there is none. */
    async #cleanUp(item: DeployItem, leftovers: readonly ProviderRef[], known: Cleans): Promise<string | null> {
        const ask = { workspaceId: item.workspaceId, targetId: item.targetId, by: { kind: 'genie' } as const, want: { kind: 'destroy', refs: [...leftovers].reverse() } as const };
        const read = await this.#read(ask, {}), posted = read.ok ? await this.#post(ask, read, {}, null, known) : { kind: 'refused', reason: read.reason } as const;
        return posted.kind === 'refused' ? posted.reason : null;
    }

    async #failed(item: DeployItem, leftovers: readonly ProviderRef[], known: Cleans, reason: string | null): Promise<void> {
        let left = '';
        if (leftovers.length > 0 && !this.#stop.signal.aborted) {
            const refused = await this.#cleanUp(item, leftovers, known);
            if (refused !== null) left = ` What it made is still there (${leftovers.map((r) => r.name).join(', ')}), and Genie could not plan to remove it: ${refused}`;
        }
        this.#end(item.id, known.unsure ? 'unknown' : 'failed', `${reason ?? ''}${left}`.trim() || null);
    }

    /* ---------- what is known of the target ---------- */

    /** The last change there has an end that nobody knows, and nobody has looked since. */
    #doubted(targetId: string, but: string | null = null): readonly DeployItem[] { return this.#items.filter((i) => i.targetId === targetId && i.state === 'unknown' && !i.looked && i.id !== but); }
    /** `but`: what this one cleans up after says itself what is not known of it. */
    #inDoubt(targetId: string, but: string | null = null): boolean { return this.#doubted(targetId, but).length > 0; }
    /** What such a one made and is still there, for the next card. */
    #stillThere(targetId: string): string | null { const names = this.#doubted(targetId).flatMap((i) => i.left ?? []); return names.length === 0 ? null : stillThere(names); }

    /** What was begun and lost from sight can be asked about: when the provider says how it ended, nobody has to look. */
    #lookAgain(of: Pick<DeployAsk, 'workspaceId' | 'targetId'>): Promise<void> {
        // Two that ask at the same time wait for the same look: it may make a plan, and there is to be one.
        const key = JSON.stringify([of.workspaceId, of.targetId]), now = this.#looking.get(key) ?? this.#lookNow(of).finally(() => { this.#looking.delete(key); });
        this.#looking.set(key, now);
        return now;
    }
    async #lookNow({ workspaceId, targetId }: Pick<DeployAsk, 'workspaceId' | 'targetId'>): Promise<void> {
        if (!this.#load()) return;
        const { accounts, sessions } = this.#ports;
        for (const item of this.#items.filter((i) => i.workspaceId === workspaceId && i.targetId === targetId && i.state === 'unknown' && !i.looked)) {
            const at = item.steps.findIndex((s) => s.state === 'unknown'), there = item.plan.steps[at], account = accounts.forWorkspace(workspaceId).find((a) => a.id === item.plan.target.accountId), adapter = this.#ports.adapter(item.plan.target.provider);
            if (there === undefined || !item.steps[at]!.begun || !account || account.status === 'sign-in-again' || !adapter) continue;
            await sessions.ready();
            const asked = await this.#whole(item);
            if (!asked.ok) continue;
            const step = asked.item.plan.steps[at]!;
            const reply = await sessions.call(adapter, handleOf(accounts, account), (s) => adapter.follow(s, step, item.steps[at]!.made), this.#stop.signal);
            if (!reply.ok || reply.followed.state === 'working') continue;
            // The values of it are forgotten by now, so nobody could take them out of the provider's words.
            const reason = reply.followed.state === 'failed' ? 'It failed at the provider.' : null, all = reason === null && at + 1 === item.steps.length, made = item.steps.flatMap((s, n) => (s.made === null || item.plan.steps[n]!.kind !== 'create' ? [] : [{ ref: s.made, fresh: s.fresh === true }]));
            // Once: with no plan to clean up it is looked at again with the next one.
            const written = item.left !== undefined || await this.#record(item, { kind: 'genie' }, `${at + 1} of ${item.steps.length}: looked again`, reason === null ? 'done' : `failed: ${reason}`);
            if (reason === null) this.#stepEnded(targetId, step);
            if (all) this.#allEnded(targetId, item.plan.steps);
            if (!all && made.length > 0) {
                if (this.#stop.signal.aborted) return;
                const known = { cleans: item.id, own: written ? made.filter((m) => m.fresh).map((m) => m.ref.id) : [], unsure: false, late: true as const, uses: [...new Set(item.steps.flatMap((s) => (s.uses === undefined ? [] : [s.uses])))] };
                const refused = await this.#cleanUp(item, made.map((m) => m.ref), known), left = made.map((m) => m.ref.name);
                if (refused !== null) { this.#set(item.id, { left, said: `${reason ?? NOT_BEGUN} ${stillThere(left)} Genie could not plan to remove it: ${refused}` }); continue; }
            }
            this.#step(item.id, at, { state: reason === null ? 'done' : 'failed', reason });
            this.#set(item.id, { state: all ? 'done' : 'failed', said: all ? null : reason ?? NOT_BEGUN });
        }
    }

    /** What holds for the place once a step has ended well, and once all have: the same whether Genie saw it at once or looked again later. */
    #stepEnded(targetId: string, step: ProviderStep): void { if (step.kind === 'destroy') for (const gone of [step.resource.providerId, ...(step.takes ?? [])]) this.#isGone(targetId, gone); }
    /** What was only made is not deployed to: the first deploy comes after it. */
    #allEnded(targetId: string, steps: readonly ProviderStep[]): void {
        if (steps.some((s) => s.kind === 'deploy' || s.kind === 'rollback')) this.#ports.targets.update(targetId, { deployedBefore: true });
    }
    #isNow(targetId: string, step: ProviderStep, { made, serves }: Extract<Applied, { ok: true }>, serviceIs: ProviderAdapter['serviceIs']): void {
        const workers = this.#ports.targets.get(targetId)?.workers ?? [], service = serves ?? (made !== null && (serviceIs === undefined ? isService(made.kind) : made.kind === serviceIs) ? made : null);
        if (step.worker === true) { if (made !== null && !workers.some((w) => w.id === made.id)) this.#ports.targets.update(targetId, { workers: [...workers, made] }); } else if (service !== null && this.#ports.targets.get(targetId)?.service === null) this.#ports.targets.update(targetId, { service });
    }
    /** Its service was destroyed: the next deploy is a first one again. */
    #isGone(targetId: string, providerId: string | undefined): void {
        const workers = this.#ports.targets.get(targetId)?.workers ?? [];
        if (workers.some((w) => w.id === providerId)) this.#ports.targets.update(targetId, { workers: workers.filter((w) => w.id !== providerId) });
        if (providerId !== undefined && this.#ports.targets.get(targetId)?.service?.id === providerId) this.#ports.targets.update(targetId, { service: null, deployedBefore: false });
    }

    /* ---------- the items ---------- */

    #waiting(id: string): DeployItem | undefined { return this.#items.find((i) => i.id === id && i.state === 'waiting'); }
    #set(id: string, now: Partial<DeployItem>): void { this.#keep(this.#items.map((i) => (i.id === id ? { ...i, ...now } : i))); }
    #step(id: string, at: number, now: Partial<StepResult>): void { this.#keep(this.#items.map((i) => (i.id === id ? { ...i, steps: i.steps.map((s, n) => (n === at ? { ...s, ...now } : s)) } : i))); }
    #drop(id: string): void { this.#values.delete(id); this.#keep(this.#items.filter((i) => i.id !== id)); }

    #end(id: string, state: 'done' | 'failed' | 'unknown', said: string | null): void {
        this.#values.delete(id);
        const steps = this.#items.find((i) => i.id === id)?.steps.map((s) => (s.state === 'working' ? { ...s, state: 'unknown' as const } : s)) ?? [];
        // Of one target the last that ended is kept, and with a cleanup the deploy it cleaned up after; the record has them all. One whose end nobody knows stays until somebody has looked.
        const { targetId, cleans } = this.#items.find((i) => i.id === id) ?? {};
        this.#items = this.#items.filter((i) => i.id === id || i.id === cleans || i.targetId !== targetId || i.endedAt === null || (i.state === 'unknown' && !i.looked));
        this.#set(id, { state, said, steps, endedAt: this.#now() });
        const item = this.#items.find((i) => i.id === id);
        if (item) void this.#tell(item, state);
    }

    async #tell(item: DeployItem, how: 'done' | 'failed' | 'unknown' | 'rejected'): Promise<void> {
        try { await this.#ports.ended(item, how); } catch (error) { this.#ports.log(`deploy ${item.id}: ${words(error)}`); return; }
        if (this.#items.some((i) => i.id === item.id)) this.#set(item.id, { told: true });
    }

    /** At a start, once those who are told are here: what ended and was not told, as when Genie was closed while it ran. Each once. */
    async tellKept(): Promise<void> {
        if (!this.#load()) return;
        for (const item of this.#items) if (item.endedAt !== null && !item.told && (item.state === 'done' || item.state === 'failed' || item.state === 'unknown')) await this.#tell(item, item.state);
    }

    #keep(items: readonly DeployItem[]): void {
        this.#items = items;
        try {
            this.#file.set(items);
        } catch (error) { this.#ports.log(`deploy: its items were not kept: ${words(error)}`); }
        this.#apart.tidy(this.#needed());
        try { this.#ports.changed(); } catch (error) { this.#ports.log(`deploy: ${words(error)}`); }
    }
    /** Those that can still be begun, or be asked about. */
    #needed(): ReadonlySet<string> { return new Set(this.#items.filter((i) => i.endedAt === null || (i.state === 'unknown' && !i.looked)).map((i) => i.id)); }

    /** What was under way when Genie ended: nobody here saw the end. */
    #load(): boolean {
        if (this.#loaded) return true;
        const kept = this.#file.get();
        if (kept === null) return false;
        this.#loaded = true;
        this.#items = kept.map((i) => (i.state !== 'running' ? i : {
            ...i, state: 'unknown', said: 'Genie was closed while this was under way. Look at the provider for what was done.', endedAt: this.#now(),
            steps: i.steps.map((s) => (s.state === 'working' ? { ...s, state: 'unknown' } : s)),
        }));
        for (const i of this.#items) if (i.apart) this.#apart.hold(i.id);
        this.#apart.tidy(this.#needed());
        return true;
    }

    async #record(item: DeployItem, actor: AuditActor, action: string, result: string, approvalId: string | null = null, requestId?: string): Promise<boolean> {
        const name = this.#ports.targets.get(item.targetId)?.name;
        try {
            await this.#ports.audit.append({ actor, action, result, accountId: item.plan.target.accountId, target: item.targetId, workspaceId: item.workspaceId, ...(name === undefined ? {} : { name }), planHash: item.plan.hash, ...(approvalId === null ? {} : { approvalId }), ...(requestId === undefined ? {} : { requestId }) });
            return true;
        } catch (error) {
            this.#ports.log(`deploy ${item.id}: its record was not written: ${words(error)}`);
            return false;
        }
    }
}

const giveAgain = (names: readonly string[]): string => (names.length === 1 ? `Genie does not have the value of ${names[0]} any more. Give it again.` : `Genie does not have the values of ${names.join(', ')} any more. Give them again.`);
/** With all that goes with it: somebody may have made another environment in an application meanwhile. */
const onlyOwn = (plan: Plan<ProviderStep>, own: readonly string[]): boolean => plan.steps.every(({ resource, takes = [] }) => resource.providerId !== undefined && [resource.providerId, ...takes].every((id) => own.includes(id)));
/** The host's own word for them, whoever asks. */
const withWorkers = (want: Want, { workers }: KeptTarget): Want => (want.kind === 'destroy' ? want : { ...want, workers: workers?.length ? workers : undefined });
const isService = (kind: ProviderRef['kind']): boolean => kind === 'app' || kind === 'service';

/** An item as this Genie writes them, with the plan it says it has. */
function isItem(value: unknown): value is DeployItem {
    const i = value as Partial<DeployItem> | null;
    try {
        return i !== null && typeof i === 'object' && typeof i.id === 'string' && typeof i.targetId === 'string' && typeof i.workspaceId === 'string' && typeof i.at === 'number'
            && ['waiting', 'running', 'done', 'failed', 'unknown'].includes(i.state as string) && Array.isArray(i.first) && Array.isArray(i.own) && Array.isArray(i.uses) && typeof i.unsure === 'boolean' && typeof i.marks === 'string' && Array.isArray(i.steps)
            && i.plan !== undefined && i.steps.length === i.plan.steps.length && i.plan.steps.every((s) => isStepKind(s.kind)) && makePlan(i.plan).hash === i.plan.hash;
    } catch { return false; }
}
