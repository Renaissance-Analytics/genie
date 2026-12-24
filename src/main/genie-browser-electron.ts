import { BrowserWindow, Menu, WebContentsView, app, ipcMain, safeStorage, screen, session, shell, type IpcMainInvokeEvent, type Session } from 'electron';
import { siteRefusalWords } from '../core/shared-sites.js';
import { THIS_COMPUTER, type BrowserMachine } from '../core/browser-machines.js';
import { browserWindowBounds, browserWindowMove, type Rect } from '../core/browser-placement.js';
import { menuAnchor, sitesMenuItems } from '../core/browser-sites.js';
import { loadWindowPage } from './window-pages.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { browserStorePath, storeRefusal, type BrowserStoreSide } from '../core/browser-store.js';
import type { SyncedCookie } from '../core/cookie-sync.js';
import { certificateVerdict, genProxyConfig } from '../core/browser-origins.js';
import { browserTarget, isAllowedBrowserRequest } from '../core/genie-browser.js';
import { browserWindowOptions, overlayColorsOk, TITLE_BAR_HEIGHT } from '../core/window.js';
import { genieWindowIcon } from './app-identity.js';
import { genCertificateVerifier, type PresentedCertificate } from './browser-trust.js';
import { GenieBrowser, NO_DOOR, type BrowserAnswer, type TabViewEvents, type TabViewPort } from './genie-browser-window.js';
import { attachPageNavigation } from './page-navigation-electron.js';
import { bringUp, onceShowable, showWhenReady, type Activation, type ActivationLedger } from '../core/window-activation.js';

/**
 * THE GENIE BROWSER WINDOW — the Electron half (beta.35 item 36; Genie 1's main/testing-browser/index.ts). Everything
 * decidable is in genie-browser-window.ts and core/genie-browser.ts (tested); this file only touches Electron, and its
 * load-bearing lines are source-checked (test/genie-browser-electron-wiring.test.ts):
 *
 * - ONE window, for this machine's sites and those of each Tynn workstation a window here is connected to (Tynn #1078:
 *   its picker says which; it was a window per workstation, step 4), and one for each panel's site on its own —
 *   1200 x 820 (cut to the display's work area), its title bar hidden, placed over the Genie window that asked, on its
 *   display, else on the display under the cursor (Tynn #739: Electron's default is the PRIMARY display's centre); the
 *   chrome (browser.html, its own preload) owns the top, the native buttons drawn over it on Windows and Linux;
 * - its OWN session: `.gen` routed to Genie's front door (the PAC from core), a `.gen` certificate trusted only when
 *   Genie's CA signed it for that name, and every request a page makes cancelled unless it travels secure (Genie 1), or
 *   is a dev server's own http/ws on this machine's loopback (Tynn #741);
 *   Another workstation's tabs get an IN-MEMORY session of that workstation's own: routed to the door that carries its pages over
 *   the relay (remote-browsers.ts), trusting THAT host's CA, as its answer named it — never this machine's;
 * - a WebContentsView per tab, isolated from Node with NO preload — and NOT sandboxed: a sandboxed child view never
 *   receives its renderer's start-up data and the page draws blank (electron#44897; Genie 1 site-view.ts);
 * - DEV SITES ONLY (Tynn #741): a page's new window goes to the brain (a tab, for a dev site) and is denied; a link off
 *   the dev sites is stopped and handed to the brain, which opens it in the person's browser and says so. A fresh window
 *   with no address opens on the welcome page, never on a site the person did not pick (Tynn #740).
 */

export interface GenieBrowserWindowOptions {
    /** The main bundle's directory (the renderer's files are beside it). */
    readonly here: string;
    readonly preload: string;
    /** The in-app front door's loopback port (compose `frontDoorPort`). */
    readonly frontDoorPort: number;
    /** Genie's CA, PEM, or `null` (then every `.gen` certificate is refused). */
    readonly caPem: string | null;
    /** The `.gen` hosts this workstation serves, now. */
    readonly enabledHosts: () => readonly string[];
    /** Each local host's label: its workspace's name, never its id (core/browser-sites.ts). */
    readonly siteLabels?: () => Readonly<Record<string, string>>;
    readonly log?: (line: string) => void;
    /** With these, this machine's tabs use the workspace stores of `side: 'browser'`. */
    readonly genieHome?: string;
    readonly workspaceOf?: (host: string) => string;
    /** A site's own window was closed, or asked to go back to its panel. */
    readonly onSingleClosed?: (panelKey: string) => void;
    /**
     * The bar's "Open in your browser" (Tynn #1103): genie-host makes the site reachable from the normal browser (the #743
     * setup, when one is due) and answers the URL, which this process opens in the person's browser.
     */
    readonly openInYourBrowser?: (host: string) => Promise<string>;
    /** A door to a connected workstation that has none yet (Tynn #1078): asked for when a site of it is first opened. */
    readonly openDoor?: (key: string) => Promise<void>;
    readonly remotePort?: (key: string) => number;
    readonly remoteCa?: (key: string) => string | null;
    /** Where each bring-up is recorded for main's focus log (genie#1235). */
    readonly ledger?: ActivationLedger;
}

/** A Genie browser session's rules: a `.gen` certificate trusted only on `caPem()`'s say, every request secure-only. */
export function guardSession(ses: Session, caPem: () => string | null): void {
    let last: { pem: string | null; verify: (presented: PresentedCertificate) => number } | null = null;
    ses.setCertificateVerifyProc((request, callback) => {
        const pem = caPem();
        if (last === null || last.pem !== pem) {
            last = { pem, verify: pem !== null ? genCertificateVerifier(pem) : (presented: PresentedCertificate) => certificateVerdict(presented.hostname, null) };
        }
        callback(last.verify({ hostname: request.hostname, certificatePem: request.certificate.data }));
    });
    ses.webRequest.onBeforeRequest((details, callback) => {
        callback({ cancel: !isAllowedBrowserRequest(details.url) });
    });
}

/** `.gen` to the front door at `port` (the PAC from core); resolves once Chromium has it. */
export function routeSession(ses: Session, port: number, log: (line: string) => void): Promise<void> {
    return ses.setProxy(genProxyConfig(port)).then(async () => {
        const gen = await ses.resolveProxy('https://example.gen/');
        if (gen !== `PROXY 127.0.0.1:${port}`) log(`[browser-window] .gen sites are NOT routed to the front door (Chromium answered ${JSON.stringify(gen)})`);
    });
}

/**
 * THE GENIE BROWSER'S SESSION, made once for the process and shared by the window's tabs and the workspaces' live site
 * panels (site-panels-electron.ts): `.gen` routed to the front door, a `.gen` certificate trusted only when Genie's CA
 * signed it for that name, every request a page makes cancelled unless it travels secure. Its routing is awaited by every
 * page load (a `.gen` load before it would go to DNS).
 */
let sharedSession: { ses: Session; routed: Promise<void> } | null = null;
let sharedCa: string | null = null;
/** The front door's port as it is NOW: a session or store made after it moved routes there, not to its creator's port (P5a.2). */
let currentPort: number | null = null;
export function genieBrowserSession(options: { frontDoorPort: number; caPem: string | null; log?: (line: string) => void }): { ses: Session; routed: Promise<void> } {
    if (sharedSession) return sharedSession;
    const log = options.log ?? ((line: string) => console.log(line));
    const ses = session.fromPartition('persist:genie-browser-window');
    sharedCa = options.caPem;
    guardSession(ses, () => sharedCa);
    const routed = routeSession(ses, currentPort ?? options.frontDoorPort, log);
    sharedSession = { ses, routed };
    return sharedSession;
}

/** The window came back with a new front door (its port is per launch): the browser's process follows it. */
export function rerouteGenieBrowserSession(options: { frontDoorPort: number; caPem: string | null; log?: (line: string) => void }): void {
    currentPort = options.frontDoorPort;
    if (!sharedSession) { sharedCa = options.caPem; const log = options.log ?? ((line: string) => console.log(line)); for (const store of workspaceStores.values()) store.routed = routeSession(store.ses, options.frontDoorPort, log); return; }
    sharedCa = options.caPem;
    const log = options.log ?? ((line: string) => console.log(line));
    sharedSession.routed = routeSession(sharedSession.ses, options.frontDoorPort, log);
    for (const store of workspaceStores.values()) store.routed = routeSession(store.ses, options.frontDoorPort, log);
}

/**
 * A WORKSPACE'S STORE (the host split, P2b; the owner: "keep cookies in .genie/browser/{workspace}"): its logins at a chosen
 * path under Genie's home, never a repository, with the same rules as the browser's session. One per process: two cannot
 * share one (measured on Electron 45.2.2). Made once per path.
 */
const workspaceStores = new Map<string, { ses: Session; routed: Promise<void> }>();
/** Who watches this process's stores: its cookie sync. Told of each store as it opens. */
export interface StoreWatcher {
    attach(workspaceId: string, ses: Session): void;
    changed(workspaceId: string, cookie: SyncedCookie, cause: string, removed: boolean): void;
}
let storeWatcher: StoreWatcher | null = null;
export function watchWorkspaceStores(watcher: StoreWatcher): void {
    storeWatcher = watcher;
}
export function workspaceBrowserSession(options: { genieHome: string; workspaceId: string; side: BrowserStoreSide; frontDoorPort: number; caPem: string | null; log?: (line: string) => void }): { ses: Session; routed: Promise<void> } {
    const path = browserStorePath(options.genieHome, options.workspaceId, options.side);
    const found = workspaceStores.get(path);
    if (found) return found;
    if (!safeStorage.isEncryptionAvailable()) throw new Error(storeRefusal(process.platform, process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : null));
    mkdirSync(join(options.genieHome, 'browser'), { recursive: true, mode: 0o700 });
    const ses = session.fromPath(browserStorePath(options.genieHome, options.workspaceId, options.side));
    sharedCa = options.caPem;
    guardSession(ses, () => sharedCa);
    const store = { ses, routed: routeSession(ses, currentPort ?? options.frontDoorPort, options.log ?? ((line: string) => console.log(line))) };
    workspaceStores.set(path, store);
    storeWatcher?.attach(options.workspaceId, ses);
    ses.cookies.on('changed', (_event, cookie, cause, removed) => { storeWatcher?.changed(options.workspaceId, cookie as SyncedCookie, cause, removed); });
    return store;
}

/**
 * Another workstation, as the browser window sees it (browser rebuild step 4): the door carrying its pages now (a
 * reconnect moves it), the host's CA as it last answered, and the host's site names for the address bar.
 */
export interface RemoteBrowsing {
    /** One session per key (`relay:<workstation id>`). */
    readonly key: string;
    /** That machine's name, on its tabs and in the words of a site it did not open (Tynn #1261). */
    readonly machine: string;
    /** Why none of its sites opens over this link; null = nothing to say. */
    readonly notice: string | null;
    /** Its door here; 0 = none yet (`openDoor` asks for one). */
    port(): number;
    ca(): string | null;
    readonly hosts: readonly string[];
}

export interface GenieBrowserWindows {
    /**
     * Bring the window up — made if it is not open — with `address` in a new tab; no address: the first site, once.
     * `remote`: another workstation's site, in a tab of its own (Tynn #1078). `activation` (genie#1235): the person's click
     * brings the window up and focuses it; anything else (an agent's `sites open`, a page's window.open) opens it
     * inactive, or flashes an open one — never takes the keyboard.
     */
    open(address: string | undefined, activation: Activation, remote?: RemoteBrowsing, anchor?: Rect): { ok: true } | { ok: false; error: string };
    /** A panel's site alone in its own window (the owner: "a single site ux"), with the browser's store. */
    openSingle(panelKey: string, url: string): void;
    closeSingle(panelKey: string): void;
    /** The workstations connected now, for the picker (Tynn #1078). */
    machines(connected: readonly BrowserMachine[]): void;
    /** Another workstation did not open a site, and why (Tynn #1261): its tab says so, in place of the engine's error. */
    siteRefused(key: string, host: string, reason: string): void;
    /** The door to another workstation moved (a reconnect): its session is routed to the new one. */
    doorMoved(key: string): void;
    /** One line for this machine's window, shown now and in any made later. `restart`: with the way out beside it. */
    setNotice(notice: string | null, restart?: boolean): void;
}

const NOT_OURS = { ok: false as const, error: 'this is not the Genie browser window' };
/** This machine's own browser window's key. */
const LOCAL = 'local';
/** A panel's site alone in its own window: this machine's sites, keyed by the panel. */
const SINGLE = 'single:';

export function genieBrowserWindows(options: GenieBrowserWindowOptions): GenieBrowserWindows {
    const log = options.log ?? ((line: string) => console.log(line));
    /** The open windows: `local`, the browser's one, and one per panel's own site. */
    const windows = new Map<string, { win: BrowserWindow; browser: GenieBrowser }>();
    /** Each remote key's latest state (a reconnect replaces it; its session reads it live). */
    const remotes = new Map<string, RemoteBrowsing>();
    const remoteSessions = new Map<string, { ses: Session; port: number; routed: Promise<void> }>();
    let seq = 0;

    const entryOf = (event: IpcMainInvokeEvent) => [...windows.values()].find((w) => !w.win.isDestroyed() && event.sender === w.win.webContents) ?? null;
    // The chrome's calls, registered once; answered only for a browser window's own chrome — the brain of THAT window.
    const brain = (event: IpcMainInvokeEvent): GenieBrowser | null => entryOf(event)?.browser ?? null;
    const restartThisProcess = (): void => { app.relaunch(); app.exit(0); };
    const closeIfSingle = (event: IpcMainInvokeEvent): void => {
        const key = [...windows].find(([, w]) => w.win.webContents === event.sender)?.[0];
        if (key?.startsWith(SINGLE)) windows.get(key)?.win.close();
    };
    ipcMain.handle('browser-window:state', (event) => brain(event)?.snapshot() ?? null);
    ipcMain.handle('browser-window:navigate', (event, address: unknown) => brain(event)?.navigate(String(address ?? '')) ?? NOT_OURS);
    ipcMain.handle('browser-window:open', (event, address: unknown) => brain(event)?.open(String(address ?? '')) ?? NOT_OURS);
    // A site chip: that site's tab, shown — or a new one (genie#1196).
    ipcMain.handle('browser-window:show-site', (event, address: unknown) => brain(event)?.showSite(String(address ?? '')) ?? NOT_OURS);
    ipcMain.handle('browser-window:new-tab', (event) => brain(event)?.newTab() ?? NOT_OURS);
    ipcMain.handle('browser-window:activate', (event, id: unknown) => brain(event)?.activate(String(id)));
    ipcMain.handle('browser-window:close', (event, id: unknown) => brain(event)?.close(String(id)));
    ipcMain.handle('browser-window:back', (event) => brain(event)?.back());
    ipcMain.handle('browser-window:forward', (event) => brain(event)?.forward());
    ipcMain.handle('browser-window:reload', (event) => brain(event)?.reload());
    ipcMain.handle('browser-window:restart', (event) => brain(event) && restartThisProcess());
    ipcMain.handle('browser-window:pop-back', (event) => brain(event) && closeIfSingle(event));
    ipcMain.handle('browser-window:choose-machine', (event, key: unknown) => brain(event)?.choose(String(key ?? '')) ?? NOT_OURS);
    ipcMain.handle('browser-window:preset', (event, id: unknown) => brain(event)?.setPreset(String(id)));
    // Tynn #1103: genie-host's setup first (a declined prompt answers its reason and opens nothing), then the system browser.
    const openInYourBrowser = async (host: string): Promise<BrowserAnswer> => {
        if (!options.openInYourBrowser) return { ok: false, error: 'this Genie browser is not linked to Genie' };
        try {
            const url = await options.openInYourBrowser(host);
            if (!/^https:\/\/[a-z0-9.-]+\.gen$/i.test(url)) return { ok: false, error: `Genie answered ${url}, not a Genie site` };
            await shell.openExternal(url);
            return { ok: true };
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    };
    ipcMain.handle('browser-window:open-in-your-browser', (event, host: unknown) => brain(event) ? openInYourBrowser(String(host ?? '')) : NOT_OURS);
    // The sites row's "»" (Tynn #900): a NATIVE menu, because the page is a native view over the box below the row and a
    // menu in the chrome's DOM is drawn under it. Built from this window's own list (the chrome only says which are
    // hidden), over this window at the »; the OS gives it arrow keys, Enter and Esc. Answers the host picked, or null
    // when dismissed. On some platforms the close callback runs before the item's click, so the dismissal waits a tick.
    ipcMain.handle('browser-window:sites-menu', (event, hosts: unknown, at: unknown) => {
        const b = brain(event);
        const w = entryOf(event)?.win;
        const point = menuAnchor(at);
        if (!b || !w || !point) return null;
        const snap = b.snapshot();
        const current = snap.tabs.find((t) => t.id === snap.active)?.url ?? null;
        const items = sitesMenuItems({ requested: hosts, sites: snap.sites, labels: snap.siteLabels ?? {}, current: current === null ? null : hostOfUrl(current) });
        if (items.length === 0) return null;
        return new Promise<string | null>((resolve) => {
            let done = false;
            const answer = (host: string | null) => { if (!done) { done = true; resolve(host); } };
            Menu.buildFromTemplate(items.map((i) => ({ label: i.label, type: 'checkbox' as const, checked: i.checked, click: () => answer(i.host) })))
                .popup({ window: w, x: point.x, y: point.y, callback: () => { setTimeout(() => answer(null), 50); } });
        });
    });
    ipcMain.handle('browser-window:bounds', (event, raw: unknown) => {
        const b = brain(event);
        const r = raw as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
        if (!b || !r || [r.x, r.y, r.width, r.height].some((n) => typeof n !== 'number' || !Number.isFinite(n))) return;
        b.setPageBounds({ x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number });
    });
    ipcMain.handle('browser-window:overlay-colors', (event, color: unknown, symbolColor: unknown) => {
        const b = brain(event);
        const w = entryOf(event)?.win;
        if (!b || !w || process.platform === 'darwin' || !overlayColorsOk(color, symbolColor)) return false;
        w.setTitleBarOverlay({ color: color as string, symbolColor: symbolColor as string, height: TITLE_BAR_HEIGHT });
        return true;
    });

    /** Another workstation's session: in memory, trusting ITS host's CA, routed to its door — re-routed when that moves. */
    const remoteSession = (key: string): { ses: Session; routed: () => Promise<void> } => {
        let s = remoteSessions.get(key);
        if (!s) {
            const ses = session.fromPartition(`genie-browser:${key}`);
            guardSession(ses, () => remotes.get(key)?.ca() ?? null);
            s = { ses, port: 0, routed: Promise.resolve() };
            remoteSessions.set(key, s);
        }
        const live = s;
        return {
            ses: live.ses,
            routed: async () => {
                const remote = remotes.get(key);
                if (remote && remote.port() === 0) await options.openDoor?.(key);
                if (remote && remote.port() === 0) throw new Error(`no door to ${remote.machine}`);
                if (remote && live.port !== remote.port()) {
                    live.port = remote.port();
                    live.routed = routeSession(live.ses, remote.port(), log);
                }
                return live.routed;
            },
        };
    };
    const hostOfUrl = (url: string): string => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };
    /** Which store a local tab on this address uses; null when the caller names no workspaces (one shared session). */
    const storeOf = (url: string): string | null => (options.workspaceOf ? options.workspaceOf(hostOfUrl(url)) : null);
    /** This machine's sites (or a panel's single one): their loopback is the person's own dev servers. */
    const isLocal = (key: string): boolean => key === LOCAL || key.startsWith(SINGLE);
    const hostsOf = (key: string): readonly string[] => (isLocal(key) ? options.enabledHosts() : remotes.get(key)?.hosts ?? []);
    const sessionFor = (key: string, url: string): { ses: Session; routed: () => Promise<void> } => {
        if (!isLocal(key)) return remoteSession(key);
        if (options.workspaceOf && options.genieHome) {
            const store = workspaceBrowserSession({ genieHome: options.genieHome, workspaceId: options.workspaceOf(hostOfUrl(url)), side: 'browser', frontDoorPort: options.frontDoorPort, caPem: options.caPem, log });
            return { ses: store.ses, routed: () => store.routed };
        }
        const { ses, routed } = genieBrowserSession({ frontDoorPort: options.frontDoorPort, caPem: options.caPem, log });
        void routed;
        return { ses, routed: () => sharedSession!.routed };
    };

    /** `key`: the window's own (this machine's sites), or the workstation the tab was opened on. */
    const createView = (window: BrowserWindow, key: string, tabId: string, events: TabViewEvents, url: string): TabViewPort => {
        const { ses, routed: routing } = sessionFor(key, url);
        const view = new WebContentsView({ webPreferences: { session: ses, contextIsolation: true, nodeIntegration: false, sandbox: false } });
        const wc = view.webContents;
        // Agents may drive it (browser rebuild step 7): fancy's navigation script, in an isolated world, on every load.
        const detachPage = attachPageNavigation(`window:${key}:${tabId}`, wc);
        view.setVisible(false);
        window.contentView.addChildView(view);
        const history = () => wc.navigationHistory;
        wc.on('did-navigate', (_e, url) => events.navigated(url, history().canGoBack(), history().canGoForward()));
        wc.on('did-navigate-in-page', (_e, url, isMainFrame) => { if (isMainFrame) events.navigated(url, history().canGoBack(), history().canGoForward()); });
        wc.on('page-title-updated', (_e, title) => events.title(title));
        wc.on('did-start-loading', () => events.loading());
        wc.on('did-stop-loading', () => events.loaded());
        wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => events.failed(code, description, url, isMainFrame));
        wc.setWindowOpenHandler(({ url }) => {
            events.openWindow(url);
            return { action: 'deny' };
        });
        // A link off the dev sites: stopped, and the brain opens it in the person's browser and says so (Tynn #741).
        wc.on('will-navigate', (event, next) => {
            const url = next;
            const target = browserTarget(url, new Set(hostsOf(key)), { loopback: isLocal(key) });
            if ('url' in target) {
                // Another workspace's site: its own tab, with its own login. This view keeps its session for life.
                if (isLocal(key) && storeOf(url) !== storeOf(wc.getURL())) { event.preventDefault(); events.openWindow(url); }
                return;
            }
            event.preventDefault();
            if ('external' in target) events.external(url);
        });
        return {
            load: (url) => {
                void (async () => {
                    const routed = routing();
                    // No way to that machine: said on the tab, and nothing asked of the network.
                    void routed.catch(() => { events.failed(NO_DOOR, 'ERR_PROXY_CONNECTION_FAILED', url, true); });
                    await routed;
                    await view.webContents.loadURL(url);
                })().catch(() => {});
            },
            back: () => history().goBack(),
            forward: () => history().goForward(),
            // Another machine's door may have moved since (a reconnect): the session follows it first.
            reload: () => { void routing().catch(() => {}).then(() => { if (!wc.isDestroyed()) wc.reload(); }); },
            setBounds: (bounds) => view.setBounds(bounds),
            setVisible: (visible) => view.setVisible(visible),
            destroy: () => {
                detachPage();
                if (!window.isDestroyed()) window.contentView.removeChildView(view);
                if (!wc.isDestroyed()) wc.close();
            },
        };
    };

    /** The browser window's own size, cut to fit where it opens. */
    const ownSize = (): { width: number; height: number } => { const o = browserWindowOptions(process.platform); return { width: o.width, height: o.height }; };
    /** A fresh window's bounds (Tynn #739): over the window that asked, on its display; else the display under the cursor. */
    const placeFresh = (anchor: Rect | undefined): Rect => {
        const display = anchor ? screen.getDisplayMatching(anchor) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
        return browserWindowBounds({ anchor: anchor ?? null, workArea: display.workArea, size: ownSize() });
    };
    /** An open window and the person's click from a Genie window on another display: brought to that display. */
    const placeOpen = (win: BrowserWindow, activation: Activation, anchor: Rect | undefined): void => {
        if (!anchor) return;
        const there = screen.getDisplayMatching(anchor);
        const move = browserWindowMove({ activation, anchor, workArea: there.workArea, size: ownSize(), onAnchorDisplay: screen.getDisplayMatching(win.getBounds()).id === there.id });
        if (move) win.setBounds(move);
    };

    const make = (key: string, title: string, activation: Activation, anchor?: Rect): { window: BrowserWindow; brain: GenieBrowser } => {
        const window = new BrowserWindow({
            ...browserWindowOptions(process.platform),
            ...placeFresh(anchor),
            ...genieWindowIcon(options.here),
            title,
            backgroundColor: '#0a0a0c',
            show: false,
            webPreferences: { preload: options.preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
        });
        const b = new GenieBrowser({
            enabledHosts: options.enabledHosts,
            ...(options.siteLabels ? { siteLabels: options.siteLabels } : {}),
            newTabId: () => `tab-${++seq}`,
            createView: (id, events, url, machine) => createView(window, machine === THIS_COMPUTER ? key : machine, id, events, url),
            storeOf,
            push: (snapshot) => { if (!window.isDestroyed()) window.webContents.send('browser-window:state', snapshot); },
            // Off the dev sites (Tynn #741): the person's own browser, http(s) only.
            openExternal: (url) => { if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => {}); },
        });
        // The chrome is Genie's page: it never navigates; a link in it opens in the machine's browser.
        window.webContents.setWindowOpenHandler(({ url }) => {
            if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => {});
            return { action: 'deny' };
        });
        window.webContents.on('will-navigate', (event) => event.preventDefault());
        onceShowable(window, process.platform, () => showWhenReady(window, { activation, reason: `Genie browser (${key})`, label: 'browser', ...(options.ledger ? { ledger: options.ledger } : {}) }));
        window.on('closed', () => {
            b.closeAll();
            if (windows.get(key)?.win === window) windows.delete(key);
            if (key.startsWith(SINGLE)) options.onSingleClosed?.(key.slice(SINGLE.length));
        });
        void loadWindowPage(window.webContents, 'browser', key.startsWith(SINGLE) ? { search: 'single=1' } : undefined).catch((error: unknown) => console.error(`[window-pages] ${String(error)}`));
        return { window, brain: b };
    };

    /** The workstations connected now, and what a window made later is told. */
    let connected: readonly BrowserMachine[] = [];
    let notice: string | null = null;
    let noticeRestart = false;
    return {
        setNotice(next, restart = false) {
            notice = next;
            noticeRestart = restart;
            for (const entry of windows.values()) if (!entry.win.isDestroyed()) entry.browser.setNotice(next, restart);
        },
        machines(next) {
            connected = next;
            for (const m of next) remotes.set(m.key, { key: m.key, machine: m.name, notice: m.notice, hosts: m.hosts, port: () => options.remotePort?.(m.key) ?? 0, ca: () => options.remoteCa?.(m.key) ?? null });
            const entry = windows.get(LOCAL);
            if (entry && !entry.win.isDestroyed()) entry.browser.setMachines(next);
        },
        doorMoved(key) {
            if (remotes.has(key)) void remoteSession(key).routed().catch((error: unknown) => log(`the door to ${key} could not be followed: ${String(error)}`));
        },
        siteRefused(key, host, reason) {
            const machine = remotes.get(key)?.machine;
            if (machine !== undefined) windows.get(LOCAL)?.browser.refused(host, siteRefusalWords({ host, machine, reason }), key);
        },
        openSingle(panelKey, url) {
            const key = `${SINGLE}${panelKey}`;
            let entry = windows.get(key);
            if (!entry || entry.win.isDestroyed()) {
                const m = make(key, 'Genie browser', 'user-gesture');
                m.brain.setNotice(notice, noticeRestart);
                entry = { win: m.window, browser: m.brain };
                windows.set(key, entry);
            } else {
                bringUp(entry.win, { activation: 'user-gesture', reason: `Genie browser (${key})`, label: 'browser', ...(options.ledger ? { ledger: options.ledger } : {}) });
            }
            const answer = entry.browser.showSite(url, 'user-gesture');
            if (!answer.ok) log(`a site's own window was refused: ${answer.error}`);
        },
        closeSingle(panelKey) {
            const entry = windows.get(`${SINGLE}${panelKey}`);
            if (entry && !entry.win.isDestroyed()) entry.win.close();
        },
        open: (address, activation, remote, anchor) => {
            if (remote) remotes.set(remote.key, remote);
            let entry = windows.get(LOCAL);
            const fresh = !entry || entry.win.isDestroyed();
            if (fresh) {
                const m = make(LOCAL, 'Genie browser', activation, anchor);
                m.brain.setNotice(notice, noticeRestart);
                m.brain.setMachines(connected);
                entry = { win: m.window, browser: m.brain };
                windows.set(LOCAL, entry);
            } else {
                placeOpen(entry!.win, activation, anchor);
                bringUp(entry!.win, { activation, reason: `Genie browser (${LOCAL})`, label: 'browser', ...(options.ledger ? { ledger: options.ledger } : {}) });
            }
            if (remote) entry!.browser.seeMachine({ key: remote.key, name: remote.machine, hosts: remote.hosts, notice: remote.notice });
            // No address: the welcome page (Tynn #740), a fresh window's first view, never the first site served.
            const target = address ?? null;
            if (target === null) return remote ? entry!.browser.choose(remote.key) : { ok: true };
            // A site opened from Genie shows its tab when one is open (genie#1196): never a second tab on the same site.
            // Who asked decides the tab too (genie#1265): an agent's site waits in a tab behind the person's.
            return entry!.browser.showSite(target, activation, remote?.key ?? THIS_COMPUTER);
        },
    };
}
