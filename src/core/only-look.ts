/** WHO MAY ONLY LOOK (Tynn #1265). Not built yet: nobody. */
export type OnlyLook = 'link' | 'view' | 'locked';
export interface LookState {
    readonly connected?: boolean | undefined;
    readonly isOwner?: boolean | undefined;
    readonly readonly?: boolean | undefined;
    readonly viewOnly?: boolean | undefined;
    readonly locked?: boolean | undefined;
}
export function onlyLook(_state: LookState | null | undefined): OnlyLook | null { return null; }
export function onlyLookWords(_why: OnlyLook, _host: string | null): string { return ''; }
