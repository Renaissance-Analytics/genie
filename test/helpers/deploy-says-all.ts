import type { PlanReading, ProviderAdapter, ProviderSession, TargetSpec } from '../../src/main/deploy-provider.js';
import { notGiven, unsaid } from '../../src/main/deploy-shown.js';

/**
 * THE SHARED TEST OF EVERY PROVIDER'S PART (Tynn #875): a service is made for the first time, so all that was asked for is sent, and each
 * command and each field of it must be named by a step. What is named the host shows; what is not the person would never see.
 * `spec` has a command, a start, and every field that this provider asks for, each with a value it takes. The answer names what is not said.
 */
export async function notSaid(adapter: Pick<ProviderAdapter, 'plan'>, session: ProviderSession, spec: TargetSpec): Promise<readonly string[]> {
    const want = { kind: 'be', spec } as const, read = await adapter.plan(session, want, { service: null, state: null });
    if (!read.ok) throw new Error(read.reason);
    const { steps } = (read as { plan: PlanReading }).plan;
    return [...new Set([...notGiven(want, steps), ...unsaid(want, steps)])];
}
