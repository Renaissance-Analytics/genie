import type { ConnectHow } from '../core/deploy-account.js';
import { CLOUD_NAMES } from '../core/deploy-account.js';
import type { Change, DeployAct, DeployPage, DeployQuestion, FreshKind, NewPlace, RulesOf, ServiceKind } from '../core/deploy-page.js';
import { isBudget } from '../core/deploy-budget.js';
import { readOwnRules } from '../core/deploy-rules.js';
import { DEPLOY_METHODS, RESTRICTED_CALL_CONTEXT, type CallContext, type DeployMethod, type RemoteMethod } from '../core/remote-protocol.js';
import type { DeployPageHost } from './deploy-page-host.js';

/**
 * DEPLOYMENT ON THE ONE PROTOCOL (Tynn #883), for every client. How a workspace's places are is a read, and a guest of that workspace sees
 * it without whose accounts they are. Costs, logs and the record are for who may see all of this Genie. `ask` and `act` are its owner's,
 * from another of their computers too (remote-host.ts), and what comes is taken apart here, field by field: what is not exactly an act is none.
 */
export type DeployPort = Pick<DeployPageHost, 'page' | 'place' | 'costs' | 'logs' | 'record' | 'ask' | 'act'>;

const no = (reason: string) => ({ ok: false, reason }) as const;
const NOT_READY = no('Deployment is not ready on this host yet.'), ONLY_READS = no('This link only reads.'), OWNERS = no('Only the owner of this computer can do that.'), NOT_KNOWN = no('Genie does not know this. Update Genie on both machines.');

export const isDeployMethod = (method: string): method is DeployMethod => (DEPLOY_METHODS as readonly string[]).includes(method);

const LONGEST = 4_000, MANY = 200;
type Fields = Record<string, unknown>;
const isFields = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= LONGEST;
const isTextOrNull = (v: unknown): v is string | null => v === null || isText(v);
const areTexts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= MANY && v.every(isText);
/** Of one name each; `''` is a value too. */
const isTextByName = (v: unknown): v is Record<string, string> => isFields(v) && Object.keys(v).length <= MANY && Object.values(v).every((x) => typeof x === 'string' && x.length <= LONGEST * 8);
const isKind = (v: unknown): v is ServiceKind => v === 'web' || v === 'worker' || v === 'static';
const isFresh = (v: unknown): v is FreshKind => v === 'database' || v === 'cache';
const isHow = (v: unknown): v is ConnectHow => v === 'browser' || v === 'tool' || v === 'key';

export function readQuestion(v: unknown): DeployQuestion | null {
    if (!isFields(v)) return null;
    if (v.ask === 'stack') return isText(v.repo) && isText(v.branch) && isTextOrNull(v.folder) ? { ask: v.ask, repo: v.repo, branch: v.branch, folder: v.folder } : null;
    if (!isText(v.accountId)) return null;
    const { ask, accountId, kind, field, picked } = v;
    if (ask === 'services' || ask === 'beside') return { ask, accountId };
    if (!isTextByName(picked)) return null;
    return ask === 'fields' && (isKind(kind) || isFresh(kind)) ? { ask, accountId, kind, picked } : ask === 'choices' && isText(field) ? { ask, accountId, field, picked } : null;
}

/** Each with what it asks for, and nothing else of it. */
const areBeside = (v: unknown): v is NewPlace['beside'] => Array.isArray(v) && v.length <= MANY && v.every((x) => isFields(x) && isText(x.id) && isTextByName(x.fields) && Object.keys(x).length === 2);
const areFresh = (v: unknown): v is NonNullable<NewPlace['fresh']> => Array.isArray(v) && v.length <= MANY && v.every((x) => isFields(x) && isFresh(x.kind) && isText(x.name) && isTextByName(x.fields) && Object.keys(x).length === 3);
const areWorkers = (v: unknown): v is NonNullable<NewPlace['workers']> => Array.isArray(v) && v.length <= MANY && v.every((x) => isFields(x) && isText(x.name) && isText(x.start) && isTextByName(x.fields) && Object.keys(x).length === 3);
/** What can be left out. Null: it is there and is no such thing. */
function readMore({ fresh, workers }: Fields): Pick<NewPlace, 'fresh' | 'workers'> | null {
    if ((fresh !== undefined && !areFresh(fresh)) || (workers !== undefined && !areWorkers(workers))) return null;
    return { ...(fresh === undefined ? {} : { fresh }), ...(workers === undefined ? {} : { workers }) };
}

function readPlace(v: unknown): NewPlace | null {
    if (!isFields(v)) return null;
    const { accountId, repo, branch, folder, serviceId, name, environment, kind, build, start, fields, beside, variables } = v, more = readMore(v);
    return more !== null && isText(accountId) && isText(repo) && isText(branch) && isTextOrNull(folder) && isTextOrNull(serviceId) && isText(name) && isText(environment) && isKind(kind) && isTextOrNull(build) && isTextOrNull(start) && isTextByName(fields) && areBeside(beside) && isTextByName(variables)
        ? { accountId, repo, branch, folder, serviceId, name, environment, kind, build, start, fields, beside, ...more, variables } : null;
}
function readChange(v: unknown): Change | null {
    if (!isFields(v)) return null;
    const { kind, build, start, fields, beside, variables } = v, more = readMore(v);
    return more !== null && isKind(kind) && isTextOrNull(build) && isTextOrNull(start) && isTextByName(fields) && areBeside(beside) && isTextByName(variables) ? { kind, build, start, fields, beside, ...more, variables } : null;
}
function readRulesOf(v: unknown): RulesOf | null {
    if (!isFields(v)) return null;
    return v.of === 'workspace' ? { of: 'workspace' } : v.of === 'repo' && isText(v.repo) ? { of: 'repo', repo: v.repo } : v.of === 'place' && isText(v.placeId) ? { of: 'place', placeId: v.placeId } : null;
}

export function readAct(v: unknown): DeployAct | null {
    if (!isFields(v)) return null;
    const { accountId, placeId, planId } = v;
    switch (v.do) {
        case 'connect':
            return typeof v.provider === 'string' && v.provider in CLOUD_NAMES && isHow(v.how) && areTexts(v.workspaces) && (v.key === undefined || isText(v.key)) && (v.expiresAt === undefined || isText(v.expiresAt))
                ? { do: 'connect', provider: v.provider as keyof typeof CLOUD_NAMES, how: v.how, workspaces: v.workspaces, ...(v.key === undefined ? {} : { key: v.key }), ...(v.expiresAt === undefined ? {} : { expiresAt: v.expiresAt }) } : null;
        case 'stop-connecting': case 'rules-again': return { do: v.do };
        case 'check': case 'disconnect': return isText(accountId) ? { do: v.do, accountId } : null;
        case 'share': return isText(accountId) && areTexts(v.workspaces) ? { do: v.do, accountId, workspaces: v.workspaces } : null;
        case 'budget': return isText(accountId) && (v.budget === null || isBudget(v.budget)) ? { do: v.do, accountId, budget: v.budget } : null;
        case 'add': { const place = readPlace(v.place); return place === null ? null : { do: v.do, place }; }
        case 'take': return isText(accountId) && isText(v.serviceId) ? { do: v.do, accountId, serviceId: v.serviceId } : null;
        case 'change': { const change = readChange(v.change); return isText(placeId) && change !== null ? { do: v.do, placeId, change } : null; }
        case 'forget': case 'stop-managing': return isText(placeId) ? { do: v.do, placeId } : null;
        case 'deploy': return isText(placeId) && isTextOrNull(v.commit) ? { do: v.do, placeId, commit: v.commit } : null;
        case 'go-back': return isText(placeId) && isText(v.deployId) ? { do: v.do, placeId, deployId: v.deployId } : null;
        case 'destroy': return isText(placeId) && areTexts(v.ids) && v.ids.length > 0 ? { do: v.do, placeId, ids: v.ids } : null;
        case 'approve': return isText(planId) && areTexts(v.typed) && typeof v.manage === 'boolean' ? { do: v.do, planId, typed: v.typed, manage: v.manage } : null;
        case 'reject': return isText(planId) ? { do: v.do, planId } : null;
        case 'rules': { const of = readRulesOf(v.for), own = readOwnRules(v.own), was = readOwnRules(v.was); return of === null || own === null || was === null ? null : { do: v.do, for: of, was, own }; }
        default: return null;
    }
}

/** For a guest of the workspace: how its places are. Not whose accounts, not what they may do, no other workspace, no plan with its prices. */
export const guestsPage = (page: DeployPage): DeployPage => ({
    ...page, accounts: page.accounts.map((a) => ({ ...a, label: '', other: null, may: [], warnings: [], expiresAt: null, workspaces: [], costs: false })),
    plans: [], ended: [], providers: [], workspaces: [], connecting: null, rules: null, rulesWhy: null, rulesFound: null, problem: null,
});

/** The browser of the window that asks, for this host's own windows. */
export type Opener = (context: CallContext) => ((url: string) => Promise<void>) | null;

/** One call, checked. Remote-host holds a caller to its rights first; the same checks are here for any other way in. */
export async function answerDeploy(port: DeployPort | undefined, method: DeployMethod, args: readonly unknown[], context: CallContext = RESTRICTED_CALL_CONTEXT, opener: Opener = () => null): Promise<unknown> {
    if (!port) return NOT_READY;
    const [workspaceId, first, second, third] = args;
    if (!isText(workspaceId)) return no('Name a workspace.');
    const guest = context.workspaceId !== null, open = context.origin === 'local-window' ? opener(context) : null;
    if (guest && context.workspaceId !== workspaceId) return no('That is not the workspace this link shares.');
    if (method === 'deploy.page') { const read = await port.page(workspaceId); return read.ok ? { ...read, page: guest ? guestsPage(read.page) : read.page, here: open !== null, guest, owner: context.isOwner === true } : read; }
    if (method === 'deploy.place') return isText(first) ? port.place(workspaceId, first) : NOT_KNOWN;
    if (guest) return no('This is for who may see all of this Genie.');
    if ((method === 'deploy.ask' || method === 'deploy.act') && context.isOwner !== true) return OWNERS;
    switch (method) {
        case 'deploy.costs': return isText(first) ? port.costs(workspaceId, first) : NOT_KNOWN;
        case 'deploy.logs': return isText(first) && isTextOrNull(second) && isTextOrNull(third) ? port.logs(workspaceId, first, second, third) : NOT_KNOWN;
        case 'deploy.record': return port.record(workspaceId);
        case 'deploy.ask': { if (context.readonly) return ONLY_READS; const question = readQuestion(first); return question === null ? NOT_KNOWN : port.ask(workspaceId, question); }
        case 'deploy.act': { if (context.readonly) return ONLY_READS; const act = readAct(first); return act === null ? NOT_KNOWN : port.act(workspaceId, act, { open }); }
    }
}

/** genie-host's own answers for the family, whether or not a window is connected. */
export function deployOwnAnswers(port: () => DeployPort | undefined, opener: Opener): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return Object.fromEntries(DEPLOY_METHODS.map((method) => [method, (args: unknown[], context?: CallContext) => answerDeploy(port(), method, args, context, opener)]));
}
