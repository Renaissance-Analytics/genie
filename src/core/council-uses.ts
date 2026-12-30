/**
 * WHO USES A PACKAGE (Tynn #1442). Pure: what manifests and lockfiles say, and which members a proposal about packages asks.
 * The files are read by main/council-uses-host.ts.
 */
export type Ecosystem = 'npm' | 'composer' | 'pypi';
export interface PackageId { readonly ecosystem: Ecosystem; readonly name: string }
/** A package a repository makes, and what its manifest says it needs. */
export interface Made extends PackageId { readonly file: string; readonly needs: readonly PackageId[] }
/** `through`: the direct dependency it came with; null when it is one itself. */
export interface Used extends PackageId { readonly file: string; readonly through: string | null }
/** One workspace, read. `unread`: what may hold a use Genie cannot see. */
export interface Reading { readonly makes: readonly Made[]; readonly uses: readonly Used[]; readonly unread: readonly { readonly file: string; readonly why: string }[] }

/** Why a member is asked. */
export type Because =
    | { readonly kind: 'makes'; readonly package: string; readonly file: string }
    | { readonly kind: 'uses'; readonly package: string; readonly file: string; readonly through: string | null }
    | { readonly kind: 'unread'; readonly file: string; readonly why: string };

/** One folder's manifests and lockfiles, by name, taken apart. `at`: the folder, as the workspace names it. */
export function readFolder(_at: string, _files: ReadonlyMap<string, string>): Reading {
    return { makes: [], uses: [], unread: [] };
}
export const isManifest = (_name: string): boolean => false;

/** For each member: why these packages concern it, or nothing. `strange`: names no reading knows. */
export function whoUses(readings: ReadonlyMap<string, Reading>, _packages: readonly string[]): { readonly because: ReadonlyMap<string, readonly Because[]>; readonly strange: readonly string[] } {
    return { because: new Map([...readings.keys()].map((member) => [member, []])), strange: [] };
}
