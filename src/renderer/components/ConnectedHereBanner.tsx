import { Button, Icon, MultiSwitch, Switch } from '@particle-academy/react-fancy';
import { connectedHere, connectedWords, type DriveMode } from '../../core/connected-here.js';
import { pressOfFeature } from '../../core/feature-press.js';
import type { RemoteSection } from '../features.js';
import { ActButton, type AskFeature } from './ActButton.js';
import { HostChoice } from './HostChoice.js';
import { sendAll } from './hosting-rows.js';

const MODES: Array<{ value: DriveMode; label: string }> = [{ value: 'view', label: 'View' }, { value: 'control', label: 'Control' }];

/**
 * WHO IS CONNECTED TO THIS MACHINE (Tynn #726): on every window of the machine being reached, for as long as anyone is
 * connected — never hidden, never dismissed. Block changes refuses every write at once, and people can still look; Manage is Settings → Remote access.
 *
 * DRIVE MODES (Tynn #732): each person connected is on View (watch only) or Control (full control), switched here at any
 * time by the person at this machine. Beside it, whether their agents may message the ones here (Tynn #1268), for someone
 * whose link carries that: on once they are let in. A switch per person, named when there is more than one; the bar keeps its height.
 */
export function ConnectedHereBanner({ remote, onAction, onNavigate }: {
    remote: RemoteSection | null | undefined;
    onAction: AskFeature;
    onNavigate: (route: string) => void;
}) {
    const here = remote ? connectedHere(remote.connections) : null;
    if (!remote || here === null) return null;
    const several = here.labels.length > 1;
    return (
        <div role="status" data-connected-here={here.labels.length}
            className="flex h-8 shrink-0 items-center gap-3 border-b border-[var(--warning)]/40 bg-[var(--warning)]/15 px-4 text-[12px] text-[var(--fg-1)]">
            <Icon name="monitor" size="xs" className="text-[var(--warning)]" />
            <span className="min-w-0 flex-1 truncate font-medium">{connectedWords(here)}</span>
            {here.labels.map((label) => (
                <span key={label} className="flex shrink-0 items-center gap-1.5">
                    {several ? <span className="max-w-[8rem] truncate text-[var(--fg-2)]">{label}</span> : null}
                    <HostChoice<DriveMode> {...pressOfFeature({ kind: 'remote.setMode', label, mode: 'view' })} value={here.viewOnly.includes(label) ? 'view' : 'control'}
                        run={(mode) => onAction({ kind: 'remote.setMode', label, mode })}>{({ change, busy }) => <MultiSwitch<DriveMode> size="xs" data-connected-mode={label} aria-label={`What ${label} may do`} list={MODES}
                            value={here.viewOnly.includes(label) ? 'view' : 'control'} disabled={busy} onValueChange={change} />}</HostChoice>
                    <AgentMail label={label} connections={remote.connections.filter((c) => c.label === label && c.agentMail !== undefined)} onAction={onAction} />
                </span>
            ))}
            {remote.locked ? (
                <ActButton ask={{ kind: 'remote.unlock' }} onAction={onAction} size="xs" type="button" data-action="connected-here-unlock">Allow changes</ActButton>
            ) : remote.neverLocks ? null : (
                <ActButton ask={{ kind: 'remote.lock' }} onAction={onAction} size="xs" type="button" data-action="connected-here-lock">Block changes</ActButton>
            )}
            <Button size="xs" variant="ghost" type="button" data-action="connected-here-manage" onClick={() => onNavigate('genie://settings/remote')}>Manage</Button>
        </div>
    );
}

/** One switch for all of that person's windows. */
function AgentMail({ label, connections, onAction }: { label: string; connections: RemoteSection['connections']; onAction: AskFeature }) {
    const first = connections[0];
    if (first === undefined) return null;
    const on = connections.some((c) => c.agentMail === true);
    return (
        <span data-connected-mail={label} className="flex items-center gap-1 text-[var(--fg-2)]">
            Agent mail
            <HostChoice {...pressOfFeature({ kind: 'remote.setAgentMail', id: first.id, on })} value={on} run={(to) => sendAll(connections.map((c) => ({ kind: 'remote.setAgentMail', id: c.id, on: to })), onAction)}>
                {({ change, busy }) => <Switch size="xs" checked={on} disabled={busy} aria-label={`Agent mail from ${label}`} onCheckedChange={change} />}
            </HostChoice>
        </span>
    );
}
