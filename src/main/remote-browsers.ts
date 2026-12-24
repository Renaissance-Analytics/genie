import type { SiteOpen } from './relay-site.js';

/**
 * ONE DOOR PER MACHINE (browser rebuild step 4), by its key (core/browser-machines.ts; `workstationId` below is that key). The Genie browser's session for another workstation is routed
 * to a loopback door (relay-site.ts `siteDoor`) that opens `site` streams on a connection of this machine's to
 * it, through Tynn or by its address (Tynn #1078): of those the host has let in, the one that browsed last, or another once that one is gone (Tynn #1261: two
 * windows on one workstation share its one browser window). The door closes with the last of them, and a reconnect
 * gets a new one (a new port, which the session is re-routed to), without a site being opened from Genie again. The
 * host's CA arrives with the host's answer to an open, over the authenticated session; it is what that connection's
 * browser trusts, and nothing else is.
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
    readonly door: Promise<{ port: number; close(): void }>;
    /** The door once made; closed at once on a drop, or as soon as it is made. */
    made: { port: number; close(): void } | null;
    ca: string | null;
}

export class RemoteBrowsers {
    readonly #makeDoor: MakeDoor;
    readonly #by = new Map<string, Entry>();
    /** Every open connection to a workstation, the one that browsed last at the end. */
    readonly #open = new Map<string, SiteTransport[]>();
    /** Those the host has let in (its welcome came). */
    readonly #letIn = new WeakSet<SiteTransport>();
    /** The workstations whose browser was opened here: a reconnect to one makes its door again. */
    readonly #browsed = new Set<string>();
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

    /** A connection to `workstationId` opened. When its browser was opened before and its door closed since, it gets a new one. */
    async joined(workstationId: string, transport: SiteTransport): Promise<void> {
        this.#keep(workstationId, transport, false);
        if (!this.#browsed.has(workstationId) || this.#by.has(workstationId)) return;
        await this.#door(workstationId);
        for (const l of [...this.#changed]) l(workstationId);
    }

    /** The host let this connection in. */
    letIn(transport: SiteTransport): void {
        this.#letIn.add(transport);
    }

    /** Which connection opens a site: the last to browse of those the host has let in; with none in, the last, for the host's own words. */
    #carrier(workstationId: string): SiteTransport | undefined {
        const open = this.#open.get(workstationId) ?? [];
        return open.filter((t) => this.#letIn.has(t)).at(-1) ?? open.at(-1);
    }

    async connect(workstationId: string, transport: SiteTransport): Promise<RemoteVia> {
        this.#keep(workstationId, transport, true);
        this.#browsed.add(workstationId);
        const { entry, port } = await this.#door(workstationId);
        return { port: () => entry.made?.port ?? port, ca: () => entry.ca };
    }

    /** The door as it is now; `null` when there is none. */
    via(workstationId: string): { readonly port: number; readonly ca: string | null } | null {
        const entry = this.#by.get(workstationId);
        return entry?.made ? { port: entry.made.port, ca: entry.ca } : null;
    }

    #keep(workstationId: string, transport: SiteTransport, browses: boolean): void {
        const list = this.#open.get(workstationId) ?? [];
        if (!list.includes(transport)) transport.onClose(() => {
            const left = (this.#open.get(workstationId) ?? []).filter((t) => t !== transport);
            if (left.length > 0) { this.#open.set(workstationId, left); return; }
            this.#open.delete(workstationId);
            this.#drop(workstationId);
        });
        const others = list.filter((t) => t !== transport);
        this.#open.set(workstationId, browses ? [...others, transport] : [transport, ...others]);
    }

    async #door(workstationId: string): Promise<{ entry: Entry; port: number }> {
        let entry = this.#by.get(workstationId);
        if (!entry) {
            const fresh: Entry = {
                made: null,
                ca: null,
                // Any `.gen` name may be asked for: the HOST decides what it serves, and says so when it does not.
                door: this.#makeDoor({
                    allowed: () => true,
                    open: async (host) => {
                        const last = this.#carrier(workstationId);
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
        try {
            const door = await live.door;
            // Dropped while it was being made: it is closed, and never named.
            if (this.#by.get(workstationId) === live) live.made = door;
            return { entry: live, port: door.port };
        } catch (error) {
            if (this.#by.get(workstationId) === live) this.#by.delete(workstationId);
            throw error;
        }
    }

    #drop(workstationId: string): void {
        const entry = this.#by.get(workstationId);
        if (!entry) return;
        this.#by.delete(workstationId);
        if (entry.made) entry.made.close();
        else void entry.door.then((d) => d.close(), () => {});
    }
}
