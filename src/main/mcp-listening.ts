import type { GenieMcpWait } from '../core/genie-mcp-wait.js';
import type { ProviderHold } from '../core/provider-hold.js';
import type { Verification } from './mcp-server.js';

/** As genie-host does it now (Tynn #1230): the server is opened once, its self-check is not acted on, and no agent waits for it. */
export class McpPortError extends Error {
    constructor(readonly code: string | null) { super('no port'); }
}

export interface McpListeningPorts {
    readonly open: (otherPort: boolean) => Promise<{ url: string }>;
    readonly check: () => Promise<Verification>;
    readonly changed: () => void;
    readonly log: (line: string) => void;
    readonly later?: ((run: () => void, ms: number) => () => void) | undefined;
}

export class McpListening {
    readonly #ports: McpListeningPorts;
    #serving = false;
    #verified: Verification | null = null;
    constructor(ports: McpListeningPorts) { this.#ports = ports; }
    get serving(): boolean { return this.#serving; }
    get verified(): Verification | null { return this.#verified; }
    wait(): GenieMcpWait | null { return null; }
    async try(): Promise<void> {
        try {
            await this.#ports.open(false);
            this.#serving = true;
            this.#verified = await this.#ports.check();
        } catch (error) { this.#ports.log(String(error)); }
    }
    async stop(): Promise<void> {}
}

export const GENIE_MCP = 'genie-mcp';
export function heldForMcp(hold: ProviderHold): ProviderHold { return hold; }
export function holdForMcp(_hold: ProviderHold, _wait: GenieMcpWait | null, _ask: () => void): void {}
