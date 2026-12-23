import type { CouncilAnswer, CouncilsView, ProposalView } from '../core/council-page.js';
import { COUNCILS_METHODS, type CallContext, type CouncilsMethod, type RemoteMethod } from '../core/remote-protocol.js';
import type { CouncilDesk, DeskPorts } from './council-desk.js';
import type { CouncilOwner, CouncilStore } from './council-store.js';

/** THE COUNCILS PAGE'S HOST SIDE (Tynn #867): not written yet. Its tests are. */
interface PageAgent { readonly id: string; readonly name: string; readonly provider: string; readonly workspaceId: string }
export interface CouncilPagePorts {
    /** This host's councils; null while there are none. Throws when they cannot be opened. */
    store(): CouncilStore | null;
    /** The same, made when there is none: only a new council asks. */
    create(): CouncilStore;
    readonly desk: Pick<CouncilDesk, 'admit' | 'remove'>;
    owner(): CouncilOwner;
    /** Why they stand still, and to look again. */
    stopped(): string | null;
    check(): Promise<void>;
    /** An agent of this host, one in a hibernated workspace too; null when Genie has none by that id. */
    agent(id: string): PageAgent | null;
    /** The agents a person can choose from. */
    agents(): readonly PageAgent[];
    /** The workspaces that are awake, by the name in their address. */
    workspaces(): readonly { readonly id: string; readonly slug: string }[];
    env: DeskPorts['env'];
}

export class CouncilPage {
    constructor(ports: CouncilPagePorts) { void ports; }
    async overview(_context: CallContext): Promise<CouncilsView> { return { stopped: null, cannot: null, councils: [], agents: [], projects: [] }; }
    async proposal(_context: CallContext, _council: string, _ref: string): Promise<ProposalView | null> { return null; }
    async act(_context: CallContext, _asked: unknown): Promise<CouncilAnswer> { return { ok: true }; }
}


export const isCouncilsMethod = (method: string): method is CouncilsMethod => (COUNCILS_METHODS as readonly string[]).includes(method);

/** genie-host's own answers for the family. A host without councils (a test's) answers none. */
export function councilsOwnAnswers(page: () => CouncilPage | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return {
        'councils.overview': async (_args, context) => (context ? page()?.overview(context) ?? null : null),
        'councils.proposal': async ([council, ref], context) => (context && typeof council === 'string' && typeof ref === 'string' ? page()?.proposal(context, council, ref) ?? null : null),
        'councils.act': async ([action], context) => (context && page() ? page()!.act(context, action) : { ok: false, reason: 'Genie’s councils are still starting; try again in a moment.' }),
    };
}
