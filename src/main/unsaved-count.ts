/**
 * THE HOST KNOWS HOW MANY FILES THIS GENIE HAS ONLY IN MEMORY (Tynn #1360), so that an update asked for from elsewhere does not start over
 * them. The number alone, told when it changes and each time this Genie links.
 */
export interface UnsavedCountPorts {
    /** How many there are, and whether some are too new to be counted yet. */
    count(): { readonly files: number; readonly later: boolean };
    tell(files: number): Promise<unknown>;
}

/** What is typed changes many times a second. */
const SOON_MS = 1_000;
/** An update that is pressed here does not wait longer for a host that does not answer. */
const TELL_MS = 1_500;

export class UnsavedCount {
    readonly #ports: UnsavedCountPorts;
    #told: number | null = null;
    #soon: ReturnType<typeof setTimeout> | null = null;

    constructor(ports: UnsavedCountPorts) { this.#ports = ports; }

    changed(): void {
        if (this.#soon !== null) return;
        this.#soon = setTimeout(() => { this.#soon = null; void this.now(); }, SOON_MS);
        this.#soon.unref?.();
    }

    /** Another link, or another host: it has been told nothing. */
    linked(): void { this.#told = null; void this.now(); }

    /** Settles once the host has it, or cannot take it. */
    async now(): Promise<void> {
        const { files, later } = this.#ports.count();
        if (later) this.changed();
        if (files === this.#told) return;
        this.#told = files;
        let limit: ReturnType<typeof setTimeout> | undefined;
        const over = new Promise<void>((resolve) => { limit = setTimeout(resolve, TELL_MS); });
        // An earlier host has no such number, and holds nothing back.
        try { await Promise.race([this.#ports.tell(files), over]); } catch { /* It is told again when it links. */ } finally { clearTimeout(limit); }
    }
}
