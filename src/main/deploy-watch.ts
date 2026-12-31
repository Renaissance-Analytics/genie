import type { DeckItem } from '../core/deck.js';
import { accountWarnings } from '../core/deploy-account.js';
import { accountNotice, DEPLOY_NOTICE_PREFIX, placeNotice, stoppedNotice } from '../core/deploy-notices.js';
import { backTo, liveDeploy, placeState, type PlaceNow } from '../core/deploy-page.js';
import { deployPlanView } from '../core/deploy-view.js';
import { keptList, type KeptList } from './deploy-kept.js';
import type { KeptTarget } from './deploy-targets.js';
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
    readonly #file: KeptList<string>;
    #away = new Set<string>();
    #loaded = false;
    #looking: Promise<void> | null = null;
    #stop: () => void;
    readonly #listeners = new Set<() => void>();

    constructor(ports: DeployWatchPorts) {
        this.#ports = ports;
        this.#now = () => ports.now?.() ?? Date.now();
        this.#file = keptList(ports.file, 'away', (id): id is string => typeof id === 'string');
        const every = ports.every ?? timer, one = every(() => { void this.look(); }, EVERY_MS), two = every(() => { if (this.#once.size > 0) void this.look([...this.#once.keys()]); }, AGAIN_MS);
        this.#stop = () => { one(); two(); };
    }

    items(): DeckItem[] {
        this.#load();
        const { accounts, targets } = this.#ports.deployment, awake = this.#ports.workspaces(), now = this.#now();
        const places = [...this.#wrong].filter(([id, i]) => targets.get(id) !== null && awake.includes(i.workspaceId ?? '')).map(([, i]) => i);
        const ofAccounts = accounts.list().flatMap((a) => {
            const at = a.workspaces.find((w) => awake.includes(w)), warning = accountWarnings(a, now).find((w) => w.kind !== 'too-wide');
            if (at === undefined || warning === undefined) return [];
            const key = `account:${a.id}:${warning.kind}`;
            if (!this.#since.has(key)) this.#since.set(key, now);
            return [accountNotice(a, at, warning, this.#since.get(key)!)];
        });
        const found = new Map(places.map((i) => [i.id.slice(DEPLOY_NOTICE_PREFIX.length).split(':')[1]!, i] as const));
        const stopped = awake.flatMap((ws) => targets.forWorkspace(ws)).flatMap((target) => {
            const mine = this.#stopped(target), seen = found.get(target.id);
            // One incident is one item: what the provider says of the same deploy adds none. What went wrong after it is another.
            if (mine === null || (seen !== undefined && seen.at > mine.at)) return [];
            found.delete(target.id);
            return [mine];
        });
        return [...ofAccounts, ...stopped, ...found.values()].filter((i) => !this.#away.has(i.id));
    }

    /** The last plan of a place, when it did not get to its end. */
    #stopped(target: KeptTarget): DeckItem | null {
        const last = this.#ports.deployment.runner.items(target.workspaceId).filter((i) => i.targetId === target.id && i.state !== 'waiting').sort((a, b) => b.at - a.at)[0];
        if (!last || (last.state !== 'failed' && last.state !== 'unknown')) return null;
        const { steps } = deployPlanView({ target: { provider: target.provider, account: '', service: target.name, environment: target.environment, deployedBefore: target.deployedBefore }, steps: last.plan.steps, first: [], trial: null, why: '', type: [] }, this.#now());
        return stoppedNotice({ id: target.id, workspaceId: target.workspaceId, name: target.name, environment: target.environment }, {
            id: last.id, state: last.state, why: last.said ?? last.steps.find((s) => s.reason !== null)?.reason ?? '', made: target.service !== null,
            steps: steps.map((s, i) => { const how = last.steps[i]?.state; return { words: `${s.does.charAt(0).toLowerCase()}${s.does.slice(1)} ${s.name}`, state: how === 'done' ? 'done' as const : how === 'unknown' || how === 'working' ? 'unknown' as const : 'not' as const }; }),
        }, last.endedAt ?? last.at);
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #changed(): void { for (const listener of this.#listeners) listener(); }

    dismiss(id: string): boolean {
        if (!this.items().some((i) => i.id === id)) return false;
        this.#away.add(id);
        this.#keep();
        this.#changed();
        return true;
    }

    /** One look at every place, or at `only`. Never two at a time. */
    look(only?: readonly string[]): Promise<void> {
        this.#looking ??= this.#look(only).finally(() => { this.#looking = null; });
        return this.#looking;
    }
    async #look(only?: readonly string[]): Promise<void> {
        this.#load();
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
            const is: PlaceNow = { health: health.health, deploys: list, url: null, pageUrl: null, logs: { build: false, run: false }, own: [] }, state = placeState({ made: true, working: false }, is, false);
            if (state.light !== 'red') { if (state.light !== 'grey') this.#over(target.id); continue; }
            const incident = state.failed ? `deploy-${state.failed.id}` : 'down';
            if (!state.failed && !this.#once.has(target.id) && !this.#wrong.has(target.id)) { this.#once.set(target.id, now); continue; }
            const at = state.failed?.at ?? this.#once.get(target.id) ?? now, had = this.#wrong.get(target.id);
            this.#once.delete(target.id);
            const next = placeNotice({ id: target.id, workspaceId, name: target.name, environment: target.environment }, incident, { state, live: liveDeploy(is), back: backTo(is) }, state.failed ? state.failed.why ?? 'The provider did not say why.' : health.health.why, had?.id === `${DEPLOY_NOTICE_PREFIX}place:${target.id}:${incident}` ? had.at : at);
            this.#wrong.set(target.id, next);
        }
        if (JSON.stringify(this.items()) !== before) this.#changed();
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

    /** Looked at again while its file cannot be read; what was put away since then is kept beside it. */
    #load(): void {
        if (this.#loaded) return;
        const had = this.#file.get();
        if (had === null) return;
        this.#loaded = true;
        this.#away = new Set([...had, ...this.#away]);
    }
    #keep(): void {
        this.#load();
        // One that is not written down comes back after a restart, and no worse.
        try { this.#file.set([...this.#away]); } catch { /* as said */ }
    }
}
