import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { administratorsPolicy, type AdministratorsPolicy } from './admin-policy.js';
import { writeJsonAtomic } from './store.js';

/**
 * WHERE THE DRIVER'S GUARD AGAINST PLUGINS IS NOT IN FORCE (Tynn #1192; core/plugin-guard.ts), by the account's folder: the next start
 * there is made without counting on it, so an agent is not started twice each time. What an earlier Genie found is forgotten once a
 * session did a whole turn without the driver saying so again; what this one found stays for as long as it runs.
 */
export class PluginGuardMemory {
    readonly #file: string;
    readonly #missing: Set<string>;
    readonly #foundHere = new Set<string>();

    constructor(file: string) {
        this.#file = file;
        let kept: unknown = null;
        try { kept = (JSON.parse(readFileSync(file, 'utf8')) as { missing?: unknown } | null)?.missing; } catch { /* none kept: the driver says it again */ }
        this.#missing = new Set(Array.isArray(kept) ? kept.filter((k): k is string => typeof k === 'string') : []);
    }

    missing(account: string): boolean { return this.#missing.has(account); }

    foundMissing(account: string): void {
        this.#foundHere.add(account);
        if (this.#missing.has(account)) return;
        this.#missing.add(account);
        this.#save();
    }

    /** A whole turn went by without the driver's report. */
    foundInForce(account: string): void {
        if (!this.#foundHere.has(account) && this.#missing.delete(account)) this.#save();
    }

    #save(): void { void writeJsonAtomic(this.#file, { missing: [...this.#missing] }).catch(() => { /* the driver says it again */ }); }
}

/** Whether this build's driver has the guard. One that does not is given no lists, and Genie does without it. */
export const driverHasGuard = (): boolean => 'droppedMarketplaces' in (ClaudeDriver.prototype ?? {});

/** For every `SessionHost`. `runtime`: the folder of Genie's own files it keeps this in. */
export const pluginGuardOption = (runtime: string): { pluginGuard?: PluginGuardMemory; administratorsPolicy: (configDir: string) => Promise<AdministratorsPolicy> } =>
    ({ ...(driverHasGuard() ? { pluginGuard: new PluginGuardMemory(join(runtime, 'plugin-guard.json')) } : {}), administratorsPolicy: (configDir) => administratorsPolicy(configDir) });
