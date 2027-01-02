import { Button, Icon, Modal } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import { importedAgentsOffer, NO_FILES_HERE, type ImportedAgent, type SharedOnly } from '../../core/agent-adoption.js';
import { leavingChoices, leavingWords, type ArchivedAgent, type LeavingAgent, type LeavingChoice } from '../../core/agent-archive.js';
import type { DeletePlan } from '../../core/agent-ops.js';
import { LookOff } from '../only-look.js';
import { widerLine, type WiderSettings } from '../../core/shared-agent-settings.js';
import { HostButton } from './HostButton.js';
import { OwnersOnlyLine } from './OwnersOnlyLine.js';
import { ProviderLogo } from './ProviderLogo.js';
import { RemoveAgentForm } from './RemoveAgentForm.js';

/** The order agents stand in on a workspace's Settings. */
export const byAgentName = (a: { readonly name: string }, b: { readonly name: string }): number => a.name.localeCompare(b.name);

/**
 * A WORKSPACE'S AGENTS, AND ONE BUTTON FOR EACH (Tynn #1016): Mount puts one on this computer, Unmount takes it off. The
 * agents mounted here, those whose files came with the workspace, and those of its Tynn project whose files are not here yet,
 * in one list by name: a row stays where it is when its button is pressed. Mounting reads an AGENT.md and never rewrites it.
 *
 * The views are hook-free (a test renders and presses them); `ImportedAgentsModal` holds its own list.
 */

const muted = 'text-xs text-[var(--fg-3)]';
const ROW = 'flex flex-col gap-2 rounded-md border border-[var(--border-1)] px-2.5 py-1.5';

function Name({ name, provider, star = false }: { readonly name: string; readonly provider: string | null; readonly star?: boolean }) {
    return (
        <span className="flex min-w-0 items-center gap-2 font-mono text-xs font-semibold">
            {provider ? <ProviderLogo provider={provider} size="xs" className="shrink-0" /> : null}
            <span className="truncate">{name}</span>
            {star ? <span data-default-agent="" role="img" aria-label="The workspace’s default agent" title="The workspace’s default agent" className="inline-flex shrink-0 text-[var(--warning)]"><Icon name="star" size="xs" /></span> : null}
        </span>
    );
}
const Note = ({ text }: { readonly text: string | undefined }) => (text ? <p role="status" data-mount-note="" className="flex items-start gap-2 text-xs text-[var(--fg-2)]"><Icon name="key-round" size="xs" className="mt-0.5 shrink-0 text-[var(--warning)]" /><span>{text}</span></p> : null);

export type Mount = (name: string, accepted?: WiderSettings) => unknown;
/** Called, not mounted: the views stay one tree a test can walk. `mounting`: the host is at it, wherever it was pressed. */
function mountRow({ agent: a, of, mounting, note, onMount, archived }: { readonly agent: ImportedAgent; readonly of: string; readonly mounting: boolean; readonly note?: string | undefined; readonly onMount: Mount; readonly archived?: ReactNode }) {
    return (
        <li key={a.name} data-agent-row={a.name} data-imported-agent={a.name} className={ROW}>
            <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                    <Name name={a.name} provider={a.provider} />
                    {a.refusal ? <span data-adopt-refusal="" className="text-xs text-[var(--danger)]">{a.refusal}</span> : null}
                </div>
                {a.refusal === null ? <LookOff><HostButton action="agent.mount" of={`${of}/${a.name}`} underWay={mounting} type="button" size="xs" data-action="mount-agent" data-agent={a.name} run={() => onMount(a.name)}>{mounting ? 'Mounting…' : 'Mount'}</HostButton></LookOff> : null}
            </div>
            {archived}
            {/* What the shared agent may do more than a new one here (Tynn #1274): said once, taken with one click or not at all. */}
            {a.shared && !mounting ? (
                <span data-shared-settings="" className="flex flex-wrap items-center gap-2 text-xs">
                    <span>{widerLine(a.shared)}</span>
                    <LookOff><HostButton action="agent.mount" of={`${of}/${a.name}`} during="shared" type="button" size="xs" data-with-shared={a.name} run={() => onMount(a.name, a.shared)}>Mount with these settings</HostButton></LookOff>
                </span>
            ) : null}
            {Note({ text: note })}
        </li>
    );
}

/** Archived in Tynn for everyone: one press brings it back (Tynn #1275). */
const restoreButton = (a: ArchivedAgent, of: string, onRestore: (remoteId: string) => unknown) => (
    <LookOff><HostButton action="agent.restore" of={`${of}/${a.remoteId}`} type="button" size="xs" data-action="restore-agent" data-agent={a.name} run={() => onRestore(a.remoteId)}>Restore</HostButton></LookOff>
);
/** One deleted here that is not archived in Tynn yet (Tynn #1275): what it waits for, and the way back. */
const leavingRow = (a: LeavingAgent, of: string, onSettle: (id: string, choice: LeavingChoice) => unknown, canArchive: boolean) => {
    // The archive is its owner's: nobody else sends it, and nobody else stops it (Tynn #1832).
    const all = leavingChoices(a.state), choices = canArchive ? all : [];
    return (
        <li key={a.name} data-agent-row={a.name} data-leaving-agent={a.name} data-leaving-state={a.state} className={ROW}>
            <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 opacity-60">{Name({ name: a.name, provider: a.provider })}</span>
                <LookOff><span className="flex shrink-0 flex-wrap justify-end gap-2">
                    {all.length === 0 ? <HostButton action="agent.settle-delete" of={`${of}/${a.id}`} underWay type="button" size="xs" run={() => true}>Archiving…</HostButton> : null}
                    {choices.map(({ choice, label }) => <HostButton key={choice} action="agent.settle-delete" of={`${of}/${a.id}`} during={choice} type="button" size="xs" data-action={`leaving-${choice}`} data-agent={a.name} run={() => onSettle(a.id, choice)}>{label}</HostButton>)}
                </span></LookOff>
            </div>
            <span role="status" className="text-xs text-[var(--fg-2)]">{leavingWords(a.state)}</span>
            {!canArchive && all.length > 0 ? <OwnersOnlyLine /> : null}
        </li>
    );
};

export interface ImportedAgentsViewProps {
    readonly workspaceId: string;
    readonly workspaceName: string;
    readonly path: string | null;
    /** What came with the workspace. */
    readonly agents: readonly ImportedAgent[];
    /** Those mounted since, each with what is still missing, or ''. */
    readonly mounted: Readonly<Record<string, string>>;
    readonly onMount: Mount;
    readonly onOpen: () => void;
}

/** "IT CAME WITH AGENTS" (Add workspace parity item 6; Genie 1's WorkspaceBroughtAgents, genie#459): offered, never automatic. */
export function ImportedAgentsView({ workspaceId, workspaceName, path, agents, mounted, onMount, onOpen }: ImportedAgentsViewProps) {
    const offer = importedAgentsOffer(agents.filter((a) => !Object.hasOwn(mounted, a.name)));
    return (
        <div data-imported-agents="" className="flex flex-col gap-3 text-sm">
            <div>
                <h2 className="text-base font-semibold">{workspaceName} is ready, and it came with agents</h2>
                {path ? <p className={muted}>It is at <span className="font-mono">{path}</span>.</p> : null}
            </div>
            {/* The line stays when the last one is mounted: the rows under it do not move. */}
            {agents.length > 0 ? <span className="text-xs font-semibold">{offer.offer ? offer.headline : 'Every one of them is on this computer now.'}</span> : null}
            <ul className="flex flex-col gap-1.5">
                {agents.map((a) => (Object.hasOwn(mounted, a.name)
                    ? (
                        <li key={a.name} data-agent-row={a.name} data-mounted="" className={ROW}>
                            <div className="flex items-center justify-between gap-3">
                                {Name({ name: a.name, provider: a.provider })}
                                <span role="status" className="flex items-center gap-1 text-xs text-[var(--fg-2)]"><Icon name="circle-check" size="xs" className="text-[var(--success)]" />Mounted</span>
                            </div>
                            {Note({ text: mounted[a.name] })}
                        </li>
                    )
                    : mountRow({ agent: a, of: workspaceId, mounting: false, onMount })))}
            </ul>
            <div className="flex items-center justify-end gap-2">
                <Button type="button" size="xs" color="violet" icon="check" data-action="open-workspace" onClick={onOpen}>Open workspace</Button>
            </div>
        </div>
    );
}

export interface AgentRosterViewProps {
    readonly workspaceId: string;
    /** The agents mounted here. */
    readonly registered: readonly { readonly id: string; readonly name: string; readonly provider: string; readonly isDefault?: boolean; readonly running?: boolean }[];
    /** Its `.agents/*` not mounted here; `null` = not read yet. */
    readonly onDisk: readonly ImportedAgent[] | null;
    /** The agents of its Tynn project that are neither. */
    readonly inTynn?: readonly SharedOnly[] | undefined;
    /** Those deleted here and not archived in Tynn yet, and those archived there that can be restored (Tynn #1275). */
    readonly leaving?: readonly LeavingAgent[] | undefined;
    readonly archived?: readonly ArchivedAgent[] | undefined;
    readonly onSettleLeaving?: ((id: string, choice: LeavingChoice) => unknown) | undefined;
    readonly onRestore?: ((remoteId: string) => unknown) | undefined;
    /** Whether this window may archive one in Tynn, for everyone, stop that, or bring one back (core/owners-tynn.ts). Absent = it may. */
    readonly canArchive?: boolean | undefined;
    /** Being mounted now, by name: one is on the list a moment before it has its key. */
    readonly mounting?: readonly string[] | undefined;
    /** What a mounted agent is still missing, by name. */
    readonly notes?: Readonly<Record<string, string>> | undefined;
    /** Why the workspace's files could not be read. */
    readonly error: string | null;
    readonly onMount: Mount;
    /** Takes one off this computer. A running one is asked about first (`asking`). Absent = this window cannot. */
    readonly onUnmount?: ((agentId: string) => unknown) | undefined;
    readonly asking?: { readonly agentId: string; readonly plan: DeletePlan } | null | undefined;
    readonly onConfirmUnmount?: ((agentId: string, alsoRemoveFrom: string[], handoff: boolean) => unknown) | undefined;
    readonly onCancelUnmount?: (() => void) | undefined;
    /** Opens the New agent form for this workspace (Tynn story #381). Absent = no Add agent here. */
    readonly onAddAgent?: (() => void) | undefined;
}

/** THE WORKSPACE'S AGENTS on its Settings page (agent management parity item 2; one list since Tynn #1016). */
export function AgentRosterView({ workspaceId, registered, onDisk, inTynn = [], leaving = [], archived = [], onSettleLeaving, onRestore, canArchive = true, mounting = [], notes = {}, error, onMount, onUnmount, asking, onConfirmUnmount, onCancelUnmount, onAddAgent }: AgentRosterViewProps) {
    const here = new Set(registered.map((a) => a.name.toLowerCase()));
    const goes = onSettleLeaving ? leaving.filter((a) => !here.has(a.name.toLowerCase())) : [];
    for (const a of goes) here.add(a.name.toLowerCase());
    /** Its row is here already: the button that brings it back is on it. */
    const restoreOf = (name: string): ReactNode => {
        const a = onRestore || !canArchive ? archived.find((x) => x.name.toLowerCase() === name.toLowerCase()) : undefined;
        return a ? <span data-archived-here="" className="flex flex-wrap items-center gap-2 text-xs"><span>Archived in Tynn, for everyone.</span>{canArchive && onRestore ? restoreButton(a, workspaceId, onRestore) : <OwnersOnlyLine />}</span> : null;
    };
    const files = (onDisk ?? []).filter((a) => !here.has(a.name.toLowerCase()));
    const rows: { readonly name: string; readonly row: ReactNode }[] = [
        ...registered.map((a) => {
            const busy = mounting.includes(a.name), asked = asking?.agentId === a.id ? asking : null;
            return { name: a.name, row: (
                <li key={a.name} data-agent-row={a.name} data-roster-agent={a.name} className={ROW}>
                    <div className="flex items-center justify-between gap-3">
                        {Name({ name: a.name, provider: a.provider, star: a.isDefault === true })}
                        {busy ? <HostButton action="agent.mount" of={`${workspaceId}/${a.name}`} underWay type="button" size="xs" data-action="mount-agent" data-agent={a.name} run={() => true}>Mounting…</HostButton>
                            : onUnmount && !asked ? <LookOff><HostButton action="agent.unmount" of={a.id} type="button" size="xs" data-action="unmount-agent" data-agent={a.name} run={() => onUnmount(a.id)}>Unmount</HostButton></LookOff> : null}
                    </div>
                    {asked && onConfirmUnmount && onCancelUnmount ? <LookOff><RemoveAgentForm agentId={a.id} agentName={a.name} running={a.running === true} plan={asked.plan} onConfirm={(also, handoff) => onConfirmUnmount(a.id, also, handoff)} onCancel={onCancelUnmount} className="border-t border-[var(--border-1)] pt-2" /></LookOff> : null}
                    {busy ? null : Note({ text: notes[a.name] })}
                    {busy ? null : restoreOf(a.name)}
                </li>
            ) };
        }),
        ...goes.map((a) => ({ name: a.name, row: leavingRow(a, workspaceId, onSettleLeaving!, canArchive) })),
        ...files.map((a) => ({ name: a.name, row: mountRow({ agent: a, of: workspaceId, mounting: mounting.includes(a.name), note: notes[a.name], onMount, archived: mounting.includes(a.name) ? null : restoreOf(a.name) }) })),
        ...inTynn.filter((a) => !here.has(a.name.toLowerCase()) && !files.some((f) => f.name.toLowerCase() === a.name.toLowerCase())).map((a) => ({ name: a.name, row: (
            <li key={a.name} data-agent-row={a.name} data-in-tynn-only={a.name} className={ROW}>
                <div className="flex items-center justify-between gap-3">{Name({ name: a.name, provider: a.provider })}<span className={muted}>{NO_FILES_HERE}</span></div>
                {Note({ text: notes[a.name] })}
            </li>
        ) })),
    ];
    const shown = new Set(rows.map((r) => r.name.toLowerCase()));
    const put = onRestore ? archived.filter((a) => !shown.has(a.name.toLowerCase())).sort(byAgentName) : [];
    return (
        <div data-agent-roster="" className="flex flex-col gap-2">
            {onAddAgent ? <div><Button type="button" size="xs" icon="plus" data-action="add-agent" onClick={onAddAgent}>Add agent</Button></div> : null}
            {error ? <p role="alert" data-imported-agents-error="" className="rounded-md border border-[var(--danger)] bg-[var(--danger)]/10 px-2.5 py-1.5 text-xs">{error}</p> : null}
            {rows.length > 0 ? <ul className="flex flex-col gap-1.5">{[...rows].sort(byAgentName).map((r) => r.row)}</ul> : null}
            {onDisk === null ? <span data-roster-loading="" className={muted}>Reading .agents/…</span>
                : rows.length === 0 ? <span data-roster-empty="" className={muted}>No agents yet.</span> : null}
            {put.length > 0 ? (
                <details data-archived-agents="" className="text-xs">
                    <summary className="cursor-pointer select-none py-1 text-[var(--fg-3)]">Archived ({put.length})</summary>
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                        {put.map((a) => (
                            <li key={a.remoteId} data-archived-agent={a.name} className={ROW}>
                                <div className="flex items-center justify-between gap-3">{Name({ name: a.name, provider: a.provider })}{restoreButton(a, workspaceId, onRestore!)}</div>
                            </li>
                        ))}
                    </ul>
                </details>
            ) : null}
        </div>
    );
}

export interface ImportedAgentsApi {
    adopt(workspaceId: string, name: string, accepted?: WiderSettings): Promise<{ ok: true; id: string; name: string; note?: string } | { ok: false; reason: string }>;
}

/** The screen after an add, over the workspace it opened: mount as many as wanted, then Open workspace (or close). */
export function ImportedAgentsModal({ shown, api, onClose }: { shown: { workspaceId: string; name: string; path: string | null; agents: readonly ImportedAgent[] } | null; api: ImportedAgentsApi; onClose: () => void }) {
    const [done, setDone] = useState<{ readonly of: string | null; readonly mounted: Readonly<Record<string, string>> }>({ of: null, mounted: {} });
    if (!shown) return null;
    const { workspaceId } = shown;
    return (
        <Modal open onClose={onClose} size="lg">
            <Modal.Header><span className="flex items-center gap-2"><Icon name="users" size="sm" />Agents in this workspace</span></Modal.Header>
            <Modal.Body>
                <ImportedAgentsView
                    workspaceId={workspaceId}
                    workspaceName={shown.name}
                    path={shown.path}
                    agents={shown.agents}
                    // A new workspace's screen starts clean.
                    mounted={done.of === workspaceId ? done.mounted : {}}
                    onOpen={onClose}
                    onMount={async (name, accepted) => {
                        const answer = await api.adopt(workspaceId, name, accepted);
                        if (answer.ok) setDone((d) => ({ of: workspaceId, mounted: { ...(d.of === workspaceId ? d.mounted : {}), [name]: answer.note ?? '' } }));
                        return answer;
                    }}
                />
            </Modal.Body>
        </Modal>
    );
}
