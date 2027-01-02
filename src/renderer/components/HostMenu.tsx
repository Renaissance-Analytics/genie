import { Dropdown, Popover } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import type { Theirs } from '../working.js';
import { HostSaid, useHostWork, useMenuWork, type HostAsk } from './HostButton.js';
import { SaidAt } from './SaidAt.js';

/** An entry's press, for one that is not a HostItem: it asks first, or its menu draws it itself. */
export type MenuStart = (ask: HostAsk, run: (theirs: Theirs) => unknown) => unknown;

/**
 * A MENU WHOSE ITEMS ASK THE HOST (Tynn #1285). The menu closes with the press, so the button that opens it shows the work, and
 * says why not or that no answer came. `children` draws the whole menu; `busy` is for its button.
 */
export function HostMenu({ asks, children }: { asks: readonly HostAsk[]; children: (at: { busy: boolean; start: MenuStart }) => ReactNode }) {
    const { me, start, busy, late, held, said, refused, clear } = useMenuWork(asks);
    return (
        <Popover open={refused !== null} onOpenChange={() => {}} placement="bottom">
            <SaidAt className="inline-flex min-w-0 shrink-0 items-center gap-1.5">
                {children({ busy, start })}
                {late ? <span data-menu-late="" role="status" className="text-[11px] text-[var(--fg-3)]">No answer yet</span> : null}
            </SaidAt>
            <HostSaid action={(said ?? asks[0])?.action ?? 'agent.setting'} me={me} refused={refused} held={held} onDismiss={clear} />
        </Popover>
    );
}

/** One item of it: off while the same is under way. */
export function HostItem({ action, of, during, run, underWay = false, danger = false, children }: HostAsk & { /** The host's own page says it is under way. */ underWay?: boolean | undefined; run: (theirs: Theirs) => unknown; danger?: boolean | undefined; children: ReactNode }) {
    const asked = useHostWork(action, of, during);
    return <Dropdown.Item {...(danger ? { danger: true } : {})} disabled={underWay || asked.theirs || (asked.on && !asked.late)} onClick={() => { asked.start(run); }}>{children}</Dropdown.Item>;
}
