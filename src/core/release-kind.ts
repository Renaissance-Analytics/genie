/**
 * A RELEASE'S KIND AND COLOUR (workspace-ux 0.15.0, PM cutover; first in Tynn #933, PM G-0).
 *
 * Every release a card or a page names carries `release_kind` (a roadmap release, or a hotfix) and `colour`, Tynn's
 * effective colour TOKEN for it (Release::DEFAULT_COLOURS: slate for roadmap, red for a hotfix). Both lists are the contract's
 * (test/workspace-ux-contract.test.ts holds them to it). A value outside them is not a kind or a token: it is dropped
 * here, so nothing Tynn sends reaches a class name as free text.
 */
export const RELEASE_KINDS = ['roadmap', 'hotfix'] as const;
export type ReleaseKind = (typeof RELEASE_KINDS)[number];
export const RELEASE_COLOURS = ['slate', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet'] as const;
export type ReleaseColour = (typeof RELEASE_COLOURS)[number];

/** What Tynn said of a release: its kind, and its colour token when it sent one of the nine. */
export interface ReleaseLook { readonly kind: ReleaseKind; readonly colour: ReleaseColour | null }

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The release's kind and colour; null when the row names no kind Genie knows (never guessed). */
export function releaseLookOf(row: unknown): ReleaseLook | null {
    if (!isRow(row)) return null;
    const kind = RELEASE_KINDS.find((k) => k === row.release_kind);
    if (kind === undefined) return null;
    return { kind, colour: RELEASE_COLOURS.find((c) => c === row.colour) ?? null };
}

/** How the kind is drawn, as tynn.ai's own kind badge is (Releases.jsx KindBadge): a hotfix solid, red without a token of its own. */
export interface ReleaseMark { readonly kind: ReleaseKind; readonly colour: ReleaseColour; readonly label: string; readonly icon: string; readonly solid: boolean }
export function releaseMarkOf(look: ReleaseLook): ReleaseMark {
    const hotfix = look.kind === 'hotfix';
    return { kind: look.kind, colour: look.colour ?? (hotfix ? 'red' : 'slate'), label: hotfix ? 'Hotfix' : 'Release', icon: hotfix ? 'flame' : 'rocket', solid: hotfix };
}
