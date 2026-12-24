import { useEffect, useRef } from 'react';
import { addressOf, isInternalRoute, rehomeAddress, routeOfAddress, type AddressContext } from '../core/address.js';
import { DEFAULT_ROUTE } from '../core/route.js';

/**
 * WHICH GENIE A WINDOW READS, AND WHERE ITS ADDRESS POINTS (Tynn #529 part A; the release pair run, check 3).
 *
 * A window BOUND to another host (a Tynn workstation's or a known host's window, a Take Over window for another machine)
 * reads that host's Genie once it is connected, and NOTHING of this machine's before: no bridge, so no snapshot, so no
 * address context. Before, it read this machine's snapshot while connecting and rewrote its address to this machine's
 * name (`genie://<client>/takeover/<id>`); connected, the host read that address as nothing and showed its Dashboard.
 * A window not bound to a host reads this machine's Genie, or the host it connects to in place.
 */
export function windowBridge<B>(input: { bound: string | null; connected: boolean; remote: B | null; local: B | undefined }): B | undefined {
    if (input.connected && input.remote !== null) return input.remote;
    return input.bound !== null ? undefined : input.local;
}

/**
 * THE WINDOW'S OWN BUTTONS (Tynn #726): minimize / maximize / close are drawn on THIS window by this machine, whichever
 * Genie it reads. Taken from the read bridge, a window connected to another machine got the host's, which has none, and
 * the title bar kept no space for the buttons: the remote badge sat under them.
 */
export function windowChromeOf<C>(input: { local: { readonly windowChrome?: C } | undefined }): C | undefined {
    return input.local?.windowChrome;
}

/** The window's route from its address: by the context it reads; with none yet, an internal route as it is. */
export function routeFor(address: string, ctx: AddressContext | null): string {
    return ctx ? routeOfAddress(address, ctx) ?? DEFAULT_ROUTE : isInternalRoute(address) ? address : DEFAULT_ROUTE;
}

/**
 * An internal route (an old address, a route main opened) rewritten to the machine's address form; `null` = leave it.
 * `before`: the workstation this window read until now. A window that now reads ANOTHER (it connected in place, beta.61
 * step four) takes its page there: `genie://<client>/settings/remote` → `genie://<host>/settings/remote`. Read against the
 * new machine the old name is nothing, and the window fell to that machine's Dashboard.
 */
export function rewrittenAddress(address: string, ctx: AddressContext | null, before: string | null = null): string | null {
    if (!ctx) return null;
    if (before !== null && before.toLowerCase() !== ctx.workstation.toLowerCase()) {
        const moved = rehomeAddress(address, before, ctx.workstation);
        if (moved !== address && routeOfAddress(moved, ctx) !== null) return moved;
    }
    const shown = addressOf(routeFor(address, ctx), ctx);
    return shown === address || !isInternalRoute(address) ? null : shown;
}

/**
 * THE WINDOW'S ADDRESS, QUALIFIED (Tynn #1023): once the window has its address context (the snapshot), an internal route
 * (`genie://settings`) is replaced in place by this machine's address form (`genie://<workstation>/settings`), and a
 * window that now reads another machine takes its page there (rewrittenAddress).
 *
 * It qualifies the address the window is AT, read from its hash now, not the one it last rendered: the window learns of a
 * new hash only when its `hashchange` is delivered, a task later, and a navigation made in between (a person's click, a
 * test's `location.hash =`) was replaced by the old page's address (#1009's gates: Settings went back to the Dashboard,
 * Notifications back to General). That navigation's own hashchange renders it again, already qualified.
 */
export function useAddressQualifier(address: string, shownAddress: string, ctx: AddressContext | null): void {
    // The workstation this window read until now: connecting in place, its page goes with it to the host (beta.61, step four).
    const readBefore = useRef<string | null>(null);
    useEffect(() => {
        const current = currentAddress(address);
        const next = rewrittenAddress(current, ctx, readBefore.current);
        if (ctx) readBefore.current = ctx.workstation;
        if (next !== null && next !== current) window.location.replace(`#${next}`);
    }, [address, shownAddress, ctx !== null, ctx?.workstation]);
}

/**
 * A WORKSPACE WINDOW KEEPS TO ITS WORKSPACE (Tynn #690): an address outside it is replaced by the workspace's page.
 *
 * It judges the address the window is AT, not the one it last rendered, as useAddressQualifier does: a page of the
 * workspace asked for as the window was let in was replaced by the workspace's first page (Tynn #1261).
 */
export function useAddressInScope(address: string, inScope: (route: string) => string, ctx: AddressContext | null): void {
    const asked = routeFor(address, ctx), route = inScope(asked);
    useEffect(() => {
        const at = routeFor(currentAddress(address), ctx), kept = inScope(at);
        if (kept !== at) window.location.replace(`#${ctx ? addressOf(kept, ctx) : kept}`);
    }, [route, asked]);
}

/** Leaving a remote host: the address named that machine; once the window's own snapshot names this one, the same page comes back here. */
export function useAddressBack(address: string, remote: { readonly connected: boolean; readonly host: string | null; readonly bound: boolean }, here: string | null): void {
    const leftHost = useRef<string | null>(null);
    useEffect(() => {
        if (remote.connected && remote.host) { leftHost.current = remote.host; return; }
        const from = leftHost.current;
        if (remote.bound || from === null || !here || here.toLowerCase() === from.toLowerCase()) return;
        leftHost.current = null;
        const next = rehomeAddress(address, from, here);
        if (next !== address) window.location.replace(`#${next}`);
    }, [remote.connected, remote.host, remote.bound, here, address]);
}

/** The address the window is at: its hash as it is now (as useRoute reads it), or `rendered` where there is no window. */
function currentAddress(rendered: string): string {
    if (typeof window === 'undefined') return rendered;
    return window.location.hash.slice(1) || rendered;
}
