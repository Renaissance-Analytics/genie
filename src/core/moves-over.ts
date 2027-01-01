/**
 * AN UPDATE WAITS FOR A MOVE (Tynn #1778). A workspace on its way to another folder is neither running nor idle: its agents
 * are stopped, so the drain that waits for them saw nothing to wait for, and the host ended in the middle of the copy. It has
 * no time limit: a copy to another disk takes as long as it takes, and a person can cancel it in its dialog or press
 * "Proceed now", which cuts it off; where the wait is shown, it can be cancelled too, and the update goes on when all is back; the next host takes it up (main/workspace-move-host.ts, `takeUp`).
 */
export class MovesOver {
    readonly #names: () => readonly string[];
    #waiting: { readonly go: (goesOn: boolean) => void; readonly said: () => void } | null = null;
    #closed = false;
    #forced = false;
    readonly #cancel: { possible(): boolean; now(): void } | null;
    #asked = false;
    #before = '';

    /** `names`: the workspaces being moved now. `cancel`: whether they can still be cancelled, and doing it. */
    constructor(names: () => readonly string[], cancel: { possible(): boolean; now(): void } | null = null) { this.#names = names; this.#cancel = cancel; }

    /** Resolves when none is being moved, or the person will not wait; `false`: the update was called off meanwhile. No move begins from here until `release`. */
    wait(said: () => void = () => {}): Promise<boolean> {
        this.#closed = true;
        if (this.#forced || this.#names().length === 0) return Promise.resolve(true);
        return new Promise((resolve) => {
            this.#waiting = { said, go: (goesOn) => { this.#waiting = null; this.#asked = false; resolve(goesOn); } };
            this.#before = this.#now();
            said();
        });
    }

    /** Whether the move that is waited for can be cancelled; `asked`: it was, and is going back. */
    canCancel(): boolean | 'asked' { return this.#waiting === null ? false : this.#asked ? 'asked' : this.#cancel?.possible() === true; }

    /** "Cancel the move", where the wait is shown. `false`: nothing could be cancelled. */
    cancel(): boolean {
        if (this.canCancel() !== true) return false;
        this.#asked = true;
        this.#cancel!.now();
        this.changed();
        return true;
    }

    #now(): string { return JSON.stringify([this.#names(), this.canCancel()]); }

    /** A move began or ended, or came to a point where it cannot be cancelled any more. */
    changed(): void {
        if (!this.#waiting) return;
        if (this.#names().length === 0) { this.#waiting.go(true); return; }
        const now = this.#now();
        if (now === this.#before) return;
        this.#before = now;
        this.#waiting.said();
    }

    /** "Proceed now"; it may come before the wait has begun. */
    force(): void { this.#forced = true; this.#waiting?.go(true); }

    /** The update did not come to its end: moves may begin again. */
    release(): void { this.#waiting?.go(false); this.#closed = false; this.#forced = false; }

    /** Whom the update waits for now; none when it does not wait. */
    now(): readonly string[] { return this.#waiting ? this.#names() : []; }

    /** Why no move may begin now, or `null`. */
    refusal(): string | null { return this.#closed ? 'Genie is about to restart for its update, so no workspace is moved now. Move it after that.' : null; }
}
