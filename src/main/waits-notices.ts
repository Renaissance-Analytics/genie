/**
 * THE SYSTEM'S NOTICES OF THE WINDOWS ON OTHER MACHINES (Tynn #1817): who waits to be let in there. The window says whose and when; they
 * are put up here, since a page that is ended has no moment left to take one off. So a notice goes with its window, however that
 * goes: closed, loaded anew, crashed, or ended by Genie because the account changed.
 */
interface Shown { on(event: 'click', listener: () => void): unknown; show(): void; close(): void }
export interface NoticeSender {
    readonly id: number;
    once(event: 'destroyed', listener: () => void): unknown;
    on(event: 'render-process-gone', listener: () => void): unknown;
    on(event: 'did-start-navigation', listener: (details: { readonly isMainFrame?: boolean; readonly isSameDocument?: boolean }) => void): unknown;
}
/** Of one window; nobody has so many people waiting. */
const MOST = 20;

export class WaitsNotices<S extends NoticeSender> {
    readonly #make: (title: string, body: string) => Shown | null;
    readonly #pressed: (sender: S, id: string) => void;
    readonly #up = new Map<number, Map<string, Shown>>();

    /** `make`: null where the system shows none. `pressed`: the person pressed it; the window brings its card, then itself, up. */
    constructor(make: (title: string, body: string) => Shown | null, pressed: (sender: S, id: string) => void) { this.#make = make; this.#pressed = pressed; }

    show(sender: S, id: unknown, title: unknown, body: unknown): void {
        if (typeof id !== 'string' || typeof title !== 'string' || typeof body !== 'string') return;
        const own = this.#of(sender);
        if (own.has(id) || own.size >= MOST) return;
        const n = this.#make(title.slice(0, 300), body.slice(0, 300));
        if (!n) return;
        own.set(id, n);
        n.on('click', () => { if (own.get(id) === n) this.#pressed(sender, id); });
        n.show();
    }

    off(sender: S, id: unknown): void {
        const own = this.#up.get(sender.id), notice = typeof id === 'string' ? own?.get(id) : undefined;
        if (!own || !notice) return;
        own.delete(id as string);
        notice.close();
    }

    #of(sender: S): Map<string, Shown> {
        const known = this.#up.get(sender.id);
        if (known) return known;
        const own = new Map<string, Shown>(), all = (): void => { for (const id of [...own.keys()]) this.off(sender, id); };
        this.#up.set(sender.id, own);
        sender.on('render-process-gone', all);
        sender.on('did-start-navigation', (to) => { if (to.isMainFrame === true && to.isSameDocument !== true) all(); });
        sender.once('destroyed', () => { for (const notice of own.values()) notice.close(); own.clear(); this.#up.delete(sender.id); });
        return own;
    }
}
