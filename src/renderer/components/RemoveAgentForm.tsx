import { Button } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { DeletePlan } from '../../core/agent-ops.js';
import { HostButton } from './HostButton.js';

/**
 * THE QUESTION BEFORE AN AGENT LEAVES (§6.2), one for its page and for the workspace's list of agents (Tynn #1016): what goes,
 * what stays, and for a running one whether to ask it for a handoff first.
 */
export function RemoveAgentForm({ agentId, agentName, running, plan, onConfirm, onCancel, className = '' }: {
    readonly agentId: string;
    readonly agentName: string;
    readonly running: boolean;
    readonly plan: DeletePlan;
    /** Its answer is the button's to show. */
    readonly onConfirm: (alsoRemoveFrom: string[], handoff: boolean) => unknown;
    readonly onCancel: () => void;
    readonly className?: string;
}) {
    const [also, setAlso] = useState<readonly string[]>([]);
    // Ticked by default (Genie 1's AgentDeleteModal, its words).
    const [handoff, setHandoff] = useState(true);
    const deletes = plan.outcome === 'delete';
    return (
        <div data-delete-confirm={plan.outcome} className={`text-xs ${className}`}>
            <p className="font-semibold">{deletes ? `Delete ${agentName} ${plan.everyone ? 'for everyone' : 'on this computer'}` : `Unmount ${agentName} from Genie`}</p>
            <div className="mt-2 grid grid-cols-2 gap-4">
                <div>
                    <p className="text-[11px] uppercase tracking-wide text-[var(--fg-4)]">Goes</p>
                    <ul className="list-disc pl-4">{plan.removes.map((r) => <li key={r}>{r}</li>)}</ul>
                </div>
                <div>
                    <p className="text-[11px] uppercase tracking-wide text-[var(--fg-4)]">Stays</p>
                    <ul className="list-disc pl-4">{plan.keeps.map((k) => <li key={k}>{k}</li>)}</ul>
                </div>
            </div>
            {plan.note ? <p data-delete-note="" className="mt-2 text-[var(--fg-2)]">{plan.note}</p> : null}
            {plan.external.length > 0 ? (
                <div className="mt-2 flex flex-col gap-1">
                    {plan.external.map((x) =>
                        x.action === 'kept' ? (
                            <label key={x.system} className="flex items-center gap-2">
                                <input type="checkbox" name={`also-${x.system}`} checked={also.includes(x.system)} onChange={(e) => { const on = e.currentTarget.checked; setAlso((now) => (on ? [...now, x.system] : now.filter((s) => s !== x.system))); }} />
                                <span>also remove from {x.system} <span className="font-mono text-[var(--fg-4)]">({x.optIn})</span></span>
                            </label>
                        ) : (
                            <span key={x.system}>removed from {x.system}</span>
                        ),
                    )}
                </div>
            ) : null}
            {/* A stopped one is told why there is nothing to ask rather than shown a mute greyed box. */}
            {running ? (
                <label className="mt-2 flex items-start gap-2">
                    <input type="checkbox" name="handoff" checked={handoff} onChange={(e) => setHandoff(e.currentTarget.checked)} />
                    <span>
                        Ask for a handoff first
                        <span className="block text-[var(--fg-4)]">
                            {deletes && !plan.inTynn
                                ? 'It writes what it was doing to .ai/handoff/ before stopping. That note survives even though its .agents/ files do not. Without one, whatever it had in flight is lost.'
                                : 'It writes what it was doing to .ai/handoff/ before stopping, so the next run picks up where it left off. Without one, whatever it had in flight is lost.'}
                        </span>
                    </span>
                </label>
            ) : (
                <p className="mt-2 text-[var(--fg-4)]">{agentName} is not running, so there is nothing to ask for a handoff.</p>
            )}
            <div className="mt-3 flex gap-2">
                <HostButton action={deletes ? 'agent.delete' : 'agent.unmount'} of={agentId} size="xs" type="button" color="red" data-action="confirm-delete" run={() => onConfirm([...also], running && handoff)}>{deletes ? 'Delete' : 'Unmount'} {agentName}</HostButton>
                <Button size="xs" type="button" data-action="cancel-delete" onClick={onCancel}>Cancel</Button>
            </div>
        </div>
    );
}
