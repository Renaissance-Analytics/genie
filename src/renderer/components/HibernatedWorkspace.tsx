import { Button } from '@particle-academy/react-fancy';
import { workspacePress } from '../../core/feature-press.js';
import { HostButton } from './HostButton.js';

/**
 * THE PAGE OF A HIBERNATED WORKSPACE (Tynn #1285): where Hibernate leaves the person, and where a link to one leads. It is in no list
 * but the sidebar's own of them. Wake there and that row are one press.
 */
export interface HibernatedWorkspaceProps {
    readonly id: string;
    readonly name: string;
    /** What came of asking its agents for a handoff, when this window hibernated it. */
    readonly said: string | null;
    /** Absent: not this person's to do. */
    readonly onWake?: (() => unknown) | undefined;
    /** Absent: this window has no Dashboard. */
    readonly onDashboard?: (() => void) | undefined;
}

export function HibernatedWorkspace({ id, name, said, onWake, onDashboard }: HibernatedWorkspaceProps) {
    return (
        <div data-surface="workspace-hibernated" className="flex h-full flex-col items-center justify-center gap-3 px-5 text-center text-[13px] text-[var(--fg-2)]">
            <p className="max-w-full break-words">{name} is hibernated. Nothing starts here until {onWake ? 'you wake it' : 'it is woken'}.</p>
            {said !== null ? <p data-hibernate-said="" role="status" className="max-w-full break-words text-[var(--fg-3)]">{said}</p> : null}
            <div className="flex items-center gap-2">
                {onWake ? <HostButton {...workspacePress('workspace.wake', id)} size="sm" color="blue" type="button" icon="play" data-action="wake-from-page" run={onWake}>Wake</HostButton> : null}
                {onDashboard ? <Button size="sm" type="button" data-nav="genie://dashboard" onClick={onDashboard}>Dashboard</Button> : null}
            </div>
        </div>
    );
}
