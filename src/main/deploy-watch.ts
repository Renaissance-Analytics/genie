import { readFileSync, writeFileSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';
import type { DeckItem } from '../core/deck.js';
import { accountWarnings } from '../core/deploy-account.js';
import { accountNotice, DEPLOY_NOTICE_PREFIX, placeNotice } from '../core/deploy-notices.js';
import { placeState } from '../core/deploy-page.js';
import type { DeployHost } from './deploy-host.js';

/**
 * LOOKS NOW AND THEN AT WHAT IS DEPLOYED, SO THAT THE PERSON HEARS OF WHAT IS WRONG WITHOUT A LOOK AT THE TAB (Tynn #883). Reads only.
 *
 * ONE ITEM FOR ONE INCIDENT. A provider that does not answer says nothing of a place: what was known stays, and nothing new is raised. One
 * red look is no incident either; it is looked at once more first. A dismissed one stays away, over a restart too, until it is over.
 */
const EVERY_MS = 10 * 60_000, AGAIN_MS = 60_000;
export interface DeployWatchPorts {
    readonly deployment: Pick<DeployHost, 'accounts' | 'targets' | 'desk' | 'runner'>;
    /** The workspaces that are awake. */
    workspaces(): readonly string[];
    /** Which were dismissed. */
    readonly file: string;
    changed(): void;
    now?(): number;
    every?(run: () => void, ms: number): () => void;
}
const timer = (run: () => void, ms: number): (() => void) => { const t = setInterval(run, ms); t.unref(); return () => clearInterval(t); };

export class DeployWatch {
    readonly #ports: DeployWatchPorts;
    readonly #now: () => number;
    /** By place: what is wrong with it. */
    readonly #wrong = new Map<string, DeckItem>();
    /** Red once: since when. */
    readonly #once = new Map<string, number>();
    readonly #since = new Map<string, number>();
    #away: Set<string>;
    #looking: Promise<void> | null = null;
    #stop: () => void;

    constructor(ports: DeployWatchPorts) {
        this.#ports = ports;
        this.#now = () => ports.now?.() ?? Date.now();
        this.#away = new Set(this.#read());
        const every = ports.every ?? timer, one = every(() => { void this.look(); }, EVERY_MS), two = every(() => { if (this.#once.size > 0) void this.look([...this.#once.keys()]); }, AGAIN_MS);
        this.#stop = () => { one(); two(); };
    }

    items(): DeckItem[] {
        const { accounts, targets } = this.#ports.deployment, awake = this.#ports.workspaces(), now = this.#now();
        const places = [...this.#wrong].filter(([id, i]) => targets.get(id) !== null && awake.includes(i.workspaceId ?? '')).map(([, i]) => i);
        const ofAccounts = accounts.list().flatMap((a) => {
            const at = a.workspaces.find((w) => awake.includes(w)), warning = accountWarnings(a, now).find((w) => w.kind !== 'too-wide');
            if (at === undefined || warning === undefined) return [];
            const key = `account:${a.id}:${warning.kind}`;
            if (!this.#since.has(key)) this.#since.set(key, now);
            return [accountNotice(a, at, warning, this.#since.get(key)!)];
        });
        return [...ofAccounts, ...places].filter((i) => !this.#away.has(i.id));
    }

    dismiss(id: string): boolean {
        if (!this.items().some((i) => i.id === id)) return false;
        this.#away.add(id);
        this.#keep();
        this.#ports.changed();
        return true;
    }

    /** One look at every place, or at `only`. Never two at a time. */
    look(only?: readonly string[]): Promise<void> {
        this.#looking ??= this.#look(only).finally(() => { this.#looking = null; });
        return this.#looking;
    }
    async #look(only?: readonly string[]): Promise<void> {
        const { accounts, desk, targets } = this.#ports.deployment, before = JSON.stringify(this.items()), now = this.#now();
        const still = new Set(accounts.list().flatMap((a) => accountWarnings(a, now).map((w) => `account:${a.id}:${w.kind}`)));
        for (const key of [...this.#since.keys()]) if (!still.has(key)) this.#since.delete(key);
        this.#comeAgain((id) => id.startsWith('account:') && !still.has(id));
        for (const workspaceId of this.#ports.workspaces()) for (const target of targets.forWorkspace(workspaceId)) {
            // What Genie is changing now, or has not made, is not judged.
            if (target.service === null || (only && !only.includes(target.id)) || this.#ports.deployment.runner.items(workspaceId).some((i) => i.targetId === target.id && i.state === 'running')) continue;
            const [health, deploys] = await Promise.all([desk.health(workspaceId, target.id), desk.deploys(workspaceId, target.id)]).catch(() => [null, null] as const);
            if (!health?.ok || !deploys?.ok) continue;
            const list = deploys.deploys.map((d) => ({ id: d.id, commit: d.commit, state: d.state, at: d.endedAt ?? d.startedAt, why: d.why, goBack: d.goBack.can }));
            const state = placeState({ made: true, working: false }, { health: health.health, deploys: list, url: null, pageUrl: null, logs: { build: false, run: false }, own: [] }, false);
            if (state.light !== 'red') { if (state.light !== 'grey') this.#over(target.id); continue; }
            const incident = state.failed ? `deploy-${state.failed.id}` : 'down';
            if (!state.failed && !this.#once.has(target.id) && !this.#wrong.has(target.id)) { this.#once.set(target.id, now); continue; }
            const at = state.failed?.at ?? this.#once.get(target.id) ?? now, had = this.#wrong.get(target.id);
            this.#once.delete(target.id);
            const next = placeNotice({ id: target.id, workspaceId, name: target.name, environment: target.environment }, incident, state, state.failed ? state.failed.why ?? 'The provider did not say why.' : health.health.why, at);
            if (had?.id !== next.id) this.#wrong.set(target.id, next);
        }
        if (JSON.stringify(this.items()) !== before) this.#ports.changed();
    }
    /** It is well again: the next time is another incident. */
    #over(placeId: string): void {
        this.#once.delete(placeId); this.#wrong.delete(placeId);
        this.#comeAgain((id) => id.startsWith(`place:${placeId}:`));
    }
    /** What is over is no longer put away. */
    #comeAgain(over: (id: string) => boolean): void {
        const left = [...this.#away].filter((id) => !over(id.slice(DEPLOY_NOTICE_PREFIX.length)));
        if (left.length === this.#away.size) return;
        this.#away = new Set(left);
        this.#keep();
    }

    stop(): void { this.#stop(); }

    #read(): string[] {
        try { const kept = JSON.parse(readFileSync(this.#ports.file, 'utf8')) as unknown; return Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
    }
    #keep(): void {
        // One that is not written down comes back after a restart, and no worse.
        try { writeFileSync(`${this.#ports.file}.tmp`, JSON.stringify([...this.#away]), { mode: 0o600 }); renameOverSync(`${this.#ports.file}.tmp`, this.#ports.file); } catch { /* as said */ }
    }
}
