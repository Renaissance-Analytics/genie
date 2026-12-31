import type { BrowserMachine } from '../core/browser-machines.js';
import type { BrowserActivation, BrowserAnchor, BrowserEvent, BrowserFacts, BrowserRemote } from './browser-service.js';

/**
 * THE GENIE BROWSER'S PROCESS, ITS LINK TO THE HOST (the host split, P2b). It adopts a running host and never starts or
 * replaces one, outlives the window, and links again when the host drops, its pages staying up. The host ending on purpose
 * ends this process too. Every part of it is a port, so the rule is tested without a process.
 */

export interface BrowserLinkClient {
    browserCall(method: string, args: readonly unknown[]): Promise<unknown>;
    onBrowserEvent(listener: (event: BrowserEvent) => void): () => void;
    close(): void;
}

export interface BrowserLinkPorts {
    /** A linked client, or null when no host answers. `onLost` is called when this link drops. */
    connect(onLost: () => void): Promise<BrowserLinkClient | null>;
    sleep(ms: number): Promise<void>;
    facts(facts: BrowserFacts): void;
    door(up: boolean): void;
    /** `anchor`: the Genie window that asked, where the browser window opens (Tynn #739). */
    open(url: string | null, activation: BrowserActivation, remote?: BrowserRemote, anchor?: BrowserAnchor, newWindow?: boolean): void;
    /** The workstations connected now (Tynn #1078). */
    machines?(connected: readonly BrowserMachine[]): void;
    /** Another workstation's door moved, or learned its CA. */
    remoteVia?(key: string, port: number, ca: string | null): void;
    /** Another workstation did not open a site, and why (Tynn #1261). */
    remoteRefused?(key: string, host: string, reason: string): void;
    /** The person left another machine, or this device was `removed` there (Tynn #1078). */
    remoteLeft?(key: string, removed: boolean): void;
    /** The sites being opened in the person's own browser, whichever of Genie's windows asked (Tynn #1285). */
    opening?(hosts: readonly string[]): void;
    openSingle?(panelKey: string, url: string): void;
    closeSingle?(panelKey: string): void;
    /** A call into a page, from the `pages` tool. */
    pageCall?(event: Extract<BrowserEvent, { kind: 'pageCall' }>, client: BrowserLinkClient): void;
    /** Anything else the host says, for a side that watches it (the cookie sync). */
    other?(event: BrowserEvent): void;
    /** Linked: the current pages are said again. */
    linked?(client: BrowserLinkClient): void;
    quit(): void;
    log(line: string): void;
}

const RETRY_MS = 2_000;

export function runBrowserLink(ports: BrowserLinkPorts): { readonly linked: Promise<void>; stop(): void } {
    let stopped = false;
    let client: BrowserLinkClient | null = null;
    let known = false;
    /** What is being opened was said since the link was made: newer than the answer that is on its way. */
    let said = false;
    const held: Array<() => void> = [];
    let firstLink: () => void = () => {};
    const linked = new Promise<void>((resolve) => { firstLink = resolve; });

    const onFacts = (facts: BrowserFacts): void => {
        ports.facts(facts);
        known = true;
        for (const run of held.splice(0)) run();
    };
    const onEvent = (event: BrowserEvent): void => {
        if (event.kind === 'facts') onFacts(event.facts);
        else if (event.kind === 'door') ports.door(event.up);
        else if (event.kind === 'quit') ports.quit();
        else if (event.kind === 'pages' || event.kind === 'poppedBack' || event.kind === 'browserUp') return;
        else if (event.kind === 'cookies' || event.kind === 'cookiesWanted') ports.other?.(event);
        else if (event.kind === 'closeSingle') ports.closeSingle?.(event.panelKey);
        else if (event.kind === 'openSingle') { if (known) ports.openSingle?.(event.panelKey, event.url); else held.push(() => ports.openSingle?.(event.panelKey, event.url)); }
        else if (event.kind === 'pageCall') { if (client) ports.pageCall?.(event, client); }
        else if (event.kind === 'machines') ports.machines?.(event.machines);
        else if (event.kind === 'remoteRefused') ports.remoteRefused?.(event.key, event.host, event.reason);
        else if (event.kind === 'remoteLeft') ports.remoteLeft?.(event.key, event.removed);
        else if (event.kind === 'opening') { said = true; ports.opening?.(event.hosts); }
        else if (event.kind === 'remoteVia') ports.remoteVia?.(event.key, event.port, event.ca);
        else {
            const open = (): void => {
                if (event.newWindow) ports.open(event.url, event.activation, event.remote, event.anchor, true);
                else if (event.anchor) ports.open(event.url, event.activation, event.remote, event.anchor);
                else if (event.remote) ports.open(event.url, event.activation, event.remote);
                else ports.open(event.url, event.activation);
            };
            if (known) open(); else held.push(open);
        }
    };

    const link = async (): Promise<void> => {
        while (!stopped) {
            const found = await ports.connect(() => {
                client = null;
                if (stopped) return;
                ports.door(false);
                ports.opening?.([]);
                ports.log('browser: the link to the host dropped; trying again');
                void link();
            }).catch((error: unknown) => { ports.log(`browser: no host: ${error instanceof Error ? error.message : String(error)}`); return null; });
            if (found === null) { await ports.sleep(RETRY_MS); continue; }
            client = found;
            said = false;
            found.onBrowserEvent(onEvent);
            const answer = await found.browserCall('register', []) as { facts: BrowserFacts | null; doorUp: boolean; machines?: readonly BrowserMachine[] };
            // Linked first: what a held open starts (a store asking for its cookies) needs the link.
            ports.linked?.(found);
            // Before what waited for this browser is opened; an older host says none.
            ports.machines?.(answer.machines ?? []);
            if (answer.facts !== null) onFacts(answer.facts);
            ports.door(answer.doorUp);
            // An older host does not know the question: each window then shows its own.
            if (ports.opening) void found.browserCall('opening', []).then((hosts) => { if (!said && client === found && Array.isArray(hosts)) ports.opening?.(hosts.map(String)); }, () => {});
            firstLink();
            return;
        }
    };
    void link().catch((error: unknown) => ports.log(`browser: linking failed: ${error instanceof Error ? error.message : String(error)}`));

    return {
        linked,
        stop() { stopped = true; client?.close(); client = null; },
    };
}
