/**
 * ANOTHER MACHINE'S SITES, FOR SOMEBODY CONNECTED BY A SHARE LINK (Tynn #1261). Pure: which name a guest may open, which
 * sites it is shown, and the words a refusal is shown in.
 */

/** A site as the host's own registry holds it (site-manager.ts SiteInfo). */
export interface SiteFact {
    readonly id: string;
    readonly name: string;
    readonly host: string;
    readonly workspaceId: string;
    readonly port: number | null;
    readonly state: string;
}

/** A name the host's front door answers now, and where it goes. */
export interface RouteFact {
    readonly host: string;
    readonly target: string;
}

/** A site a guest is told of. `open`: this link opens it now. */
export interface SharedSite {
    readonly id: string;
    readonly name: string;
    readonly host: string;
    readonly workspaceId: string;
    readonly state: string;
    readonly open: boolean;
}

/** The answer to `sites.shared`: the sites of what the link shares, and why none may be opened (null: they may). */
export interface SharedSitesAnswer {
    readonly sites: readonly SharedSite[];
    readonly refusal: string | null;
}

/** That a shared site came, went or changed: a signal with no rows, to a guest's window, which reads them again. */
export const SHARED_SITES_EVENT = 'shared-sites';

/** What a host up to 2.0.0-beta.69 answers every guest, whatever its link allows. */
export const OLD_HOST_REFUSAL = "only the owner's own control link may browse this workstation's sites";

/** Why a guest may not open `host`, or null. `workspaceId`: the one workspace its link shares; null = the whole machine. */
export function guestSiteRefusal(_input: { host: string; workspaceId: string | null; hostName: string; sites: readonly SiteFact[]; routes: readonly RouteFact[] }): string | null {
    return OLD_HOST_REFUSAL;
}

/** The sites a guest is shown: those of the workspace its link shares, or of every workspace. */
export function sharedSites(_input: { workspaceId: string | null; sites: readonly SiteFact[]; routes: readonly RouteFact[]; refusal: string | null }): SharedSite[] {
    return [];
}

/** What the browser shows when the other machine did not open `host`, in that machine's own words. */
export function siteRefusalWords(input: { host: string; machine: string; reason: string }): string {
    return input.reason;
}
