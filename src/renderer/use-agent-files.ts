import type { Dispatch, SetStateAction } from 'react';
import type { WorkspaceOpsProps } from './components/Workspace.js';
import type { FeatureAction, FeatureData } from './features.js';

export function useAgentFiles(_host: { act(action: FeatureAction): Promise<FeatureData> } | undefined, _features: FeatureData, _setFeatures: Dispatch<SetStateAction<FeatureData>>,
    _workspace: { readonly id: string; readonly path: string } | null): WorkspaceOpsProps['agentFiles'] {
    return undefined;
}
