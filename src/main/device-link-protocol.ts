import { FrameJoiner, framePieces } from '../core/device-frames.js';
import type { VisitMail } from '../core/guest-mail.js';
import { isGenHost } from './relay-site.js';
import { DEVICE_FRAME_LIMIT_BYTES, type DeviceLinkEvent, type DeviceLinkOpened, type RelayOpened } from './device-link-service.js';

/**
 * A REMOTE WINDOW'S TRANSPORT TO ANOTHER MACHINE, ON THE ONE PROTOCOL (Tynn #941, client/host split step 2f-2). A client is
 * a dumb terminal: the socket to another machine (a device socket, or a Tynn workstation's relay) is genie-host's device
 * link (device-link-service.ts), and the window reaches it over ITS OWN protocol connection, `deviceLink.open` /
 * `openRelay` / `send` / `close` / `openBrowser`. The owner of what a call opens is that connection: only it may use or
 * close it, it hears its frames alone (`local-device`, RemoteHost eventTo), and what it opened closes when it goes.
 *
 * - Nothing here judges this machine's role (Tynn #423): the host dials another machine, and a relay open Tynn refused
 *   is said in Tynn's own words. Tynn decides who gets a grant; the host at the other end decides whom it admits.
 * - A frame crosses the window's door in pieces, both ways (core/device-frames.ts): joined here before the socket hears
 *   it, and cut here before the window does.
 * - `browserSites`: the sites of the machine the caller's channel reaches, for the browser's picker (Tynn #1078).
 * - `leave`: the person disconnected from the machine at that address; a connection that only closed is not that.
 * - `agentMail`: which of this computer's agents may write to those of the machine the channel visits (Tynn #1268).
 * - The relay browser: THIS machine's Genie browser on the caller's own relay channel's workstation, opened by genie-host
 *   with that workstation's door; the door moving reaches the browser from here, never through a window.
 */
export interface DeviceLinkProtocolPorts {
    readonly link: {
        open(owner: string, url: string): Promise<DeviceLinkOpened>;
        openRelay(owner: string, workstationId: string): Promise<RelayOpened>;
        send(owner: string, channel: string, text: string): void;
        close(owner: string, channel: string): void;
        leave(owner: string, url: string): void;
        dropOwner(owner: string): void;
        browserSites(owner: string, channel: string, hosts: unknown, notice: unknown): void;
        agentMail(owner: string, channel: string, change?: unknown): Promise<VisitMail | null>;
        browserVia(owner: string, channel: string): Promise<{ ok: true; key: string; port: number; ca: string | null } | { ok: false; reason: string }>;
    };
    /** Genie's browser process's `open` (browser-service.ts): [address, activation, remote, anchor]. */
    readonly openBrowser: (args: unknown[]) => Promise<unknown>;
    /** A relay workstation's browser door moved, or learned that host's CA: the browser's to hear (browser-service.ts). */
    readonly remoteVia: (key: string, port: number, ca: string | null) => void;
    /** A relay workstation did not open a site, and why (Tynn #1261): the browser's to show, never a window's. */
    readonly remoteRefused: (key: string, host: string, reason: string) => void;
    /** The person left that machine, or this device was `removed` there (Tynn #1078): the browser ends its logins. */
    readonly remoteLeft: (key: string, removed: boolean) => void;
}

/** What a window is told of its channels: a frame's piece (`more` until its last), a close, a relay's step. */
export type DeviceLinkPush =
    | { readonly type: 'frame'; readonly channel: string; readonly text: string; readonly more?: true }
    | { readonly type: 'closed'; readonly channel: string; readonly reason: string | null }
    | { readonly type: 'step'; readonly workstationId: string; readonly step: 'relay' };

export interface DeviceLinkProtocol {
    /** `owner`: the calling protocol connection. */
    call(owner: string, method: string, args: readonly unknown[]): Promise<unknown>;
    /** That connection went: everything it opened closes. */
    dropOwner(owner: string): void;
    /** What the device link said, as the owning window hears it: a frame in pieces, nothing of a moved browser door. */
    events(event: DeviceLinkEvent): DeviceLinkPush[];
}

const NOT_A_DEVICE = 'another machine is reached over ws:// or wss://';
const TITLE_MAX = 200;
const NOTICE_MAX = 400;

/** The asking window's place on screen, cosmetic: where the browser window opens over it (Tynn #739). */
function anchorOf(raw: unknown): { x: number; y: number; width: number; height: number } | null {
    const a = raw as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
    if (!a || typeof a !== 'object') return null;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);
    const x = n(a.x), y = n(a.y), width = n(a.width), height = n(a.height);
    return x === null || y === null || width === null || height === null || width <= 0 || height <= 0 ? null : { x, y, width, height };
}

export function deviceLinkProtocol(ports: DeviceLinkProtocolPorts): DeviceLinkProtocol {
    // Each owner's channels' half-sent frames, kept apart: `<owner>\u0000<channel>`.
    const joiner = new FrameJoiner(DEVICE_FRAME_LIMIT_BYTES);
    const key = (owner: string, channel: string) => `${owner}\u0000${channel}`;
    return {
        async call(owner, method, args) {
            switch (method) {
                case 'open': {
                    const url = args[0];
                    if (typeof url !== 'string' || !/^wss?:\/\/./i.test(url)) return { ok: false, reason: NOT_A_DEVICE };
                    return ports.link.open(owner, url);
                }
                case 'openRelay': {
                    const opened = await ports.link.openRelay(owner, String(args[0] ?? ''));
                    if (opened.ok || !('refusal' in opened)) return opened;
                    // Where it failed (core/relay-connect.ts): Tynn's way in, in Tynn's words.
                    return { ok: false, reason: opened.refusal.reason, stage: 'tynn', ...(opened.refusal.accessEnded ? { over: true } : {}), ...(opened.refusal.refusedByTynn ? { refused: true } : {}), ...(opened.refusal.unanswered ? { unanswered: true } : {}), ...(opened.refusal.signIn ? { signIn: true } : {}) };
                }
                case 'send': {
                    const channel = String(args[0] ?? '');
                    const joined = joiner.add(key(owner, channel), String(args[1] ?? ''), args[2] === true);
                    if (joined === null) return true;
                    if (!joined.ok) { ports.link.close(owner, channel); return { ok: false, reason: joined.reason }; }
                    ports.link.send(owner, channel, joined.text);
                    return true;
                }
                case 'close': {
                    const channel = String(args[0] ?? '');
                    joiner.drop(key(owner, channel));
                    ports.link.close(owner, channel);
                    return true;
                }
                case 'leave':
                    ports.link.leave(owner, String(args[0] ?? ''));
                    return true;
                case 'browserSites': {
                    ports.link.browserSites(owner, String(args[0] ?? ''), args[1], (args[2] as { notice?: unknown } | null | undefined)?.notice);
                    return true;
                }
                case 'agentMail':
                    return ports.link.agentMail(owner, String(args[0] ?? ''), args[1]);
                case 'openBrowser': {
                    const channel = String(args[0] ?? '');
                    const via = await ports.link.browserVia(owner, channel);
                    if (!via.ok) return { ok: false, error: via.reason };
                    const address = typeof args[1] === 'string' ? args[1] : null;
                    const hosts = Array.isArray(args[2]) ? args[2].filter(isGenHost) : [];
                    const view = (args[3] ?? {}) as { title?: unknown; newWindow?: unknown; anchor?: unknown; machine?: unknown; notice?: unknown };
                    const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null);
                    const [machine, notice] = [text(view.machine, TITLE_MAX), text(view.notice, NOTICE_MAX)];
                    const title = typeof view.title === 'string' && view.title.trim() !== '' ? view.title.slice(0, TITLE_MAX) : 'another workstation';
                    try {
                        await ports.openBrowser([address, 'user-gesture', { key: via.key, title, port: via.port, ca: via.ca, hosts, ...(machine !== null ? { machine } : {}), ...(notice !== null ? { notice } : {}) }, anchorOf(view.anchor), ...(view.newWindow === true ? [true] : [])]);
                        return { ok: true };
                    } catch (error) {
                        return { ok: false, error: error instanceof Error ? error.message : String(error) };
                    }
                }
                default:
                    throw new Error(`the device link has no ${method}`);
            }
        },
        dropOwner(owner) {
            joiner.dropPrefix(`${owner}\u0000`);
            ports.link.dropOwner(owner);
        },
        events(event) {
            if (event.type === 'via') {
                ports.remoteVia(event.key, event.port, event.ca);
                return [];
            }
            if (event.type === 'siteRefused') {
                ports.remoteRefused(event.key, event.host, event.reason);
                return [];
            }
            if (event.type === 'left') {
                ports.remoteLeft(event.key, event.removed);
                return [];
            }
            if (event.type === 'closed') return [{ type: 'closed', channel: event.channel, reason: event.reason }];
            if (event.type === 'step') return [{ type: 'step', workstationId: event.workstationId, step: event.step }];
            const pieces = framePieces(event.text);
            return pieces.map((text, i) => (i < pieces.length - 1 ? { type: 'frame' as const, channel: event.channel, text, more: true as const } : { type: 'frame' as const, channel: event.channel, text }));
        },
    };
}

