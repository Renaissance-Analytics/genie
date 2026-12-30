import type { ClaudeAccountLive } from './claude-accounts.js';
import { USAGE_FAILURE } from './usage-failure.js';

/**
 * AN ACCOUNT WHOSE READ ENDED IN SIGNED OUT IS SIGNED OUT, EVERYWHERE AND AT ONCE (Tynn #1325). Its badge and buttons came from the last
 * look at every account, its usage line from the read itself, so one card said "Signed in" over "This account isn't signed in".
 *  - `said`: the provider's CLI said nobody is signed in there. A later look that finds somebody ends it.
 *  - `refused`: the provider refused the saved sign-in. The CLI may go on saying "signed in" to it, so that word alone does not end it:
 *    only a sign-in, a read that worked, or the CLI having said signed out in between.
 *  - `other`: somebody else is signed in to the provider's main folder, where this account was. A later look says whose it is now.
 * A read that could not be made (offline, not asked) is none of these, and changes nothing here.
 */
export type SignedOutBy = 'said' | 'refused' | 'other';

/** What a failed read says of the sign-in itself; `null`: nothing. */
export function signedOutBy(code: string): SignedOutBy | null {
    if (code === USAGE_FAILURE.signedOut) return 'said';
    if (code === USAGE_FAILURE.homeOtherAccount) return 'other';
    // Claude Code's own reason (its `error`); an organization that does not allow it is not cured by signing in.
    return code === 'authentication_failed' ? 'refused' : null;
}

export interface RefusedSignInsPorts {
    /** The accounts whose sign-in was refused, kept over a restart: ids only. */
    readonly load?: () => unknown;
    readonly save?: (ids: readonly string[]) => void;
    /** Somebody is signed in to it again: what its last read said of that is over. */
    readonly again?: (id: string) => void;
    /** Somebody else is signed in there: that is why now, in the place of what its last read said. */
    readonly elsewhere?: (id: string) => void;
    /** What windows show, and what may be switched to, changed. */
    readonly changed: () => void;
}

export class RefusedSignIns {
    readonly #p: RefusedSignInsPorts;
    readonly #out = new Map<string, { readonly by: SignedOutBy; readonly at: number }>();
    /** When each was last signed in or read well: a read begun before that has nothing to say any more. */
    readonly #inAt = new Map<string, number>();
    #clock = 0;

    constructor(ports: RefusedSignInsPorts) {
        this.#p = ports;
        let kept: unknown;
        try { kept = ports.load?.(); } catch { /* none are known */ }
        if (Array.isArray(kept)) for (const id of kept) if (typeof id === 'string') this.#out.set(id, { by: 'refused', at: 0 });
    }

    has(id: string): boolean { return this.#out.has(id); }

    /** Taken before something is asked, and given back with its answer: what changed meanwhile is newer. */
    mark(): number { return ++this.#clock; }

    /** A read begun at `since` ended so. */
    ended(id: string, by: SignedOutBy, since: number): void {
        if (since < (this.#inAt.get(id) ?? 0)) return;
        const was = this.#out.get(id);
        this.#out.set(id, { by, at: this.mark() });
        if (was?.by !== by) this.#tell(was?.by === 'refused' || by === 'refused');
    }

    /**
     * A turn on that account ended signed out, or replied (Tynn #1462). For one on somebody's cloud only: nobody reads its usage, so a turn is
     * the first to hear that its sign-in has run out. A reply, a sign-in, or its own provider's word ends that.
     */
    turned(account: { readonly id: string; readonly cloud?: unknown }, signedIn: boolean): void {
        if (account.cloud === undefined) return;
        if (!signedIn) this.ended(account.id, 'refused', this.mark());
        else if (this.has(account.id)) this.signedIn(account.id);
    }

    /** It was signed in, or a read of it worked. */
    signedIn(id: string): void {
        this.#inAt.set(id, this.mark());
        this.#p.again?.(id);
        this.#drop(id);
    }

    /** What the CLI says of it, asked at `since`. */
    told(id: string, signedIn: boolean, since: number): void {
        const now = this.#out.get(id);
        if (!now || since < now.at) return;
        // Nobody's now, where it was somebody else's: the look itself says signed out.
        if (signedIn ? now.by !== 'refused' : now.by === 'other') { this.#p.again?.(id); this.#drop(id); }
        // The CLI has let go of it: if it ever says signed in again, somebody signed in.
        if (!signedIn && now.by === 'refused') { this.#out.set(id, { by: 'said', at: now.at }); this.#save(); }
    }

    /**
     * Somebody else's sign-in took its place, seen by a look begun at `since`. The look knows why the account cannot be read, so the card
     * says that in the same step: its badge changed and its line went away, and nothing said why (Tynn #1579).
     */
    elsewhere(id: string, since: number): void {
        const now = this.#out.get(id);
        if (!now || now.by === 'other' || since < now.at) return;
        this.#out.set(id, { by: 'other', at: this.mark() });
        this.#p.elsewhere?.(id);
        this.#tell(now.by === 'refused');
    }

    /** The same for one nobody has named yet, which may be theirs: what its last read said is over, and no more is known. */
    replaced(id: string, since: number): void {
        const now = this.#out.get(id);
        if (now && now.by !== 'other' && since >= now.at) { this.#p.again?.(id); this.#drop(id); }
    }

    /** Its CLI asked, for a switch or a sign-in: a refused sign-in is none, whatever the CLI still says of it. */
    async signedInNow(id: string, ask: () => Promise<boolean | null>): Promise<boolean | null> {
        const since = this.mark(), signedIn = await ask();
        // Not this account's says nothing of whose it is, so somebody else's stays that.
        if (signedIn === true || (signedIn === false && this.#out.get(id)?.by !== 'other')) this.told(id, signedIn, since);
        return this.has(id) ? false : signedIn;
    }

    forget(id: string): void { this.#inAt.delete(id); this.#drop(id); }

    /** The last look at a provider's accounts, with these ones signed out. */
    over(view: Readonly<Record<string, ClaudeAccountLive>>, ids: readonly string[]): Readonly<Record<string, ClaudeAccountLive>> {
        const out = ids.filter((id) => this.has(id) && view[id]?.signedIn !== false);
        return out.length === 0 ? view : { ...view, ...Object.fromEntries(out.map((id) => [id, signedOutLive(view[id], this.#out.get(id)?.by === 'other')])) };
    }

    #drop(id: string): void {
        const was = this.#out.get(id);
        if (!was) return;
        this.#out.delete(id);
        this.#tell(was.by === 'refused');
    }

    #tell(kept: boolean): void { if (kept) this.#save(); this.#p.changed(); }
    #save(): void { this.#p.save?.([...this.#out].filter(([, x]) => x.by === 'refused').map(([id]) => id)); }
}

/** Who it was stays; how it was signed in, who paid and until when do not. */
export const signedOutLive = (was: ClaudeAccountLive | undefined, elsewhere = false): ClaudeAccountLive => ({
    signedIn: false, ...(elsewhere ? { elsewhere: true as const } : {}), method: 'none', billing: 'unknown', email: was?.email ?? null, org: was?.org ?? null, plan: was?.plan ?? null,
    loginExpiresAt: null, directoryMatched: true, check: { state: 'signedOut', differences: [] },
});
