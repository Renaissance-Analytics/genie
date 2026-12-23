/** Stubs (red): Genie does not touch Codex's config.toml yet. */
export function tomlStatements(_text: string): Array<{ readonly path: readonly string[]; readonly kind: 'table' | 'array' | 'key' }> | null { return null; }
export function withOwnStores(text: string): string | null { return text; }
export function withTrustedFolder(_text: string, _folder: string, _windows: boolean): { readonly text: string } | 'there' | 'unsure' { return 'unsure'; }
