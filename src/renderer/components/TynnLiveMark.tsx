import { Icon } from '@particle-academy/react-fancy';
import type { LiveState } from '../../core/tynn-board.js';

/** The live icon: following Tynn, getting there, or reconnecting; nothing when not live. */
export function LiveMark({ live }: { live: LiveState | undefined }) {
    if (live === undefined || live === 'off') return null;
    const look = live === 'live'
        ? { label: 'Live: following Tynn', className: 'text-[var(--success)]', glyph: <Icon name="radio" size="xs" /> }
        : live === 'reconnecting'
            ? { label: 'Reconnecting to Tynn', className: 'text-[var(--warning)]', glyph: <Icon name="wifi-off" size="xs" /> }
            : { label: 'Connecting to Tynn', className: 'text-[var(--fg-3)]', glyph: <Icon name="loader" size="xs" className="animate-spin" /> };
    return <span data-tynn-live={live} role="img" aria-label={look.label} title={look.label} className={`inline-flex p-1 ${look.className}`}>{look.glyph}</span>;
}
