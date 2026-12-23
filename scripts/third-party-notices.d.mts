/** The third-party notices of what is really in a package (scripts/third-party-notices.mjs, Tynn #1202). */
import type { Plugin } from 'vite';
export interface ThirdParty {
    from: 'npm' | 'crate';
    name: string;
    version: string;
    /** The SPDX expression it names, or null when it names none. */
    licence: string | null;
    texts: Array<{ file: string; text: string }>;
    /** A package for one system: the package whose licence it is under. */
    of?: string;
}
export interface LicenceRules { allowed: string[]; accepted: Record<string, string> }
export interface Bundle { packages: string[]; helpers: string[]; unknown: string[] }
export const THIRD_PARTY_FILE: string;
export const APP_NOTICES: string;
export const LAUNCHER_NOTICES: string;
export const BROWSER_NOTICES: string;
export function packageOf(id: string): { dir: string; helper?: boolean } | { unknown: string } | null;
export function bundled(bundle: Record<string, unknown>, moduleIds?: Iterable<string>): Bundle;
export function recordBundle(name: string, out?: string): Plugin;
export function satisfied(expression: string, kinds: Iterable<string>): boolean;
export function kindsIn(text: string): string[];
export function npmParts(options: { root: string; bundles: Bundle[] }): ThirdParty[];
export function crateParts(metadatas: unknown[]): ThirdParty[];
export function problemsOf(parts: readonly ThirdParty[], rules: LicenceRules): string[];
export function noticesText(options: { parts: readonly ThirdParty[]; rules: LicenceRules; whose: string; source: string }): string;
export function unlisted(root: string, notices: string): string[];
export function refuse(problems: readonly string[]): void;
export function writeAppNotices(root: string): string[];
export function writeLauncherNotices(root: string, out?: string): string[];
