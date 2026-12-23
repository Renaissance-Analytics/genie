import type { SharedSite, SharedSitesAnswer } from '../core/shared-sites.js';
import type { SiteGuest } from './components/hosting-rows.js';
import type { ActOutcome, FeatureAction, HostedSite } from './features.js';

/**
 * ANOTHER MACHINE'S SITES IN THIS WINDOW (Tynn #1261): what a share link's guest may do with them, and Open, which opens
 * the site in THIS machine's Genie browser, through the connection.
 */

/** What this window's person may do with the sites it shows; undefined = it is no guest's window. */
export function siteGuestOf(_state: { connected: boolean; isOwner: boolean; readonly?: boolean; viewOnly?: boolean } | null | undefined): SiteGuest | undefined {
    return undefined;
}

/** A shared site as the Sites window draws one. */
export function sharedSiteRow(s: SharedSite): HostedSite {
    return { id: s.id, name: s.name, host: s.host, workspaceId: s.workspaceId, repoPath: '', serve: null, port: null, state: s.state as HostedSite['state'], processIds: [], problem: null };
}

/** Open, in a window onto another machine: null when `action` is not one, or this window has no browser to open it in. */
export function openSiteHere(_action: FeatureAction, _sites: readonly { readonly id: string; readonly host: string }[], _browser: { open(address?: string): Promise<{ ok: true } | { ok: false; error: string }> } | undefined): Promise<ActOutcome> | null {
    return null;
}

/** The bridge's reads of a guest's sites (`sites.shared`). `tooOld`: that machine's Genie does not know the question. */
export interface SharedSitesBridge {
    read(): Promise<SharedSitesAnswer & { readonly tooOld?: true }>;
    onChange(listener: () => void): () => void;
}
