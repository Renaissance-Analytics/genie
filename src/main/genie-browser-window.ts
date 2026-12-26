import type { Activation } from '../core/window-activation.js';
import { machineRows, notConnectedWords, THIS_COMPUTER, type BrowserMachine, type BrowserMachineRow } from '../core/browser-machines.js';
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
 * WHICH MACHINE (Tynn #1078): one is chosen, this computer or a connected workstation, and the sites row, the welcome page
 * and a typed address are its. A tab stays on the machine it was opened on; the tab in front is the one chosen.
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
    /** Whether the person typed something in the page that is not saved (page-typed-text.ts); rejects when it does not say. */
    typedText(): Promise<boolean>;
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
    /** The picker's rows, this computer first, and the one chosen (Tynn #1078). */
    readonly machines?: readonly BrowserMachineRow[];
    readonly machine?: string;
    /** The sites being opened in the person's own browser now, whoever asked (Tynn #1285). */
    readonly openingYours?: readonly string[];
    /** Asked over the page, which is hidden meanwhile; null: nothing is asked. */
    readonly question?: BrowserQuestion | null;
}

/** Close these pages of a machine the person left, with text they typed in them? (core/browser-machines.ts `closePagesQuestion`) */
export interface BrowserQuestion {
    readonly id: number;
    readonly name: string;
    readonly pages: readonly string[];
}

export interface GenieBrowserPorts {
    /** The `.gen` hosts this workstation serves, now. */
    readonly enabledHosts: () => readonly string[];
    /** The labels for those hosts (core/browser-sites.ts `browserSiteLabels`); absent = each host's own safe label. */
    readonly siteLabels?: () => Readonly<Record<string, string>>;
    readonly newTabId: () => string;
    /** `url`: the site it opens on, so its session can be that site's workspace's; `machine`: whose site it is. */
    readonly createView: (tabId: string, events: TabViewEvents, url: string, machine: string) => TabViewPort;
    /** Which store a site's logins are in. A view has one session for its life, so another store is another tab. */
    readonly storeOf?: (url: string) => string | null;
    readonly push: (snapshot: BrowserSnapshot) => void;
    /** The person's normal browser (Electron's shell.openExternal), for an address that is not a dev site (Tynn #741). */
    readonly openExternal?: (url: string) => void;
    /** The window's own page has its keyboard, not the site in front. */
    readonly takeKeyboard?: () => void;
}

/** Another machine, as one window knows it. */
export type ShownMachine = BrowserMachine & { readonly connected: boolean };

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
export const NO_DOOR = -130;

export class GenieBrowser {
    #notice: string | null = null;
    #handedOff: string | null = null;
    #noticeRestart = false;
    readonly #ports: GenieBrowserPorts;
    readonly #views = new Map<string, TabViewPort>();
    #state: BrowserState = EMPTY_BROWSER;
    #presetId = 'fit';
    /** The machine chosen, and the others known: connected, or gone with a tab still open (Tynn #1078). */
    #chosen: string = THIS_COMPUTER;
    readonly #others = new Map<string, ShownMachine>();
    /** Why another machine did not open a site, by machine and host, and when it said so (Tynn #1261). */
    readonly #refusals = new Map<string, { readonly words: string; readonly at: number }>();
    /** The tabs whose load failed, with the address that did; and when each tab's load began. */
    readonly #failed = new Map<string, string>();
    readonly #began = new Map<string, number>();
    /** What the window asks, the first one shown, each with the machine it is about. */
    #questions: ReadonlyArray<BrowserQuestion & { readonly machine: string; readonly done: (close: boolean) => void }> = [];
    #asked = 0;
    #openingYours: readonly string[] = [];
    #page: Bounds = { x: 0, y: 0, width: 0, height: 0 };

    constructor(ports: GenieBrowserPorts) {
        this.#ports = ports;
    }

    /** The workstations connected now. One that went stays, as not connected, while it is chosen or a tab of it is open. */
    setMachines(connected: readonly BrowserMachine[]): void {
        const now = new Set(connected.map((m) => m.key));
        for (const m of connected) this.#others.set(m.key, { ...m, connected: true });
        for (const [key, m] of this.#others) if (!now.has(key)) this.#others.set(key, { ...m, hosts: [], connected: false });
        this.#push();
    }

    /** One of them, as the window that opens its site says it. */
    seeMachine({ key, name, hosts, notice }: BrowserMachine, connected = true): void {
        this.#others.set(key, { key, name, hosts, notice, connected });
        // Kept through this push: the window goes on to choose it, or to open its site.
        this.#ports.push(this.snapshot());
    }

    /** The other machine this window shows; null = this computer. */
    chosenMachine(): ShownMachine | null {
        return this.#others.get(this.#chosen) ?? null;
    }

    /** That machine is the one chosen here. */
    shows(machine: string): boolean {
        return this.#chosen === machine;
    }

    /** It is chosen here, or a tab of it is open. */
    uses(machine: string): boolean {
        return this.shows(machine) || this.#state.tabs.some((t) => t.machine === machine);
    }

    /** A tab here is on that site of that machine. */
    hasSite(input: string, machine: string): boolean {
        const nav = this.#target(input, machine);
        return 'url' in nav && this.#state.tabs.some((t) => t.machine === machine && hostOf(t.url) === hostOf(nav.url));
    }

    /** The tabs of that machine, each by its title. */
    pagesOf(machine: string): ReadonlyArray<{ readonly id: string; readonly title: string }> {
        return this.#state.tabs.filter((t) => t.machine === machine).map((t) => ({ id: t.id, title: t.title || t.url }));
    }

    /** Whether that tab holds text the person typed and did not save. A page that does not say counts as one that does. */
    async typedIn(tabId: string): Promise<boolean> {
        try { return await this.#views.get(tabId)?.typedText() ?? false; } catch { return true; }
    }

    /**
     * Whether those pages of `machine` may be closed, asked in this window: drawn by its own page, so no box of the desktop
     * can end up behind it. A page is drawn over the window's own, so none shows until it is answered; it stays as it is.
     */
    ask(machine: string, name: string, pages: readonly string[]): Promise<boolean> {
        return new Promise((done) => {
            this.#questions = [...this.#questions, { id: ++this.#asked, machine, name, pages, done }];
            this.#layout();
            this.#push();
            this.#ports.takeKeyboard?.();
        });
    }

    /** The person's answer to the question that is up; one that is over changes nothing. */
    answer(id: number, close: boolean): void {
        if (this.#questions[0]?.id === id) this.#settle((q) => q.id === id, close);
    }

    /** Its pages are gone, or it is connected again: nothing is left to ask, and a page that is there stays. */
    withdraw(machine: string): void {
        this.#settle((q) => q.machine === machine, false);
    }

    #settle(which: (q: { readonly id: number; readonly machine: string }) => boolean, close: boolean): void {
        const over = this.#questions.filter(which);
        if (over.length === 0) return;
        this.#questions = this.#questions.filter((q) => !which(q));
        this.#layout();
        this.#push();
        for (const q of over) q.done(close);
    }

    /** That machine's name, as this window knows it. */
    nameOf(machine: string): string | null {
        return this.#others.get(machine)?.name ?? null;
    }

    /** The picker: that machine's sites from here on, on the welcome page. The open tabs stay on theirs. */
    choose(key: string): BrowserAnswer {
        if (key !== THIS_COMPUTER && !this.#others.has(key)) return { ok: false, error: 'That workstation is not connected any more.' };
        if (key === this.#chosen) return { ok: true };
        this.#chosen = key;
        this.#handedOff = null;
        if (this.#state.active === null) this.#push();
        else this.#apply({ kind: 'welcome' });
        return { ok: true };
    }

    /** A new tab on `input`, active; off the dev sites, the person's browser; or the rule's refusal, with nothing made. */
    open(input: string): BrowserAnswer {
        const nav = this.#target(input, this.#chosen);
        if ('error' in nav) return { ok: false, error: nav.error };
        if ('external' in nav) return this.#handOff(nav.external);
        this.#openTab(nav.url, this.#chosen);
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
     *
     * The same name on another machine is another site (Tynn #1078): only a tab of `machine` is it.
     */
    showSite(input: string, activation: Activation = 'user-gesture', machine: string = this.#chosen): BrowserAnswer {
        // Only a dev site is SHOWN: an agent's open, or Genie's own, never sends the person to their browser unasked.
        const nav = this.#target(input, machine);
        if ('external' in nav) return { ok: false, error: `${handedOffHost(nav.external)} is not an enabled tunnel on this host.` };
        if ('error' in nav) return { ok: false, error: nav.error };
        this.#clearHandOff();
        const host = hostOf(nav.url);
        const onHost = (t: BrowserTab) => host !== null && t.machine === machine && hostOf(t.url) === host;
        const active = this.#state.tabs.find((t) => t.id === this.#state.active);
        const tab = active && onHost(active) ? active : this.#state.tabs.find(onHost);
        if (tab) {
            if (tab.id !== this.#state.active && activation === 'user-gesture') this.activate(tab.id);
            // It shows a failure, not the site: asked for again, it is loaded again.
            if (this.#failed.has(tab.id)) this.#views.get(tab.id)?.load(nav.url);
            return { ok: true };
        }
        this.#openTab(nav.url, machine, activation === 'background');
        return { ok: true };
    }

    /** The address bar: the active tab goes to `input`; with no tab open, one is opened. */
    navigate(input: string): BrowserAnswer {
        const active = this.#state.active;
        if (active === null) return this.open(input);
        const nav = this.#target(input, this.#chosen);
        if ('error' in nav) return { ok: false, error: nav.error };
        if ('external' in nav) return this.#handOff(nav.external);
        this.#clearHandOff();
        const current = this.#state.tabs.find((t) => t.id === active);
        if (this.#ports.storeOf && current && this.#chosen === THIS_COMPUTER && this.#ports.storeOf(current.url) !== this.#ports.storeOf(nav.url)) return this.showSite(nav.url);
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
        this.#settle(() => true, false);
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

    /** `machine` did not open `host`: `words` are shown in place of the engine's error (Tynn #1261). */
    refused(host: string, words: string, machine: string = THIS_COMPUTER): void {
        const name = host.toLowerCase();
        this.#refusals.set(`${machine} ${name}`, { words, at: Date.now() });
        // The engine's failure may have come first: that tab says the reason now.
        for (const [id, url] of this.#failed) if (hostOf(url) === name && this.#machineOf(id) === machine) this.#apply({ kind: 'failed', id, url, description: '', reason: words });
    }

    setNotice(notice: string | null, restart = false): void {
        if (notice === this.#notice && restart === this.#noticeRestart) return;
        this.#notice = notice;
        this.#noticeRestart = restart;
        this.#push();
    }

    setOpeningYours(hosts: readonly string[]): void {
        if (hosts.join('|') === this.#openingYours.join('|')) return;
        this.#openingYours = hosts;
        this.#push();
    }

    snapshot(): BrowserSnapshot {
        const other = this.#others.get(this.#chosen), asked = this.#questions[0];
        return {
            ...this.#state,
            ...(other
                ? { notice: other.connected ? other.notice : notConnectedWords(other.name), noticeRestart: false, sites: [...other.hosts], elsewhere: true as const }
                : { notice: this.#notice, noticeRestart: this.#noticeRestart, sites: [...this.#ports.enabledHosts()], ...(this.#ports.siteLabels ? { siteLabels: this.#ports.siteLabels() } : {}) }),
            openingYours: this.#openingYours, handedOff: this.#handedOff, presetId: this.#presetId, presets: DEVICE_PRESETS.map((p) => ({ id: p.id, label: p.label })),
            machines: machineRows(this.#others.values()), machine: this.#chosen,
            question: asked ? { id: asked.id, name: asked.name, pages: asked.pages } : null,
        };
    }

    /** The rule, with that machine's sites read now. */
    #target(input: string, machine: string): BrowserTarget {
        if (machine === THIS_COMPUTER) return browserTarget(input, new Set(this.#ports.enabledHosts()));
        const target = browserTarget(input, new Set(), { loopback: false });
        const other = this.#others.get(machine);
        if (!('url' in target) || other?.connected === true) return target;
        return { error: siteUnreachedWords({ host: hostOf(target.url) ?? target.url, machine: other?.name ?? 'that workstation' }) };
    }

    #machineOf(tabId: string): string {
        return this.#state.tabs.find((t) => t.id === tabId)?.machine ?? THIS_COMPUTER;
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

    #openTab(url: string, machine: string, background = false): void {
        this.#clearHandOff();
        const id = this.#ports.newTabId();
        const view = this.#ports.createView(id, this.#events(id, machine), url, machine);
        this.#views.set(id, view);
        // Behind another machine's welcome page too: the picker stays where the person has it (Tynn #1078).
        this.#apply({ kind: 'open', id, url, machine, background, ...(background && machine !== this.#chosen ? { behind: true } : {}) });
        // A tab made behind the active one is hidden now: the active tab did not change, so #apply laid nothing out.
        if (this.#state.active !== id) this.#layout();
        view.load(url);
    }

    #events(id: string, machine: string): TabViewEvents {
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
                const refusal = this.#refusals.get(`${machine} ${hostOf(url) ?? ''}`);
                const other = code === NO_DOOR ? this.#others.get(machine) : undefined;
                const reason = other ? siteUnreachedWords({ host: hostOf(url) ?? url, machine: other.name }) : refusal && refusal.at >= (this.#began.get(id) ?? 0) ? refusal.words : undefined;
                this.#apply({ kind: 'failed', id, url, description, ...(reason !== undefined ? { reason } : {}) });
            },
            openWindow: (url) => {
                const nav = this.#target(url, machine);
                if ('url' in nav) this.#openTab(nav.url, machine);
                else if ('external' in nav) this.#handOff(nav.external);
            },
            external: (url) => {
                const nav = this.#target(url, machine);
                if ('external' in nav) this.#handOff(nav.external);
            },
        };
    }

    #apply(action: BrowserAction): void {
        const next = browserReduce(this.#state, action);
        if (next === this.#state) return;
        const activeChanged = next.active !== this.#state.active;
        this.#state = next;
        // The tab in front is the machine chosen, however it came there.
        if (next.active !== null) this.#chosen = this.#machineOf(next.active);
        if (activeChanged) this.#layout();
        this.#push();
    }

    #activeView(): TabViewPort | undefined {
        return this.#state.active === null ? undefined : this.#views.get(this.#state.active);
    }

    /** The active view shown in the page area by the preset; every other hidden (Genie 1 `applyLayout`), and all under a question. */
    #layout(): void {
        const preset = devicePreset(this.#presetId);
        const page = this.#page;
        for (const [id, view] of this.#views) {
            const active = id === this.#state.active && this.#questions.length === 0;
            view.setVisible(active);
            if (!active) continue;
            view.setBounds(preset.width === null || preset.height === null
                ? page
                : { x: page.x, y: page.y, width: Math.min(preset.width, page.width), height: Math.min(preset.height, page.height) });
        }
    }

    #push(): void {
        for (const [key, m] of this.#others) if (!m.connected && key !== this.#chosen && !this.#state.tabs.some((t) => t.machine === key)) this.#others.delete(key);
        this.#ports.push(this.snapshot());
    }
}
