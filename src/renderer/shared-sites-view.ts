import { useEffect, useState } from 'react';
import { hasFullControl } from '../core/full-control.js';
import { onlyLook } from '../core/only-look.js';
import type { SharedSite, SharedSitesAnswer } from '../core/shared-sites.js';
import type { SiteGuest } from './components/hosting-rows.js';
import type { ActOutcome, FeatureAction, HostedSite } from './features.js';

/**
 * ANOTHER MACHINE'S SITES IN THIS WINDOW (Tynn #1261): what a share link's guest may do with them, and Open, which opens
 * the site in THIS machine's Genie browser, through the connection.
 */

/** What this window's person may do with the sites it shows; undefined = everything: this machine's own window, or full control of the other (core/full-control.ts). */
export function siteGuestOf(state: { connected: boolean; isOwner: boolean; workspaceId: string | null; readonly?: boolean; viewOnly?: boolean; locked?: boolean } | null | undefined): SiteGuest | undefined {
    if (!state || !state.connected) return undefined;
    const look = onlyLook(state);
    // Blocked changes still let the owner's own devices open its sites, as the machine does (remote-host.ts).
    if (look === 'locked' && state.isOwner) return 'open';
    return look !== null ? 'look' : hasFullControl(state) ? undefined : 'open';
}

/** A shared site as the Sites window draws one. */
export function sharedSiteRow(s: SharedSite): HostedSite {
    return { id: s.id, name: s.name, host: s.host, workspaceId: s.workspaceId, repoPath: '', serve: null, port: null, state: s.state as HostedSite['state'], processIds: [], problem: null };
}

/** Open, in a window onto another machine: null when `action` is not one, or this window has no browser to open it in. */
export function openSiteHere(action: FeatureAction, sites: readonly { readonly id: string; readonly host: string }[], browser: { open(address?: string): Promise<{ ok: true } | { ok: false; error: string }> } | undefined): Promise<ActOutcome> | null {
    if (action.kind !== 'hosting.openSite' || !browser) return null;
    const site = sites.find((s) => s.id === action.siteId);
    if (!site) return Promise.resolve({ ok: false, reason: 'That site is not there any more.' });
    return browser.open(`https://${site.host}/`).then((r) => (r.ok ? { ok: true } : { ok: false, reason: r.error }));
}

/** The bridge's reads of a guest's sites (`sites.shared`). `tooOld`: that machine's Genie does not know the question. */
export interface SharedSitesBridge {
    read(): Promise<SharedSitesAnswer & { readonly tooOld?: true }>;
    onChange(listener: () => void): () => void;
}

/** What the Sites window of a one-workspace guest draws; undefined until the first answer. */
export interface SharedSitesView {
    readonly sites: readonly HostedSite[];
    readonly refusal: string | null;
}

/** The sites a link shares, read at once and again when that machine says they changed. `key`: what else moves the answer. */
export function useSharedSites(bridge: SharedSitesBridge | undefined, wanted: boolean, key: string): SharedSitesView | undefined {
    const [view, setView] = useState<SharedSitesView | undefined>(undefined);
    useEffect(() => {
        if (!bridge || !wanted) { setView(undefined); return; }
        let live = true;
        const read = (): void => {
            void bridge.read().then(
                (a) => { if (live) setView({ sites: a.sites.map(sharedSiteRow), refusal: a.refusal }); },
                (error: unknown) => { if (live) setView({ sites: [], refusal: error instanceof Error ? error.message : String(error) }); },
            );
        };
        read();
        const off = bridge.onChange(read);
        return () => { live = false; off(); };
    }, [bridge, wanted, key]);
    return view;
}
