/** What is needed of a window of its own; Electron's BrowserWindow is one. */
export interface SeparateWindow {
    isDestroyed(): boolean;
    close(): void;
    on(event: 'closed', listener: () => void): unknown;
    readonly webContents: { getURL(): string };
}

export class SeparateWindows<W extends SeparateWindow> {
    readonly #open = new Map<W, string>();

    /** `window` was made for `route`. */
    opened(route: string, window: W): void {
        this.#open.set(window, route);
        window.on('closed', () => { this.#open.delete(window); });
    }

    /** The open window `route` asks for, or `null`. */
    find(route: string): W | null {
        for (const window of this.#open.keys()) if (!window.isDestroyed() && window.webContents.getURL().endsWith(`#${route}`)) return window;
        return null;
    }

    close(route: string): void {
        this.find(route)?.close();
    }
}
