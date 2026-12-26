import { WorkBook } from '../core/at-work.js';
import { THIS_COMPUTER, type BrowserMachine } from '../core/browser-machines.js';
import type { Rect } from '../core/browser-placement.js';
import type { Activation } from '../core/window-activation.js';
import { GenieBrowser, type BrowserAnswer, type BrowserSnapshot, type GenieBrowserPorts, type ShownMachine } from './genie-browser-window.js';

/**
 * THE GENIE BROWSER'S WINDOWS, as one set (Tynn #1078): which window an open goes to, what every window is told, and how
 * long a login to another machine lasts. A window's own tabs are its brain's (genie-browser-window.ts); its Electron half
 * is a {@link BrowserShell} (genie-browser-electron.ts). Tested with fakes (test/browser-windows-1078.test.tsx).
 *
 * WHICH WINDOW. The one that has the site open on that machine; else, for a person's click, the last used one that shows
 * that machine, or a new one on it: a person's window is never switched to another machine by itself. An agent's site
 * opens behind, in the last used window that shows its machine or else the last used one, and never in a new window.
 *
 * A LOGIN TO ANOTHER MACHINE ends when no window shows that machine and no tab of it is open, or when the person leaves it
 * ({@link machineLeft}), and then its pages close too. A connection that drops ends nothing: it may be back.
 */

/** One window, as Electron holds it. */
export interface BrowserShell extends Pick<GenieBrowserPorts, 'createView' | 'openExternal'> {
    push(snapshot: BrowserSnapshot): void;
    /** Shown again: the person's click focuses it, anything else never takes the keyboard. */
    bringUp(activation: Activation, anchor?: Rect): void;
    /** Its own page, not a site in it, has the window's keyboard: a question is up. */
    takeKeyboard(): void;
    close(): void;
}

export interface BrowserSetPorts extends Pick<GenieBrowserPorts, 'enabledHosts' | 'siteLabels' | 'storeOf'> {
    /** `beside`: the browser window it was asked for in; `anchor`: the Genie window. */
    makeWindow(key: string, how: { readonly activation: Activation; readonly anchor?: Rect; readonly beside?: string }): BrowserShell;
    /** The logins to that machine, and everything else its pages kept, are gone. */
    endSession(machine: string): void;
}

/** A panel's site alone in its own window: this machine's sites, keyed by the panel. */
export const SINGLE = 'single:';
/** Each of the browser's own windows. */
const WINDOW = 'browser:';

interface Entry {
    readonly shell: BrowserShell;
    readonly browser: GenieBrowser;
}

export class GenieBrowserSet {
    readonly #ports: BrowserSetPorts;
    readonly #windows = new Map<string, Entry>();
    #tabs = 0;
    #made = 0;
    /** The browser's own windows, the last used at the end. */
    #used: string[] = [];
    /** The other machines a page was opened on here: each has a session. */
    readonly #sessions = new Set<string>();
    /** The machines the person left whose pages are being closed: asked about once. */
    readonly #leaving = new Map<string, Promise<void>>();
    /** Of those, the ones connected again since. */
    readonly #back = new Set<string>();
    #connected: readonly BrowserMachine[] = [];
    #notice: string | null = null;
    #noticeRestart = false;
    /** Opened in the person's own browser: asked for in a window here, and what the host says of all of Genie's windows (Tynn #1285). */
    readonly #yours = new WorkBook(() => { this.#sayOpening(); });
    #told: readonly string[] = [];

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

    /** The sites the host is opening in the person's own browser, asked for in any of Genie's windows (Tynn #1285). */
    openingYours(hosts: readonly string[]): void { this.#told = hosts; this.#sayOpening(); }

    /** The same, asked for in a window here: every one of them says so until it is over. */
    openYours<T>(host: string, run: () => Promise<T>): Promise<T> { return this.#yours.during({ action: 'site.open-yours', of: host.toLowerCase() }, run); }

    #opening(): readonly string[] { return [...new Set([...this.#yours.list().map((work) => work.of), ...this.#told])]; }
    #sayOpening(): void { for (const { browser } of this.#windows.values()) browser.setOpeningYours(this.#opening()); }

    /** The machines connected now. One that came back is not asked about any more: the pages kept for the question stay. */
    machines(connected: readonly BrowserMachine[]): void {
        const before = new Set(this.#connected.map((m) => m.key));
        this.#connected = connected;
        for (const { browser } of this.#own()) browser.setMachines(connected);
        for (const { key } of connected) {
            // Listed all along, it did not come back: a machine can be forgotten while a window is still connected to it.
            if (before.has(key) || !this.#leaving.has(key)) continue;
            this.#back.add(key);
            for (const { browser } of this.#own()) browser.withdraw(key);
        }
    }

    /** `machine` did not open `host`: its tabs say `words`. */
    siteRefused(machine: string, host: string, words: string): void {
        for (const { browser } of this.#own()) browser.refused(host, words, machine);
    }

    /**
     * The person disconnected from it or forgot it: its logins end and its pages close, but one with text the person typed
     * and did not save closes only on their word, asked once for all of them. `removed`: this device lost its access there,
     * so every page closes at once and nothing is asked.
     */
    machineLeft(machine: string, removed: boolean): Promise<void> {
        if (!this.#sessions.has(machine)) return Promise.resolve();
        if (removed) { this.#closePages(machine); return Promise.resolve(); }
        // Left once more after it came back: that is the word that counts.
        this.#back.delete(machine);
        const leaving = this.#leaving.get(machine) ?? this.#leave(machine).finally(() => { this.#leaving.delete(machine); this.#back.delete(machine); });
        this.#leaving.set(machine, leaving);
        return leaving;
    }

    #closePages(machine: string): void {
        for (const { browser } of this.#own()) {
            for (const page of browser.pagesOf(machine)) browser.close(page.id);
            browser.withdraw(machine);
        }
        this.#ports.endSession(machine);
    }

    async #leave(machine: string): Promise<void> {
        const pages = this.#own().flatMap((entry) => entry.browser.pagesOf(machine).map((page) => ({ ...page, entry })));
        const name = pages[0]?.entry.browser.nameOf(machine) ?? 'that computer';
        const typed = await Promise.all(pages.map((page) => page.entry.browser.typedIn(page.id)));
        for (const [i, page] of pages.entries()) if (!typed[i]) page.entry.browser.close(page.id);
        this.#ports.endSession(machine);
        // Those the person closed meanwhile, or that a removal did, are not asked about.
        const unsaved = pages.filter((page, i) => typed[i] && page.entry.browser.pagesOf(machine).some((p) => p.id === page.id));
        const first = unsaved[0];
        if (!first || this.#back.has(machine)) return;
        // In front, on the page it is about: the person's own Disconnect brought it up.
        first.entry.shell.bringUp('user-gesture');
        first.entry.browser.activate(first.id);
        if (await first.entry.browser.ask(machine, name, unsaved.map((page) => page.title))) this.#closePages(machine);
    }

    /** That window has the keyboard. */
    focused(key: string): void {
        if (this.#used.includes(key)) this.#used = [...this.#used.filter((k) => k !== key), key];
    }

    /** A window is gone. */
    closed(key: string): void {
        const entry = this.#windows.get(key);
        if (!entry) return;
        this.#windows.delete(key);
        this.#used = this.#used.filter((k) => k !== key);
        entry.browser.closeAll();
        this.#endUnused();
    }

    /**
     * `address` of `remote`, or of this computer. No address: the browser itself, the last used window as it is; with
     * `remote`, the one that shows that machine. `newWindow`: a new one, whatever is open.
     */
    open(address: string | null, activation: Activation, remote?: BrowserMachine, anchor?: Rect, newWindow = false): BrowserAnswer {
        const machine = remote?.key ?? THIS_COMPUTER;
        if (remote) for (const { browser } of this.#own()) browser.seeMachine(remote);
        const found = newWindow ? undefined : this.#windowFor(address, activation, machine, remote !== undefined);
        if (found) found.shell.bringUp(activation, anchor);
        const { browser } = found ?? this.#makeOn(machine, remote ? { ...remote, connected: true } : null, { activation, ...(anchor ? { anchor } : {}) });
        // No address: the page that window is on, which in a fresh one is the welcome page (Tynn #740), never the first site served.
        if (address === null) return { ok: true };
        // A site opened from Genie shows its tab when one is open (genie#1196): never a second tab on the same site.
        // Who asked decides the tab too (genie#1265): an agent's site waits in a tab behind the person's.
        return browser.showSite(address, activation, machine);
    }

    /** A new window asked for in the window `from`: beside it, on the machine it shows. */
    newWindow({ from }: { readonly from: string }): void {
        const asked = this.#windows.get(from)?.browser.chosenMachine() ?? null;
        this.#makeOn(asked?.key ?? THIS_COMPUTER, asked, { activation: 'user-gesture', beside: from });
    }

    /** A panel's site alone in its own window (the owner: "a single site ux"). */
    openSingle(panelKey: string, url: string): BrowserAnswer {
        const key = `${SINGLE}${panelKey}`;
        let entry = this.#windows.get(key);
        if (entry) entry.shell.bringUp('user-gesture');
        else entry = this.#make(key, { activation: 'user-gesture' });
        return entry.browser.showSite(url, 'user-gesture');
    }

    closeSingle(panelKey: string): void {
        this.#windows.get(`${SINGLE}${panelKey}`)?.shell.close();
    }

    /** The browser's own windows, the last used first. */
    #own(): Entry[] {
        return this.#used.map((key) => this.#windows.get(key)!).reverse();
    }

    #windowFor(address: string | null, activation: Activation, machine: string, named: boolean): Entry | undefined {
        const own = this.#own();
        if (address === null && !named) return own[0];
        return (address === null ? undefined : own.find((w) => w.browser.hasSite(address, machine)))
            ?? own.find((w) => w.browser.shows(machine))
            ?? (activation === 'background' ? own[0] : undefined);
    }

    #makeOn(machine: string, other: ShownMachine | null, how: Parameters<BrowserSetPorts['makeWindow']>[1]): Entry {
        const entry = this.#make(`${WINDOW}${++this.#made}`, how);
        if (other) entry.browser.seeMachine(other, other.connected);
        if (machine !== THIS_COMPUTER) entry.browser.choose(machine);
        return entry;
    }

    /** A machine no window shows any more, with no tab of it open, has its session ended. */
    #endUnused(): void {
        for (const machine of [...this.#sessions]) {
            if (this.#own().some(({ browser }) => browser.uses(machine))) continue;
            this.#sessions.delete(machine);
            this.#ports.endSession(machine);
        }
    }

    #make(key: string, how: Parameters<BrowserSetPorts['makeWindow']>[1]): Entry {
        const shell = this.#ports.makeWindow(key, how);
        const browser = new GenieBrowser({
            enabledHosts: this.#ports.enabledHosts,
            ...(this.#ports.siteLabels ? { siteLabels: this.#ports.siteLabels } : {}),
            ...(this.#ports.storeOf ? { storeOf: this.#ports.storeOf } : {}),
            // One count for every window: an agent's page id names one tab.
            newTabId: () => `tab-${++this.#tabs}`,
            createView: (id, events, url, machine) => {
                if (machine !== THIS_COMPUTER) this.#sessions.add(machine);
                return shell.createView(id, events, url, machine);
            },
            ...(shell.openExternal ? { openExternal: shell.openExternal } : {}),
            push: (snapshot) => { shell.push(snapshot); this.#endUnused(); },
            takeKeyboard: () => { shell.takeKeyboard(); },
        });
        const entry = { shell, browser };
        this.#windows.set(key, entry);
        browser.setNotice(this.#notice, this.#noticeRestart);
        browser.setOpeningYours(this.#opening());
        if (key.startsWith(SINGLE)) return entry;
        this.#used.push(key);
        browser.setMachines(this.#connected);
        return entry;
    }
}
