export const SCENARIOS: Readonly<Record<string, Readonly<Record<string, string>>>>;
export function whatRan(row: string, marks: ReadonlySet<string>, names: { readonly old: string; readonly next: string; readonly agents: number }): { said: string; missing: string[] };
