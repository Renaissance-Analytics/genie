import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * AN ADDRESS ON THE PUBLIC INTERNET, OR NOT (Tynn #1247). What a mail names, the host fetches when the person asks for its
 * pictures; a mail is anybody's writing, so it must not make this machine call itself, the network it is on, or a cloud
 * machine's own metadata address. Only what is known to be public is reached.
 */
const REFUSED_V4 = new BlockList();
for (const [net, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) REFUSED_V4.addSubnet(net, prefix, 'ipv4');
/** IPv6's public space (an IPv4 address written as IPv6 is outside it), and what in it is not: special use, documentation, tunnels to an IPv4 address. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');
const REFUSED_V6 = new BlockList();
for (const [net, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) REFUSED_V6.addSubnet(net, prefix, 'ipv6');

export function isPublicAddress(address: string): boolean {
    const family = isIP(address);
    if (family === 4) return !REFUSED_V4.check(address, 'ipv4');
    return family === 6 && !address.includes('%') && PUBLIC_V6.check(address, 'ipv6') && !REFUSED_V6.check(address, 'ipv6');
}

/** Names that are this machine's or its network's, whatever they are looked up as: `.gen` is Genie's own sites. */
const OWN_NAMES = ['localhost', 'gen', 'local', 'internal'];

/** Whether this URL's host is refused before any lookup: an address that is not public, or a name of this machine's. */
export function refusedHost(url: URL): boolean {
    const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    if (isIP(host) !== 0) return !isPublicAddress(host);
    return OWN_NAMES.some((name) => host === name || host.endsWith(`.${name}`));
}

export type LookupAll = (host: string) => Promise<readonly LookupAddress[]>;
const systemLookup: LookupAll = (host) => new Promise((resolve, reject) => { dnsLookup(host, { all: true }, (error, found) => { if (error) reject(error); else resolve(found); }); });

/** The lookup a connection makes. One look; every address must be public, and what is answered is what is connected to. */
export function publicLookup(lookup: LookupAll = systemLookup): LookupFunction {
    return (host, options, callback) => {
        lookup(host).then((found) => {
            const usable = options.family === 4 || options.family === 6 ? found.filter((a) => a.family === options.family) : [...found];
            const first = usable[0];
            if (!first || !found.every((a) => isPublicAddress(a.address))) throw new Error(`${host} is not on the public internet`);
            if (options.all) callback(null, usable); else callback(null, first.address, first.family);
        }).catch((error: NodeJS.ErrnoException) => { callback(error, '', 0); });
    };
}
