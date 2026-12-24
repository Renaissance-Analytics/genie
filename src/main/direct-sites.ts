import type { ServerTransport } from '../core/remote-protocol.js';
import type { HostSites } from './relay-site.js';

/** Not built yet: the connections as they are. */
export function withDirectSites(transport: ServerTransport, _site: HostSites): ServerTransport {
    return transport;
}
