/**
 * EVERY NOTICE GENIE PUTS ON THE DESKTOP (Tynn #1817). Electron holds the one it was asked to show only weakly (45.0.0,
 * electron_api_notification.cc): with nothing else holding it, the next clean-up of the memory takes it, and then it still stands on the
 * desktop and a press on it reaches nobody. So each is held here until it is pressed, is closed or could not be shown. This is the one
 * place that makes them (test/desktop-notices-1817.test.ts holds src to that).
 */
/** The slice of Electron's Notification this uses. */
export interface SystemNotice {
    on(event: 'click', listener: (event?: unknown) => void): unknown;
    on(event: 'close', listener: (event?: unknown) => void): unknown;
    on(event: 'failed', listener: (event?: unknown) => void): unknown;
    show(): void;
    close(): void;
}
/** One notice, for who puts it up. */
export interface DesktopNotice {
    on(event: 'click', listener: () => void): unknown;
    show(): void;
    close(): void;
}
/** For a desktop that never says that one is closed: more than any shows (Windows keeps 20 of one app). The oldest goes off it then. */
const MOST = 100;

/** Windows: it slid away and lies among the others in the notification centre, where it can still be pressed. */
const slidAway = (event: unknown): boolean => (event as { readonly reason?: unknown } | undefined)?.reason === 'timedOut';

export class DesktopNotices {
    readonly #system: (title: string, body: string) => SystemNotice | null;
    readonly #up = new Set<SystemNotice>();

    /** `system`: null where the system shows none. */
    constructor(system: (title: string, body: string) => SystemNotice | null) { this.#system = system; }

    /** How many are held. */
    get held(): number { return this.#up.size; }

    make(title: string, body: string): DesktopNotice | null {
        const notice = this.#system(title, body);
        if (!notice) return null;
        const over = (): void => { this.#up.delete(notice); };
        notice.on('click', over);
        notice.on('failed', over);
        notice.on('close', (event) => { if (!slidAway(event)) over(); });
        return {
            on: (_event, listener) => { notice.on('click', () => { listener(); }); },
            show: () => {
                this.#up.add(notice);
                notice.show();
                if (this.#up.size <= MOST) return;
                const [oldest] = this.#up;
                if (oldest) { this.#up.delete(oldest); oldest.close(); }
            },
            close: () => { over(); notice.close(); },
        };
    }

    show(title: string, body: string, pressed?: () => void): void {
        const notice = this.make(title, body);
        if (pressed) notice?.on('click', pressed);
        notice?.show();
    }
}
