import { Button, Icon } from '@particle-academy/react-fancy';
import type { LockedOut } from '../../core/machine-lock.js';

const placeOf = (url: string): string => new URL(url).host;

/** A device kept out by the machine lock (Tynn #1351): that machine's words, the way to the unlock, and that nothing else is needed here. */
export function LockedOutPanel({ lockedOut, device, touch = false }: { lockedOut: LockedOut; device: 'phone' | 'computer'; touch?: boolean | undefined }) {
    return (
        <div data-locked-out="" className="flex max-w-sm flex-col items-center gap-3 text-center">
            <Icon name="lock" size="lg" className="text-[var(--warning)]" />
            <p className="text-sm font-semibold">{lockedOut.reason}</p>
            {lockedOut.url === null ? null : <Button size="sm" icon="external-link" href={lockedOut.url} target="_blank" rel="noreferrer" data-action="unlock-on-tynn" {...(touch ? { className: 'min-h-11' } : {})}>Open {placeOf(lockedOut.url)}</Button>}
            <p className="text-xs text-[var(--fg-3)]">This {device} stays paired and connects again by itself once it is unlocked.</p>
        </div>
    );
}
