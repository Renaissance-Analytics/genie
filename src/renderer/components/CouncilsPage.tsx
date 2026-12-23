import type { CouncilsBridge } from '../bridge.js';

/** The Councils page (Tynn #867): not written yet. Its tests are. */
export interface CouncilsPageProps {
    readonly council: string | null;
    readonly proposal: string | null;
    readonly onNavigate: (route: string) => void;
    readonly onLeave?: (() => void) | undefined;
}
export function CouncilsSurface(_props: CouncilsPageProps & { readonly bridge: CouncilsBridge | undefined }) {
    return <div data-surface="councils" />;
}
