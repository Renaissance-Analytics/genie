import type { AuditActor } from './deploy-audit.js';
import { keptList, notRead } from './deploy-kept.js';
import type { DeployTarget } from './deploy-plan.js';
import type { ProviderRef } from './deploy-provider.js';

/**
 * WHAT A WORKSPACE DEPLOYS TO (Tynn #874): one repository's branch at one environment of one cloud account. It holds no secret.
 *
 * What cannot be read is no target, so nothing is ever deployed on a guess of what the person had allowed.
 */
export interface KeptTarget extends DeployTarget {
    readonly workspaceId: string;
    readonly name: string;
    readonly environment: string | null;
    readonly repo: { readonly url: string; readonly branch: string; readonly folder: string | null } | null;
    /** What it is at the provider; null: it is not made yet. */
    readonly service: ProviderRef | null;
    /** Its workers that are services of their own there, as Genie made them. */
    readonly workers?: readonly ProviderRef[] | undefined;
    /** Of one that was there already: when it was given to Genie to manage, and by whom. */
    readonly managedSince?: { readonly at: number; readonly by: AuditActor } | null | undefined;
}

export interface TargetBook {
    forWorkspace(workspaceId: string): KeptTarget[];
    /** Of every workspace: several can have one account, and a service is a place of one of them. */
    atAccount(accountId: string): KeptTarget[];
    get(id: string): KeptTarget | null;
    /** Refused, with why, while the list cannot be read. */
    put(target: KeptTarget): { readonly ok: true } | { readonly ok: false; readonly reason: string };
    /** Null: there is no such target. */
    update(id: string, now: Partial<Pick<KeptTarget, 'service' | 'workers' | 'deployedBefore' | 'managed' | 'managedSince'>>): KeptTarget | null;
    /** Genie forgets it. Nothing is changed at the provider. */
    remove(id: string): void;
    /** Null, or why there are none to see: the list is there and cannot be read. */
    problem(): string | null;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

const isRef = (r: ProviderRef | null | undefined): boolean => isText(r?.id) && isText(r.kind) && typeof r.name === 'string';

function isTarget(value: unknown): value is KeptTarget {
    const t = value as Partial<KeptTarget> | null;
    return t !== null && typeof t === 'object' && [t.id, t.accountId, t.provider, t.workspaceId, t.name].every(isText)
        && [t.deployedBefore, t.adopted, t.managed].every((x) => typeof x === 'boolean')
        && (t.environment === null || isText(t.environment))
        && (t.repo === null || (isText(t.repo?.url) && isText(t.repo.branch) && (t.repo.folder === null || typeof t.repo.folder === 'string')))
        && (t.service === null || isRef(t.service)) && (t.workers === undefined || (Array.isArray(t.workers) && t.workers.every(isRef)));
}

export function targetBook(file: string): TargetBook {
    const kept = keptList(file, 'targets', isTarget), unread = notRead('its list of places to deploy to', file);
    const get = (id: string): KeptTarget | null => kept.get()?.find((t) => t.id === id) ?? null;
    /** In its place in the list, so that nothing moves for the person. */
    const put: TargetBook['put'] = (target) => {
        const all = kept.get();
        if (all === null) return { ok: false, reason: unread };
        kept.set(all.some((t) => t.id === target.id) ? all.map((t) => (t.id === target.id ? target : t)) : [...all, target]);
        return { ok: true };
    };
    return {
        forWorkspace: (workspaceId) => (kept.get() ?? []).filter((t) => t.workspaceId === workspaceId),
        atAccount: (accountId) => (kept.get() ?? []).filter((t) => t.accountId === accountId),
        get, put,
        update: (id, now) => {
            const found = get(id);
            if (!found) return null;
            const next = { ...found, ...now };
            put(next);
            return next;
        },
        remove: (id) => { const all = kept.get(); if (all?.some((t) => t.id === id)) kept.set(all.filter((t) => t.id !== id)); },
        problem: () => (kept.get() === null ? unread : null),
    };
}
