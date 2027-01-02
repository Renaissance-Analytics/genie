/** Where somebody the computer is shared with reads what only its owner changes (Tynn #1832; core/owners-tynn.ts): in place of the buttons, or beside what is off. */
export function OwnersOnlyLine({ className = '' }: { readonly className?: string }) {
    return <span data-owners-only="" className={`text-xs text-[var(--fg-3)] ${className}`}>Only the owner of this computer can change this.</span>;
}
