import type { SiteOpen } from './relay-site.js';

/**
 * ONE DOOR PER WORKSTATION (browser rebuild step 4). The Genie browser's session for another workstation is routed to a
 * loopback door (relay-site.ts `siteDoor`) that opens `site` streams on a relay connection of this machine's to it: the
 * one that browsed last, or another still open once that one is gone (Tynn #1261: two windows on one workstation share
 * its one browser window). The door closes with the last of them, and a reconnect gets a new one (a new port, which the
 * session is re-routed to). The host's CA arrives with the host's answer to an open, over the authenticated session;
 * it is what that connection's browser trusts, and nothing else is.
 */

/** What a door needs from a relay connection. */
export interface SiteTransport {
    openSite(host: string): Promise<SiteOpen>;
    onClose(listener: () => void): () => void;
}

export type MakeDoor = (input: { allowed(host: string): boolean; open(host: string): Promise<SiteOpen> }) => Promise<{ port: number; close(): void }>;

/** A workstation's browsing: the door's port now, and the host's CA as last answered (`null` before any open). */
export interface RemoteVia {
    port(): number;
    ca(): string | null;
}

interface Entry {
    /** The connections that browsed and are still open, the last to browse at the end: that one opens the streams. */
    readonly transports: Set<SiteTransport>;
    readonly door: Promise<{ port: number; close(): void }>;
    /** The door once made; closed at once on a drop, or as soon as it is made. */
    made: { port: number; close(): void } | null;
    port: number;
    ca: string | null;
}

export class RemoteBrowsers {
    readonly #makeDoor: MakeDoor;
    readonly #by = new Map<string, Entry>();
    readonly #changed = new Set<(workstationId: string) => void>();
    readonly #refused = new Set<(workstationId: string, host: string, reason: string) => void>();

    /** A door learned its host's CA (Tynn #552): genie-host tells the window browsing through it. */
    onChange(listener: (workstationId: string) => void): () => void {
        this.#changed.add(listener);
        return () => { this.#changed.delete(listener); };
    }

    /** The other machine did not open a site, and why (Tynn #1261): the browser drops what a refused CONNECT says. */
    onRefused(listener: (workstationId: string, host: string, reason: string) => void): () => void {
        this.#refused.add(listener);
        return () => { this.#refused.delete(listener); };
    }

    constructor(makeDoor: MakeDoor) {
        this.#makeDoor = makeDoor;
    }

    async connect(workstationId: string, transport: SiteTransport): Promise<RemoteVia> {
        let entry = this.#by.get(workstationId);
        if (!entry) {
            const fresh: Entry = {
                transports: new Set(),
                made: null,
                port: 0,
                ca: null,
                // Any `.gen` name may be asked for: the HOST decides what it serves, and says so when it does not.
                door: this.#makeDoor({
                    allowed: () => true,
                    open: async (host) => {
                        const last = [...fresh.transports].at(-1);
                        if (!last) return { ok: false, reason: 'the connection to that machine is closed' };
                        const opened = await last.openSite(host);
                        if (opened.ok && opened.ca !== undefined && this.#by.get(workstationId) === fresh && fresh.ca !== opened.ca) {
                            fresh.ca = opened.ca;
                            for (const l of [...this.#changed]) l(workstationId);
                        }
                        if (!opened.ok) for (const l of [...this.#refused]) l(workstationId, host, opened.reason);
                        return opened;
                    },
                }),
            };
            this.#by.set(workstationId, fresh);
            entry = fresh;
        }
        const live = entry;
        if (!live.transports.has(transport)) transport.onClose(() => {
            live.transports.delete(transport);
            if (live.transports.size === 0 && this.#by.get(workstationId) === live) this.#drop(workstationId, live);
        });
        live.transports.delete(transport);
        live.transports.add(transport); // At the end: it browsed last.
        const door = await live.door;
        live.made = door;
        live.port = door.port;
        return { port: () => live.port, ca: () => live.ca };
    }

    #drop(workstationId: string, entry: Entry): void {
        this.#by.delete(workstationId);
        if (entry.made) entry.made.close();
        else void entry.door.then((d) => d.close(), () => {});
    }
}
