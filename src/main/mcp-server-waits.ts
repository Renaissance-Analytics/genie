import { REFUSED_GAP_MS, REFUSED_SPREAD_MS, refusedWaitMs } from '../core/mcp-wait.js';

/** A tool server as an agent was given it. `headers` carries its key: sent to that server only, and never logged. */
export interface ToolServer { readonly url: string; readonly headers: Readonly<Record<string, string>> }

export interface ServerWaitsPorts {
    /** One POST. Rejects when the server cannot be reached. */
    readonly post: (url: string, headers: Readonly<Record<string, string>>, body: string) => Promise<{ readonly status: number; readonly headers: { get(name: string): string | null }; text(): Promise<string> }>;
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => () => void;
    /** 0 to 1. */
    readonly random: () => number;
    readonly log?: (line: string) => void;
}

const ASK = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'genie', version: '1' } } });

/** `fine`: until when its last answer, no such refusal, stands for everyone, so that those who waited together ask once. */
interface Address { until: number; asking: Promise<boolean> | null; last: number; fine: number }

/**
 * THE WAIT FOR A TOOL SERVER THAT SAYS "TOO MANY REQUESTS" (Tynn #1483), one for each address: every agent refused there shares it. One request
 * asks at a time, none while a wait runs, and those that waited come back one after another.
 */
export class ServerWaits {
    readonly #at = new Map<string, Address>();
    readonly #sleeping = new Set<() => void>();
    #closed = false;
    readonly #p: ServerWaitsPorts;
    constructor(ports: ServerWaitsPorts) { this.#p = ports; }

    #address(url: string): Address {
        const key = new URL(url).origin;
        const known = this.#at.get(key) ?? { until: 0, asking: null, last: Number.NEGATIVE_INFINITY, fine: 0 };
        this.#at.set(key, known);
        return known;
    }

    #sleep(ms: number): Promise<void> {
        return new Promise((resolve) => {
            const done = (): void => { this.#sleeping.delete(done); cancel(); resolve(); };
            const cancel = this.#p.later(done, ms);
            this.#sleeping.add(done);
        });
    }

    /** Whether the server says "too many requests" now. Anything else, a failure included, is no refusal of this kind. */
    async #refused(server: ToolServer, at: Address): Promise<boolean> {
        try {
            const got = await this.#p.post(server.url, { ...server.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, ASK);
            if (got.status !== 429) { at.fine = this.#p.now() + REFUSED_GAP_MS; return false; }
            const now = this.#p.now(), wait = refusedWaitMs(got.headers.get('retry-after'), await got.text().catch(() => ''), now);
            at.until = now + wait + Math.round(this.#p.random() * REFUSED_SPREAD_MS);
            this.#p.log?.(`${new URL(server.url).host} says too many requests: asked again in ${Math.round((at.until - now) / 1_000)} s`);
            return true;
        } catch { at.fine = this.#p.now() + REFUSED_GAP_MS; return false; }
    }

    /**
     * Resolves once the server answers anything but "too many requests"; `waits` is told each time that it has to be waited for, and until when.
     * Whether it was refused at all.
     */
    async ready(server: ToolServer, waits: (untilMs: number) => void): Promise<boolean> {
        const at = this.#address(server.url);
        let refused = false;
        while (!this.#closed) {
            if (at.until > this.#p.now()) {
                refused = true;
                waits(at.until);
                await this.#sleep(at.until - this.#p.now());
                continue;
            }
            if (at.fine > this.#p.now()) break;
            const asking = at.asking ??= this.#refused(server, at).finally(() => { at.asking = null; });
            if (!await asking) break;
        }
        return refused;
    }

    /** One agent comes back to that address now: 0, or how long it is not its turn yet (another has just come back, or a wait runs). */
    turn(url: string): number {
        const at = this.#address(url), now = this.#p.now(), left = Math.max(at.until, at.last + REFUSED_GAP_MS) - now;
        if (left > 0) return left;
        at.last = now;
        return 0;
    }

    /** An agent is to be started (Genie's own start): at once, or, while a server is waited for, after that and one after another. */
    async hold(): Promise<void> {
        const waited = [...this.#at].filter(([, a]) => Math.max(a.until, a.last + REFUSED_GAP_MS) > this.#p.now()).map(([origin]) => origin);
        for (const origin of waited) {
            for (let left = this.turn(origin); left > 0 && !this.#closed; left = this.turn(origin)) await this.#sleep(left);
        }
    }

    sleep(ms: number): Promise<void> { return this.#closed ? Promise.resolve() : this.#sleep(ms); }

    close(): void { this.#closed = true; for (const done of [...this.#sleeping]) done(); }
}
