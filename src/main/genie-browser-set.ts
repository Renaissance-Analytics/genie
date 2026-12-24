import { THIS_COMPUTER, type BrowserMachine } from '../core/browser-machines.js';
import type { Rect } from '../core/browser-placement.js';
import type { Activation } from '../core/window-activation.js';
import { GenieBrowser, type BrowserAnswer, type BrowserSnapshot, type GenieBrowserPorts } from './genie-browser-window.js';

/**
 * THE GENIE BROWSER'S WINDOWS, as one set (Tynn #1078): which window an open goes to, and what every window is told. A
 * window's own tabs are its brain's (genie-browser-window.ts); its Electron half is a {@link BrowserShell}
 * (genie-browser-electron.ts). Tested with fakes (test/browser-windows-1078.test.ts).
 */

/** One window, as Electron holds it. */
export interface BrowserShell extends Pick<GenieBrowserPorts, 'createView' | 'openExternal'> {
    push(snapshot: BrowserSnapshot): void;
    /** Shown again: the person's click focuses it, anything else never takes the keyboard. */
    bringUp(activation: Activation, anchor?: Rect): void;
    close(): void;
}

export interface BrowserSetPorts extends Pick<GenieBrowserPorts, 'enabledHosts' | 'siteLabels' | 'storeOf'> {
    makeWindow(key: string, how: { readonly activation: Activation; readonly anchor?: Rect }): BrowserShell;
}

/** A panel's site alone in its own window: this machine's sites, keyed by the panel. */
export const SINGLE = 'single:';
/** The browser's one window. */
const LOCAL = 'local';

interface Entry {
    readonly shell: BrowserShell;
    readonly browser: GenieBrowser;
}

export class GenieBrowserSet {
    readonly #ports: BrowserSetPorts;
    readonly #windows = new Map<string, Entry>();
    #tabs = 0;
    #connected: readonly BrowserMachine[] = [];
    #notice: string | null = null;
    #noticeRestart = false;

    constructor(ports: BrowserSetPorts) {
        this.#ports = ports;
    }

    /** The brain of a window that is open. */
    browser(key: string): GenieBrowser | null {
        return this.#windows.get(key)?.browser ?? null;
    }

    setNotice(notice: string | null, restart = false): void {
        this.#notice = notice;
        this.#noticeRestart = restart;
        for (const { browser } of this.#windows.values()) browser.setNotice(notice, restart);
    }

    /** The machines connected now. */
    machines(connected: readonly BrowserMachine[]): void {
        this.#connected = connected;
        this.#windows.get(LOCAL)?.browser.setMachines(connected);
    }

    /** `machine` did not open `host`: its tabs say `words`. */
    siteRefused(machine: string, host: string, words: string): void {
        this.#windows.get(LOCAL)?.browser.refused(host, words, machine);
    }

    /** A window is gone. */
    closed(key: string): void {
        const entry = this.#windows.get(key);
        if (!entry) return;
        this.#windows.delete(key);
        entry.browser.closeAll();
    }

    /** `address` (none: the browser itself) of `remote`, or of this computer. */
    open(address: string | null, activation: Activation, remote?: BrowserMachine, anchor?: Rect): BrowserAnswer {
        let entry = this.#windows.get(LOCAL);
        if (entry) entry.shell.bringUp(activation, anchor);
        else entry = this.#make(LOCAL, activation, anchor);
        if (remote) entry.browser.seeMachine(remote);
        // No address: the welcome page (Tynn #740), a fresh window's first view, never the first site served.
        if (address === null) return remote ? entry.browser.choose(remote.key) : { ok: true };
        // A site opened from Genie shows its tab when one is open (genie#1196): never a second tab on the same site.
        // Who asked decides the tab too (genie#1265): an agent's site waits in a tab behind the person's.
        return entry.browser.showSite(address, activation, remote?.key ?? THIS_COMPUTER);
    }

    /** A panel's site alone in its own window (the owner: "a single site ux"). */
    openSingle(panelKey: string, url: string): BrowserAnswer {
        const key = `${SINGLE}${panelKey}`;
        let entry = this.#windows.get(key);
        if (entry) entry.shell.bringUp('user-gesture');
        else entry = this.#make(key, 'user-gesture');
        return entry.browser.showSite(url, 'user-gesture');
    }

    closeSingle(panelKey: string): void {
        this.#windows.get(`${SINGLE}${panelKey}`)?.shell.close();
    }

    #make(key: string, activation: Activation, anchor?: Rect): Entry {
        const shell = this.#ports.makeWindow(key, { activation, ...(anchor ? { anchor } : {}) });
        const browser = new GenieBrowser({
            enabledHosts: this.#ports.enabledHosts,
            ...(this.#ports.siteLabels ? { siteLabels: this.#ports.siteLabels } : {}),
            ...(this.#ports.storeOf ? { storeOf: this.#ports.storeOf } : {}),
            // One count for every window: an agent's page id names one tab.
            newTabId: () => `tab-${++this.#tabs}`,
            createView: shell.createView,
            ...(shell.openExternal ? { openExternal: shell.openExternal } : {}),
            push: (snapshot) => shell.push(snapshot),
        });
        const entry = { shell, browser };
        this.#windows.set(key, entry);
        browser.setNotice(this.#notice, this.#noticeRestart);
        if (!key.startsWith(SINGLE)) browser.setMachines(this.#connected);
        return entry;
    }
}
