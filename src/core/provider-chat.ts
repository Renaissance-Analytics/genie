import type { StreamEvent } from './stream-event.js';

/** Stubs (Tynn #1251, part 2): the provider's own file is not read. */
export type ProviderWithChats = 'claude' | 'codex';
export interface Said { readonly at: number; readonly prompt: boolean; readonly event: Extract<StreamEvent, { kind: 'message' | 'divider' }> }
export const SAID_ROWS = 20_000;
export function saidIn(_provider: ProviderWithChats, _line: Buffer): Said | null { return null; }
export async function readSaid(_provider: ProviderWithChats, _path: string, _since: number | null): Promise<{ readonly said: readonly Said[]; readonly cut: boolean }> { return { said: [], cut: false }; }
