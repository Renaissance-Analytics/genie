/** Which Codex is chosen for a Genie of a pair; `null` for none, whatever the caller itself was started with. The rest of the script is used by scripts alone. */
export function withCodex(env: Readonly<Record<string, string | undefined>>, codex: string | null | undefined, stub: string): Record<string, string | undefined>;
