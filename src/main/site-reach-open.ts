import { genSiteName, siteReach, type ReachDoor } from '../core/site-reach.js';
import type { HostsSyncResult } from './hosts-file.js';

/**
 * OPEN A SITE IN THE PERSON'S NORMAL BROWSER — the one path (Tynn #743, #1103). The Deck's "Open <name> in your browser"
 * row, a site row's "Open in your browser" and the Genie browser bar's all end here, so there is one setup and one prompt.
 */
export interface ReachSetupPorts {
    readonly trustCertificate: () => Promise<{ ok: true } | { ok: false; reason: string }>;
    readonly syncHosts: () => Promise<HostsSyncResult>;
}

/**
 * The setup, as the Deck has run it since #743. The Trust first: when the certificate is untrusted it is the ONE prompt, and
 * a due hosts write rides in it (HostsSync.joinElevation); when trusted it answers at once with no prompt. Then the hosts
 * sync: a write the Trust carried has landed and asks nothing; otherwise it is the one prompt. It never reads a Not now:
 * the person asking is the yes. A decline throws its reason.
 */
export async function runReachSetup(ports: ReachSetupPorts): Promise<void> {
    const trusted = await ports.trustCertificate();
    if (!trusted.ok) throw new Error(trusted.reason);
    const hosts = await ports.syncHosts();
    if ('error' in hosts) throw new Error(hosts.error);
}

export interface SiteReadyPorts extends ReachSetupPorts {
    /** The `.gen` names this host serves: a name outside them is refused, never set up. */
    readonly hosts: () => readonly string[];
    /** The front door as it is now (HostingApi.externalFrontDoor). */
    readonly frontDoor: () => ReachDoor;
}

/**
 * Make `host` reachable from the normal browser and answer the URL to open there. Nothing is asked when nothing is due (the
 * trust store and the hosts file already say so); a due setup is the #743 one. Refused, with why, for a name that is not one
 * of this host's sites and when the front door is off.
 */
export async function readySiteForYourBrowser(ports: SiteReadyPorts, host: string): Promise<string> {
    const name = genSiteName(host);
    if (name === null || !ports.hosts().some((h) => h.toLowerCase() === name)) throw new Error(`${String(host)} is not a site this Genie serves`);
    const reach = siteReach(ports.frontDoor(), name);
    if (reach.kind === 'off') throw new Error(reach.why);
    if (reach.kind === 'setup') await runReachSetup(ports);
    return `https://${name}`;
}
