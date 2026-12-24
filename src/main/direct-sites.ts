import type { ServerConnection, ServerTransport } from '../core/remote-protocol.js';
import { hostSiteStreams, type HostSites, type SiteFrame } from './relay-site.js';

/**
 * ANOTHER MACHINE'S `.gen` SITES OVER A CONNECTION MADE BY ITS ADDRESS AND A PIN (Tynn #1078). That socket carries Genie's
 * protocol as JSON text; a site's bytes ride beside it, in frames of their own:
 *
 *   {"kind":"site","reqId":"site_1","frame":{…}}     the frame is the relay's (relay-site.ts), and so is its flow control
 *
 * Both ends know one by how it begins, so no other frame is read twice, and neither the window nor the remote host hears
 * it. The host decides each open exactly as it does over the relay (`HostSites.refusal`, RemoteHost's `siteRefusal`). What
 * is inside is the browser's own TLS to that machine's front door. The host says it can (`direct-sites`, protocol-version.ts);
 * one that does not say it is an older Genie, and is sent none.
 *
 * It rides whatever address reached the machine; nothing here knows or asks which network that is.
 */

const BEGINS = '{"kind":"site"';

export const isSiteText = (text: string): boolean => text.startsWith(BEGINS);

export function siteText(reqId: string, frame: SiteFrame): string {
    return JSON.stringify({ kind: 'site', reqId, frame });
}

const KINDS: readonly unknown[] = ['open', 'data', 'close', 'error'] satisfies ReadonlyArray<SiteFrame['kind']>;
const isFrame = (raw: unknown): raw is SiteFrame => {
    const f = raw as { kind?: unknown; reason?: unknown } | null;
    return typeof f === 'object' && f !== null && KINDS.includes(f.kind) && (f.reason === undefined || typeof f.reason === 'string');
};

/** A site frame as it came; null = it is not one that can be read. */
export function readSiteText(text: string): { readonly reqId: string; readonly frame: SiteFrame } | null {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return null; }
    const m = raw as { reqId?: unknown; frame?: unknown } | null;
    return typeof m?.reqId === 'string' && m.reqId !== '' && isFrame(m.frame) ? { reqId: m.reqId, frame: m.frame } : null;
}

/** `transport`'s connections, each carrying this host's sites too. The remote host is handed them without the site frames. */
export function withDirectSites(transport: ServerTransport, sites: HostSites): ServerTransport {
    const carrying = (connection: ServerConnection): ServerConnection => {
        const listeners = new Set<(text: string) => void>();
        const streams = hostSiteStreams({ sites: () => sites, connection: () => carried, say: (reqId, frame) => { connection.send(siteText(reqId, frame)); } });
        const carried: ServerConnection = { ...connection, onMessage: (l) => { listeners.add(l); return () => { listeners.delete(l); }; } };
        connection.onMessage((text) => {
            if (!isSiteText(text)) { for (const l of [...listeners]) l(text); return; }
            const site = readSiteText(text);
            if (site) streams.receive(site.reqId, site.frame);
        });
        const off = sites.onAccess?.(() => { streams.judge(); });
        connection.onClose(() => { off?.(); streams.end(); });
        return carried;
    };
    return { ...transport, onConnection: (l) => transport.onConnection((connection) => { l(carrying(connection)); }) };
}
