import { Badge, Button, Icon } from '@particle-academy/react-fancy';
import { agentFilesLine, agentFilesStepName, agentFilesWhen } from '../../core/agent-files-health.js';
import type { WorkspaceOpsProps } from './Workspace.js';

/**
 * THIS WORKSPACE'S AGENT FILES (Tynn #1233): when Genie last wrote them and by whom, each file that was not written with its
 * reason, and Sync now. `held` is why Genie writes nothing here at all; then there is nothing to press.
 */
export function AgentFilesCard({ report, results, syncing, problem, onSync, held }: NonNullable<WorkspaceOpsProps['agentFiles']> & { held: string | null }) {
    const state = report === null ? 'none' : report.failed.length > 0 ? 'failed' : report.changed.length > 0 ? 'upgraded' : 'current';
    // What the sync says of each harness file, and before it every other step that failed.
    const failed = (report?.failed ?? []).filter((f) => !results?.some((r) => r.label === f.step));
    const files = [...failed.map((f) => ({ id: f.step, name: agentFilesStepName(f.step), ok: false, error: f.error })),
        ...(results ?? []).map((r) => ({ id: r.label, sync: r.id, name: r.label, ok: r.ok, error: r.error }))];
    return (
        <section data-ws-agent-files="" data-ws-card="agent-files" className="flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4 text-sm">
            <div className="flex items-center gap-3">
                <h2 className="shrink-0 text-sm font-semibold">Agent files</h2>
                <span className="text-[var(--fg-4)]">Genie’s instructions for agents here, and its MCP endpoint in this workspace’s Claude Code, Cursor and Codex configs; Genie syncs them when it starts</span>
                <span className="ml-auto" />
                <Button data-action="ws-sync-agent-files" size="sm" type="button" labelClassName="contents" className="shrink-0 gap-1" aria-busy={syncing} disabled={syncing || held !== null} title={held ?? 'Write this workspace’s agent files now'} onClick={onSync}>
                    {syncing ? <><Icon name="loader-circle" size="xs" className="shrink-0 animate-spin" />Syncing…</> : 'Sync now'}
                </Button>
            </div>
            {held !== null ? <p data-agent-files-held="" className="mt-1 text-[var(--fg-3)]">{held}</p> : null}
            {problem !== null && !files.some((f) => f.error === problem) ? <p data-agent-files-problem="" role="alert" className="mt-1 text-[var(--danger)]">{`Not synced: ${problem}`}</p> : null}
            {report === null ? (
                held === null ? <p data-ws-agent-files-state="none" className="mt-1 text-[var(--fg-3)]">Not synced since Genie started.</p> : null
            ) : (
                <p data-ws-agent-files-state={state} className="mt-1 flex flex-wrap items-center gap-2">
                    <span className={state === 'failed' ? 'text-[var(--danger)]' : 'text-[var(--fg-2)]'}>{state === 'failed' ? `${report.failed.length} not written` : agentFilesLine(report)}</span>
                    <span className="text-[var(--fg-4)]">{agentFilesWhen(report, Date.now())}</span>
                </p>
            )}
            {files.length > 0 ? (
                <ul className="mt-1 divide-y divide-[var(--border-1)]">
                    {files.map((f) => (
                        <li key={f.id} data-agent-file={f.id} data-sync-result={'sync' in f ? f.sync : undefined} data-ok={f.ok ? 'true' : 'false'} className="flex flex-wrap items-center gap-3 py-1">
                            <span>{f.name}</span>
                            <Badge variant="soft" size="sm">{f.ok ? 'written' : 'not written'}</Badge>
                            {f.error ? <span className="min-w-0 break-words text-[var(--danger)]">{f.error}</span> : null}
                        </li>
                    ))}
                </ul>
            ) : null}
        </section>
    );
}
