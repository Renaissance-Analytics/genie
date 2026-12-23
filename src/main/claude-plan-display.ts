/** Stub (Tynn #1236): what the tests ask for, not built yet. */
export interface PlanDisplayPorts { readonly home: string; readonly read?: (file: string) => Promise<string> }
export async function claudePlanDisplay(_configDir: string | null, _email: string | null | undefined, _ports: PlanDisplayPorts): Promise<string | null> { return null; }
export async function withPlanDisplay<T extends { readonly email?: string | null }>(status: T, _configDir: string | null, _ports: PlanDisplayPorts): Promise<T & { planDisplayName?: string }> { return status; }
