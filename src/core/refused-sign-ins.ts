import type { ClaudeAccountLive } from './claude-accounts.js';

/** Stand-in for Tynn #1325, before the fix: a read that ends in signed out says nothing to anybody. */
export type SignedOutBy = 'said' | 'refused';

export interface RefusedSignInsPorts {
    /** The accounts whose sign-in was refused, kept over a restart: ids only. */
    readonly load?: () => unknown;
    readonly save?: (ids: readonly string[]) => void;
    /** Somebody is signed in to it again: what its last read said of that is over. */
    readonly again?: (id: string) => void;
    /** What windows show, and what may be switched to, changed. */
    readonly changed: () => void;
}

export class RefusedSignIns {
    constructor(_ports: RefusedSignInsPorts) {}
    has(_id: string): boolean { return false; }
    mark(): number { return 0; }
    ended(_id: string, _by: SignedOutBy, _since: number): void {}
    signedIn(_id: string): void {}
    told(_id: string, _signedIn: boolean, _since: number): void {}
    signedInNow(_id: string, ask: () => Promise<boolean | null>): Promise<boolean | null> { return ask(); }
    forget(_id: string): void {}
    over(view: Readonly<Record<string, ClaudeAccountLive>>, _ids: readonly string[]): Readonly<Record<string, ClaudeAccountLive>> { return view; }
}
