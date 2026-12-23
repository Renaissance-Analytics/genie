import type { PasswordAnswer, PasswordQuestion } from './linux-elevation.js';
import type { AskedFrom, OwnerCheck } from './owner-proof.js';

/** Stubs (Tynn #1193): the tests come first. */
export const TRIES = 5;
export const WAIT_MS = 15 * 60_000;
export interface OwnerTry { right(): Promise<void>; void(): Promise<void>; readonly left: number }
export class OwnerTries {
    constructor(_file: string, _now: () => number = Date.now) {}
    async waits(): Promise<string | null> { return null; }
    async begin(): Promise<OwnerTry> { return { right: async () => {}, void: async () => {}, left: 0 }; }
}
export interface PasswordPorts {
    ask(by: AskedFrom, question: PasswordQuestion): Promise<PasswordAnswer>;
    helper(): string | null;
    run(helper: string, args: readonly string[], password: string): Promise<number | null>;
    user(): string;
    readonly tries: OwnerTries;
    log?(line: string): void;
}
export const passwordCheck = (_ports: PasswordPorts): OwnerCheck => ({ cannot: async () => null, ask: async () => null });
export function passwordHelper(_stat?: (path: string) => { uid: number; mode: number; isFile(): boolean } | null): string | null { return null; }
export const runHelper: PasswordPorts['run'] = async () => null;
export interface HelloPorts {
    run(script: string, message: string, timeoutMs: number): Promise<{ readonly code: number | null; readonly out: string }>;
    now(): number;
    changed(): void;
}
export const HELLO_AVAILABLE = '';
export const HELLO_VERIFY = '';
export const helloCheck = (_ports: HelloPorts): OwnerCheck => ({ cannot: async () => null, ask: async () => null });
export const runHello: HelloPorts['run'] = async () => ({ code: null, out: '' });
export interface OwnerCheckPorts { readonly home: string; ask: PasswordPorts['ask']; changed(): void; log?(line: string): void; readonly platform?: NodeJS.Platform }
export const ownerCheckHere = (_ports: OwnerCheckPorts): OwnerCheck => ({ cannot: async () => null, ask: async () => null });
