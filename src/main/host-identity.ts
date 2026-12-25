import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * THE HOST'S IDENTITY AS THE RUNNING APP READS IT (Tynn #1318): `host-identity.json` beside the built host.js, which the main
 * build writes (scripts/host-identity.mjs says what it covers; the feed and the release plan read the same file there). It
 * names every built file the host runs, so it is held to them here: a file that is gone or another one, or an identity cut
 * short, is no identity, and an app that cannot say which host it has takes a full update.
 */
export const HOST_IDENTITY_FILE = 'host-identity.json';

export interface HostIdentity {
    /** 12 hex: the same host, the same hash. */
    readonly hash: string;
    /** Every built file of the host, as it lies beside host.js, and its SHA-256. */
    readonly files: Readonly<Record<string, string>>;
}

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The identity beside `hostScript`, or why there is none that can be used, in words. */
export function readHostIdentity(hostScript: string): HostIdentity | { readonly problem: string } {
    const dir = dirname(hostScript);
    let read: unknown;
    try {
        read = JSON.parse(readFileSync(join(dir, HOST_IDENTITY_FILE), 'utf8'));
    } catch {
        return { problem: `${HOST_IDENTITY_FILE} is not in it, or cannot be read` };
    }
    if (!isObject(read)) return { problem: `${HOST_IDENTITY_FILE} is not whole` };
    const { hash, ...content } = read;
    const { schema, files } = content;
    // Its hash is over the rest of the file, as the build wrote it (scripts/host-identity.mjs `sealed`).
    if (typeof hash !== 'string' || schema !== 1 || !isObject(files) || !('host.js' in files) || sha256(JSON.stringify(content)).slice(0, 12) !== hash) return { problem: `${HOST_IDENTITY_FILE} is not whole` };
    const named: Record<string, string> = {};
    for (const [name, sum] of Object.entries(files)) {
        let now: string | null = null;
        try { now = sha256(readFileSync(join(dir, name))); } catch { /* said below */ }
        if (now === null) return { problem: `${name} is not in it` };
        if (now !== sum) return { problem: `${name} is not the one its build made` };
        named[name] = now;
    }
    return { hash, files: named };
}
