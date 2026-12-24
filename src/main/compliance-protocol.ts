import { COMPLIANCE_METHODS, RESTRICTED_CALL_CONTEXT, type CallContext, type ComplianceMethod, type RemoteMethod } from '../core/remote-protocol.js';
import type { ComplianceHost } from './compliance-host.js';

/**
 * COMPLIANCE ON THE ONE PROTOCOL (Tynn #510), for every client. All of it is workspace-scoped, so a share-link guest
 * reaches the workspace it was given and no other. Reading is a `read`: that guest can read the same files anyway.
 * Answering, and starting or stopping a review (Tynn #520), is a `write`, as the workspace's Settings are: a read-only or
 * view-only person does not, and from another machine it takes the baton.
 */
export type CompliancePort = Pick<ComplianceHost, 'scope' | 'record' | 'answer' | 'reviews' | 'report' | 'guides' | 'runAsPerson' | 'stop'>;

const ONLY_READS = { ok: false, reason: 'This link only reads.' } as const;
const NOT_READY = { ok: false, reason: 'Compliance is not ready on this host yet.' } as const;

export function isComplianceMethod(method: string): method is ComplianceMethod {
    return (COMPLIANCE_METHODS as readonly string[]).includes(method);
}

/** One call, checked. Remote-host holds a guest to its workspace first; the same check is here for any other way in. */
export async function answerCompliance(port: CompliancePort | undefined, method: ComplianceMethod, args: readonly unknown[], context: CallContext = RESTRICTED_CALL_CONTEXT): Promise<unknown> {
    if (!port) return NOT_READY;
    const [workspaceId, what, given] = args;
    if (typeof workspaceId !== 'string' || workspaceId === '') return { ok: false, reason: 'Name a workspace.' };
    if (context.workspaceId !== null && context.workspaceId !== workspaceId) return { ok: false, reason: 'That is not the workspace this link shares.' };
    const id = typeof what === 'string' ? what : '';
    // Whoever is at a client is a person, and one the owner let in is a guest: the host's word (CallContext), never the client's.
    // An agent comes through its tool.
    const you = context.isOwner ? 'person' : 'guest';
    switch (method) {
        case 'compliance.scope': {
            const found = await port.scope(workspaceId);
            return found.ok ? { ...found, you } : found;
        }
        case 'compliance.record':
            return port.record(workspaceId, id);
        case 'compliance.reviews':
            return port.reviews(workspaceId);
        case 'compliance.report':
            return port.report(workspaceId, id);
        case 'compliance.guides':
            return port.guides(workspaceId);
        case 'compliance.run':
            return context.readonly ? ONLY_READS : port.runAsPerson(workspaceId, id, you, given);
        case 'compliance.stop':
            // `id`: a run's, not a review's.
            return context.readonly ? ONLY_READS : port.stop(workspaceId, id);
        case 'compliance.answer':
            return context.readonly ? ONLY_READS : port.answer(workspaceId, what, you);
    }
}

/** genie-host's own answers for the family, whether or not a window is connected. */
export function complianceOwnAnswers(port: CompliancePort): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return Object.fromEntries(COMPLIANCE_METHODS.map((method) => [method, (args: unknown[], context?: CallContext) => answerCompliance(port, method, args, context)]));
}
