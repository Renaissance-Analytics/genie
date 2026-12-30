/** Tynn #1610: not built yet. Everything goes through as it came. */
export type ServerKind = 'ollama' | 'lmstudio';
export interface ToolGroup { readonly namespace: string; readonly name: string }
export type Carried = { readonly ok: true; readonly body: string; readonly groups: ReadonlyMap<string, ToolGroup> } | { readonly ok: false; readonly reason: string };
export const carryRequest = (body: string, _server: ServerKind): Carried => ({ ok: true, body, groups: new Map() });
export const giveBack = (line: string, _groups: ReadonlyMap<string, ToolGroup>): string => line;
