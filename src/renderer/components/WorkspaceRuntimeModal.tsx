import { Modal } from '@particle-academy/react-fancy';
import type { FeatureData, HostedSite } from '../features.js';
import { ActButton, type AskFeature } from './ActButton.js';
import { AddSiteForm } from './AddForms.js';
import { ProcessesPanel, SiteList } from './FeatureSurfaces.js';
import type { SiteGuest } from './hosting-rows.js';

/**
 * A WORKSPACE'S PROCESSES OR SITES, IN A MODAL — Genie 1's Processes and Site Manager modals (the owner, 2026-10-19:
 * "Other features that have config like bg process and sites can open those config screens in modals like genie 1
 * did"). Opened from the workspace row's indicators. The Hosting tab's own panel and rows, scoped to this workspace.
 */
export function WorkspaceRuntimeModal({ kind, workspace, data, onAction, onClose, guest, shared }: {
    kind: 'processes' | 'sites';
    workspace: { id: string; path: string; name?: string | undefined };
    data: FeatureData;
    /** App.tsx's answers with its outcome (see FeatureSurfaces' SurfaceProps), which SiteList reads. */
    onAction: AskFeature;
    onClose: () => void;
    /** A share link's guest (Tynn #1261): Open, or nothing at all. */
    guest?: SiteGuest | undefined;
    /** The sites a one-workspace link shares: its guest has no feature data to read them from. */
    shared?: { readonly sites: readonly HostedSite[]; readonly refusal: string | null } | undefined;
}) {
    const name = workspace.name ?? workspace.id;
    const hosting = data.hosting;
    const sites = (shared?.sites ?? hosting?.sites ?? []).filter((s) => s.workspaceId === workspace.id);
    const processes = (hosting?.processes ?? []).filter((p) => p.workspaceId === workspace.id);
    // The Add-a-site form, here when it was asked for here (this workspace) — the Hosting tab's own form and fields.
    const adding = guest === undefined && hosting?.adding && hosting.adding.workspaceId === workspace.id ? hosting.adding : null;
    return (
        <Modal open onClose={onClose} size="lg">
            <Modal.Header>{kind === 'processes' ? `Background processes — ${name}` : `Sites — ${name}`}</Modal.Header>
            <Modal.Body>
                <div data-workspace-runtime={kind} data-workspace={workspace.id}>
                    {kind === 'processes' ? (
                        <ProcessesPanel processes={processes} workspaces={[workspace]} onAction={onAction} />
                    ) : (
                        <>
                            <div className="flex items-center gap-3 px-5 py-2 text-sm">
                                {sites.length === 0 && !shared?.refusal ? <span className="text-[var(--fg-3)]">No sites in {name} yet.</span> : null}
                                {guest === undefined ? <ActButton ask={{ kind: 'hosting.addSite', workspaceId: workspace.id, repoPath: workspace.path }} onAction={onAction} size="xs" type="button" data-action="add-site" className="ml-auto rounded-lg border border-[var(--border-1)] px-2.5 py-1 text-[13px]">Add a site</ActButton> : null}
                            </div>
                            {shared?.refusal ? <p data-shared-sites-refusal="" className="px-5 py-2 text-sm text-[var(--fg-3)]">{shared.refusal}</p> : null}
                            {adding ? (
                                <AddSiteForm
                                    keptAs={{ workspaceId: adding.workspaceId, record: adding.repoPath }}
                                    root={adding.repoPath}
                                    defaults={adding.defaults}
                                    existingHosts={(hosting?.sites ?? []).map((s) => s.host)}
                                    problems={adding.problems}
                                    {...(adding.phpVersions ? { phpVersions: adding.phpVersions } : {})}
                                    onSubmit={(f) => onAction({
                                        kind: 'hosting.createSite',
                                        workspaceId: adding.workspaceId,
                                        repoPath: adding.repoPath,
                                        form: { name: f.name, mode: f.mode, devServer: f.command ? { stack: adding.defaults.devServer?.stack ?? 'node', command: f.command } : null, hostPort: f.hostPort, root: f.root, spa: f.spa, phpVersion: f.mode === 'php' ? f.phpVersion : null },
                                    })}
                                    onCancel={() => onAction({ kind: 'hosting.cancelForm' })}
                                />
                            ) : null}
                            {sites.length > 0 ? (
                                <SiteList sites={sites} editing={hosting?.editing ?? null} onAction={onAction} frontDoor={hosting?.frontDoor} guest={guest} />
                            ) : null}
                        </>
                    )}
                </div>
            </Modal.Body>
        </Modal>
    );
}
