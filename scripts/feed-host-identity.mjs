#!/usr/bin/env node
/**
 * THE HOST'S IDENTITY IN THE RELEASE FEED (Tynn #413, host split P6). Appends two ADDITIVE keys to an updater feed
 * (latest.yml, latest-linux.yml), after electron-builder wrote it and before it is uploaded:
 *
 *   genieHostHash: the hash of everything that host runs, as its build names it (scripts/host-identity.mjs, Tynn #1318)
 *   genieEngineProtocol: the engine protocol it speaks (core/engine-protocol.ts `ENGINE_PROTOCOL`)
 *
 * Nothing else in the file changes: electron-updater ignores keys it does not know, and its SHA-512s cover the installer,
 * not this file. The running Genie compares them with its own host (core/update-kind.ts); missing or unknown is a full update.
 *
 *   node scripts/feed-host-identity.mjs <feed.yml> [dist/main/host.js] [src/core/engine-protocol.ts]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readHostIdentity } from './host-identity.mjs';

export function feedHostIdentity(yml, host) {
    if (/^genieHostHash:/m.test(yml) || /^genieEngineProtocol:/m.test(yml)) throw new Error('the feed already names a host');
    if (!Number.isInteger(host.protocol) || host.protocol < 1) throw new Error(`not an engine protocol: ${host.protocol}`);
    // A build with no identity, or not the files it names, gets no feed: the updater would take it for a host it is not.
    const { hash } = readHostIdentity(host.hostScript);
    const end = yml.endsWith('\n') ? '' : '\n';
    return `${yml}${end}genieHostHash: '${hash}'\ngenieEngineProtocol: ${host.protocol}\n`;
}

/** ENGINE_PROTOCOL as the source says it: the one line `export const ENGINE_PROTOCOL = <n>;`. */
export function engineProtocolIn(source) {
    const m = /^export const ENGINE_PROTOCOL = (\d+);/m.exec(source);
    if (!m) throw new Error('ENGINE_PROTOCOL is not in the engine protocol source');
    return Number(m[1]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const [feed, hostScript = 'dist/main/host.js', protocolSource = 'src/core/engine-protocol.ts'] = process.argv.slice(2);
    if (!feed) { console.error('usage: feed-host-identity.mjs <feed.yml> [host.js] [engine-protocol.ts]'); process.exit(2); }
    const protocol = engineProtocolIn(readFileSync(protocolSource, 'utf8'));
    writeFileSync(feed, feedHostIdentity(readFileSync(feed, 'utf8'), { hostScript, protocol }));
    console.log(`${feed}: genie-host ${readHostIdentity(hostScript).hash}, engine protocol ${protocol}`);
}
