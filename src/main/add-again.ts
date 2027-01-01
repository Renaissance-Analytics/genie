import type { CallContext } from '../core/remote-protocol.js';
import type { AddAgainStep } from '../core/who-has-access.js';

/** `signIn`: this sign-in adds nothing back, a new one does. */
export type AddAgainResult = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly signIn?: true };

export interface AddAgainPorts {
    readonly add: () => Promise<AddAgainResult>;
    /** Opens the sign-in in the browser of whoever pressed; its link, where none opens. */
    readonly startSignIn: (context?: CallContext) => Promise<{ readonly url: string }>;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    readonly changed: () => void;
}

/** How long a sign-in that was started for this is waited for. */
export const WAITS_MS = 15 * 60_000;

/**
 * ADDED TO TYNN AGAIN WITH ONE PRESS (Tynn #1790). Where a new sign-in is needed, the press opens it, and the sign-in that comes back
 * finishes it. Kept in this host alone: a restart, a cancel or a sign-in that never comes leaves the computer as it was.
 */
export class AddAgain {
    readonly #ports: AddAgainPorts;
    #step: AddAgainStep | null = null;
    #why: string | null = null;
    #stopWaiting: () => void = () => {};
    #pressing: Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> | null = null;

    constructor(ports: AddAgainPorts) { this.#ports = ports; }

    /** What it is at, and why the last one was not added after its sign-in. */
    view(): { readonly adding?: AddAgainStep; readonly why?: string } {
        return { ...(this.#step ? { adding: this.#step } : {}), ...(this.#why !== null ? { why: this.#why } : {}) };
    }

    press(context?: CallContext): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        this.#pressing ??= this.#press(context).finally(() => { this.#pressing = null; });
        return this.#pressing;
    }

    async #press(context?: CallContext): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        // Pressed in another window already.
        if (this.#step !== null) return { ok: true };
        this.#set(null, null);
        try {
            const added = await this.#ports.add();
            if (added.ok) return { ok: true };
            if (added.signIn !== true) return { ok: false, reason: added.reason };
            const { url } = await this.#ports.startSignIn(context);
            this.#stopWaiting = this.#ports.schedule(WAITS_MS, () => { this.cancel(); });
            this.#set({ step: 'browser', url }, null);
            return { ok: true };
        } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
    }

    /** Not waited for any more: a sign-in that comes later is a sign-in and nothing else. */
    cancel(): void {
        if (this.#step?.step !== 'browser') return;
        this.#stopWaiting();
        this.#set(null, null);
    }

    /** Somebody has just signed in to Tynn here. */
    async signedIn(): Promise<void> {
        if (this.#step?.step !== 'browser') return;
        this.#stopWaiting();
        this.#set({ step: 'now' }, null);
        const added = await this.#ports.add().catch((error: unknown): AddAgainResult => ({ ok: false, reason: error instanceof Error ? error.message : String(error) }));
        this.#set(null, added.ok ? null : added.reason);
    }

    #set(step: AddAgainStep | null, why: string | null): void {
        if (step === this.#step && why === this.#why) return;
        this.#step = step; this.#why = why;
        this.#ports.changed();
    }
}
