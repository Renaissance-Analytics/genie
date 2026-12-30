import { genSiteName } from '../core/site-reach.js';
import { isOtherMachine, type BrowserMachine } from '../core/browser-machines.js';
import { isCookieMessage, type CookieMessage } from '../core/cookie-sync.js';

/**
 * THE GENIE BROWSER'S PROCESS, AS THE HOST SEES IT (the host split, P2b; decision 5). The window and the browser never talk
 * directly: each is a client of the host, so either can go without the other. genie-host says what the browser needs of its
 * own front door (its port, Genie's CA, the hosts and each site's workspace: `door`, Tynn #1046 D2), with or without a
 * window; a window says only how to start the browser (its launch, which only an installed Genie knows) and what to open.
 * What comes before a browser has linked is held here, bounded. Nothing here is secret: a CA certificate, a port and site names.
 */

export interface BrowserFacts {
    readonly frontDoorPort: number;
    readonly caPem: string | null;
    readonly hosts: readonly string[];
    /** Each site's workspace: its logins are in that workspace's store. */
    readonly workspaceOf: Readonly<Record<string, string>>;
    /** Each host's label: its workspace's name (core/browser-sites.ts), so a chip never reads an id. Absent from an older host. */
    readonly siteLabels?: Readonly<Record<string, string>>;
    /** How to start the browser's process: the window knows the install; the host may run from a copy of it (P6). Absent until a window has said it. */
    readonly launch?: BrowserLaunch;
}

export interface BrowserLaunch { readonly file: string; readonly args: readonly string[] }

/** What genie-host says of its own front door (Tynn #1046 D2): every fact a browser needs but how to start it. */
export type BrowserDoor = Omit<BrowserFacts, 'launch'>;

export type { SyncedCookie } from '../core/cookie-sync.js';

/** A page in the browser's process, as the `pages` tool needs to read it. */
export interface BrowserPage {
    readonly id: string;
    readonly url: string;
    readonly title: string;
    readonly revision: number;
}

export type BrowserActivation = 'user-gesture' | 'background';

/** Another workstation's browser window: its door here, and which sites it may show (one window and session per key). */
export interface BrowserRemote {
    readonly key: string;
    readonly title: string;
    readonly port: number;
    readonly ca: string | null;
    readonly hosts: readonly string[];
    /** That machine's name, for the words a refusal is shown in (Tynn #1261); absent = `title`. */
    readonly machine?: string;
    /** Why none of its sites opens over this link, shown in the browser; absent = nothing to say. */
    readonly notice?: string;
}

function browserRemote(raw: unknown): BrowserRemote {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof BrowserRemote, unknown>>;
    const fine = isOtherMachine(r.key) && typeof r.title === 'string' && typeof r.port === 'number'
        && (typeof r.ca === 'string' || r.ca === null) && Array.isArray(r.hosts) && r.hosts.every((h) => typeof h === 'string');
    if (!fine) throw new Error('that is not another workstation to browse');
    return { key: r.key as string, title: r.title as string, port: r.port as number, ca: r.ca as string | null, hosts: r.hosts as string[], ...(typeof r.machine === 'string' ? { machine: r.machine } : {}), ...(typeof r.notice === 'string' ? { notice: r.notice } : {}) };
}

/** The Genie window that asked for the browser, in screen coordinates: where the browser window opens (Tynn #739). */
export interface BrowserAnchor {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/** An anchor as it came over the link: kept only when it is a rectangle in numbers, else dropped (never a refusal). */
export function browserAnchor(raw: unknown): BrowserAnchor | undefined {
    if (typeof raw !== 'object' || raw === null) return undefined;
    const r = raw as Partial<Record<keyof BrowserAnchor, unknown>>;
    const n = [r.x, r.y, r.width, r.height];
    if (!n.every((v) => typeof v === 'number' && Number.isFinite(v)) || (r.width as number) <= 0 || (r.height as number) <= 0) return undefined;
    return { x: Math.round(r.x as number), y: Math.round(r.y as number), width: Math.round(r.width as number), height: Math.round(r.height as number) };
}

export type BrowserEvent =
    | { readonly kind: 'facts'; readonly facts: BrowserFacts }
    /** Whether a window holds the front door. With none, `.gen` pages cannot load until P5 moves the door to the host. */
    | { readonly kind: 'door'; readonly up: boolean }
    /** `url` null: the browser with its first site. */
    | { readonly kind: 'open'; readonly url: string | null; readonly activation: BrowserActivation; readonly remote?: BrowserRemote; readonly anchor?: BrowserAnchor; /** In a new window, whatever is open (Tynn #1078). */ readonly newWindow?: true }
    /** Another workstation's door moved, or learned that host's CA: its window's session reads it live. */
    | { readonly kind: 'remoteVia'; readonly key: string; readonly port: number; readonly ca: string | null }
    /** The workstations connected now, for the picker (Tynn #1078). */
    | { readonly kind: 'machines'; readonly machines: readonly BrowserMachine[] }
    /** Another workstation did not open a site, and why (Tynn #1261). */
    | { readonly kind: 'remoteRefused'; readonly key: string; readonly host: string; readonly reason: string }
    /** The person left another machine, or this device was `removed` there (Tynn #1078). */
    | { readonly kind: 'remoteLeft'; readonly key: string; readonly removed: boolean }
    /** The sites being opened in the person's own browser now (Tynn #1285). Only to a browser that asked for it. */
    | { readonly kind: 'opening'; readonly hosts: readonly string[] }
    | { readonly kind: 'pages'; readonly pages: readonly BrowserPage[] }
    /** A panel's site, alone in its own window (the owner: "a single site ux"). */
    | { readonly kind: 'openSingle'; readonly panelKey: string; readonly url: string }
    | { readonly kind: 'closeSingle'; readonly panelKey: string }
    | { readonly kind: 'poppedBack'; readonly panelKey: string }
    /** One workspace's cookie, between its two stores. Relayed, never kept. */
    | { readonly kind: 'cookies'; readonly from: string; readonly workspaceId: string; readonly message: CookieMessage }
    | { readonly kind: 'cookiesWanted'; readonly from: string; readonly workspaceId: string }
    | { readonly kind: 'browserUp'; readonly up: boolean }
    /** A call into a page, for the browser to run and answer with `pageReply`. */
    | { readonly kind: 'pageCall'; readonly requestId: string; readonly pageId: string; readonly method: string; readonly args: readonly unknown[] }
    /** The host is ending on purpose, and the browser ends with it: an installer needs the binary free. */
    | { readonly kind: 'quit' };

const HELD_LIMIT = 20;
/** A browser started and not linked by then is started again. */
const START_PATIENCE_MS = 20_000;
const PAGE_CALL_LIMIT_MS = 30_000;

/** A window's publish: how to start the browser, and nothing else (the front door is genie-host's own, Tynn #1046 D2). */
function launchOf(value: unknown): BrowserLaunch | null {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== 'launch') return null;
    const l = (value as { launch?: Partial<BrowserLaunch> }).launch;
    return l && typeof l.file === 'string' && Array.isArray(l.args) && l.args.every((a) => typeof a === 'string') ? { file: l.file, args: [...l.args] } : null;
}

export interface BrowserServicePorts {
    /** `null`: no window has said how, and `startsWithoutLaunch` said the starter needs no word from one. */
    readonly startBrowser?: (launch: BrowserLaunch | null) => void;
    /**
     * Whether the Browser can be started with no window's launch now: genie-host's launcher is reachable, and it starts the
     * Browser's verified build itself (Tynn #1058). A host no client window has spoken to (restarted with the UI closed,
     * started alone at logon) then still opens the Browser the tray asks for. Absent = a window's launch is needed.
     */
    readonly startsWithoutLaunch?: () => boolean;
    /** Why this host has no Genie browser (P10.1d: plain Node, no Electron to start it with). Absent = it has one. */
    readonly unavailable?: string;
    readonly now?: () => number;
    /** The door to a connected machine, by its key, made when there is none (Tynn #1078); null = it is not connected. */
    readonly remoteDoor?: (key: string) => Promise<{ port: number; ca: string | null } | null>;
    /**
     * Tynn #1103: make a Genie site reachable from the person's normal browser (site-reach-open.ts: the #743 setup when one
     * is due) and answer its URL; the Genie browser's process opens it. Absent = this host has no hosting.
     */
    readonly openInYourBrowser?: (host: string) => Promise<string>;
}

export class BrowserService {
    readonly #ports: BrowserServicePorts;
    #startedAt: number | null = null;
    readonly #listeners = new Set<(event: BrowserEvent) => void>();
    /** genie-host's own front door, as it last said it; null until it has (no hosting: never). */
    #door: BrowserDoor | null = null;
    /** How to start the browser, as a window last said it. */
    #launch: BrowserLaunch | null = null;
    #browser: string | null = null;
    #machines: readonly BrowserMachine[] = [];
    #opening: readonly string[] = [];
    /** The linked browser asked what is being opened, so it knows the event: one from before it takes what it does not know for a page to open. */
    #hearsOpening = false;
    #held: Array<Extract<BrowserEvent, { kind: 'open' | 'openSingle' }>> = [];
    readonly #popped = new Map<string, string>();
    #pages: readonly BrowserPage[] = [];
    readonly #calls = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    #nextCall = 1;

    constructor(ports: BrowserServicePorts = {}) {
        this.#ports = ports;
    }

    /** Something is waiting for a browser and none is linked: start one, not twice while one is on its way. */
    #startIfWanted(): void {
        if (this.#ports.unavailable !== undefined || this.#browser !== null || this.#held.length === 0 || this.#door === null || !this.#ports.startBrowser) return;
        if (this.#launch === null && !this.#ports.startsWithoutLaunch?.()) return;
        const now = (this.#ports.now ?? Date.now)();
        if (this.#startedAt !== null && now - this.#startedAt < START_PATIENCE_MS) return;
        this.#startedAt = now;
        this.#ports.startBrowser(this.#launch);
    }

    /** Whether the Genie Browser's own process is linked now (the launcher's count of what runs, Tynn #1058 L5). */
    get up(): boolean {
        return this.#browser !== null;
    }

    onEvent(listener: (event: BrowserEvent) => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #emit(event: BrowserEvent): void {
        for (const listener of [...this.#listeners]) listener(event);
    }

    /** genie-host's own front door, said by genie-host with or without a window (Tynn #1046 D2). */
    door(door: BrowserDoor): void {
        if (this.#door !== null && JSON.stringify(this.#door) === JSON.stringify(door)) return;
        const wasDown = this.#door === null;
        this.#door = door;
        this.#emit({ kind: 'facts', facts: this.#facts() });
        if (wasDown) this.#emit({ kind: 'door', up: true });
        this.#startIfWanted();
    }

    /** The workstations connected now (Tynn #1078), as genie-host's device link says them. */
    machines(machines: readonly BrowserMachine[]): void {
        if (JSON.stringify(this.#machines) === JSON.stringify(machines)) return;
        this.#machines = machines;
        this.#emit({ kind: 'machines', machines });
    }

    /** The sites being opened in the person's own browser, whichever window asked (Tynn #1285). */
    opening(hosts: readonly string[]): void {
        if (JSON.stringify(this.#opening) === JSON.stringify(hosts)) return;
        this.#opening = hosts;
        if (this.#hearsOpening) this.#emit({ kind: 'opening', hosts });
    }

    /** What a browser is given: genie-host's door, with the launch when a window has said it. */
    #facts(): BrowserFacts {
        return { ...this.#door!, ...(this.#launch ? { launch: this.#launch } : {}) };
    }

    /** `from`: the connection that asked, so the browser's going can be told from a window's. */
    async call(method: string, args: readonly unknown[], from: string): Promise<unknown> {
        switch (method) {
            case 'publish': {
                // A window says how to start the browser, and only that: the front door is genie-host's (Tynn #1046 D2).
                const launch = launchOf(args[0]);
                if (!launch) throw new Error('a window says only how to start the browser ({ launch }); the front door is Genie’s host’s own');
                this.#launch = launch;
                this.#startIfWanted();
                return null;
            }
            case 'open': {
                if (this.#ports.unavailable !== undefined) throw new Error(this.#ports.unavailable);
                if (typeof args[0] !== 'string' && args[0] !== null && args[0] !== undefined) throw new Error('an address to open has to be text');
                // `null` too: an absent remote before an anchor travels the link as null.
                const remote = args[2] === undefined || args[2] === null ? undefined : browserRemote(args[2]);
                // The Genie window that asked: where the browser window opens (Tynn #739).
                const anchor = browserAnchor(args[3]);
                const event = { kind: 'open' as const, url: args[0] ?? null, activation: args[1] === 'user-gesture' ? 'user-gesture' as const : 'background' as const, ...(remote ? { remote } : {}), ...(anchor ? { anchor } : {}), ...(args[4] === true ? { newWindow: true as const } : {}) };
                if (this.#browser === null) {
                    this.#held.push(event);
                    if (this.#held.length > HELD_LIMIT) this.#held.shift();
                    this.#startIfWanted();
                    return { browserUp: false };
                }
                this.#emit(event);
                return { browserUp: true };
            }
            case 'remoteVia': {
                const [key, port, ca] = args;
                if (typeof key !== 'string' || typeof port !== 'number' || (typeof ca !== 'string' && ca !== null)) throw new Error('that is not a door to another workstation');
                if (this.#browser === null) this.#held = this.#held.map((e) => (e.kind === 'open' && e.remote?.key === key ? { ...e, remote: { ...e.remote, port, ca } } : e));
                else this.#emit({ kind: 'remoteVia', key, port, ca });
                return null;
            }
            case 'remoteDoor': {
                if (from !== this.#browser) throw new Error('only the linked browser asks for a door to another workstation');
                const key = args[0];
                if (!isOtherMachine(key)) throw new Error('that is not another workstation to browse');
                return await this.#ports.remoteDoor?.(key) ?? null;
            }
            case 'remoteRefused': {
                const [key, name, reason] = args;
                const host = genSiteName(name);
                if (!isOtherMachine(key) || host === null || typeof reason !== 'string') throw new Error('that is not a site another workstation refused');
                // With no browser linked there is no tab to say it in.
                if (this.#browser !== null) this.#emit({ kind: 'remoteRefused', key, host, reason });
                return null;
            }
            case 'remoteLeft': {
                if (!isOtherMachine(args[0]) || typeof args[1] !== 'boolean') throw new Error('that is not another workstation to leave');
                // With no browser linked nothing holds a login of it: they are in the browser's memory.
                if (this.#browser !== null) this.#emit({ kind: 'remoteLeft', key: args[0], removed: args[1] });
                return null;
            }
            case 'register': {
                if (this.#browser === null) this.#emit({ kind: 'browserUp', up: true });
                this.#browser = from;
                this.#hearsOpening = false;
                this.#startedAt = null;
                const held = this.#held;
                this.#held = [];
                for (const event of held) this.#emit(event);
                return { facts: this.#door ? this.#facts() : null, doorUp: this.#door !== null, ...(this.#machines.length > 0 ? { machines: this.#machines } : {}) };
            }
            case 'cookies': {
                if (!isCookieMessage(args[1])) throw new Error('only a .gen cookie crosses');
                this.#emit({ kind: 'cookies', from, workspaceId: String(args[0]), message: args[1] });
                return null;
            }
            case 'browserUp':
                return this.#browser !== null;
            case 'whoami':
                return from;
            case 'cookiesWanted':
                this.#emit({ kind: 'cookiesWanted', from, workspaceId: String(args[0]) });
                return null;
            case 'popOut': {
                if (this.#ports.unavailable !== undefined) throw new Error(this.#ports.unavailable);
                const [panelKey, host] = [String(args[0]), String(args[1]).toLowerCase()];
                if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.gen$/.test(host)) throw new Error('that is not a Genie site');
                this.#popped.set(panelKey, host);
                const event = { kind: 'openSingle' as const, panelKey, url: `https://${host}/` };
                if (this.#browser === null) {
                    this.#held.push(event);
                    if (this.#held.length > HELD_LIMIT) this.#held.shift();
                    this.#startIfWanted();
                    return { browserUp: false };
                }
                this.#emit(event);
                return { browserUp: true };
            }
            case 'openInYourBrowser': {
                const host = genSiteName(args[0]);
                if (host === null) throw new Error('that is not a Genie site');
                if (!this.#ports.openInYourBrowser) throw new Error('this Genie serves no sites');
                return this.#ports.openInYourBrowser(host);
            }
            case 'opening': {
                if (from !== this.#browser) throw new Error('only the linked browser asks what is being opened');
                this.#hearsOpening = true;
                return this.#opening;
            }
            case 'popBack': {
                const panelKey = String(args[0]);
                if (!this.#popped.delete(panelKey)) return null;
                this.#held = this.#held.filter((e) => !(e.kind === 'openSingle' && e.panelKey === panelKey));
                this.#emit({ kind: 'closeSingle', panelKey });
                this.#emit({ kind: 'poppedBack', panelKey });
                return null;
            }
            case 'popped':
                return [...this.#popped].map(([panelKey, host]) => ({ panelKey, host }));
            case 'pages': {
                if (from !== this.#browser) throw new Error('only the linked browser says what its pages are');
                this.#pages = Array.isArray(args[0]) ? args[0] as BrowserPage[] : [];
                this.#emit({ kind: 'pages', pages: this.#pages });
                return null;
            }
            case 'pagesNow':
                return this.#pages;
            case 'pageCall': {
                if (this.#ports.unavailable !== undefined) throw new Error(this.#ports.unavailable);
                if (this.#browser === null) throw new Error('the Genie browser is not running');
                const requestId = String(this.#nextCall++);
                return new Promise((resolve, reject) => {
                    const timer = setTimeout(() => { this.#calls.delete(requestId); reject(new Error('the Genie browser did not answer')); }, PAGE_CALL_LIMIT_MS);
                    timer.unref?.();
                    this.#calls.set(requestId, { resolve, reject, timer });
                    this.#emit({ kind: 'pageCall', requestId, pageId: String(args[0]), method: String(args[1]), args: Array.isArray(args[2]) ? args[2] : [] });
                });
            }
            case 'pageReply': {
                if (from !== this.#browser) throw new Error('only the linked browser answers a page call');
                const call = this.#calls.get(String(args[0]));
                if (!call) return null;
                this.#calls.delete(String(args[0]));
                clearTimeout(call.timer);
                if (args[1] === true) call.resolve(args[2]);
                else call.reject(new Error(typeof args[2] === 'string' ? args[2] : 'the page call failed'));
                return null;
            }
            default:
                throw new Error(`the browser service has no ${method}`);
        }
    }

    /** The host is ending. */
    quit(): void {
        this.#emit({ kind: 'quit' });
    }

    /**
     * THE KEYRING WAS UNLOCKED WHILE A GENIE BROWSER RUNS (Tynn story #388): that browser read "locked" at its own start and
     * Electron never reads it again, so it is ended — the next site opened starts a fresh one that can use the keyring.
     * Answers whether one was running.
     */
    restartForKeyring(): boolean {
        if (this.#browser === null) return false;
        this.#emit({ kind: 'quit' });
        return true;
    }

    /** A connection went. Only the browser's own going means there is no browser. */
    dropped(connection: string): void {
        if (this.#browser === connection) {
            this.#browser = null;
            this.#hearsOpening = false;
            this.#emit({ kind: 'browserUp', up: false });
            for (const call of this.#calls.values()) { clearTimeout(call.timer); call.reject(new Error('the Genie browser went away')); }
            this.#calls.clear();
            this.#pages = [];
            this.#emit({ kind: 'pages', pages: [] });
            for (const panelKey of [...this.#popped.keys()]) { this.#popped.delete(panelKey); this.#emit({ kind: 'poppedBack', panelKey }); }
        }
    }
}
