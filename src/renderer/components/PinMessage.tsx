import { pinOfMessage, type PinnedWho } from '../../core/pins.js';
import { useOnlyLook } from '../only-look.js';
import { usePinned } from '../use-pins.js';
import { HostButton } from './HostButton.js';

const PLACE = 'inline-flex h-[22px] w-6 shrink-0 items-center justify-center rounded-md border p-0';

/**
 * THE PIN ON A CHAT MESSAGE (Tynn #1611): one click pins it to the Dashboard's Pinned tab, and the same button, filled now,
 * takes it off again. Always there, so nobody has to find it by hovering. None where nothing can be pinned: a window that may
 * only look, the phone, a host without pins.
 */
export function PinMessage({ id, agentId, who, at, text, from }: { id: string; agentId: string; who: PinnedWho; at: number | null | undefined; text: string; from?: string | undefined }) {
    const { pins, act } = usePinned();
    const looking = useOnlyLook() !== null;
    if (pins === null || looking || text.trim() === '') return null;
    const said = { agentId, who, at: at ?? null, text };
    const pin = pinOfMessage(pins, said);
    // Pinned is told by its colour: in the dark theme too, and on the icon itself, which has the kit's grey of its own.
    return pin ? (
        <HostButton action="pin.off" of={pin.id} size="xs" type="button" icon="pin" data-pin-message={id} aria-pressed="true" aria-label="Take this message off Pinned" title="Take off Pinned"
            run={() => act({ kind: 'off', id: pin.id })}
            className={`${PLACE} border-[color-mix(in_srgb,var(--accent)_50%,transparent)] dark:border-[color-mix(in_srgb,var(--accent)_50%,transparent)] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] [&_svg]:fill-current [&_svg]:text-[var(--violet-400)]`} />
    ) : (
        <HostButton action="pin.message" of={id} size="xs" type="button" icon="pin" data-pin-message={id} aria-pressed="false" aria-label="Pin this message to the Dashboard" title="Pin to the Dashboard"
            run={() => act({ kind: 'message', ...said, ...(from === undefined ? {} : { from }) })}
            className={`${PLACE} border-[var(--border-1)] text-[var(--fg-3)] hover:text-[var(--fg-1)]`} />
    );
}
