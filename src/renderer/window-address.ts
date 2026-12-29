import { useEffect, useRef, useState } from 'react';
import { addressAtPlace, addressOf, isInternalRoute, placeOf, rehomeAddress, routeOfAddress, type AddressContext, type AddressPlace } from '../core/address.js';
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

/**
 * THE WORKSPACE A WINDOW IS AT (Tynn #1371). An address says a workspace's name, and that name passes to another one of the same name
 * once the first is removed or renamed. So its id is kept beside the address, in the window's own history entry: Back and a page
 * loaded again have it too. An address without one (typed, a link, a window from before this) is read by its name, once.
 */
function keptPlace(address: string): AddressPlace | null {
    if (typeof window === 'undefined') return null;
    const place = (window.history.state as { genieAt?: Partial<AddressPlace> } | null)?.genieAt;
    if (place && place.address === address && typeof place.workstation === 'string' && typeof place.workspaceId === 'string' && typeof place.name === 'string') return drawn = place as AddressPlace;
    // The window has gone on, and draws that a task later. What it draws until then is still the page of the workspace it was at, never
    // of the one that has its name now.
    return drawn?.address === address && currentAddress('') !== address ? drawn : null;
}
/** The workspace of the page the window drew last. */
let drawn: AddressPlace | null = null;

/** Puts the id beside the address the window is at now, unless it is there. */
function keepPlace(ctx: AddressContext): void {
    if (typeof window === 'undefined') return;
    const at = currentAddress('');
    if (keptPlace(at)?.workstation === ctx.workstation) return;
    const place = placeOf(at, ctx), beside: unknown = window.history.state;
    if (place !== null) window.history.replaceState({ ...(typeof beside === 'object' ? beside : null), genieAt: place }, '');
}

/** The window's route from its address: by the context it reads; with none yet, an internal route as it is. */
export function routeFor(address: string, ctx: AddressContext | null): string {
    if (!ctx) return isInternalRoute(address) ? address : DEFAULT_ROUTE;
    const place = keptPlace(address), at = place === null ? address : addressAtPlace(place, ctx);
    if (at !== null) return routeOfAddress(at, ctx) ?? DEFAULT_ROUTE;
    // Its workspace has no page here now. A window of its files says so itself; any other is on the Dashboard.
    return isFilesWindow(address) ? `genie://files/${place!.workspaceId}` : DEFAULT_ROUTE;
}

const isFilesWindow = (address: string): boolean => /^genie:\/\/[^/?]+\/[^/?]+\/files(?:\?|$)/.test(address);

/** The workspace whose page the window is at was removed from Genie: which one. `null`: it is there, or hibernated, or the page is of none. */
function goneFrom(address: string, ctx: AddressContext): AddressPlace | null {
    const place = keptPlace(address);
    return place !== null && addressAtPlace(place, ctx) === null && !ctx.asleep?.has(place.workspaceId) && !isFilesWindow(address) ? place : null;
}

/**
 * An internal route (an old address, a route main opened) rewritten to the machine's address form; `null` = leave it.
 * `before`: the workstation this window read until now. A window that now reads ANOTHER (it connected in place, beta.61
 * step four) takes its page there: `genie://<client>/settings/remote` → `genie://<host>/settings/remote`. Read against the
 * new machine the old name is nothing, and the window fell to that machine's Dashboard.
 *
 * An address whose workspace has another name now says that one; the page of a workspace that was removed is the Dashboard (Tynn #1371).
 */
export function rewrittenAddress(address: string, ctx: AddressContext | null, before: string | null = null): string | null {
    if (!ctx) return null;
    if (goneFrom(address, ctx) !== null) return addressOf(DEFAULT_ROUTE, ctx);
    const place = keptPlace(address), named = place === null ? null : addressAtPlace(place, ctx);
    if (named !== null && named !== address) return named;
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
 *
 * `onGone`: the workspace whose page it was is not in Genie any more, and the window went to the Dashboard (Tynn #1371).
 */
export function useAddressQualifier(address: string, shownAddress: string, ctx: AddressContext | null, onGone?: (place: AddressPlace) => void): void {
    // The workstation this window read until now: connecting in place, its page goes with it to the host (beta.61, step four).
    const readBefore = useRef<string | null>(null);
    // Back to another entry of the SAME address changes no hash, and it may be another workspace's: it is read again.
    const [wentBack, setWentBack] = useState(0);
    const drawnAt = useRef(address);
    drawnAt.current = address;
    useEffect(() => {
        const onPop = () => { if (currentAddress('') === drawnAt.current) setWentBack((n) => n + 1); };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);
    useEffect(() => {
        const gone = ctx ? goneFrom(currentAddress(address), ctx) : null;
        replaceAddress((at) => {
            const next = rewrittenAddress(at, ctx, readBefore.current);
            if (ctx) readBefore.current = ctx.workstation;
            return next;
        }, address);
        if (gone !== null) onGone?.(gone);
        if (ctx) keepPlace(ctx);
    }, [address, shownAddress, ctx !== null, ctx?.workstation, wentBack]);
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
        replaceAddress((now) => {
            const at = routeFor(now, ctx), kept = inScope(at);
            return kept === at ? null : ctx ? addressOf(kept, ctx) : kept;
        }, address);
    }, [route, asked]);
}

/**
 * LEAVING A REMOTE HOST (the two-VM proof, 2026-10-20): the address named that machine; once this window's own snapshot names this
 * one, the same page comes back here — Disconnect on the host's Remote access lands on this machine's Remote access (the host it left
 * is listed there), not the Dashboard. Not in a window BOUND to a host: it waits for its host.
 */
export function useAddressBack(address: string, remote: { readonly connected: boolean; readonly host: string | null; readonly bound: boolean }, here: string | null): void {
    const leftHost = useRef<string | null>(null);
    useEffect(() => {
        if (remote.connected && remote.host) { leftHost.current = remote.host; return; }
        const from = leftHost.current;
        if (remote.bound || from === null || !here || here.toLowerCase() === from.toLowerCase()) return;
        leftHost.current = null;
        replaceAddress((at) => rehomeAddress(at, from, here), address);
    }, [remote.connected, remote.host, remote.bound, here, address]);
}

/** The address the window is at: its hash as it is now (as useRoute reads it), or `rendered` where there is no window. */
export function currentAddress(rendered: string): string {
    if (typeof window === 'undefined') return rendered;
    return window.location.hash.slice(1) || rendered;
}

/**
 * THE ONE WAY GENIE PUTS ANOTHER PAGE IN PLACE OF THE WINDOW'S (Tynn #1267). `judge` is handed the address the window is AT and answers
 * with the one it becomes, or `null`: leave it. A window hears of a new address a task late, so what it last drew says nothing about a
 * page asked for since. `test/address-judged-1267` refuses a replace written anywhere else. Answers whether it replaced it.
 */
export function replaceAddress(judge: (at: string) => string | null, rendered: string): boolean {
    const at = currentAddress(rendered), next = judge(at);
    if (next === null || next === at) return false;
    window.location.replace(`#${next}`);
    return true;
}
