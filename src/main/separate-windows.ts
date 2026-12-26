import { sameFlowWindow } from '../core/route.js';
import { sameTakeOverWindow, takeOverTerminalOf } from '../core/take-over-route.js';

/** What is needed of a window of its own; Electron's BrowserWindow is one. */
export interface SeparateWindow {
    isDestroyed(): boolean;
    close(): void;
    on(event: 'closed', listener: () => void): unknown;
    readonly webContents: { getURL(): string };
}

/**
 * GENIE'S SEPARATE WINDOWS, FOUND AGAIN IN ONE PLACE (Tynn #1312): a workspace's files or terminals, a flow, a Take Over. A window
 * rewrites its own address (`genie://files/<id>` becomes `genie://<workstation>/<name>/files`), so it is told apart by the route it
 * was opened on, never by what its address says. The one that moves is a flow: a new one is the flow it was saved as, which its
 * address then names. A window for another machine is not told here, so it is never found for a route of this one.
 */
export class SeparateWindows<W extends SeparateWindow> {
    readonly #open = new Map<W, string>();

    /** `window` was made for `route`. */
    opened(route: string, window: W): void {
        this.#open.set(window, route);
        window.on('closed', () => { this.#open.delete(window); });
    }

    /** The open window `route` asks for, or `null`. */
    find(route: string): W | null {
        for (const [window, openedOn] of this.#open) if (!window.isDestroyed() && isFor(window, openedOn, route)) return window;
        return null;
    }

    close(route: string): void {
        this.find(route)?.close();
    }
}

function isFor(window: SeparateWindow, openedOn: string, route: string): boolean {
    if (route.startsWith('genie://flow/')) {
        // Its page has no address until it has loaded.
        const at = window.webContents.getURL().split('#')[1] ?? openedOn;
        return at === route || sameFlowWindow(`#${at}`, route);
    }
    return takeOverTerminalOf(route) === null ? openedOn === route : sameTakeOverWindow(`#${openedOn}`, route);
}
