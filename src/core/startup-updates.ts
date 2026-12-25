import { compareVersions } from './host-version.js';
import { cliAnswers, type ProviderHealth } from './provider-health.js';
import type { ProviderHold } from './provider-hold.js';
import type { RepairOutcome } from './toolchain.js';

/**
 * THE AGENT CLIs' DUE UPDATES AT HOST START (Tynn #1067; the owner, 2026-11-26: "the genie should be handling cli upgrades
 * automatically on startup"). Pure; genie-host supplies the ports.
 *
 * At its start no agent runs yet, so a provider CLI's update replaces nothing in use, with no drain at all. THE HOST DOES NOT
 * WAIT FOR THEM (Tynn #1153, issue #840): they used to run before it served, and every launcher ends a host that has not
 * answered in 60 s, which one slow installer passes. It serves at once and each provider's agents are HELD (provider-hold.ts)
 * until that provider is settled: nothing due, updated, failed, or its installer really ended. Each step is said through
 * `progress` (a file) and the lifecycle log.
 *
 * THE LIMITS: finding what is due holds everybody, so it has its own short one (an offline check): past it nothing updates
 * on this start. At the whole limit no further update begins, and those providers are let go. The installer that is still
 * running is left to its own limit, and its provider is held until it has ended: a CLI is never replaced under an agent.
 */

export const STARTUP_UPDATES_LIMIT_MS = 180_000;
export const STARTUP_CHECK_LIMIT_MS = 30_000;

export interface StartupProgress {
    /** The host that writes it (Tynn #1153); absent from an older one, whose updates ran before it served. */
    readonly pid?: number;
    readonly step: string;
    readonly startedAt: number;
    readonly limitMs: number;
}

export interface StartupUpdateTask {
    readonly label: string;
    /** Whose CLI it replaces: held while it runs. */
    readonly provider: string;
    /** Resolves to what it did, in words; throws with why it did not. `say` is the task's own step. */
    run(say: (step: string) => void): Promise<string>;
}

export interface StartupUpdatePorts {
    readonly tasks: () => Promise<readonly StartupUpdateTask[]>;
    readonly progress: (state: StartupProgress | null) => void;
    readonly log: (line: string) => void;
    readonly now: () => number;
    /** The providers held for this start, and the hold they are let go from. */
    readonly providers?: readonly string[];
    readonly hold?: ProviderHold;
    /** The host is stopping: no further update begins. */
    readonly stopping?: () => boolean;
}

export interface StartupUpdatesReport {
    readonly ran: readonly { readonly label: string; readonly words: string }[];
    readonly failed: readonly { readonly label: string; readonly reason: string }[];
    /** The step that was running when the limit was reached; `null` = everything finished in time. */
    readonly timedOut: string | null;
    readonly ms: number;
}

/** The x.y.z a CLI's `--version` printed (`2.1.0 (Claude Code)`, `codex-cli 0.40.0`); `null` when there is none. */
export function cliVersion(text: string | null): string | null {
    return text?.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/)?.[0] ?? null;
}

/** Due = it runs, its version is known, and the latest is newer. Anything unknown is not due: a start never guesses. */
export function cliUpdateDue(health: ProviderHealth | null, latest: string | null): boolean {
    if (!health?.installed || latest === null) return false;
    const installed = cliVersion(health.version);
    const newest = cliVersion(latest);
    return installed !== null && newest !== null && compareVersions(installed, newest) < 0;
}

export interface StartupTaskPorts {
    readonly providers: readonly { readonly provider: string; readonly label: string; readonly npmPackage: string }[];
    readonly check: (provider: string) => Promise<ProviderHealth | null>;
    /** The newest published version of the CLI's npm package (the vendor publishes each release there). */
    readonly latest: (npmPackage: string) => Promise<string | null>;
    /** Installs `version`, the one read (`latest`) and announced in the task's label (Tynn #795), never whatever is newest later. */
    readonly update: (provider: string, progress: (step: string | null) => void, version: string) => Promise<RepairOutcome | { readonly kind: 'refused'; readonly reason: string }>;
    /** This update failed before and waits (Tynn #1155, core/cli-update-backoff.ts): why, and until when; `null` = run it. */
    readonly held?: (provider: string, from: string, to: string) => { readonly reason: string; readonly until: number } | null;
    /** The providers whose update a host died in (cli-update-marks.ts), their repair, and that one is settled. */
    readonly interrupted?: () => readonly string[];
    readonly repair?: (provider: string, progress: (step: string | null) => void) => Promise<string>;
    readonly settled?: (provider: string) => void;
    /** Why a CLI is not updated (current, not installed, no newest version, could not be checked), one line each. */
    readonly log?: (line: string) => void;
}

/**
 * The start's tasks: one per CLI whose update is due (checked side by side). A CLI a host died updating, that no longer runs,
 * is repaired instead. PHP's patches are not here: the host's own pass applies them to a running Genie (php-live).
 */
export async function startupTasks(ports: StartupTaskPorts): Promise<StartupUpdateTask[]> {
    const interrupted = ports.interrupted?.() ?? [];
    const due = await Promise.all(ports.providers.map(async (p) => {
        try {
            const cut = interrupted.includes(p.provider);
            // A repair needs no newest version, and must not wait for one that cannot be read.
            const health = await ports.check(p.provider);
            if (cut && health !== null) {
                if (!cliAnswers(health)) return { ...p, repair: true as const };
                ports.settled?.(p.provider);
            }
            const latest = await ports.latest(p.npmPackage);
            if (cliUpdateDue(health, latest)) {
                const from = cliVersion(health!.version)!, to = cliVersion(latest)!;
                if (health!.copy?.using === 'chosen') { ports.log?.(`startup updates: ${p.label} ${from}: you chose this program, so it is not updated (latest ${to})`); return null; }
                const held = ports.held?.(p.provider, from, to) ?? null;
                if (held) { ports.log?.(`startup updates: ${p.label} ${from} → ${to} failed before (${held.reason}); not tried again before ${new Date(held.until).toISOString()}, or by Retry in Toolchain`); return null; }
                return { ...p, from, to };
            }
            const installed = health?.installed ? cliVersion(health.version) : null;
            ports.log?.(`startup updates: ${health === null ? `${p.label} could not be checked` : !health.installed ? health.words ?? `${p.label} is not installed` : installed === null ? `${p.label}'s version could not be read` : latest === null ? `${p.label} ${installed}: no newest version could be read` : `${p.label} ${installed} is current (latest ${cliVersion(latest) ?? latest})`}`);
            return null;
        } catch (error) {
            ports.log?.(`startup updates: ${p.label} could not be checked: ${error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }));
    const tasks: StartupUpdateTask[] = [];
    for (const d of due) {
        if (d === null) continue;
        if ('repair' in d) {
            const repair = ports.repair;
            if (!repair) continue;
            ports.log?.(`startup updates: ${d.label} does not run: the last update of it was cut off`);
            tasks.push({ label: `Repairing ${d.label}`, provider: d.provider, run: async (say) => { const words = await repair(d.provider, (step) => { if (step) say(step); }); ports.settled?.(d.provider); return words; } });
            continue;
        }
        tasks.push({
            provider: d.provider,
            label: `Updating ${d.label} ${d.from} → ${d.to}`,
            run: async (say) => {
                const outcome = await ports.update(d.provider, (step) => { if (step) say(step); }, d.to);
                if (outcome.kind !== 'repaired') throw new Error(outcome.reason);
                // What was measured after; when it is not the version announced, that is said too.
                return `${d.label} ${outcome.from ?? d.from} → ${outcome.to}${outcome.note ? ` (${outcome.note})` : ''}`;
            },
        });
    }
    return tasks;
}

const why = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Run the start's updates within `limitMs`. Never throws; resolves at the latest at the limit. Lets go of every held provider. */
export function runStartupUpdates(ports: StartupUpdatePorts, limitMs: number = STARTUP_UPDATES_LIMIT_MS, checkLimitMs: number = STARTUP_CHECK_LIMIT_MS): Promise<StartupUpdatesReport> {
    const startedAt = ports.now();
    let closed = false;
    let current = 'Checking for tool updates';
    // What the limit names: the task, never its sub-step (`Updating Claude Code …`, not the installer's line).
    let task = current;
    const ran: { label: string; words: string }[] = [];
    const failed: { label: string; reason: string }[] = [];
    /** The providers whose update has not begun: at the limit it never will, so nothing holds them any more. */
    let waiting: string[] = [];
    const say = (step: string): void => {
        current = step;
        if (closed) return;
        try { ports.progress({ step, startedAt, limitMs }); } catch { /* a window that cannot be told never holds the start */ }
    };
    const clear = (): void => { try { ports.progress(null); } catch { /* as above */ } };
    const log = (line: string): void => { try { ports.log(line); } catch { /* as above */ } };
    const letGo = (provider: string): void => { ports.hold?.release(provider); };
    log(`startup updates: begin limit=${Math.round(limitMs / 1000)}s`);

    return new Promise<StartupUpdatesReport>((resolve) => {
        const finish = (timedOut: string | null): void => {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            clear();
            const report = { ran: [...ran], failed: [...failed], timedOut, ms: ports.now() - startedAt };
            if (timedOut === null) log(`startup updates: done ms=${report.ms} ran=${ran.length} failed=${failed.length}`);
            else log(`startup updates: time limit ${Math.round(limitMs / 1000)}s reached during "${timedOut}"; no further update begins`);
            for (const provider of waiting.splice(0)) letGo(provider);
            resolve(report);
        };
        // An elapsed timer, as the host-update drain's bound: a wall-clock correction cannot lengthen the wait.
        const timer = setTimeout(() => finish(task), limitMs);
        void (async () => {
            say(current);
            let tasks: readonly StartupUpdateTask[] = [];
            let checkTimer: ReturnType<typeof setTimeout> | undefined;
            try {
                const late = new Promise<null>((r) => { checkTimer = setTimeout(() => r(null), Math.min(checkLimitMs, limitMs)); });
                const found = await Promise.race([ports.tasks(), late]);
                if (found === null) log(`startup updates: what is due was not known within ${Math.round(Math.min(checkLimitMs, limitMs) / 1000)}s; nothing updates on this start`);
                else tasks = found;
            } catch (error) { log(`startup updates: what is due could not be read: ${why(error)}`); }
            clearTimeout(checkTimer);
            for (const p of ports.providers ?? []) if (!tasks.some((t) => t.provider === p)) letGo(p);
            // Said for each before the first begins: the one behind it waits for its own update, not for a check.
            for (const t of tasks) ports.hold?.hold(t.provider, `Genie is ${t.label.charAt(0).toLowerCase()}${t.label.slice(1)}; this agent starts by itself when that is done.`);
            waiting = tasks.map((t) => t.provider);
            for (const t of tasks) {
                if (closed || ports.stopping?.() === true) {
                    log(`startup updates: ${t.label}: not begun (${closed ? 'the limit was reached' : 'the host is stopping'})`);
                    letGo(t.provider);
                    continue;
                }
                waiting = waiting.filter((p) => p !== t.provider);
                task = t.label;
                say(t.label);
                try {
                    // A step that only repeats the task's own words (`Updating Claude Code`) adds nothing to it.
                    const words = await t.run((step) => say(t.label.startsWith(step) ? t.label : `${t.label}: ${step}`));
                    ran.push({ label: t.label, words });
                    log(closed ? `startup updates: after the limit: ${t.label}: ${words}` : `startup update: ${t.label}: ${words}`);
                } catch (error) {
                    failed.push({ label: t.label, reason: why(error) });
                    log(closed ? `startup updates: after the limit: ${t.label} failed: ${why(error)}` : `startup update failed: ${t.label}: ${why(error)}`);
                }
                // Only now: its installer has ended, whatever the limit said meanwhile.
                letGo(t.provider);
            }
            finish(null);
        })();
    });
}
