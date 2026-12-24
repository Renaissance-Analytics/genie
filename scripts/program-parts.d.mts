/** What is linked into Caddy and into the launcher, read from the programs themselves (scripts/program-parts.mjs, Tynn #1224). */
import type { ThirdParty } from './third-party-notices.mjs';
export interface GoModule { name: string; version: string; sum: string }
/** scripts/caddy-modules.json: each text once, by the start of its SHA-256. `sum` is Go's hash of the module, as the program names it. */
export interface CaddyModules {
    caddy: string;
    parts: Array<{ name: string; version: string; sum?: string; texts: Array<{ file: string; text: string }> }>;
    texts: Record<string, string>;
}
export const CADDY_MODULES: string;
export const IN_CADDY: string;
export const IN_RUST: string;
export function goModulesIn(program: Buffer): { go: string; modules: GoModule[] };
export function rustIn(program: Buffer): string[];
export function namedIn(notices: string): Set<string>;
export function leftOut(options: { notices: string; modules?: readonly string[]; caddy?: Buffer | undefined; launcher?: Buffer | undefined }): string[];
export function readCaddyModules(root: string): CaddyModules;
export function caddyParts(file: CaddyModules): ThirdParty[];
export function caddyProblems(program: Buffer, file: CaddyModules): string[];
export function rustParts(options: { html: string; release: string; commit: string; licence: (id: string) => string | null }): ThirdParty[];
export function rustPartsOf(sysroot: string, about: string): ThirdParty[];
