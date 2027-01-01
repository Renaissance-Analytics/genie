import { TynnVersionMismatch } from '../core/tynn-api-version.js';
import { isTynnTooOld } from '../core/tynn-too-old.js';
import { ProxyRouteError } from './host-https-fetch.js';

/** No answer came from Tynn. `wrongProxy` is set where the computer's own proxy setting is what must be put right. */
export class TynnUnreached extends Error {
    constructor(message: string, readonly wrongProxy: string | null, options?: ErrorOptions) { super(message, options); this.name = 'TynnUnreached'; }
    /** For the log: with what broke below it. */
    technical(): string {
        return this.cause instanceof Error && !this.message.includes(this.cause.message) ? `${this.message} (${this.cause.message})` : this.message;
    }
}

export const wrongProxyWords = (proxy: string): string => `This computer’s settings name the proxy ${proxy}, and Genie cannot get through it. Check the proxy settings.`;
export const TYNN_FAILED = 'Tynn could not answer this just now. Look at your contacts, then try again in a moment.';

/** What a person can do about it, or null where it is nothing they can put right: then only the log names the cause. */
export function theirsToDo(error: unknown): string | null {
    if (isTynnTooOld(error) || error instanceof TynnVersionMismatch) return error.message;
    // The account says it with its own error; this workstation's own calls meet the proxy directly.
    const proxy = error instanceof TynnUnreached ? error.wrongProxy : error instanceof ProxyRouteError && error.wrong ? error.proxy : null;
    return proxy === null ? null : wrongProxyWords(proxy);
}
export const technical = (error: unknown): string => (error instanceof TynnUnreached ? error.technical() : error instanceof Error ? error.message : String(error));
