import { Popover } from '@particle-academy/react-fancy';
import { useEffect, useState, type ReactNode } from 'react';
import type { Theirs } from '../working.js';
import { HostSaid, useHostWork, type HostAsk } from './HostButton.js';
import { SaidAt } from './SaidAt.js';

/**
 * A ROW OF THE SIDEBAR THAT ASKS THE HOST (Tynn #1285). It is an item, not a button, so it draws the work itself while `busy`; why
 * not, or that no answer came, is said under it.
 */
export function HostRow({ action, of, run, className = 'block w-full', children }: HostAsk & { run: (theirs: Theirs) => unknown; className?: string | undefined; children: (at: { busy: boolean; press: () => void }) => ReactNode }) {
    const work = useHostWork(action, of), late = work.late && !work.theirs, [away, putAway] = useState(false);
    useEffect(() => { if (!late) putAway(false); }, [late]);
    return (
        <Popover open={work.refused !== null || (late && !away) || work.held !== null} onOpenChange={() => {}} placement="bottom">
            <SaidAt className={className}>{children({ busy: work.theirs || (work.on && !late), press: () => { if (!work.theirs) work.start(run); } })}</SaidAt>
            <HostSaid action={action} me={work.me} refused={work.refused} held={work.held} onDismiss={() => { if (work.refused === null) putAway(true); else work.clear(); }} />
        </Popover>
    );
}
