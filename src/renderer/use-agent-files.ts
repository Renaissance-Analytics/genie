import { useEffect } from 'react';
import type { WorkspaceOpsProps } from './components/Workspace.js';
import type { FeatureAction, FeatureData } from './features.js';
import { useAtComputer } from './shown-computer.js';
import { useWorking } from './working.js';

/**
 * WHAT A WORKSPACE'S AGENT FILES CARD IS GIVEN (Tynn #1233): the host's record of the workspace on the page, and its Sync now.
 * Held by the window, not the card, so a sync goes on being shown when the page is left and opened again. The host answers a
 * sync's file-by-file result to the window that asked and to no other, and its next push carries none, so it is kept here:
 * until Genie's own later run makes the record its own. A sync is the computer's it was asked of (`at`, shown-computer.ts). A host that says nothing of agent files (an older one) has no card.
 */
export function useAgentFiles(host: { act(action: FeatureAction): Promise<FeatureData> } | undefined, features: FeatureData, keep: (answer: FeatureData) => void,
    workspace: { readonly id: string; readonly path: string } | null, at = ''): WorkspaceOpsProps['agentFiles'] {
    const working = useWorking(at);
    const [last, setLast] = useAtComputer<NonNullable<FeatureData['integrations']>['lastSync']>(at, null);
    // Another host's workspaces are others, whatever their ids.
    useEffect(() => { setLast(null); }, [host]);
    const reports = features.integrations?.agentFiles;
    if (!host || !workspace || !reports) return undefined;
    const { id, path } = workspace;
    const report = reports.find((r) => r.workspacePath === path) ?? null;
    return {
        report,
        results: last?.workspaceId === id && report?.source === 'you' ? last.results : null,
        syncing: working.on(id),
        problem: working.failed(id),
        onSync: () => {
            working.start(id, async () => {
                const answer = await host.act({ kind: 'workspace.syncAgentFiles', workspaceId: id, workspacePath: path });
                setLast(answer.integrations?.lastSync ?? null);
                keep(answer);
            });
        },
    };
}
