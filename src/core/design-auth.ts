import { designLoginRefused } from './design-login.js';
import type { StreamEvent } from './stream-event.js';

/**
 * CLAUDE DESIGN'S AUTHORIZATION, KEPT PER ACCOUNT (Tynn #480; #1161). Whether Claude Code keeps it per account folder or per
 * machine is not measured (its own refusal speaks of the machine). So Genie says of an account only what was seen on THAT
 * account: one nothing was seen on is Not checked, whatever another one is. It never claims more than it saw:
 *
 *  - a call refused for want of `/design-login` is `needed` (Not authorized), and remembers WHICH operation it was;
 *  - the Design terminal ending is `login-ran`: still Not authorized, because a closed window proves nothing;
 *  - only a later SUCCESS of that same operation is `authorized`; any other tool succeeding is not evidence;
 *  - a refusal at any time is `needed` again.
 *
 * A refusal that names no operation can never be matched, so it stays Not authorized until a refusal that does.
 */
export type DesignAuthState = 'unknown' | 'needed' | 'login-ran' | 'authorized';

export interface DesignAuth {
    readonly state: DesignAuthState;
    /** The operation that needed the authorization (its tool name, else its title); `null` = not known. */
    readonly operation: string | null;
}

export type DesignAuthEvent =
    | { readonly kind: 'refused'; readonly operation: string | null }
    | { readonly kind: 'login-ended' }
    | { readonly kind: 'tool-completed'; readonly operation: string };

export interface DesignAuthView { readonly state: DesignAuthState; readonly authorized: boolean; readonly words: string }

export const DESIGN_AUTH_UNKNOWN: DesignAuth = { state: 'unknown', operation: null };

export function designAuthNext(state: DesignAuth, event: DesignAuthEvent): DesignAuth {
    if (event.kind === 'refused') return { state: 'needed', operation: event.operation ?? state.operation };
    if (event.kind === 'login-ended') return state.state === 'authorized' ? state : { state: 'login-ran', operation: state.operation };
    if ((state.state === 'needed' || state.state === 'login-ran') && state.operation !== null && event.operation === state.operation) {
        return { state: 'authorized', operation: state.operation };
    }
    return state;
}

const WORDS: Readonly<Record<DesignAuthState, string>> = {
    unknown: 'Not checked yet',
    needed: 'Not authorized',
    'login-ran': 'Not authorized yet: retry what needed it',
    authorized: 'Authorized',
};

export function designAuthView(state: DesignAuth): DesignAuthView {
    return { state: state.state, authorized: state.state === 'authorized', words: WORDS[state.state] };
}

/**
 * WHICH OPERATION A TOOL UPDATE IS (Tynn #480). An ACP tool call arrives as several updates, and a later one may carry no name
 * (the measured refusal's row had `name: null`), so each call's name (else title) is remembered from the first update that
 * has one, and forgotten once the call has ended. Reports a refusal for want of `/design-login`, and any call that completes.
 */
export class DesignOperationTracker {
    readonly #names = new Map<string, string>();

    track(event: StreamEvent): DesignAuthEvent | null {
        if (event.kind !== 'tool') return null;
        const own = event.name ?? event.title;
        if (own && event.toolCallId) this.#names.set(event.toolCallId, own);
        const operation = own ?? this.#names.get(event.toolCallId) ?? null;
        if (event.status === 'completed' || event.status === 'failed') this.#names.delete(event.toolCallId);
        if (designLoginRefused(event)) return { kind: 'refused', operation };
        if (event.status === 'completed' && operation !== null) return { kind: 'tool-completed', operation };
        // A runaway agent's thousands of calls that never end must not grow this without bound.
        if (this.#names.size > 512) this.#names.delete(this.#names.keys().next().value as string);
        return null;
    }
}

function designAuthOf(raw: unknown): DesignAuth {
    if (typeof raw !== 'object' || raw === null) return DESIGN_AUTH_UNKNOWN;
    const v = raw as Record<string, unknown>;
    const state = v['state'];
    if (state !== 'unknown' && state !== 'needed' && state !== 'login-ran' && state !== 'authorized') return DESIGN_AUTH_UNKNOWN;
    const operation = typeof v['operation'] === 'string' && v['operation'] !== '' ? v['operation'] : null;
    return { state, operation };
}

/** What is kept on disk: each account's own state, by the account's id. */
export interface DesignAuthSaved { readonly accounts: Readonly<Record<string, DesignAuth>> }

/**
 * Each account's state, in genie-host, kept across a restart. A saved state that is not one is Not checked, and so is the
 * single state an older Genie kept for the machine: it does not say whose it was, so no account is given it.
 */
export class DesignAuthBook {
    readonly #states = new Map<string, DesignAuth>();
    readonly #save: (saved: DesignAuthSaved) => void;
    readonly #listeners = new Set<() => void>();

    constructor(load: () => unknown, save: (saved: DesignAuthSaved) => void) {
        this.#save = save;
        const raw = ((): unknown => { try { return load(); } catch { return undefined; } })();
        const accounts = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)['accounts'] : undefined;
        if (typeof accounts !== 'object' || accounts === null) return;
        for (const [id, saved] of Object.entries(accounts)) {
            const state = designAuthOf(saved);
            if (state.state !== 'unknown') this.#states.set(id, state);
        }
    }

    /** What happened on ONE account: the one the agent's run, or the sign-in window, is on, whichever is active now. */
    apply(event: DesignAuthEvent, accountId: string): void {
        const state = this.#states.get(accountId) ?? DESIGN_AUTH_UNKNOWN;
        // A completed call is only evidence while one is awaited: anything else costs a comparison.
        if (event.kind === 'tool-completed' && state.state !== 'needed' && state.state !== 'login-ran') return;
        const next = designAuthNext(state, event);
        if (next.state === state.state && next.operation === state.operation) return;
        this.#states.set(accountId, next);
        this.#changed();
    }

    /** That account is gone from Genie, and its state with it. */
    forget(accountId: string): void {
        if (this.#states.delete(accountId)) this.#changed();
    }

    view(accountId: string): DesignAuthView { return designAuthView(this.#states.get(accountId) ?? DESIGN_AUTH_UNKNOWN); }

    #changed(): void {
        try { this.#save({ accounts: Object.fromEntries(this.#states) }); } catch { /* the host logs its own write failures */ }
        for (const l of [...this.#listeners]) l();
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }
}
