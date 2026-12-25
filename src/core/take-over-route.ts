import type { NoTynn } from './take-over-tynn.js';

/**
 * THE TAKE OVER WINDOW'S ROUTE, MADE AND READ IN ONE PLACE (Tynn #529 part A; the Azure pair run, 2026-11-08).
 *
 * Main opens a Take Over window on `genie://takeover/<terminal>` (core/route.ts); the window then shows, and writes into its
 * own hash, the machine-qualified address `genie://<workstation>/takeover/<terminal>` (core/address.ts). App.tsx used to
 * tell a Take Over window by the prefix `#genie://takeover/` — so a window whose hash had been rewritten connected to
 * another machine as a plain remote window, without its ticket: the host's Dashboard, "nobody is driving". The opener
 * makes the route with `takeOverRouteOf`; the window reads either form with `takeOverTerminalOf`.
 */

/** The route main opens a Take Over window on, for a terminal. `noTynn`: why its agent has no Tynn there, which the window says. */
export function takeOverRouteOf(terminalId: string, noTynn?: NoTynn): string {
    return `genie://takeover/${encodeURIComponent(terminalId)}${noTynn === undefined ? '' : `?tynn=${noTynn}`}`;
}

/**
 * The terminal a Take Over window's hash (or address) is on — `#genie://takeover/<id>` or the machine-qualified
 * `#genie://<workstation>/takeover/<id>`, a query after either — or `null` when it is not a Take Over window.
 */
export function takeOverTerminalOf(hash: string): string | null {
    const address = (hash.startsWith('#') ? hash.slice(1) : hash).split('?')[0] ?? '';
    const match = /^genie:\/\/(?:[^/]+\/)?takeover\/([^/]+)$/.exec(address);
    if (!match) return null;
    try {
        return decodeURIComponent(match[1]!);
    } catch {
        return null;
    }
}

/** Is the window at `url` the Take Over window `route` asks for: the same terminal, whichever form its address is in by now. */
export function sameTakeOverWindow(url: string, route: string): boolean {
    const wanted = takeOverTerminalOf(route), at = url.indexOf('#');
    return wanted !== null && at >= 0 && takeOverTerminalOf(url.slice(at)) === wanted;
}
