import type { ApplyPorts, ProviderAdapter, ProviderSession, ProviderStep } from '../../src/main/deploy-provider.js';

/**
 * WHAT A STEP REALLY ASKS FOR (Tynn #874): the names it fetches with `secret` while it is done. The host lets it have those alone that the
 * step lists in `asks`, and looks before the first step whether they are all there. How the change itself ends does not matter here.
 */
export async function reallyAsked(adapter: ProviderAdapter, s: ProviderSession, step: ProviderStep, ports: ApplyPorts, value: string): Promise<string[]> {
    const names = new Set<string>();
    await adapter.apply(s, step, { ...ports, secret: async (name) => { names.add(name); return value; } }).catch(() => undefined);
    return [...names].sort();
}
