import { Socket } from 'node:net';

/**
 * NO TEST REACHES A REAL PROVIDER (Tynn #874): a stand-in that is missing is an error, never the real address. Every connection of this
 * process goes through `Socket.connect`, those of `fetch`, `node:https` and `node:tls` too. NOT seen: another process that a test starts (the
 * host and the provider programs have their own stop), and an address given as bare numbers.
 *
 * test/no-provider-874.test.ts reads the deployment code: a host named there that is not covered here is red.
 */
const PROVIDERS = [
    'laravel.com', 'laravel.cloud', 'digitalocean.com', 'digitaloceanspaces.com', 'ondigitalocean.app', 'vercel.com', 'vercel.sh', 'vercel.app', 'render.com', 'onrender.com',
    'amazonaws.com', 'amazon.com', 'aws.dev', 'api.aws', 'azure.com', 'azure.net', 'azurewebsites.net', 'microsoftonline.com', 'windows.net',
];
export function isProvider(host: string): boolean {
    const h = host.toLowerCase().replace(/[.]$/, '');
    return PROVIDERS.some((p) => h === p || h.endsWith(`.${p}`));
}

/** Where `connect` is asked to go: (options), (port, host), or both already in one list. */
export function hostOf(args: readonly unknown[]): string {
    const first: unknown = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
    if (typeof first === 'object' && first !== null) {
        const { host, servername } = first as { host?: unknown; servername?: unknown };
        if (typeof servername === 'string' && isProvider(servername)) return servername;
        return typeof host === 'string' ? host : '';
    }
    return typeof args[1] === 'string' ? args[1] : '';
}

/** The names that were refused since the last look. */
export const REFUSED: string[] = [];
export const takeRefused = (): string[] => REFUSED.splice(0);

/** Puts the stop in force. A caller that swallows the error is still seen in `REFUSED`. */
export function stopProviders(): void {
    const real = Socket.prototype.connect as (...args: unknown[]) => Socket;
    Socket.prototype.connect = function connect(this: Socket & { connecting: boolean }, ...args: unknown[]): Socket {
        const host = hostOf(args);
        if (!isProvider(host)) return real.apply(this, args);
        REFUSED.push(host);
        // Nothing is opened. The caller goes on with the socket it just made (TLS writes the name on it), so it hears of it a moment later.
        this.connecting = true;
        process.nextTick(() => { this.destroy(new Error(`A test asked the real provider ${host}. Give it a stand-in.`)); });
        return this;
    } as typeof Socket.prototype.connect;
}
