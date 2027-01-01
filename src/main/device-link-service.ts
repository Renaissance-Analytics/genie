import { createHash } from 'node:crypto';
import type { DeviceTokens } from './device-tokens.js';
import type { VisitMail } from '../core/guest-mail.js';
import { COMES_BACK_MS } from '../core/pair-confirm.js';
import { machineName, machineSites, type BrowserMachine } from '../core/browser-machines.js';
import { CAP_DIRECT_SITES, parseCapability } from '../core/protocol-version.js';
import { relayWorkstationOf } from '../core/remote-window.js';
import { isSiteText, readSiteText, siteText } from './direct-sites.js';
import type { GuestMailVisitor } from './guest-mail-visitor.js';
import { memberSiteStreams } from './relay-site.js';
import type { PopKeypair, RelayMemberResult, RelayMemberTransport } from './relay-member.js';
import type { PopJwk } from './relay-wire.js';
import type { RemoteBrowsers, SiteTransport } from './remote-browsers.js';
import type { mintConnectGrant } from './tynn-network.js';

/**
 * ANOTHER MACHINE'S SOCKET IS THE HOST'S (P3.4 cut e, audit M-e). A window speaks Genie's protocol on a channel, as it does over the relay, and the token never reaches it:
 *
 * - Its first frame must be a hello saying `pin` or `saved`. A saved hello is sent with the token the keychain holds. Nothing else may go first.
 * - Until the machine's welcome, frames are read. The welcome's minted token is kept here and cut from the frame, and what follows waits behind it, so a window that hears
 *   "connected" finds the host already listed as paired.
 * - After the welcome the host only carries frames, and reads none; but that machine's `.gen` sites travel beside them, in
 *   frames the window never hears (direct-sites.ts, Tynn #1078): the browser's door is here.
 *
 * A token goes only to the url it was minted by: it is found by that url and nothing else.
 */
export interface DeviceSocket {
    readyState: number;
    onopen: ((ev: unknown) => void) | null;
    onmessage: ((ev: { data: unknown }) => void) | null;
    onclose: ((ev: unknown) => void) | null;
    onerror: ((ev: unknown) => void) | null;
    send(data: string): void;
    close(): void;
    /** `ws`'s own: the relay's heartbeat pings, and a close with no handshake (relay-wire.ts `RelaySocket`, Tynn #940). */
    on?(event: 'ping', listener: () => void): unknown;
    terminate?(): void;
}

export type DeviceLinkEvent =
    | { readonly type: 'frame'; readonly channel: string; readonly text: string }
    | { readonly type: 'closed'; readonly channel: string; readonly reason: string | null }
    /** A relay connection's progress: Tynn gave the way in, the relay to the machine is next (Tynn #552). */
    | { readonly type: 'step'; readonly workstationId: string; readonly step: 'relay' }
    /** The browser's door to a channel's machine moved, or learned that host's CA (Tynn #552). `key`: that machine's (browser-machines.ts). */
    | { readonly type: 'via'; readonly channel: string; readonly key: string; readonly port: number; readonly ca: string | null }
    /** The machine of a channel did not open a site, and why (Tynn #1261). */
    | { readonly type: 'siteRefused'; readonly channel: string; readonly key: string; readonly host: string; readonly reason: string }
    /** The person left that machine, or this device was `removed` there (Tynn #1078): no login of its sites lasts. */
    | { readonly type: 'left'; readonly key: string; readonly removed: boolean };

/** Tynn's answer to a connect grant (tynn-network.ts `mintConnectGrant`). */
export type ConnectGrant = Awaited<ReturnType<typeof mintConnectGrant>>;

/**
 * A CONNECTION TO ANOTHER WORKSTATION OVER THE TYNN RELAY (Tynn #552, host split P5d.4; audit M-e): genie-host mints the
 * grant with its own Tynn account, holds the proof key, opens the relay member and renews its grant. The window gets a
 * channel. There is no local role gate (Tynn #963): Tynn decides whether this machine gets a grant (a share link is how
 * a host opens another host), and its refusal is worded from the role read again (device-link-protocol.ts).
 */
export interface RelayMemberPorts {
    readonly signedIn: () => boolean;
    readonly keypair: () => PopKeypair;
    readonly mint: (workstationId: string, jwk: PopJwk) => Promise<ConnectGrant>;
    /** `hostPublicKey`: the key Tynn named for the workstation with this grant, which the member checks the host against (audit M-a). */
    readonly open: (input: { relayUrl: string; workstationId: string; grant: string; hostPublicKey: string | null; name: string | null; pop: PopKeypair; renew: () => Promise<ConnectGrant> }) => Promise<RelayMemberResult>;
    /** The workstation's name, for the words a refusal is said in; absent or failing = no name. */
    readonly name?: (workstationId: string) => Promise<string | null>;
}

/** What a window is told when its relay connection could not open: where, and Tynn's own refusal for it to word. */
export type RelayOpened =
    | { readonly ok: true; readonly channel: string }
    | { readonly ok: false; readonly reason: string; readonly stage?: 'relay'; /** The Genie on this computer has to sign in to Tynn. */ readonly signIn?: true }
    | { readonly ok: false; readonly stage: 'tynn'; readonly refusal: Extract<ConnectGrant, { ok: false }> };

export type DeviceLinkOpened = { readonly ok: true; readonly channel: string } | { readonly ok: false; readonly reason: string };

export interface DeviceLinkServiceOptions {
    readonly tokens: DeviceTokens;
    readonly socket: (url: string) => DeviceSocket;
    readonly send: (owner: string, event: DeviceLinkEvent) => void;
    readonly log: (line: string) => void;
    readonly dialTimeoutMs?: number;
    /** Relay connections to Tynn workstations (Tynn #552); absent = none open here. */
    readonly relay?: RelayMemberPorts;
    /** The browser's doors to the connected machines' `.gen` sites, by their keys (remote-browsers.ts). */
    readonly browsers?: RemoteBrowsers;
    /** This Genie's own agent mail beside a window's calls, on a visited machine's connection (Tynn #1268; guest-mail-visitor.ts). */
    readonly mail?: Pick<GuestMailVisitor, 'joined' | 'left' | 'heard' | 'state'>;
    /** `machines()` may answer something else now (Tynn #1078). */
    readonly onMachines?: () => void;
    readonly now?: () => number;
}

/** A channel to another machine as the browser sees it, whichever way the machine was reached (Tynn #1078). */
interface Browsed {
    readonly id: string;
    readonly owner: string;
    /** Its machine in the browser: one per workstation, or per address. */
    readonly key: string;
    /** What carries its sites. */
    readonly carrier: SiteTransport;
    /** That machine's own name, once it let this connection in. */
    machine: string | null;
    /** Its sites, as the window on this channel said them (Tynn #1078). */
    sites: Pick<BrowserMachine, 'hosts' | 'notice'> | null;
    closed: boolean;
}

interface RelayChannel extends Browsed {
    /** The person disconnected, or the window went: it does not come back as itself. */
    left: boolean;
    readonly workstationId: string;
    readonly transport: RelayMemberTransport;
}

/** A machine's key by its address: one address, one machine. The key does not spell it. */
const directKey = (url: string): string => `direct:${createHash('sha256').update(new URL(url).href).digest('hex').slice(0, 16)}`;

/** The machine an address leads to, as the browser knows it; null when it is none. */
function machineKey(url: string): string | null {
    if (relayWorkstationOf(url) !== null) return url;
    return isDeviceUrl(url) && URL.canParse(url) ? directKey(url) : null;
}

/** A host's word that it does not know this device (any more): removed there, or gone unused too long. */
function saysNotPaired(text: string): boolean {
    if (!/"refused"/.test(text.slice(0, 40))) return false;
    const frame = frameOf(text);
    return frame?.kind === 'refused' && typeof frame.reason === 'string' && /not paired/i.test(frame.reason);
}

export const isDeviceUrl = (url: unknown): url is string => typeof url === 'string' && /^wss?:\/\/./i.test(url);

/** A frame, read only as far as this file needs: the machine's protocol is between it and the window, whatever version either speaks. */
function frameOf(text: string): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
    } catch {
        return null;
    }
}

/** The largest frame the host takes from another machine in one piece. */
export const DEVICE_FRAME_LIMIT_BYTES = 100 * 1024 * 1024;
const TOO_LARGE = `That machine sent a message larger than ${DEVICE_FRAME_LIMIT_BYTES / (1024 * 1024)} MiB, the most this connection carries in one piece, so the connection was closed. It usually means an agent's history there has grown very long.`;
const TOO_LARGE_THERE = 'That machine closed the connection because a message from this one was too large for it.';

/** The words for a socket's error: its own, unless it is the frame limit, which a person should be able to read. */
function errorWords(ev: unknown): string | null {
    const e = ev as { message?: unknown; error?: { code?: unknown } } | null;
    if (e?.error?.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' || (typeof e?.message === 'string' && /max payload/i.test(e.message))) return TOO_LARGE;
    return typeof e?.message === 'string' && e.message.length > 0 ? `The connection to that machine failed: ${e.message}` : null;
}
const DEFAULT_DIAL_TIMEOUT_MS = 20_000;
const PIN_NEEDED = 'type the PIN shown on that machine — this device has not paired with it yet';

interface Channel extends Browsed {
    readonly url: string;
    readonly socket: DeviceSocket;
    /** Nothing has gone out yet: the next frame must be the hello. */
    hello: 'waiting' | 'reading-keychain' | 'sent';
    /** Frames from the window, held while the keychain is read. */
    readonly outbound: string[];
    welcomed: boolean;
    /** Frames from the machine, held while the keychain writes a minted token. */
    inbound: string[] | null;
    /** Its site streams, and who hears that the channel ended. */
    readonly streams: ReturnType<typeof memberSiteStreams>;
    readonly ends: Set<() => void>;
    /** Why its sites cannot come over this connection: an older Genie there. Null = they can. */
    noSites: string | null;
}

export class DeviceLinkService {
    readonly #options: DeviceLinkServiceOptions;
    readonly #channels = new Map<string, Channel>();
    readonly #relays = new Map<string, RelayChannel>();
    /** The keys of connections that were let in and then lost (Tynn #1117), by window and workstation: coming back soon, each proves the same. */
    readonly #lost = new Map<string, { readonly pop: PopKeypair; readonly until: number; readonly timer: ReturnType<typeof setTimeout> }>();
    #next = 0;
    #nextRelay = 0;

    readonly #now: () => number;

    constructor(options: DeviceLinkServiceOptions) {
        this.#options = options;
        this.#now = options.now ?? Date.now;
        this.#hearRefusals(options.browsers);
        // The door learned a host's CA (or moved): each window browsing through it is told, so its browser trusts that CA.
        options.browsers?.onChange((key) => {
            for (const c of this.#browsed(key)) {
                const via = options.browsers?.via(key);
                if (via) this.#options.send(c.owner, { type: 'via', channel: c.id, key, ...via });
            }
        });
    }

    /** Every open channel, or those to one machine: the relay's first, each kind oldest first. */
    #browsed(key?: string): Browsed[] {
        return [...this.#relays.values(), ...this.#channels.values()].filter((c) => !c.closed && (key === undefined || c.key === key));
    }

    #browsedBy(owner: string, id: string): Browsed | null {
        const c = this.#relays.get(id) ?? this.#channels.get(id);
        return c && c.owner === owner && !c.closed ? c : null;
    }

    #hearRefusals(browsers: RemoteBrowsers | undefined): void {
        // Why a site did not open (Tynn #1261): said on each channel that browses that workstation.
        browsers?.onRefused((key, host, reason) => {
            for (const c of this.#browsed(key)) this.#options.send(c.owner, { type: 'siteRefused', channel: c.id, key, host, reason });
        });
    }

    /** The key of the connection that was just lost. A try that fails leaves it for the next one, until its time is over. */
    #keyOf(lost: string): PopKeypair | null {
        const kept = this.#lost.get(lost);
        return kept && this.#now() <= kept.until ? kept.pop.again() : null;
    }

    #keepKey(lost: string, pop: PopKeypair): void {
        this.#forgetKey(lost);
        const timer = setTimeout(() => this.#forgetKey(lost), COMES_BACK_MS + 1);
        timer.unref?.();
        this.#lost.set(lost, { pop, until: this.#now() + COMES_BACK_MS, timer });
    }

    #forgetKey(lost: string): void {
        const kept = this.#lost.get(lost);
        if (!kept) return;
        clearTimeout(kept.timer);
        kept.pop.discard();
        this.#lost.delete(lost);
    }

    /** A relay connection to a Tynn workstation, for a window (Tynn #552): the grant and the key stay here. */
    async openRelay(owner: string, workstationId: string): Promise<RelayOpened> {
        const relay = this.#options.relay;
        if (!relay) return { ok: false, reason: 'this Genie connects to no Tynn workstations' };
        if (typeof workstationId !== 'string' || workstationId.length === 0 || relayWorkstationOf(`relay:${workstationId}`) === null) return { ok: false, reason: 'not a Tynn workstation' };
        if (!relay.signedIn()) {
            for (const lost of [...this.#lost.keys()]) this.#forgetKey(lost);
            return { ok: false, reason: 'sign in to Tynn to connect to a Tynn workstation', signIn: true };
        }
        const mine = JSON.stringify([owner, workstationId]), pop = this.#keyOf(mine) ?? relay.keypair(), again = pop.again();
        // Each step is said where it fails (core/relay-connect.ts): Tynn's way in, then the relay to the machine.
        const naming = relay.name ? relay.name(workstationId).catch(() => null) : Promise.resolve(null);
        const grant = await relay.mint(workstationId, pop.publicJwk);
        // EVERY OPEN IS IN THIS HOST'S LOG (Tynn #423): which workstation, how far it got and why it stopped, never the
        // grant. The owner's desktop reached none of his machines and its logs held no trace of an attempt.
        if (!grant.ok) {
            this.#options.log(`relay open ${workstationId}: Tynn gave no way in: ${grant.reason}`);
            // Only Tynn's own word that the access is gone. Its 404 says the same for a sign-in that ran out: a drop, no more.
            if (grant.accessEnded) this.#forgetKey(mine);
            if (grant.accessEnded) this.#left(owner, `relay:${workstationId}`, true);
            return { ok: false, stage: 'tynn', refusal: grant };
        }
        const name = await naming;
        this.#options.send(owner, { type: 'step', workstationId, step: 'relay' });
        // A fresh grant for the SAME key before each one expires (genie#1401): the session lasts while the window stays.
        const renew = (): Promise<ConnectGrant> => (relay.signedIn() ? relay.mint(workstationId, pop.publicJwk) : Promise.resolve({ ok: false, reason: 'signed out of Tynn' }));
        // The host key is the one Tynn named with THIS grant, for the life of the session: a renewal's answer never changes it.
        const opened = await relay.open({ relayUrl: grant.relayEndpoint, workstationId, grant: grant.token, hostPublicKey: grant.hostPublicKey, name: typeof name === 'string' && name.trim() !== '' ? name : null, pop, renew });
        if (!opened.ok) {
            this.#options.log(`relay open ${workstationId}: the relay did not reach it: ${opened.reason}`);
            return { ok: false, stage: 'relay', reason: opened.reason };
        }
        const id = `relay_${++this.#nextRelay}`;
        this.#options.log(`relay open ${workstationId}: open (${id})`);
        const channel: RelayChannel = { id, owner, workstationId, key: `relay:${workstationId}`, transport: opened.transport, carrier: opened.transport, machine: null, sites: null, closed: false, left: false };
        this.#relays.set(id, channel);
        opened.transport.onMessage((text) => {
            if (this.#options.mail?.heard(id, text)) return;
            const welcome = channel.machine === null ? frameOf(text) : null;
            // The browser's sites go over a connection the host has let in (Tynn #1261).
            if (welcome?.kind === 'welcome') {
                channel.machine = machineName(welcome.host);
                this.#options.browsers?.letIn(opened.transport);
                this.#options.mail?.joined({ id, workstationId, send: (frame) => { if (!channel.closed) opened.transport.send(frame); } }, welcome);
                this.#options.onMachines?.();
            }
            if (!channel.closed) this.#options.send(owner, { type: 'frame', channel: id, text });
        });
        opened.transport.onClose(() => {
            if (channel.closed) return;
            channel.closed = true;
            this.#relays.delete(id);
            // Lost, not left: one that was let in may come back as itself for a moment.
            if (channel.left) this.#forgetKey(mine);
            if (channel.machine !== null && !channel.left) this.#keepKey(mine, again); else again.discard();
            this.#options.mail?.left(id);
            this.#options.onMachines?.();
            this.#options.send(owner, { type: 'closed', channel: id, reason: opened.transport.closedBecause() });
        });
        // A page of its sites still open in the browser loads again on this connection (Tynn #1261).
        void this.#options.browsers?.joined(channel.key, opened.transport).catch((error: unknown) => this.#options.log(`relay ${workstationId}: no door for its browser: ${error instanceof Error ? error.message : String(error)}`));
        return { ok: true, channel: id };
    }

    /** Whether a window here has that workstation open over the relay now: the person is connected to it (P9). */
    connectedTo(workstationId: string): boolean {
        for (const r of this.#relays.values()) if (r.workstationId === workstationId && !r.closed) return true;
        return false;
    }

    /** The machines that let a window here in, each once, with its sites as the last window to say them said (Tynn #1078). */
    machines(): BrowserMachine[] {
        const by = new Map<string, BrowserMachine & { said: boolean }>();
        for (const r of this.#browsed()) {
            if (r.machine === null || (r.sites === null && by.get(r.key)?.said)) continue;
            const none = this.#channels.get(r.id)?.noSites ?? null;
            by.set(r.key, { key: r.key, name: r.machine, hosts: none === null ? r.sites?.hosts ?? [] : [], notice: none ?? r.sites?.notice ?? null, said: r.sites !== null });
        }
        return [...by.values()].map(({ said: _said, ...m }) => m);
    }

    /** The sites of a channel's machine, for the browser's picker: the word of the window that owns the channel. */
    browserSites(owner: string, id: string, hosts: unknown, notice: unknown): void {
        const r = this.#browsedBy(owner, id);
        if (!r) return;
        r.sites = machineSites(hosts, notice);
        this.#options.onMachines?.();
    }

    /** Agent mail with the machine a channel visits (Tynn #1268), for the window that owns the channel; null = none there. */
    agentMail(owner: string, id: string, change?: unknown): Promise<VisitMail | null> {
        const r = this.#relays.get(id);
        if (!r || r.owner !== owner || r.closed || !this.#options.mail) return Promise.resolve(null);
        return this.#options.mail.state(id, change);
    }

    /** The browser's door to a machine that let a window here in (Tynn #1078); null = none is connected to it. */
    async doorTo(key: string): Promise<{ port: number; ca: string | null } | null> {
        const r = this.#browsed(key).filter((c) => c.machine !== null).at(-1);
        if (!r || !this.#options.browsers) return null;
        const via = await this.#options.browsers.connect(key, r.carrier);
        return { port: via.port(), ca: via.ca() };
    }

    /** The browser's door to a channel's machine: its port and that host's CA, as now (Tynn #552). */
    async browserVia(owner: string, id: string): Promise<{ ok: true; key: string; port: number; ca: string | null } | { ok: false; reason: string }> {
        const r = this.#browsedBy(owner, id);
        if (!r) return { ok: false, reason: 'This window is not connected to its workstation right now. Reconnect, then open the browser again.' };
        if (!this.#options.browsers) return { ok: false, reason: 'this Genie opens no browser doors' };
        const via = await this.#options.browsers.connect(r.key, r.carrier);
        return { ok: true, key: r.key, port: via.port(), ca: via.ca() };
    }

    open(owner: string, url: string): Promise<DeviceLinkOpened> {
        if (!isDeviceUrl(url)) return Promise.resolve({ ok: false, reason: 'another machine is reached over ws:// or wss://' });
        return new Promise((resolve) => {
            let socket: DeviceSocket;
            try {
                socket = this.#options.socket(url);
            } catch (error) {
                resolve({ ok: false, reason: `could not reach ${url}: ${error instanceof Error ? error.message : String(error)}` });
                return;
            }
            let settled = false;
            const timer = setTimeout(() => {
                failed(`${url} did not answer`);
                socket.close();
            }, this.#options.dialTimeoutMs ?? DEFAULT_DIAL_TIMEOUT_MS);
            timer.unref?.();
            const failed = (reason: string): void => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
                resolve({ ok: false, reason });
            };
            socket.onerror = () => failed(`could not reach ${url}`);
            socket.onclose = () => failed(`could not reach ${url}`);
            socket.onopen = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve({ ok: true, channel: this.#adopt(owner, url, socket) });
            };
        });
    }

    #adopt(owner: string, url: string, socket: DeviceSocket): string {
        const id = `device_${++this.#next}`;
        const streams = memberSiteStreams((reqId, frame) => { if (!channel.closed) socket.send(siteText(reqId, frame)); });
        const ends = new Set<() => void>();
        const carrier: SiteTransport = {
            // Before the welcome nothing is said to it but the hello; an older Genie there would never answer.
            openSite: (host) => (channel.closed || channel.machine === null
                ? Promise.resolve({ ok: false, reason: 'not connected to the host' })
                : channel.noSites !== null ? Promise.resolve({ ok: false, reason: channel.noSites }) : streams.open(host)),
            onClose: (l) => { ends.add(l); return () => { ends.delete(l); }; },
        };
        const channel: Channel = { id, owner, url, socket, key: directKey(url), carrier, machine: null, sites: null, streams, ends, noSites: null, hello: 'waiting', outbound: [], welcomed: false, inbound: null, closed: false };
        this.#channels.set(id, channel);
        socket.onmessage = (ev) => { if (typeof ev.data === 'string') this.#heard(channel, ev.data); };
        // An error that ends a socket gives `error` with no `close` (ws-transport.ts measured it), so either one is the end, once.
        socket.onclose = (ev) => this.#end(channel, (ev as { code?: unknown } | null)?.code === 1009 ? TOO_LARGE_THERE : null);
        socket.onerror = (ev) => this.#end(channel, errorWords(ev));
        return id;
    }

    send(owner: string, id: string, text: string): void {
        const relay = this.#relays.get(id);
        if (relay) {
            if (relay.owner !== owner || relay.closed) return;
            // Agent mail is this host's to send, never a window's (Tynn #1268). Read only when a frame may be one.
            const call = /"(?:guestmail|xstation)\./.test(text) ? frameOf(text) : null;
            if (call?.kind === 'call' && typeof call.method === 'string' && /^(?:guestmail|xstation)\./.test(call.method)) {
                this.#options.send(owner, { type: 'frame', channel: id, text: JSON.stringify({ kind: 'result', id: call.id, ok: false, reason: 'agent mail is sent by Genie, never by a window' }) });
                return;
            }
            relay.transport.send(text);
            return;
        }
        const channel = this.#channels.get(id);
        if (!channel || channel.owner !== owner || channel.closed) return;
        if (channel.hello === 'sent') { channel.socket.send(text); return; }
        if (channel.hello === 'reading-keychain') { channel.outbound.push(text); return; }
        const message = frameOf(text);
        const auth = message?.kind === 'hello' ? frameOf(JSON.stringify(message.auth ?? null)) : null;
        if (!message || !auth || (auth.kind !== 'pin' && auth.kind !== 'saved')) {
            this.#shut(channel, 'a window says a PIN or asks for the saved hello, and nothing else first');
            return;
        }
        if (auth.kind === 'pin') {
            channel.hello = 'sent';
            channel.socket.send(text);
            return;
        }
        channel.hello = 'reading-keychain';
        void this.#options.tokens.tokenFor(channel.url).then((read) => {
            if (channel.closed) return;
            if (read.kind !== 'value') {
                this.#shut(channel, read.kind === 'missing' ? PIN_NEEDED : `this machine's keychain could not be read, so nothing was said to that machine: ${read.reason}`);
                return;
            }
            channel.hello = 'sent';
            channel.socket.send(JSON.stringify({ ...message, auth: { kind: 'token', token: read.value, ...(typeof auth.label === 'string' ? { label: auth.label } : typeof message.label === 'string' ? { label: message.label } : {}) } }));
            for (const held of channel.outbound.splice(0)) channel.socket.send(held);
        });
    }

    close(owner: string, id: string): void {
        const relay = this.#relays.get(id);
        if (relay) { if (relay.owner === owner) { relay.left = true; relay.transport.close(); } return; }
        const channel = this.#channels.get(id);
        if (channel && channel.owner === owner) this.#shut(channel, null);
    }

    /** The person disconnected from that machine. With another window here still connected to it, it is not left. */
    leave(owner: string, url: string): void {
        const key = machineKey(url);
        if (key !== null && this.#browsed(key).length === 0) this.#left(owner, key, false);
    }

    #left(owner: string, key: string, removed: boolean): void {
        this.#options.send(owner, { type: 'left', key, removed });
    }

    dropOwner(owner: string): void {
        for (const channel of [...this.#channels.values()]) if (channel.owner === owner) this.#shut(channel, null);
        for (const relay of [...this.#relays.values()]) if (relay.owner === owner) { relay.left = true; relay.transport.close(); }
        for (const lost of [...this.#lost.keys()]) if ((JSON.parse(lost) as string[])[0] === owner) this.#forgetKey(lost);
    }

    /** That machine let this connection in: it is in the browser's list, and its sites travel here if its Genie can (Tynn #1078). */
    #letIn(channel: Channel, welcome: Record<string, unknown>): void {
        channel.machine = machineName(welcome.host);
        const can = Array.isArray(welcome.capabilities) && welcome.capabilities.some((c) => typeof c === 'string' && parseCapability(c)?.name === CAP_DIRECT_SITES);
        channel.noSites = can ? null : `The Genie on ${channel.machine} needs the update before its sites open here.`;
        this.#options.browsers?.letIn(channel.carrier);
        // A page of its sites still open in the browser loads again on this connection.
        void this.#options.browsers?.joined(channel.key, channel.carrier).catch((error: unknown) => this.#options.log(`device link: no door for the browser: ${error instanceof Error ? error.message : String(error)}`));
        this.#options.onMachines?.();
    }

    #heard(channel: Channel, text: string): void {
        if (channel.closed) return;
        if (isSiteText(text)) {
            const site = readSiteText(text);
            if (site) channel.streams.receive(site.reqId, site.frame);
            return;
        }
        if (saysNotPaired(text)) this.#left(channel.owner, channel.key, true);
        if (channel.inbound) { channel.inbound.push(text); return; }
        if (channel.welcomed) { this.#deliver(channel, text); return; }
        const message = frameOf(text);
        if (message?.kind !== 'welcome') { this.#deliver(channel, text); return; }
        channel.welcomed = true;
        this.#letIn(channel, message);
        const { token, ...rest } = message;
        const heard = JSON.stringify(rest);
        if (typeof token !== 'string' || token.length === 0) { this.#deliver(channel, heard); return; }
        const held: string[] = [];
        channel.inbound = held;
        void this.#options.tokens.remember(channel.url, token).then(
            (kept) => { if (!kept.ok) this.#options.log(`device link: ${channel.url} paired, and this machine's keychain would not keep it: ${kept.reason}`); },
            (error: unknown) => { this.#options.log(`device link: ${channel.url} paired, and this machine's keychain would not keep it: ${error instanceof Error ? error.message : String(error)}`); },
        ).then(() => {
            channel.inbound = null;
            this.#deliver(channel, heard);
            for (const later of held) this.#deliver(channel, later);
        });
    }

    #deliver(channel: Channel, text: string): void {
        if (!channel.closed) this.#options.send(channel.owner, { type: 'frame', channel: channel.id, text });
    }

    /** We end it: tell the window why, and close the socket. */
    #shut(channel: Channel, reason: string | null): void {
        if (channel.closed) return;
        this.#end(channel, reason);
        channel.socket.close();
    }

    #end(channel: Channel, reason: string | null): void {
        if (channel.closed) return;
        channel.closed = true;
        this.#channels.delete(channel.id);
        channel.streams.end(reason ?? 'the connection to that machine closed');
        for (const l of [...channel.ends]) l();
        if (channel.machine !== null) this.#options.onMachines?.();
        if (reason) this.#options.log(`device link: ${channel.url}: ${reason}`);
        this.#options.send(channel.owner, { type: 'closed', channel: channel.id, reason });
    }

    /** What a window may ask, over the link. No method here returns a token. */
    async call(owner: string, method: string, args: readonly unknown[]): Promise<unknown> {
        switch (method) {
            case 'open': return this.open(owner, String(args[0] ?? ''));
            case 'openRelay': return this.openRelay(owner, String(args[0] ?? ''));
            case 'browserVia': return this.browserVia(owner, String(args[0] ?? ''));
            // genie.relay-member's health (genie-catalog.ts): signed in to Tynn, and the relay connections open here.
            case 'relayHealth': return { signedIn: this.#options.relay?.signedIn() ?? false, open: this.#relays.size };
            case 'send': this.send(owner, String(args[0] ?? ''), String(args[1] ?? '')); return true;
            case 'close': this.close(owner, String(args[0] ?? '')); return true;
            case 'hosts': return this.#options.tokens.hosts();
            case 'forget': {
                const url = String(args[0] ?? '');
                const { ok } = await this.#options.tokens.forget(url);
                const key = machineKey(url);
                if (key !== null) this.#left(owner, key, false);
                return ok;
            }
            case 'adopt': {
                const url = args[0];
                const token = args[1];
                if (!isDeviceUrl(url) || typeof token !== 'string' || token.length === 0) return false;
                return (await this.#options.tokens.remember(url, token)).ok;
            }
            default: throw new Error(`The device link has no ${method}.`);
        }
    }
}
