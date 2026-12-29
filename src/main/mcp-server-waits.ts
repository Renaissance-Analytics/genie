import { HOLD_MAX_MS, REFUSED_GAP_MS, REFUSED_SPREAD_MS, refusedWaitMs } from '../core/mcp-wait.js';

/** A tool server as an agent was given it. `headers` carries its key: sent to that server only, and never logged. */
export interface ToolServer { readonly url: string; readonly headers: Readonly<Record<string, string>> }

export interface ServerWaitsPorts {
    /** One POST; it resolves with the status. Rejects when the server cannot be reached. `signal` ends it, an answer still open with it. */
    readonly post: (url: string, headers: Readonly<Record<string, string>>, body: string, signal: AbortSignal) => Promise<{ readonly status: number; readonly headers: { get(name: string): string | null }; text(): Promise<string> }>;
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => () => void;
    /** 0 to 1. */
    readonly random: () => number;
    readonly log?: (line: string) => void;
}

const ASK = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'genie', version: '1' } } });

/** `fine`: until when its last answer, no such refusal, stands for everyone, so that those who waited together ask once. `refusals`: in a row. */
interface Address { until: number; asking: Promise<boolean> | null; last: number; fine: number; refusals: number }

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
        const known = this.#at.get(key) ?? { until: 0, asking: null, last: Number.NEGATIVE_INFINITY, fine: 0, refusals: 0 };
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
        const call = new AbortController();
        try {
            const got = await this.#p.post(server.url, { ...server.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, ASK, call.signal);
            if (got.status !== 429) { at.fine = this.#p.now() + REFUSED_GAP_MS; at.refusals = 0; return false; }
            at.refusals += 1;
            const now = this.#p.now(), wait = refusedWaitMs(got.headers.get('retry-after'), await got.text().catch(() => ''), now, at.refusals);
            at.until = now + wait + Math.round(this.#p.random() * REFUSED_SPREAD_MS);
            this.#p.log?.(`${new URL(server.url).host} says too many requests: asked again in ${Math.round((at.until - now) / 1_000)} s`);
            return true;
        } catch { at.fine = this.#p.now() + REFUSED_GAP_MS; return false; } finally { call.abort(); }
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

    /**
     * One agent comes back to these addresses now: 0, or how long it is not its turn yet (another has just come back, or a wait runs). Its place is
     * taken only once all of them are free.
     */
    turn(urls: readonly string[]): number {
        const all = new Set(urls.map((url) => this.#address(url))), now = this.#p.now();
        const left = Math.max(0, ...[...all].map((at) => Math.max(at.until, at.last + REFUSED_GAP_MS) - now));
        if (left === 0) for (const at of all) at.last = now;
        return left;
    }

    /** An agent is to be started (Genie's own start): at once, or, while a server is waited for, after that and one after another; after HOLD_MAX_MS
     *  in any case, and then it is brought back like any other. */
    async hold(name: string): Promise<void> {
        const waited = [...this.#at].filter(([, a]) => Math.max(a.until, a.last + REFUSED_GAP_MS) > this.#p.now()).map(([origin]) => origin);
        const end = this.#p.now() + HOLD_MAX_MS;
        for (let left = this.turn(waited); left > 0 && !this.#closed; left = this.turn(waited)) {
            const may = end - this.#p.now();
            if (may <= 0) { this.#p.log?.(`${name} is started now: held for ${HOLD_MAX_MS / 60_000} minutes for ${waited.map((origin) => new URL(origin).host).join(', ')}`); return; }
            await this.#sleep(Math.min(left, may));
        }
    }

    sleep(ms: number): Promise<void> { return this.#closed ? Promise.resolve() : this.#sleep(ms); }

    close(): void { this.#closed = true; for (const done of [...this.#sleeping]) done(); }
}
