import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { whyNot } from './components/HostButton.js';
import type { WorkspaceOpsProps } from './components/Workspace.js';
import { newestSnapshot, type FeatureAction, type FeatureData } from './features.js';

/**
 * WHAT A WORKSPACE'S AGENT FILES CARD IS GIVEN (Tynn #1233): the host's record of the workspace on the page, and its Sync now.
 * Held by the window, not the card, so a sync goes on being shown when the page is left and opened again. The host answers a
 * sync's file-by-file result to the window that asked and to no other, and its next push carries none, so it is kept here:
 * until Genie's own later run makes the record its own. A host that says nothing of agent files (an older one) has no card.
 */
export function useAgentFiles(host: { act(action: FeatureAction): Promise<FeatureData> } | undefined, features: FeatureData, setFeatures: Dispatch<SetStateAction<FeatureData>>,
    workspace: { readonly id: string; readonly path: string } | null): WorkspaceOpsProps['agentFiles'] {
    const [problems, setProblems] = useState<Readonly<Record<string, string | null>>>({});
    const [last, setLast] = useState<NonNullable<FeatureData['integrations']>['lastSync']>(null);
    // Another host's workspaces are others, whatever their ids.
    useEffect(() => { setLast(null); setProblems({}); }, [host]);
    const reports = features.integrations?.agentFiles;
    if (!host || !workspace || !reports) return undefined;
    const { id, path } = workspace;
    const report = reports.find((r) => r.workspacePath === path) ?? null;
    return {
        report,
        results: last?.workspaceId === id && report?.source === 'you' ? last.results : null,
        problem: problems[id] ?? null,
        // Its button shows the work (Tynn #1285); why it did not run stays on the card, beside what each file says.
        onSync: async () => {
            setProblems((all) => ({ ...all, [id]: null }));
            try {
                const answer = await host.act({ kind: 'workspace.syncAgentFiles', workspaceId: id, workspacePath: path });
                setLast(answer.integrations?.lastSync ?? null);
                setFeatures((current) => newestSnapshot(current, answer));
            } catch (error) { setProblems((all) => ({ ...all, [id]: whyNot(error) })); }
        },
    };
}
