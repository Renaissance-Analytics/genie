import { Button } from '@particle-academy/react-fancy';
import { HostButton } from './HostButton.js';

/**
 * RESTART FRESH, ASKED FIRST (Tynn #1084, #1244). An agent whose chat Genie could not look for does not move to the active account
 * by itself: the chat may well be there. "Restart on <active> now" gives it up for a NEW one with what Genie recorded, so it is
 * never one click: this says what happens and waits for Confirm. In the agent's header and the Accounts panel.
 */
export function MoveFreshConfirm({ of, to, onConfirm, onCancel }: { /** The agent, or the provider whose agents they are. */ readonly of: string; readonly to: string; readonly onConfirm: () => unknown; readonly onCancel: () => void }) {
    return (
        <div data-move-fresh-confirm="" role="alertdialog" aria-label={`Restart fresh on ${to}`}
            className="flex flex-col gap-1.5 rounded-md border border-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_10%,var(--bg-1))] p-2 text-xs text-[var(--fg-1)]">
            <span>{`Restart fresh on ${to}? It starts a new chat with what Genie recorded of this one. The rest of this chat is not carried over.`}</span>
            <div className="flex flex-wrap gap-1.5">
                <HostButton action="accounts.move-now" of={of} type="button" size="xs" data-action="move-fresh-confirm" run={onConfirm}>{`Start fresh on ${to}`}</HostButton>
                <Button type="button" size="xs" variant="ghost" data-action="move-fresh-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </div>
    );
}
