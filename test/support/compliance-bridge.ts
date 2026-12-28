import type { ComplianceBridge } from '../../src/core/compliance-view.js';
import { REMOTE_METHODS, type CallContext, type ComplianceMethod } from '../../src/core/remote-protocol.js';
import type { ComplianceHost } from '../../src/main/compliance-host.js';
import { answerCompliance } from '../../src/main/compliance-protocol.js';
import type { ComplianceRuns } from '../../src/main/compliance-runs.js';

/** The page's bridge straight onto a host, through the protocol's own answers: what a window has, less the wire. */
export function complianceBridge(host: ComplianceHost, runs?: Pick<ComplianceRuns, 'onChange'>, context: Partial<CallContext> = {}): ComplianceBridge {
    const ask = (name: string) => async (...args: unknown[]): Promise<never> => {
        const method = `compliance.${name}` as ComplianceMethod;
        if (!REMOTE_METHODS.includes(method)) throw new Error(`${method} is not a bridge method`);
        return (await answerCompliance(host, method, args, { workspaceId: null, readonly: false, isOwner: true, ...context } as CallContext)) as never;
    };
    return {
        scope: ask('scope'), record: ask('record'), answer: ask('answer'), reviews: ask('reviews'), report: ask('report'), guides: ask('guides'), run: ask('run'), stop: ask('stop'),
        onRuns: (listener) => runs?.onChange(listener) ?? (() => {}),
    };
}
