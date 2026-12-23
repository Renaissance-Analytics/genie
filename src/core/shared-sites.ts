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

/**
 * CONTROL OF THE WHOLE WORKSTATION IS FULL CONTROL OF IT (the owner, 2026-12-23): its sites as the owner's own link has them,
 * every name the front door answers. Whether the person here set them to view only, or locked
 * the machine, is asked before this.
 */
export function controlsWhole(who: { readonly isOwner: boolean; readonly workspaceId: string | null; readonly readonly?: boolean | undefined }): boolean {
    return who.isOwner || (who.workspaceId === null && who.readonly !== true);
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
export function guestSiteRefusal({ host, workspaceId, hostName, sites, routes }: { host: string; workspaceId: string | null; hostName: string; sites: readonly SiteFact[]; routes: readonly RouteFact[] }): string | null {
    const name = host.toLowerCase();
    // One answer for another workspace's site, a name of Genie's own and a name nobody has: a guest learns nothing by asking.
    const notShared = workspaceId === null ? `${name} is not a site of a workspace on ${hostName}` : `${name} is not a site of the workspace this link shares`;
    const mine = sites.filter((s) => s.host.toLowerCase() === name && (workspaceId === null || s.workspaceId === workspaceId));
    if (mine.length === 0) return notShared;
    const answering = routes.filter((r) => r.host.toLowerCase() === name);
    if (answering.length === 0) return `${name} is not running on ${hostName}; its owner can start it there`;
    // The front door must answer the name with that very site, and with nothing else.
    const targets = new Set(mine.filter((s) => s.port !== null).map((s) => `127.0.0.1:${s.port}`));
    return answering.every((r) => targets.has(r.target)) ? null : notShared;
}

/** The sites a guest is shown: those of the workspace its link shares, or of every workspace. */
export function sharedSites({ workspaceId, sites, routes, refusal }: { workspaceId: string | null; sites: readonly SiteFact[]; routes: readonly RouteFact[]; refusal: string | null }): SharedSite[] {
    return sites
        .filter((s) => workspaceId === null || s.workspaceId === workspaceId)
        .map((s) => ({
            id: s.id, name: s.name, host: s.host, workspaceId: s.workspaceId, state: s.state,
            open: refusal === null && guestSiteRefusal({ host: s.host, workspaceId, hostName: '', sites, routes }) === null,
        }));
}

const REASON_MAX = 300;

/** What the browser shows when the other machine did not open `host`, in that machine's own words. */
export function siteRefusalWords({ host, machine, reason }: { host: string; machine: string; reason: string }): string {
    // Another machine's text: one line, no control characters, a length a person reads.
    const line = reason.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    const said = line === '' ? `${machine} gave no reason` : line.length > REASON_MAX ? `${line.slice(0, REASON_MAX)}…` : line;
    return `${host} did not open: ${said}.${line === OLD_HOST_REFUSAL ? ` The Genie on ${machine} needs the update.` : ''}`;
}
