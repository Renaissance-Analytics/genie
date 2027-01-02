import { Button, Dropdown, Icon } from '@particle-academy/react-fancy';
import { idsOf, initialsOf, type BoardActionInput, type Claimant } from '../../core/tynn-board.js';

/** Who holds a Slice and who may be given it: on a board's card and on the Slice's page (Tynn #1828). */

/** The board's small icon actions: a react-fancy Button (ghost), its look kept (Tynn #1115). */
export const iconButtonClass = 'h-auto w-auto rounded p-1 text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)] disabled:opacity-40';

/** Who holds a card: a person's initials or an agent's mark, the name on hover and for a screen reader. */
export function Avatar({ who }: { who: { type: 'user' | 'agent'; id: string; name: string; initials?: string } }) {
    const label = `Claimed by ${who.name}${who.type === 'agent' ? ' (agent)' : ''}`;
    return (
        <span
            data-tynn-claimant={who.id}
            data-tynn-claimant-kind={who.type}
            title={label}
            aria-label={label}
            role="img"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-2)] text-[9px] font-semibold text-[var(--fg-2)]"
        >
            {who.type === 'agent' ? <Icon name="bot" size="xs" /> : (who.initials ?? who.name.charAt(0).toUpperCase())}
        </span>
    );
}

/** A small menu under an icon button (the Run choice, the Assign picker): react-fancy's Dropdown (Tynn #1115). */
export const menuItemClass = 'gap-1.5 px-2.5 py-1.5 text-[12px]';
/** Dropdown.Item takes no data-* attributes, so each item's test hook rides on its content. */
export const menuItemBody = 'flex min-w-0 items-center gap-1.5';
export const menuClass = 'max-h-56 min-w-[10rem] overflow-y-auto';

export function MenuTrigger({ icon, label, word, disabled = false, onOpen, data }: { icon: string; label: string; word?: string | undefined; disabled?: boolean; onOpen?: () => void; data: Record<string, string> }) {
    return (
        <Dropdown.Trigger>
            <Button variant="ghost" size={word === undefined ? 'xs' : 'sm'} icon={icon} type="button" aria-label={label} title={label} aria-haspopup="menu" disabled={disabled}
                // Our handler runs before the Dropdown toggles, so aria-expanded still says whether this click OPENS it.
                onClick={(e) => { e.stopPropagation(); if (e.currentTarget.getAttribute('aria-expanded') !== 'true') onOpen?.(); }} className={word === undefined ? iconButtonClass : 'whitespace-nowrap border border-[var(--border-1)]'} {...data}>{word}</Button>
        </Dropdown.Trigger>
    );
}

/** The Assign picker: the project's eligible claimants (read when first opened), each with their avatar. */
export function AssignControl({ card, word, disabled = false, claimants, onLoadClaimants, onAction }: { card: { readonly id: string }; word?: string; disabled?: boolean; claimants: readonly Claimant[] | 'loading' | null | undefined; onLoadClaimants?: (() => void) | undefined; onAction: (input: BoardActionInput) => void }) {
    // Read the claimants when the picker opens and they are not read yet (closing it, or opening it again once read, asks nothing).
    const load = () => { if (claimants === null || claimants === undefined) onLoadClaimants?.(); };
    return (
        <Dropdown placement="bottom-end">
            <MenuTrigger icon="user-plus" label="Assign to…" word={word} disabled={disabled} onOpen={load} data={{ 'data-tynn-assign': card.id }} />
            <Dropdown.Items className={menuClass}>
                {claimants === 'loading' || claimants === null || claimants === undefined
                    ? <span className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" /> Loading…</span>
                    : claimants.length === 0
                        ? <span className="px-2.5 py-1.5 text-[12px] text-[var(--fg-3)]">No one can be assigned here</span>
                        : claimants.map((c) => (
                            <Dropdown.Item key={`${c.type}:${c.id}`} className={menuItemClass}
                                onClick={() => onAction({ action: 'slice.assign', ids: idsOf(card), body: { type: c.type, id: c.id } })}>
                                <span data-tynn-assign-to={`${c.type}:${c.id}`} className={menuItemBody}><Avatar who={{ ...c, initials: initialsOf(c.name) }} /> <span className="min-w-0 truncate">{c.name}</span></span>
                            </Dropdown.Item>
                        ))}
            </Dropdown.Items>
        </Dropdown>
    );
}
