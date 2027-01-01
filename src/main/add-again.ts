import type { CallContext } from '../core/remote-protocol.js';
import type { AddAgainStep, AddingAgain } from '../core/who-has-access.js';

/** `signIn`: this sign-in adds nothing back, a new one does. */
export type AddAgainResult = { readonly ok: true } | { readonly ok: false; readonly reason: string; readonly signIn?: true };

type Pressed = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface AddAgainPorts {
    readonly add: () => Promise<AddAgainResult>;
    /** The link of a new sign-in, or why none can be started. */
    readonly link: () => Promise<{ readonly url: string }>;
    /** Opens it in the browser of whoever pressed. Where none opens the link is on the page. */
    readonly open: (url: string, context?: CallContext) => Promise<unknown>;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    readonly changed: () => void;
    /** What was pressed and what came of it; never the link or a code. */
    readonly log: (line: string) => void;
}

/** How long a sign-in that was started for this is waited for. */
export const WAITS_MS = 15 * 60_000;
const NOT_THIS_ONE = 'Tynn asks for another sign-in first. Add it again to try once more';
const whyNot = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * ADDED TO TYNN AGAIN WITH ONE PRESS (Tynn #1790). Where a new sign-in is needed, the press opens it, and the sign-in that comes back
 * finishes it. Kept in this host alone: a restart, a cancel or a sign-in that never comes leaves the computer as it was.
 */
export class AddAgain {
    readonly #ports: AddAgainPorts;
    #step: AddAgainStep | null = null;
    #why: string | null = null;
    /** What became of the last sign-in of THIS press. */
    #said: string | null = null;
    #stopWaiting: () => void = () => {};
    #pressing: Promise<Pressed> | null = null;

    constructor(ports: AddAgainPorts) { this.#ports = ports; }

    view(): AddingAgain {
        return { ...(this.#step ? { adding: this.#step } : {}), ...(this.#why !== null ? { why: this.#why } : {}), ...(this.#said !== null ? { said: this.#said } : {}) };
    }

    press(context?: CallContext): Promise<Pressed> {
        this.#pressing ??= this.#press(context).finally(() => { this.#pressing = null; });
        return this.#pressing;
    }

    async #press(context?: CallContext): Promise<Pressed> {
        // Pressed in another window already.
        if (this.#step !== null) return { ok: true };
        this.#set(null, null);
        try {
            const added = await this.#ports.add();
            if (added.ok) { this.#ports.log('pressed: added, with the sign-in from before'); return { ok: true }; }
            if (added.signIn !== true) { this.#ports.log(`pressed: not added: ${added.reason}`); return { ok: false, reason: added.reason }; }
            this.#wait((await this.#ports.link()).url, context);
            return { ok: true };
        } catch (error) { this.#ports.log(`pressed: no sign-in could be started: ${whyNot(error)}`); return { ok: false, reason: whyNot(error) }; }
    }

    /** It waits before the browser opens: a sign-in may be back before that call is. */
    #wait(url: string, context?: CallContext): void {
        this.#stopWaiting();
        this.#stopWaiting = this.#ports.schedule(WAITS_MS, () => { this.#end('no sign-in came in time'); });
        this.#set({ step: 'browser', url }, null);
        this.#ports.log('waits for the sign-in in the browser');
        void this.#ports.open(url, context).catch((error: unknown) => { this.#ports.log(`the browser did not open: ${whyNot(error)}`); });
    }

    /** The sign-in page once more, while it waits: a code of the last one may be too old. */
    async openAgain(context?: CallContext): Promise<Pressed> {
        try {
            const { url } = await this.#ports.link();
            if (this.#step?.step === 'browser') this.#wait(url, context);
            return { ok: true };
        } catch (error) { return { ok: false, reason: whyNot(error) }; }
    }

    /** Not waited for any more: a sign-in that comes later is a sign-in and nothing else. */
    cancel(): void { this.#end('cancelled'); }

    #end(why: string): void {
        if (this.#step?.step !== 'browser') return;
        this.#stopWaiting();
        this.#set(null, null);
        this.#ports.log(`${why}: the computer stays as it was`);
    }

    /** A sign-in to Tynn came to this. The press is finished by the sign-in it opened: that one comes back to this computer's own window. */
    async signedIn(came: { readonly ok: true } | { readonly ok: false; readonly reason: string }, context: CallContext): Promise<void> {
        if (this.#step?.step !== 'browser' || context.origin !== 'local-window') return;
        if (!came.ok) { this.#ports.log(`the sign-in was not taken: ${came.reason}`); this.#set(this.#step, null, came.reason); return; }
        this.#stopWaiting();
        this.#set({ step: 'now' }, null);
        const added = await this.#ports.add().catch((error: unknown): AddAgainResult => ({ ok: false, reason: whyNot(error) }));
        this.#ports.log(added.ok ? 'added, with the sign-in that came back' : `signed in, and not added: ${added.reason}`);
        this.#set(null, added.ok ? null : added.signIn === true ? NOT_THIS_ONE : added.reason);
    }

    #set(step: AddAgainStep | null, why: string | null, said: string | null = null): void {
        if (step === this.#step && why === this.#why && said === this.#said) return;
        this.#step = step; this.#why = why; this.#said = said;
        this.#ports.changed();
    }
}
