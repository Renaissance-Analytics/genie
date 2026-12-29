/** The third-party notices of what is really in a package (scripts/third-party-notices.mjs, Tynn #1202). */
import type { Plugin } from 'vite';
export interface ThirdParty {
    /** `rust`: a part of the Rust standard library, as Rust itself lists it. */
    from: 'npm' | 'crate' | 'go' | 'rust';
    name: string;
    version: string;
    /** The SPDX expression it names, or null when it names none. */
    licence: string | null;
    texts: Array<{ file: string; text: string }>;
    /** A package for one system: the package whose licence it is under. */
    of?: string;
    /** The program of somebody else's that it is in, as the file says it. */
    within?: string;
    /** Of an npm package's own package.json: its hash, and who it says made it and where, as they stand there. */
    manifest?: { sha256: string; author?: unknown; repository?: unknown } | undefined;
}
/** A person's decision on one part, by its exact version. */
export interface Accepted {
    /** The licence it is taken under, for this part alone. */
    licence: string;
    /** Why, as the file says it. Only `declared` below has none: the file then says what is so, in fixed words. */
    reason?: string;
    /** Its licence file from its own repository at that version's commit, kept in scripts/third-party-licences, when the package brings none or not all of it. */
    upstream?: { file: string; from: string; sha256: string; text?: string };
    /**
     * The second kind: its publisher declares a licence of the general list and publishes no licence text anywhere. It is held to
     * the package.json the licence was read from, by hash, and shown with the standard text of that licence, marked as such.
     */
    declared?: { packageJson: string; standard: { file: string; from: string; sha256: string; text?: string } };
}
export interface LicenceRules { allowed: string[]; accepted: Record<string, Accepted> }
export interface Bundle { packages: string[]; helpers: string[]; unknown: string[] }
export const THIRD_PARTY_FILE: string;
export const APP_NOTICES: string;
export const LAUNCHER_NOTICES: string;
export const BIN_NOTICES: string;
export const BROWSER_NOTICES: string;
export const APP_ALSO: string;
export const LAUNCHER_ALSO: string;
export function packageOf(id: string): { dir: string; helper?: boolean } | { unknown: string } | null;
export function bundled(bundle: Record<string, unknown>, moduleIds?: Iterable<string>): Bundle;
export function recordBundle(name: string, out?: string): Plugin;
export function satisfied(expression: string, kinds: Iterable<string>): boolean;
export function kindsIn(text: string): string[];
/** The committed decisions, with the upstream texts read and held to their hashes: `problems` names each that is not the file it was. */
export function readRules(root: string): { rules: LicenceRules; problems: string[] };
export function npmParts(options: { root: string; bundles: Bundle[] }): ThirdParty[];
export function crateParts(metadatas: unknown[]): ThirdParty[];
export function problemsOf(parts: readonly ThirdParty[], rules: LicenceRules): string[];
export function noticesText(options: { parts: readonly ThirdParty[]; rules: LicenceRules; whose: string; source: string; also?: string }): string;
export function unlisted(root: string, notices: string): string[];
export function refuse(problems: readonly string[]): void;
export function writeAppNotices(root: string): string[];
export function writeLauncherNotices(root: string, out?: string): string[];
