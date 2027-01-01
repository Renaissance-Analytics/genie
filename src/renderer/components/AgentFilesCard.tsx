import { Badge, Button } from '@particle-academy/react-fancy';
import { FILES_HOLD_WORDS, agentFilesLine, agentFilesNote, agentFilesStepName, agentFilesWhen } from '../../core/agent-files-health.js';
import { pressOfFeature } from '../../core/feature-press.js';
import { HostButton } from './HostButton.js';
import type { TrustPress } from './TrustStep.js';
import type { WorkspaceOpsProps } from './Workspace.js';

/**
 * THIS WORKSPACE'S AGENT FILES (Tynn #1233): when Genie last wrote them and by whom, each file that was not written with its
 * reason, and Sync now. `held` is what the page itself knows to stand in the way (not trusted,
 * hibernated); then there is nothing to press, but for the trust it waits for: `trust` is the page's own press (Tynn #1779). What only the host knows, it says in the record (Tynn #1231), and Sync now asks again.
 */
export function AgentFilesCard({ workspaceId, report, results, problem, onSync, held, trust }: NonNullable<WorkspaceOpsProps['agentFiles']> & { workspaceId: string; held: string | null; trust: TrustPress | null }) {
    const why = held ?? (report?.held ? FILES_HOLD_WORDS[report.held] : null);
    const state = report === null ? 'none' : report.failed.length > 0 ? 'failed' : report.changed.length > 0 ? 'upgraded' : 'current';
    // What the sync says of each harness file, and before it every other step that failed.
    const failed = (report?.failed ?? []).filter((f) => !results?.some((r) => r.label === agentFilesStepName(f.step)));
    const files = [...failed.map((f) => ({ id: f.step, name: agentFilesStepName(f.step), ok: false, error: f.error, path: f.path, todo: f.todo })),
        ...(results ?? []).map((r) => ({ id: r.label, sync: r.id, name: r.label, ok: r.ok, error: r.error, path: r.path, todo: r.todo }))];
    return (
        <section data-ws-agent-files="" data-ws-card="agent-files" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
            <div className="flex items-center gap-3">
                <h2 className="shrink-0 text-sm font-semibold">Agent files</h2>
                <span className="text-[var(--fg-4)]">Genie’s instructions for agents here, and its MCP endpoint in this workspace’s Claude Code, Cursor and Codex configs; Genie syncs them when it starts</span>
                <span className="ml-auto" />
                <HostButton {...pressOfFeature({ kind: 'workspace.syncAgentFiles', workspaceId, workspacePath: '' })} data-action="ws-sync-agent-files" size="sm" type="button" className="shrink-0" disabled={held !== null} title={held ?? 'Write this workspace’s agent files now'} busyWords="Syncing…" run={onSync}>Sync now</HostButton>
            </div>
            {why !== null ? <p data-agent-files-held="" className="mt-1 text-[var(--fg-2)]">{why}</p> : null}
            {trust !== null ? (
                <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" icon="shield-check" data-action="trust-workspace-from-files" loading={trust.phase.kind === 'pending'} disabled={trust.phase.kind === 'pending'} onClick={trust.press}>Trust this workspace</Button>
                    {trust.phase.kind === 'failed' ? <span role="alert" className="min-w-0 break-words text-[var(--danger)]">{trust.phase.reason}</span> : null}
                </div>
            ) : null}
            {problem !== null && !files.some((f) => f.error === problem) ? <p data-agent-files-problem="" role="alert" className="mt-1 text-[var(--danger)]">{`Not synced: ${problem}`}</p> : null}
            {report === null ? (
                why === null ? <p data-ws-agent-files-state="none" className="mt-1 text-[var(--fg-3)]">Not synced since Genie started.</p> : null
            ) : (
                <p data-ws-agent-files-state={report.held ? 'held' : state} className="mt-1 flex flex-wrap items-center gap-2">
                    {report.held ? null : <span className={state === 'failed' ? 'text-[var(--danger)]' : 'text-[var(--fg-2)]'}>{state === 'failed' ? `${report.failed.length} not written` : agentFilesLine(report)}</span>}
                    <span className="text-[var(--fg-4)]">{report.held ? `Last tried ${agentFilesWhen(report, Date.now())}` : agentFilesWhen(report, Date.now())}</span>
                </p>
            )}
            {report?.notPrivate?.length ? <p data-agent-files-note="" className="mt-1 text-[var(--fg-2)]">{agentFilesNote(report.notPrivate)}</p> : null}
            {files.length > 0 ? (
                <ul className="mt-1 divide-y divide-[var(--border-1)]">
                    {files.map((f) => (
                        <li key={f.id} data-agent-file={f.id} data-sync-result={'sync' in f ? f.sync : undefined} data-ok={f.ok ? 'true' : 'false'} className="flex flex-wrap items-center gap-3 py-1">
                            <span>{f.name}</span>
                            <Badge variant="soft" size="sm">{f.ok ? 'written' : 'not written'}</Badge>
                            {f.error ? <span data-agent-file-why="" className="min-w-0 break-words text-[var(--danger)]">{f.error}</span> : null}
                            {f.todo ? (
                                <span className="flex min-w-0 basis-full flex-col gap-0.5 text-[var(--fg-2)]">
                                    <span data-agent-file-todo="">{f.todo}</span>
                                    {f.path ? <code data-agent-file-path="" className="break-all font-mono text-xs text-[var(--fg-3)]">{f.path}</code> : null}
                                </span>
                            ) : null}
                        </li>
                    ))}
                </ul>
            ) : null}
        </section>
    );
}
