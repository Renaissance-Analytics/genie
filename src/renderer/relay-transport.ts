import type { NotReachable } from '../core/not-reachable.js';
import type { ClientTransport } from '../core/remote-protocol.js';
import type { ShareLink } from '../main/tynn-share-links.js';

/**
 * A TYNN WORKSTATION'S CONNECTION, SEEN FROM THE WINDOW (Tynn #837). genie-host dials the relay with the Tynn grant and the
 * proof key — neither ever reaches the renderer — and gives the window a CHANNEL; Genie's protocol to that workstation
 * crosses the window's own protocol session on it (Tynn #941, 2f-2: renderer/device-channels.ts).
 */

export interface TynnWorkstationRow {
    readonly id: string;
    readonly name: string;
    readonly active: boolean;
    readonly connectable: boolean;
    readonly local: boolean;
    readonly source: string | null;
    /** This account registered it and Tynn says owner (Tynn #757); absent/false = shared with you. */
    readonly mine?: boolean | undefined;
    /** Connected to its relay now (genie#1278 presence); `null`/absent = not known. */
    readonly online?: boolean | null | undefined;
    /** Reached by a share link: listed while it lasts and never remembered (Tynn #1299). */
    readonly sessionOnly?: boolean | undefined;
    /** Until when that link opens it (Tynn #1319); `null` = until it is cancelled. Absent from an older Tynn: for one visit. */
    readonly accessUntil?: string | null | undefined;
    /** Why it is not connected (Tynn #1574), for this account's own machine; absent = connected, or not known. */
    readonly notReachable?: NotReachable | undefined;
    /** This Genie met it, and it speaks an older version than this one can. */
    readonly tooOld?: boolean | undefined;
    /** Its page on Tynn: a cloud machine that is signed out, where nobody can sit down at it. */
    readonly tynnUrl?: string | undefined;
}

export type TynnWorkstationList = { readonly ok: true; readonly workstations: readonly TynnWorkstationRow[] } | { readonly ok: false; readonly reason: string };

/** What preload exposes (main/preload.ts `tynnNetwork`). */
export interface TynnNetworkBridge {
    /** The workstations Tynn says this person can see, never this machine. */
    workstations(): Promise<TynnWorkstationList>;
    /**
     * Main mints a grant and dials the relay; the channel is this connection's. A failure says at which step (`tynn`: the
     * way in; `relay`: reaching the machine) and whether the relay said the machine is not connected (`offline`),
     * or Tynn that this person's way in there is over (`over`, Tynn #1320): asking again by itself brings nothing. `signIn` (Tynn #1654): the Genie on this
     * computer has to sign in to Tynn.
     */
    open(workstationId: string): Promise<{ ok: true; channel: string } | { ok: false; reason: string; stage?: 'tynn' | 'relay'; offline?: boolean; over?: boolean; signIn?: boolean }>;
    /** Main says when Tynn gave the way in and it is reaching the machine. */
    onOpenStep?(listener: (workstationId: string, step: 'relay') => void): () => void;
    /**
     * This machine's Genie browser on the workstation a relay channel reaches (Tynn #941, 2f-2): genie-host opens it with that
     * workstation's door, for the channel this window owns. `view`: the window's title and place, where the browser opens.
     */
    openBrowser?(channel: string, address: string | null, hosts: readonly string[], view: import('./device-channels.js').BrowserView): Promise<{ ok: true } | { ok: false; error: string }>;
    /** The sites of the machine a channel reaches, for that browser's workstation picker (Tynn #1078). */
    browserSites?(channel: string, hosts: readonly string[], notice: string | null): void;
    /** Agent mail with the machine a channel visits (Tynn #1268): who of this computer's agents may write there. */
    agentMail?(channel: string, change?: unknown): Promise<import('../core/guest-mail.js').VisitMail | null>;
    /** A pasted share link (genie#1278 C1): main classifies it and acts (core/connect-link.ts). */
    openLink?(text: string): Promise<import('../core/connect-link.js').ConnectLinkOutcome>;
    /** Another machine's window is there, whatever opened it: a pasted link, or an invite accepted in the browser (Tynn #1305). */
    onWindowOpened?(listener: () => void): () => void;
    send(channel: string, text: string): void;
    close(channel: string): void;
    onMessage(listener: (channel: string, text: string) => void): () => void;
    onClosed(listener: (channel: string, reason: string | null) => void): () => void;
    /** Sharing this machine through Tynn (Tynn #839): `workspaceId: null` = the whole workstation. */
    shares?: {
        list(workspaceId: string | null): Promise<{ ok: true; links: ShareLink[] } | { ok: false; reason: string }>;
        mint(input: { workspaceId: string | null; capability: 'control' | 'readonly'; expiresInDays: number }): Promise<{ ok: true; link: ShareLink } | { ok: false; reason: string }>;
        revoke(linkId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
    };
}

export interface RelayClientTransport extends ClientTransport {
    /** Why main closed it (the relay's or the host's words); `null` while open or after our own close. */
    closedBecause(): string | null;
}

/** A channel to another machine as a ClientTransport: frames on THIS channel only, its close once, with the host's reason. */
export function channelTransport(net: TynnNetworkBridge, channel: string): RelayClientTransport {
    const messages = new Set<(text: string) => void>();
    const closes = new Set<() => void>();
    let closed = false;
    let because: string | null = null;
    const offMessage = net.onMessage((c, text) => { if (c === channel && !closed) for (const l of messages) l(text); });
    const offClosed = net.onClosed((c, reason) => {
        if (c !== channel || closed) return;
        closed = true;
        because = reason;
        offMessage();
        offClosed();
        for (const l of closes) l();
    });
    return {
        send: (text) => { if (!closed) net.send(channel, text); },
        onMessage: (l) => { messages.add(l); return () => { messages.delete(l); }; },
        onClose: (l) => { closes.add(l); return () => { closes.delete(l); }; },
        close: () => {
            if (closed) return;
            closed = true;
            offMessage();
            offClosed();
            net.close(channel);
            for (const l of closes) l();
        },
        closedBecause: () => because,
    };
}

/**
 * CONNECT'S TYNN WORKSTATIONS FOLLOW THE SIGN-IN (Tynn #850): `onChange` with this Genie's Tynn sign-in at once and
 * each time it CHANGES — not on every features push, and not while features are unread (`integrations: null` is not
 * "signed out"). The list is read again on each.
 */
export function watchTynnSignIn(
    features: { snapshot(): Promise<import('./features.js').FeatureData>; subscribe(listener: (data: import('./features.js').FeatureData) => void): () => void },
    onChange: (signedIn: boolean) => void,
): () => void {
    let last: boolean | null = null;
    let stopped = false;
    const see = (data: import('./features.js').FeatureData) => {
        if (stopped || !data.integrations) return;
        const signedIn = data.integrations.tynnSignedIn;
        if (signedIn === last) return;
        last = signedIn;
        onChange(signedIn);
    };
    const off = features.subscribe(see);
    void features.snapshot().then(see, () => {});
    return () => { stopped = true; off(); };
}
