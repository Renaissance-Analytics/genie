/** Which genie-host a build carries (scripts/host-identity.mjs, Tynn #1318). */
import type { Plugin } from 'vite';
export interface HostIdentity {
    hash: string;
    schema: number;
    /** `<platform>-<arch>`: the system the native files were read for. */
    system: string;
    /** The files the host is started on or starts by name, as they lie in dist/main. */
    entries: string[];
    /** Every built file of the host (as it lies in dist/main) and its SHA-256. */
    files: Record<string, string>;
    /** Every package it needs (its path in package-lock.json), as `<version> <integrity>`. */
    packages: Record<string, string>;
    /** Those packages' programs and addons for this system, and their SHA-256 as the packages ship them. */
    native: Record<string, string>;
    electron: string;
    caddy: string;
}
export const HOST_IDENTITY_FILE: string;
export function saysFile(code: string, name: string): boolean;
export function sealed<T extends object>(content: T): T & { hash: string };
export function readHostIdentity(hostScript: string): HostIdentity;
export function hostIdentity(options?: { root?: string; platform?: string; arch?: string }): Plugin;
