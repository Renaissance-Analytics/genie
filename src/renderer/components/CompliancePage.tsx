import type { ComplianceBridge } from '../../core/compliance-view.js';

/** THE COMPLIANCE PAGE (Tynn #518). */
export interface ComplianceBodyProps {
    readonly bridge: ComplianceBridge | undefined;
    readonly workspaceId: string;
    /** Why this window only reads; `null` = its person can answer. */
    readonly readOnly?: string | null | undefined;
    /** The phone: targets a thumb can hit. */
    readonly touch?: boolean | undefined;
}

export interface ComplianceSurfaceProps extends Omit<ComplianceBodyProps, 'workspaceId'> {
    readonly workspaceId: string | null;
    readonly workspaces: readonly { readonly id: string; readonly path: string; readonly name?: string | undefined }[];
    readonly onPickWorkspace?: ((workspaceId: string) => void) | undefined;
}

export function ComplianceBody(_props: ComplianceBodyProps) {
    return null;
}

export function ComplianceSurface(_props: ComplianceSurfaceProps) {
    return null;
}
