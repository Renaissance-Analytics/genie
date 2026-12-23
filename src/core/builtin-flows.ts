/** THE FLOWS GENIE BRINGS ITSELF (Tynn #513): the shape only. */
export interface BuiltinFlow {
    readonly id: `builtin:${string}`;
    readonly title: string;
    readonly says: string;
    readonly document: unknown;
    readonly report: (outputs: Readonly<Record<string, unknown>>) => unknown;
}
export const BUILTIN_FLOWS: readonly BuiltinFlow[] = [];
export const RUN_AGENT = 'the-agent-that-runs-it';
