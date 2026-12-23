import type { CallContext, RemoteMethod } from '../core/remote-protocol.js';
import type { ComplianceHost } from './compliance-host.js';

export function complianceOwnAnswers(port: Pick<ComplianceHost, 'scope' | 'record' | 'answer'>): Partial<Record<RemoteMethod | string, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    void port;
    return {};
}
