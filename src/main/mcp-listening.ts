import { createServer } from 'node:net';
import { MCP_STARTING, mcpWaitOf, type GenieMcpWait } from '../core/genie-mcp-wait.js';
import type { ProviderHold } from '../core/provider-hold.js';
import type { Verification } from './mcp-server.js';

/**
 * GENIE'S MCP SERVER IS KEPT TRYING UNTIL IT SERVES (Tynn #1230). It was started once: a port that could not be opened, or a
 * server that did not answer its own question, was a line in a log, and every agent then started without Genie's tools until
 * Genie was restarted. Now a try that fails is followed by one on another port, then by another round after a pause, for as
 * long as it takes. It serves only once it has answered; until then the agents' starts wait (`holdForMcp`).
 */
export const MCP_RETRY_PAUSES_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000] as const;
/** Rounds that failed before the person is given the reason: a security program at sign-in often lets go in a moment. */
export const ROUNDS_BEFORE_SAID = 3;

/** No port on this computer's own address would open; `code` is what the system answered to a plain listener. */
export class McpPortError extends Error {
    constructor(readonly code: string | null) { super(`no port on 127.0.0.1 could be opened${code ? ` (${code})` : ''}`); }
}

/** What the system answers to a plain listener on 127.0.0.1 now (prism's transport does not say), or `null` when it opens. */
export function plainListenRefusal(): Promise<string | null> {
    return new Promise((resolve) => {
        const probe = createServer();
        probe.once('error', (error: NodeJS.ErrnoException) => resolve(error.code ?? error.message));
        probe.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => probe.close(() => resolve(null)));
    });
}

export interface McpListeningPorts {
    /** Open the door: the port it had last time, or (`otherPort`) one it has not used. */
    readonly open: (otherPort: boolean) => Promise<{ url: string }>;
    /** Ask the server something through that door, as an agent would. */
    readonly check: () => Promise<Verification>;
    /** It serves, or what is said of it changed. */
    readonly changed: () => void;
    readonly log: (line: string) => void;
    readonly later?: ((run: () => void, ms: number) => () => void) | undefined;
}

const timer = (run: () => void, ms: number): (() => void) => { const t = setTimeout(run, ms); t.unref?.(); return () => clearTimeout(t); };
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class McpListening {
    readonly #ports: McpListeningPorts;
    #serving = false;
    #stopped = false;
    #verified: Verification | null = null;
    #failed = 0;
    #words: string | null = null;
    #round: Promise<void> | null = null;
    #cancel: (() => void) | null = null;

    constructor(ports: McpListeningPorts) { this.#ports = ports; }

    get serving(): boolean { return this.#serving; }
    get verified(): Verification | null { return this.#verified; }

    /** What the agents wait for, or `null`: it serves. */
    wait(): GenieMcpWait | null {
        return this.#serving ? null : mcpWaitOf(this.#words === null ? null : { words: this.#words, trying: this.#round !== null });
    }

    /** Try now: at the start, after each pause, and when the person presses Try again. One round at a time. */
    try(): Promise<void> {
        if (this.#serving || this.#stopped) return Promise.resolve();
        if (this.#round) return this.#round;
        this.#cancel?.();
        this.#cancel = null;
        this.#round = this.#go().finally(() => { this.#round = null; if (!this.#stopped) this.#settled(); });
        if (this.#words !== null) this.#ports.changed();
        return this.#round;
    }

    /** No more tries. Resolves when the one running has ended; whoever stops it closes the server. */
    async stop(): Promise<void> {
        this.#stopped = true;
        this.#serving = false;
        this.#cancel?.();
        await this.#round?.catch(() => undefined);
    }

    async #go(): Promise<void> {
        for (const otherPort of [false, true]) {
            let words: string, line: string, opened = false;
            try {
                const { url } = await this.#ports.open(otherPort);
                opened = true;
                let answer = await this.#ports.check();
                // Out of time says nothing about the port: this same process answers, and it may have stalled. Its port is in
                // every synced file, so it is asked once more before another is taken. A refusal or a wrong answer is not.
                if (!answer.ok && answer.timedOut && !this.#stopped) {
                    this.#ports.log(`mcp: ${url} has not answered yet (${answer.reason}); asking again on the same port`);
                    answer = await this.#ports.check();
                }
                if (this.#stopped) return;
                this.#verified = answer;
                if (answer.ok) { this.#serving = true; this.#failed = 0; this.#words = null; return; }
                words = 'Genie’s own tools for agents do not answer on this computer; a firewall or security program may be blocking them.';
                line = `it did not answer on ${url}: ${answer.reason}`;
            } catch (error) {
                if (this.#stopped) return;
                words = error instanceof McpPortError ? `Genie could not open a port on this computer for its agents’ tools${error.code ? ` (${error.code})` : ''}.`
                    : `Genie could not prepare its own tools for agents: ${said(error).replace(/\.$/, '')}.`;
                line = said(error);
                this.#verified = { ok: false, reason: line };
            }
            // A server that opened and did not answer is tried on another port; one that no port would take is not asked twice.
            const again = opened && !otherPort;
            this.#ports.log(`mcp: the loopback server did not start: ${line}${again ? '; trying another port' : ''}`);
            if (again) continue;
            this.#failed += 1;
            if (this.#failed >= ROUNDS_BEFORE_SAID) this.#words = words;
            return;
        }
    }

    #settled(): void {
        if (!this.#serving) {
            const ms = MCP_RETRY_PAUSES_MS[Math.min(this.#failed, MCP_RETRY_PAUSES_MS.length) - 1] ?? MCP_RETRY_PAUSES_MS[0];
            this.#ports.log(`mcp: trying again in ${ms / 1000} s`);
            this.#cancel = (this.#ports.later ?? timer)(() => { this.#cancel = null; void this.try(); }, ms);
        }
        this.#ports.changed();
    }
}

/** The one key of the hold every agent's start is under until Genie's MCP serves. */
export const GENIE_MCP = 'genie-mcp';

/** What an agent's start waits for besides its CLI: held from before the host serves. */
export function heldForMcp(hold: ProviderHold): ProviderHold { hold.hold(GENIE_MCP, MCP_STARTING); return hold; }

/** The agents' hold follows the server: let go once it serves, and said anew (`ask`: the waiting starts are asked again) when the reason changes. */
export function holdForMcp(hold: ProviderHold, wait: GenieMcpWait | null, ask: () => void): void {
    if (wait === null) { hold.release(GENIE_MCP); return; }
    if (hold.words(GENIE_MCP) === wait.words) return;
    hold.hold(GENIE_MCP, wait.words);
    ask();
}
