import { useEffect, useReducer, useRef, useState } from 'react';
import type { ActOutcome, FeatureAction } from './features.js';

/**
 * A SITE BUTTON NEVER FIRES TWICE AND NEVER GOES SILENT (genie#1393). The owner, after a Retry: "I have no idea if
 * anything is actually happening when I clicked the button … other users might not realize anything is happening and
 * spam the restart button, I almost did."
 *
 * A Start, Stop or Restart is PENDING on its site from the click until main answers: the row disables its controls and
 * says the step (SiteRow). Another click on that site meanwhile is ignored here, and main joins a second Restart too
 * (site-manager `restart({ join })`), so neither a double click nor a person and an agent at once starts two. A refusal
 * is kept on the site with the action that met it, so the row says why and offers Retry; never only in the console.
 */
/** `open`: "Open in your browser" (Tynn #1103), whose setup may be waiting on the computer's administrator prompt. */
export type SitePending = 'start' | 'stop' | 'restart' | 'open';

export interface SiteRefusal {
    readonly action: FeatureAction;
    readonly reason: string;
}

const PENDING_OF: Partial<Record<FeatureAction['kind'], SitePending>> = {
    'hosting.startSite': 'start',
    'hosting.stopSite': 'stop',
    'hosting.restartSite': 'restart',
    'hosting.openInYourBrowser': 'open',
};

/** Electron wraps a handler's throw as "Error invoking remote method '<channel>': Error: <reason>". */
export function refusalReason(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');
}

export class SiteActions {
    readonly #send: (action: FeatureAction) => void | Promise<ActOutcome | unknown>;
    readonly #pending = new Map<string, { readonly kind: SitePending }>();
    readonly #refusals = new Map<string, SiteRefusal>();
    readonly #listeners = new Set<() => void>();

    constructor(send: (action: FeatureAction) => void | Promise<ActOutcome | unknown>) {
        this.#send = send;
    }

    /**
     * Send `action`; false when it was ignored because this site already has one in flight. A Stop goes past a start or a restart,
     * which is what it is for (Tynn #1285), and is what the row says from then on.
     */
    click(action: FeatureAction): boolean {
        const kind = PENDING_OF[action.kind];
        const siteId = 'siteId' in action ? action.siteId : undefined;
        // Open waits for nothing, but one that is refused is said on its row too (Tynn #1261).
        if (action.kind === 'hosting.openSite') { this.#opening(action); return true; }
        if (kind === undefined || siteId === undefined) {
            void this.#send(action);
            return true;
        }
        const before = this.#pending.get(siteId);
        if (before !== undefined && (kind !== 'stop' || before.kind === 'stop')) return false;
        const mine = { kind };
        this.#pending.set(siteId, mine);
        this.#refusals.delete(siteId);
        this.#emit();
        let answer: void | Promise<unknown>;
        try {
            answer = this.#send(action);
        } catch (error) {
            answer = Promise.reject(error);
        }
        Promise.resolve(answer)
            .then(
                (outcome) => {
                    if (this.#pending.get(siteId) === mine && outcome && typeof outcome === 'object' && 'ok' in outcome && (outcome as ActOutcome).ok === false) {
                        this.#refusals.set(siteId, { action, reason: (outcome as unknown as { reason: string }).reason });
                    }
                },
                (error: unknown) => { if (this.#pending.get(siteId) === mine) this.#refusals.set(siteId, { action, reason: refusalReason(error) }); },
            )
            .finally(() => {
                // The answer of a start that a Stop went past ends nothing.
                if (this.#pending.get(siteId) !== mine) return;
                this.#pending.delete(siteId);
                this.#emit();
            });
        return true;
    }

    #opening(action: Extract<FeatureAction, { kind: 'hosting.openSite' }>): void {
        if (this.#refusals.delete(action.siteId)) this.#emit();
        void Promise.resolve(this.#send(action)).then(
            (outcome) => (outcome && typeof outcome === 'object' && 'ok' in outcome && (outcome as ActOutcome).ok === false ? (outcome as unknown as { reason: string }).reason : null),
            (error: unknown) => refusalReason(error),
        ).then((reason) => { if (reason !== null) { this.#refusals.set(action.siteId, { action, reason }); this.#emit(); } });
    }

    pending(siteId: string): SitePending | null {
        return this.#pending.get(siteId)?.kind ?? null;
    }

    refusal(siteId: string): SiteRefusal | null {
        return this.#refusals.get(siteId) ?? null;
    }

    subscribe(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #emit(): void {
        for (const l of this.#listeners) l();
    }
}

/** One SiteActions per surface, sending through the latest `onAction`; the surface re-renders as clicks start and end. */
export function useSiteActions(onAction: (action: FeatureAction) => void | Promise<ActOutcome | unknown>): SiteActions {
    const latest = useRef(onAction);
    latest.current = onAction;
    const [actions] = useState(() => new SiteActions((a) => latest.current(a)));
    const [, rerender] = useReducer((n: number) => n + 1, 0);
    useEffect(() => actions.subscribe(rerender), [actions]);
    return actions;
}
