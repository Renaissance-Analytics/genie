import type { WhoHasAccessApi } from '../../core/who-has-access.js';

export interface WhoHasAccessProps {
    readonly api: WhoHasAccessApi;
    readonly workspaces: readonly { readonly id: string; readonly name: string }[];
    readonly signedInAs: string | null;
    readonly onSignIn: () => void;
    readonly now?: () => number;
}

export function WhoHasAccess(_props: WhoHasAccessProps) { return null; }
