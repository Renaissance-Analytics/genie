import { randomUUID } from 'node:crypto';
import type { AuditActor, DeployAudit } from './deploy-audit.js';
import type { Said } from './deploy-desk.js';
import { keptList, notRead, type KeptList } from './deploy-kept.js';
import type { CloudProvider } from './deploy-plan.js';
import type { ProviderRef } from './deploy-provider.js';
import type { KeptTarget } from './deploy-targets.js';

/**
 * AN AGENT ASKS TO TAKE OVER A SERVICE THAT IS THERE (Tynn #875). A yes gives the agents of the workspace its logs, its settings and its costs, and
 * keeps it from every other workspace, so the person is asked each time, whatever the rules say of changes. Until then it is a place of
 * nobody: nothing of it is read, and another workspace may ask for it too.
 *
 * What waits is kept, so it is still there after a restart.
 */
export interface TakeAsk {
    readonly id: string;
    readonly at: number;
    readonly by: Extract<AuditActor, { readonly kind: 'agent' }>;
    readonly workspaceId: string;
    readonly accountId: string;
    readonly provider: CloudProvider;
    readonly service: ProviderRef;
    readonly environment: string | null;
    readonly repo: NonNullable<KeptTarget['repo']>;
}
export interface TakePorts {
    readonly desk: { adopt(workspaceId: string, accountId: string, serviceId: string, of: { readonly asked: string }): Promise<Said<{ readonly target: KeptTarget }>> };
    readonly audit: Pick<DeployAudit, 'append'>;
    readonly file: string;
    changed(): void;
    /** To the one that asked. */
    ended(ask: TakeAsk, yes: boolean): Promise<void>;
    log(line: string): void;
    now?(): number;
}
const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isTake = (value: unknown): value is TakeAsk => {
    const t = value as Partial<TakeAsk> | null;
    return t !== null && typeof t === 'object' && [t.id, t.workspaceId, t.accountId, t.provider, t.service?.id, t.service?.name, t.repo?.url, t.by?.name, t.by?.workspace].every(isText) && typeof t.at === 'number';
};

export class TakeAsks {
    readonly #ports: TakePorts;
    readonly #kept: KeptList<TakeAsk>;
    /** Being answered: a second press finds nothing. */
    readonly #answering = new Set<string>();

    constructor(ports: TakePorts) { this.#ports = ports; this.#kept = keptList(ports.file, 'takes', isTake); }

    items(): readonly TakeAsk[] { return (this.#kept.get() ?? []).filter((t) => !this.#answering.has(t.id)); }

    /** The same again is the one that waits already. */
    ask(of: Omit<TakeAsk, 'id' | 'at'>): Said<{ readonly ask: TakeAsk }> {
        const all = this.#kept.get();
        if (all === null) return { ok: false, reason: notRead('its list of services to take over', this.#ports.file) };
        const had = all.find((t) => t.workspaceId === of.workspaceId && t.accountId === of.accountId && t.service.id === of.service.id);
        if (had) return { ok: true, ask: had };
        const ask: TakeAsk = { ...of, id: randomUUID(), at: this.#ports.now?.() ?? Date.now() };
        this.#kept.set([...all, ask]);
        this.#ports.changed();
        return { ok: true, ask };
    }

    /** The person's press. It is looked at once more at the provider: it may be somebody's by now, or be built from another repository. */
    async answer(id: string, yes: boolean): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        const ask = this.items().find((t) => t.id === id);
        if (!ask) return { ok: false, reason: 'This is not waiting any more.' };
        this.#answering.add(id);
        let recorded = true;
        try {
            await this.#ports.audit.append({ actor: { kind: 'person' }, action: `take over ${ask.service.kind} ${ask.service.name}`, result: yes ? 'approved' : 'rejected', accountId: ask.accountId, target: ask.service.id }).catch(() => { recorded = false; });
            if (!recorded) return { ok: false, reason: 'Genie could not write its record, so nothing was done.' };
            const done = yes ? await this.#ports.desk.adopt(ask.workspaceId, ask.accountId, ask.service.id, { asked: ask.repo.url }) : null, why = done !== null && !done.ok ? done.reason : null;
            // One that cannot be done now stays: the person can press again, or say no.
            if (why !== null) return { ok: false, reason: why };
            this.#kept.set((this.#kept.get() ?? []).filter((t) => t.id !== id));
            await this.#ports.ended(ask, yes).catch((error: unknown) => this.#ports.log(`deploy: its agent was not told: ${String(error)}`));
            return { ok: true };
        } finally { this.#answering.delete(id); this.#ports.changed(); }
    }
}
