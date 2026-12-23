import type { Activation } from '../core/window-activation.js';
import { siteUnreachedWords } from '../core/shared-sites.js';
import { browserReduce, browserTarget, devicePreset, DEVICE_PRESETS, EMPTY_BROWSER, handedOffHost, type BrowserAction, type BrowserState, type BrowserTab, type BrowserTarget } from '../core/genie-browser.js';

/**
 * THE GENIE BROWSER WINDOW'S BRAIN (beta.35 item 36, step 1 — Genie 1's main/testing-browser/index.ts, ported). The
 * window owns its tabs: one view per tab, the active one shown and the rest hidden, sized into the page area the chrome
 * reports by the device preset (Fit fills it; a device is a fixed viewport pinned to its corner, cut to it). Every
 * address — typed, a page's link or its new window — goes through the dev-sites rule (core/genie-browser.ts
 * `browserTarget`, Tynn #741), read at each use, so a site served after the window opened can be visited. A dev site
 * opens here (a page's new window as a tab beside it, Genie 1); any other web address opens in the person's own browser,
 * and the chrome says so in one line. With no tab in front the chrome shows its welcome page (Tynn #740). Every change
 * is pushed whole to the chrome.
 *
 * The Electron views sit behind {@link TabViewPort}; this file is tested with fakes (test/genie-browser-window.test.ts).
 */

export interface Bounds {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/** One tab's page (an Electron WebContentsView in the real window). */
export interface TabViewPort {
    load(url: string): void;
    back(): void;
    forward(): void;
    reload(): void;
    setBounds(bounds: Bounds): void;
    setVisible(visible: boolean): void;
    /** Off the window and its page closed. */
    destroy(): void;
}

/** What a tab's page reports (Electron's did-navigate, page-title-updated, did-start/stop-loading, did-fail-load, window open). */
export interface TabViewEvents {
    navigated(url: string, canGoBack: boolean, canGoForward: boolean): void;
    title(title: string): void;
    loading(): void;
    loaded(): void;
    failed(code: number, description: string, url: string, isMainFrame: boolean): void;
    /** The page asked for a new window (`target=_blank`, `window.open`): never a window — a tab, for a Genie site. */
    openWindow(url: string): void;
    /** A link off the dev sites, stopped before it loaded (Tynn #741). */
    external(url: string): void;
}

/** What the chrome draws from. */
export interface BrowserSnapshot extends BrowserState {
    /** One line on what this browser cannot do now; null when nothing is wrong. */
    readonly notice: string | null;
    /** A restart is the way out of what the notice says. */
    readonly noticeRestart?: boolean;
    readonly presetId: string;
    readonly presets: ReadonlyArray<{ readonly id: string; readonly label: string }>;
    /** The Genie sites this window can open — the chrome's row of chips and its empty state. */
    readonly sites: readonly string[];
    /** Each site's label: its workspace's name (and the site, where it has several), never an id-like host. */
    readonly siteLabels?: Readonly<Record<string, string>>;
    /** The host the last address off the dev sites was handed to the person's own browser for (Tynn #741); null: none. */
    readonly handedOff?: string | null;
    /** It shows another machine's sites (Tynn #1261): this computer's own browser cannot open them. */
    readonly elsewhere?: true;
}

export interface GenieBrowserPorts {
    /** The `.gen` hosts this workstation serves, now. */
    readonly enabledHosts: () => readonly string[];
    /** The labels for those hosts (core/browser-sites.ts `browserSiteLabels`); absent = each host's own safe label. */
    readonly siteLabels?: () => Readonly<Record<string, string>>;
    readonly newTabId: () => string;
    /** `url`: the site it opens on, so its session can be that site's workspace's. */
    readonly createView: (tabId: string, events: TabViewEvents, url: string) => TabViewPort;
    /** Which store a site's logins are in. A view has one session for its life, so another store is another tab. */
    readonly storeOf?: (url: string) => string | null;
    readonly push: (snapshot: BrowserSnapshot) => void;
    /** The person's normal browser (Electron's shell.openExternal), for an address that is not a dev site (Tynn #741). */
    readonly openExternal?: (url: string) => void;
    /** `localhost` and `127.0.0.1` are dev sites here. False for a window onto another workstation: its loopback is not ours. */
    readonly loopback?: boolean;
    /** For a window onto another machine: that machine's name, for the words of a site it did not open (Tynn #1261). */
    readonly machine?: () => string;
}

export type BrowserAnswer = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** A URL's host, lower-cased; `null` when it is not a URL. */
function hostOf(url: string): string | null {
    try {
        return new URL(url).host.toLowerCase();
    } catch {
        return null;
    }
}

/** Electron's ERR_ABORTED: a load replaced by another (a click during a load) — not a failure to show. */
const ABORTED = -3;
/** Its ERR_PROXY_CONNECTION_FAILED. For another machine's sites the proxy is this computer's door to it, closed with the last connection. */
const NO_DOOR = -130;

export class GenieBrowser {
    #notice: string | null = null;
    #handedOff: string | null = null;
    #noticeRestart = false;
    readonly #ports: GenieBrowserPorts;
    readonly #views = new Map<string, TabViewPort>();
    #state: BrowserState = EMPTY_BROWSER;
    #presetId = 'fit';
    /** Why another machine did not open a site, by host, and when it said so (Tynn #1261). */
    readonly #refusals = new Map<string, { readonly words: string; readonly at: number }>();
    /** The tabs whose load failed, with the address that did; and when each tab's load began. */
    readonly #failed = new Map<string, string>();
    readonly #began = new Map<string, number>();
    #page: Bounds = { x: 0, y: 0, width: 0, height: 0 };

    constructor(ports: GenieBrowserPorts) {
        this.#ports = ports;
    }

    /** A new tab on `input`, active; off the dev sites, the person's browser; or the rule's refusal, with nothing made. */
    open(input: string): BrowserAnswer {
        const nav = this.#target(input);
        if ('error' in nav) return { ok: false, error: nav.error };
        if ('external' in nav) return this.#handOff(nav.external);
        this.#openTab(nav.url);
        return { ok: true };
    }

    /** +: the welcome page (Tynn #740), every open tab kept. Never a site the person did not choose. */
    newTab(): BrowserAnswer {
        this.#apply({ kind: 'welcome' });
        return { ok: true };
    }

    /**
     * A SITE CHIP (genie#1196): SHOW that site — the tab already on its host, shown and NOT loaded again (each tab is its
     * own view, with its own page and history, so it is exactly where the person left it) — or a new tab on it. The
     * active tab first when it is on that host. Never re-navigates the tab on screen: that is what lost the page of the
     * site the person came back to.
     *
     * WHO ASKED (genie#1265): an agent's `sites open` is `background` — the site's tab is kept or made, and the tab the
     * person has in front stays in front. The person's chip or the Hosting row's Open is `user-gesture` and shows it.
     */
    showSite(input: string, activation: Activation = 'user-gesture'): BrowserAnswer {
        // Only a dev site is SHOWN: an agent's open, or Genie's own, never sends the person to their browser unasked.
        const nav = this.#target(input);
        if ('external' in nav) return { ok: false, error: `${handedOffHost(nav.external)} is not an enabled tunnel on this host.` };
        if ('error' in nav) return { ok: false, error: nav.error };
        this.#clearHandOff();
        const host = hostOf(nav.url);
        const onHost = (t: BrowserTab) => host !== null && hostOf(t.url) === host;
        const active = this.#state.tabs.find((t) => t.id === this.#state.active);
        const tab = active && onHost(active) ? active : this.#state.tabs.find(onHost);
        if (tab) {
            if (tab.id !== this.#state.active && activation === 'user-gesture') this.activate(tab.id);
            // It shows a failure, not the site: asked for again, it is loaded again.
            if (this.#failed.has(tab.id)) this.#views.get(tab.id)?.load(nav.url);
            return { ok: true };
        }
        this.#openTab(nav.url, activation === 'background');
        return { ok: true };
    }

    /** The address bar: the active tab goes to `input`; with no tab open, one is opened. */
    navigate(input: string): BrowserAnswer {
        const active = this.#state.active;
        if (active === null) return this.open(input);
        const nav = this.#target(input);
        if ('error' in nav) return { ok: false, error: nav.error };
        if ('external' in nav) return this.#handOff(nav.external);
        this.#clearHandOff();
        const current = this.#state.tabs.find((t) => t.id === active);
        if (this.#ports.storeOf && current && this.#ports.storeOf(current.url) !== this.#ports.storeOf(nav.url)) return this.showSite(nav.url);
        this.#views.get(active)?.load(nav.url);
        return { ok: true };
    }

    back(): void {
        this.#activeView()?.back();
    }

    forward(): void {
        this.#activeView()?.forward();
    }

    reload(): void {
        this.#activeView()?.reload();
    }

    activate(id: string): void {
        this.#apply({ kind: 'activate', id });
    }

    close(id: string): void {
        const view = this.#views.get(id);
        if (!view) return;
        this.#views.delete(id);
        this.#failed.delete(id);
        this.#began.delete(id);
        view.destroy();
        this.#apply({ kind: 'close', id });
    }

    /** Every tab closed — the window is going away. */
    closeAll(): void {
        for (const id of [...this.#views.keys()]) this.close(id);
    }

    setPreset(id: string): void {
        this.#presetId = devicePreset(id).id;
        this.#layout();
        this.#push();
    }

    /** The page area the chrome leaves (its ResizeObserver), in window pixels. */
    setPageBounds(bounds: Bounds): void {
        this.#page = { x: Math.max(0, Math.round(bounds.x)), y: Math.max(0, Math.round(bounds.y)), width: Math.max(0, Math.round(bounds.width)), height: Math.max(0, Math.round(bounds.height)) };
        this.#layout();
    }

    /** The machine this window browses did not open `host`: `words` are shown in place of the engine's error (Tynn #1261). */
    refused(host: string, words: string): void {
        const name = host.toLowerCase();
        this.#refusals.set(name, { words, at: Date.now() });
        // The engine's failure may have come first: that tab says the reason now.
        for (const [id, url] of this.#failed) if (hostOf(url) === name) this.#apply({ kind: 'failed', id, url, description: '', reason: words });
    }

    setNotice(notice: string | null, restart = false): void {
        if (notice === this.#notice && restart === this.#noticeRestart) return;
        this.#notice = notice;
        this.#noticeRestart = restart;
        this.#ports.push(this.snapshot());
    }

    snapshot(): BrowserSnapshot {
        return { ...this.#state, notice: this.#notice, noticeRestart: this.#noticeRestart, handedOff: this.#handedOff, presetId: this.#presetId, presets: DEVICE_PRESETS.map((p) => ({ id: p.id, label: p.label })), sites: [...this.#ports.enabledHosts()], ...(this.#ports.loopback === false ? { elsewhere: true as const } : {}), ...(this.#ports.siteLabels ? { siteLabels: this.#ports.siteLabels() } : {}) };
    }

    /** The rule, with this window's sites read now. */
    #target(input: string): BrowserTarget {
        return browserTarget(input, new Set(this.#ports.enabledHosts()), { loopback: this.#ports.loopback !== false });
    }

    /** Off the dev sites: the person's own browser, and the chrome's one line naming where it went. Nothing loads here. */
    #handOff(url: string): BrowserAnswer {
        if (!this.#ports.openExternal) return { ok: false, error: `${handedOffHost(url)} is not a dev site; Genie's browser opens dev sites only.` };
        this.#ports.openExternal(url);
        this.#handedOff = handedOffHost(url);
        this.#push();
        return { ok: true };
    }

    #clearHandOff(): void {
        if (this.#handedOff === null) return;
        this.#handedOff = null;
        this.#push();
    }

    #openTab(url: string, background = false): void {
        this.#clearHandOff();
        const id = this.#ports.newTabId();
        const view = this.#ports.createView(id, this.#events(id), url);
        this.#views.set(id, view);
        this.#apply({ kind: 'open', id, url, background });
        // A tab made behind the active one is hidden now: the active tab did not change, so #apply laid nothing out.
        if (this.#state.active !== id) this.#layout();
        view.load(url);
    }

    #events(id: string): TabViewEvents {
        const tab = (): BrowserTab | undefined => this.#state.tabs.find((t) => t.id === id);
        return {
            navigated: (url, canGoBack, canGoForward) => this.#apply({ kind: 'navigated', id, url, title: tab()?.title ?? null, canGoBack, canGoForward }),
            title: (title) => {
                const t = tab();
                if (t) this.#apply({ kind: 'navigated', id, url: t.url, title, canGoBack: t.canGoBack, canGoForward: t.canGoForward });
            },
            loading: () => {
                this.#failed.delete(id);
                this.#began.set(id, Date.now());
                this.#apply({ kind: 'loading', id });
            },
            loaded: () => this.#apply({ kind: 'loaded', id }),
            failed: (code, description, url, isMainFrame) => {
                if (!isMainFrame || code === ABORTED) return;
                this.#failed.set(id, url);
                // The other machine's reason for THIS load; one from before it began belongs to an earlier load.
                const refusal = this.#refusals.get(hostOf(url) ?? '');
                const machine = code === NO_DOOR && this.#ports.loopback === false ? this.#ports.machine?.() : undefined;
                const reason = machine !== undefined ? siteUnreachedWords({ host: hostOf(url) ?? url, machine }) : refusal && refusal.at >= (this.#began.get(id) ?? 0) ? refusal.words : undefined;
                this.#apply({ kind: 'failed', id, url, description, ...(reason !== undefined ? { reason } : {}) });
            },
            openWindow: (url) => {
                const nav = this.#target(url);
                if ('url' in nav) this.#openTab(nav.url);
                else if ('external' in nav) this.#handOff(nav.external);
            },
            external: (url) => {
                const nav = this.#target(url);
                if ('external' in nav) this.#handOff(nav.external);
            },
        };
    }

    #apply(action: BrowserAction): void {
        const next = browserReduce(this.#state, action);
        if (next === this.#state) return;
        const activeChanged = next.active !== this.#state.active;
        this.#state = next;
        if (activeChanged) this.#layout();
        this.#push();
    }

    #activeView(): TabViewPort | undefined {
        return this.#state.active === null ? undefined : this.#views.get(this.#state.active);
    }

    /** The active view shown in the page area by the preset; every other hidden (Genie 1 `applyLayout`). */
    #layout(): void {
        const preset = devicePreset(this.#presetId);
        const page = this.#page;
        for (const [id, view] of this.#views) {
            const active = id === this.#state.active;
            view.setVisible(active);
            if (!active) continue;
            view.setBounds(preset.width === null || preset.height === null
                ? page
                : { x: page.x, y: page.y, width: Math.min(preset.width, page.width), height: Math.min(preset.height, page.height) });
        }
    }

    #push(): void {
        this.#ports.push(this.snapshot());
    }
}
