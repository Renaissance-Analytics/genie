import type { ProviderHold } from '../core/provider-hold.js';
import { runStartupUpdates, startupTasks, STARTUP_CHECK_LIMIT_MS, STARTUP_UPDATES_LIMIT_MS, type StartupUpdatesReport, type StartupUpdateTask } from '../core/startup-updates.js';
import { HOST_TOOLS } from '../core/toolchain.js';
import { PROVIDER_TOOL } from '../core/cli-repair.js';
import { providerName } from '../core/provider-health.js';
import type { FeaturePorts } from './feature-ipc.js';
import { readCliUpdateMarks, writeCliUpdateMark } from './cli-update-marks.js';
import { writeStartupProgress } from './startup-updates-file.js';

/**
 * GENIE-HOST'S CLI UPDATES AT ITS START (Tynn #1067) — the host-side half of core/startup-updates.ts. genie-host begins them
 * early in its boot and never waits for them (Tynn #1153): the providers' agents are held instead. The updates are the
 * toolchain's own (`update`, the same Update a Toolchain row runs: the program the agents run, judged by the version after).
 * Progress goes to a file (startup-updates-file.ts) and every line to the lifecycle log.
 */

type Toolchain = NonNullable<FeaturePorts['toolchain']>;

export interface StartupUpdatesHostInput {
    readonly runtime: string;
    readonly toolchain: Pick<Toolchain, 'update' | 'repairCli' | 'updateHeld'>;
    /** Holds every provider named here until it is settled (`START_PROVIDERS`, held before this is called). */
    readonly hold?: ProviderHold;
    readonly stopping?: () => boolean;
    readonly check: Parameters<typeof startupTasks>[0]['check'];
    readonly fetchJson: (url: string) => Promise<unknown>;
    readonly log: (line: string) => void;
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Safe mode (Tynn #386): nothing changes by itself; the updates wait for a normal start. */
    readonly safeMode: boolean;
}

/** The providers whose CLI a start may replace. */
export const START_PROVIDERS: readonly string[] = Object.keys(PROVIDER_TOOL);

/** A test machine's stand-in update that takes a known time (GENIE_TEST_STARTUP_UPDATE_MS), for the ordering and limit rows only: it stands for Codex's. */
export function testStartupTask(env: Readonly<Record<string, string | undefined>>): StartupUpdateTask | null {
    const raw = env['GENIE_TEST_STARTUP_UPDATE_MS'];
    if (env['GENIE_TEST_MACHINE'] !== '1' || raw === undefined || !/^\d+$/.test(raw)) return null;
    const ms = Math.min(Number(raw), 600_000);
    return { label: 'Test update', provider: 'codex', run: (say) => new Promise((done) => { say('Waiting on purpose (GENIE_TEST_STARTUP_UPDATE_MS)'); setTimeout(() => done(`waited ${ms} ms`), ms); }) };
}

/** The limit: three minutes; a test machine may name another (GENIE_TEST_STARTUP_LIMIT_MS). */
export function startupLimitMs(env: Readonly<Record<string, string | undefined>>): number {
    const raw = env['GENIE_TEST_STARTUP_LIMIT_MS'];
    return env['GENIE_TEST_MACHINE'] === '1' && raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : STARTUP_UPDATES_LIMIT_MS;
}

/** The registry URL of a package's latest version, or null when the name is not one the registry could hold. */
export function npmLatestUrl(pkg: string): string | null {
    // npm's rule for a new package name (validate-npm-package-name): lower case, URL-safe, an optional `@scope/`, <= 214.
    const name = /^(?:@([a-z0-9-~][a-z0-9-._~]*)\/)?([a-z0-9-~][a-z0-9-._~]*)$/.exec(pkg);
    if (name === null || pkg.length > 214) return null;
    const [, scope, bare] = name;
    const path = scope === undefined ? encodeURIComponent(bare!) : `@${encodeURIComponent(scope)}%2F${encodeURIComponent(bare!)}`;
    return `https://registry.npmjs.org/${path}/latest`;
}

const npmLatest = async (fetchJson: (url: string) => Promise<unknown>, pkg: string): Promise<string | null> => {
    const url = npmLatestUrl(pkg);
    if (url === null) return null;
    const body = await fetchJson(url);
    const version = (body as { version?: unknown } | null)?.version;
    return typeof version === 'string' ? version : null;
};

export async function applyStartupUpdates(input: StartupUpdatesHostInput): Promise<StartupUpdatesReport | null> {
    if (input.safeMode) { input.log('startup updates: skipped (safe mode)'); for (const p of START_PROVIDERS) input.hold?.release(p); return null; }
    const test = testStartupTask(input.env);
    const providers = Object.entries(PROVIDER_TOOL).flatMap(([provider, tool]) => {
        const npmPackage = HOST_TOOLS.find((t) => t.name === tool)?.npmPackage;
        return npmPackage ? [{ provider, label: providerName(provider), npmPackage }] : [];
    });
    return runStartupUpdates({
        tasks: async () => (test ? [test] : startupTasks({
            providers,
            check: input.check,
            log: input.log,
            latest: (pkg) => npmLatest(input.fetchJson, pkg),
            update: (provider, progress, version) => input.toolchain.update(PROVIDER_TOOL[provider]!, version, progress),
            held: (provider, from, to) => input.toolchain.updateHeld?.(PROVIDER_TOOL[provider]!, from, to) ?? null,
            interrupted: () => readCliUpdateMarks(input.runtime),
            settled: (provider) => { writeCliUpdateMark(input.runtime, provider, false); },
            ...(input.toolchain.repairCli ? { repair: async (provider: string, progress: (step: string | null) => void) => {
                const outcome = await input.toolchain.repairCli!(provider, progress);
                if (outcome.kind !== 'repaired') throw new Error(outcome.reason);
                return outcome.words;
            } } : {}),
        })),
        progress: (state) => { try { writeStartupProgress(input.runtime, state === null ? null : { ...state, pid: process.pid }); } catch (error) { input.log(`startup updates: progress not written: ${error instanceof Error ? error.message : String(error)}`); } },
        log: input.log,
        now: Date.now,
        providers: START_PROVIDERS,
        ...(input.hold ? { hold: input.hold } : {}),
        ...(input.stopping ? { stopping: input.stopping } : {}),
    }, startupLimitMs(input.env), STARTUP_CHECK_LIMIT_MS);
}
