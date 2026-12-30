import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import type { AuditActor } from './deploy-audit.js';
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
    /** Of one that was there already: when it was given to Genie to manage, and by whom. */
    readonly managedSince?: { readonly at: number; readonly by: AuditActor } | null | undefined;
}

export interface TargetBook {
    forWorkspace(workspaceId: string): KeptTarget[];
    get(id: string): KeptTarget | null;
    put(target: KeptTarget): void;
    /** Null: there is no such target. */
    update(id: string, now: Partial<Pick<KeptTarget, 'service' | 'deployedBefore' | 'managed' | 'managedSince'>>): KeptTarget | null;
    /** Genie forgets it. Nothing is changed at the provider. */
    remove(id: string): void;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';

function isTarget(value: unknown): value is KeptTarget {
    const t = value as Partial<KeptTarget> | null;
    return t !== null && typeof t === 'object' && [t.id, t.accountId, t.provider, t.workspaceId, t.name].every(isText)
        && [t.deployedBefore, t.adopted, t.managed].every((x) => typeof x === 'boolean')
        && (t.environment === null || isText(t.environment))
        && (t.repo === null || (isText(t.repo?.url) && isText(t.repo.branch) && (t.repo.folder === null || typeof t.repo.folder === 'string')))
        && (t.service === null || (isText(t.service?.id) && isText(t.service.kind) && typeof t.service.name === 'string'));
}

export function targetBook(file: string): TargetBook {
    const read = (): KeptTarget[] => {
        try {
            const kept = JSON.parse(readFileSync(file, 'utf8')) as { targets?: unknown };
            return Array.isArray(kept.targets) ? kept.targets.filter(isTarget) : [];
        } catch { return []; }
    };
    const write = (targets: readonly KeptTarget[]): void => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(`${file}.tmp`, JSON.stringify({ targets }, null, 2), { mode: 0o600 });
        renameOverSync(`${file}.tmp`, file);
    };
    const get = (id: string): KeptTarget | null => read().find((t) => t.id === id) ?? null;
    /** In its place in the list, so that nothing moves for the person. */
    const put = (target: KeptTarget): void => { const all = read(); write(all.some((t) => t.id === target.id) ? all.map((t) => (t.id === target.id ? target : t)) : [...all, target]); };
    return {
        forWorkspace: (workspaceId) => read().filter((t) => t.workspaceId === workspaceId),
        get, put,
        update: (id, now) => {
            const found = get(id);
            if (!found) return null;
            const next = { ...found, ...now };
            put(next);
            return next;
        },
        remove: (id) => write(read().filter((t) => t.id !== id)),
    };
}
