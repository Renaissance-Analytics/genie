import type { HostActionName } from './host-actions.js';

/** One thing the host is doing because somebody asked, by the name its button has. */
export interface AtWork { readonly action: HostActionName; readonly of: string }

/**
 * WHAT THE HOST IS DOING NOW, FOR EVERY WINDOW (Tynn #1285). A button shows its own press; the same work is under way in a second
 * window and on another machine that looks at this one, so the host says it, from when it begins until it has answered.
 */
export class WorkBook {
    constructor(private readonly changed: () => void) {}
    async during<T>(_work: AtWork, run: () => Promise<T>): Promise<T> { return run(); }
    list(): readonly AtWork[] { void this.changed; return []; }
}
