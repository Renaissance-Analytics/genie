import type { Headroom } from '../core/headroom.js';
/** Stubs (red): no Codex account is asked in a folder of its own yet. */
interface Cli { readonly binary?: string; readonly binaryArgs?: readonly string[]; readonly parentEnv?: Readonly<Record<string, string | undefined>>; readonly allowEnv?: readonly string[] }
interface Status { readonly signedIn: boolean; readonly email?: string; readonly subscriptionType?: string }
export function codexAccountEnv(_configDir: string, cli: Cli): Record<string, string | undefined> { return { ...(cli.parentEnv ?? process.env) }; }
export async function describeCodexAccount(_configDir: string, _cli: Cli = {}): Promise<Status> { return { signedIn: true }; }
export async function readCodexUsage(_configDir: string, _cli: Cli = {}): Promise<Headroom> { throw new Error('skipped'); }
export async function signInCodexAccount(_configDir: string, _options: { readonly onUrl: (url: string) => void; readonly signal?: AbortSignal; readonly timeoutMs?: number }, _cli: Cli = {}): Promise<Status> { return { signedIn: false }; }
export async function signOutCodexAccount(_configDir: string, _cli: Cli = {}): Promise<void> {}
