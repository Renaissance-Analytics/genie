import { normalizeNavUrl } from './genie-browser.js';

/**
 * LIVE SITE PANELS (beta.35 item 36, step 5; the owner, FTQ q_227d0bb6: site panels are LIVE pages). A workspace tab's
 * `site` panel is a real page placed over the panel's box in the window. Never an iframe: measured on Electron 45.2.2, a
 * framed site keeps no SameSite=Lax login. The page is a <webview> (renderer/site-webview-layer.ts).
 *
 * One view per panel (`workspace:tab:cell`), made on its first showing; the box moving moves it, a different site loads
 * in it, a box that is off screen (zero-sized, or the tab not shown) hides it with its page kept, a panel that is gone
 * closes it. Only a Genie site this workstation serves is shown (core/genie-browser.ts `normalizeNavUrl`); one that stops
 * being served closes the panel's page rather than leave a stale one. The page sits behind {@link PanelViewPort}.
 */

export interface Bounds {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    /** What of it can be seen: the rest is cut off (Tynn #1648). Not given: all of it. */
    readonly seen?: Omit<Bounds, 'seen'>;
}

export interface PanelViewPort {
    load(url: string): void;
    reload(): void;
    /** Where the page is, and what of it can be seen, in whole pixels. */
    setBounds(bounds: Required<Bounds>): void;
    setVisible(visible: boolean): void;
    destroy(): void;
}

export interface SitePanelPorts {
    /** The `.gen` hosts this workstation serves, now. */
    readonly enabledHosts: () => readonly string[];
    readonly createView: (panelKey: string) => PanelViewPort;
}

/** In whole pixels, by its edges: two that meet still do. */
function whole(b: Omit<Bounds, 'seen'>): Omit<Bounds, 'seen'> {
    const x = Math.round(b.x), y = Math.round(b.y);
    return { x, y, width: Math.max(0, Math.round(b.x + b.width) - x), height: Math.max(0, Math.round(b.y + b.height) - y) };
}

/** What two areas share: with no width or no height, nothing. */
export function shared(a: Omit<Bounds, 'seen'>, b: Omit<Bounds, 'seen'>): Omit<Bounds, 'seen'> {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

export class SitePanelViews {
    readonly #ports: SitePanelPorts;
    readonly #panels = new Map<string, { view: PanelViewPort; url: string; shown: boolean }>();

    constructor(ports: SitePanelPorts) {
        this.#ports = ports;
    }

    /** The panel's site, over its box — or why it is not shown (and nothing is). */
    show(panelKey: string, host: string, bounds: Bounds): { ok: true } | { ok: false; error: string } {
        const nav = normalizeNavUrl(host, new Set(this.#ports.enabledHosts()));
        if ('error' in nav) {
            this.remove(panelKey);
            return { ok: false, error: nav.error };
        }
        const url = `https://${new URL(nav.url).hostname}/`;
        let panel = this.#panels.get(panelKey);
        if (!panel) {
            panel = { view: this.#ports.createView(panelKey), url: '', shown: false };
            this.#panels.set(panelKey, panel);
        }
        if (panel.url !== url) {
            panel.url = url;
            panel.view.load(url);
        }
        panel.shown = true;
        this.move(panelKey, bounds);
        return { ok: true };
    }

    /** Its box moved: a page that is shown goes along, and is hidden while nothing of the box can be seen. */
    move(panelKey: string, bounds: Bounds): void {
        const panel = this.#panels.get(panelKey);
        if (!panel?.shown) return;
        const box = whole(bounds), seen = shared(box, whole(bounds.seen ?? bounds));
        const any = seen.width > 0 && seen.height > 0;
        if (any) panel.view.setBounds({ ...box, seen });
        panel.view.setVisible(any);
    }

    /** Off screen: hidden, its page kept. */
    hide(panelKey: string): void {
        const panel = this.#panels.get(panelKey);
        if (!panel) return;
        panel.shown = false;
        panel.view.setVisible(false);
    }

    reload(panelKey: string): void {
        this.#panels.get(panelKey)?.view.reload();
    }

    /** The panel is gone: its page closes. */
    remove(panelKey: string): void {
        const panel = this.#panels.get(panelKey);
        if (!panel) return;
        this.#panels.delete(panelKey);
        panel.view.destroy();
    }

    /**
     * A workspace's tabs changed: each of ITS panels (`<workspaceId>:…`) that is no longer a site panel there closes. Other
     * workspaces' panels are untouched.
     */
    retainIn(workspaceId: string, keep: ReadonlySet<string>): void {
        for (const key of [...this.#panels.keys()]) if (key.startsWith(`${workspaceId}:`) && !keep.has(key)) this.remove(key);
    }

    closeAll(): void {
        for (const key of [...this.#panels.keys()]) this.remove(key);
    }
}
