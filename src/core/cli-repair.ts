/**
 * A BROKEN AGENT CLI, REPAIRED (Tynn #698 story 2) — the pure half: which steps, from what the health check found.
 *
 * The vendor's installer, always (`VENDOR_INSTALLERS`): it writes Genie's copy, which Genie runs ahead of whatever PATH has
 * (provider-copies.ts, Tynn #1155). An npm copy is left where it is: it is the person's, and `npm uninstall -g` in Genie's
 * environment named Genie's own npm prefix, not the one that copy was in. A CLI that runs is not repaired, and signed out is a login, not a repair.
 * `main/cli-repair.ts` runs the steps.
 */

import type { ProviderHealth } from './provider-health.js';
import { cliAnswers, providerName } from './provider-health.js';
import { PLAIN_VERSION, vendorInstaller, type Platform } from './toolchain.js';

export interface RepairStep {
    /** What the person reads while it runs. */
    readonly label: string;
    readonly binary: string;
    readonly args: readonly string[];
    /** Its limit: a step past it is ended, with what it started, and the repair stops there. */
    readonly timeoutMs: number;
}

/** The Toolchain row each provider's CLI is. */
export const PROVIDER_TOOL: Readonly<Record<string, string>> = { claude: 'claude-code', codex: 'codex' };

/** An installer downloads the CLI (Claude Code's is ~200 MB): ten minutes. */
const INSTALLER_TIMEOUT_MS = 10 * 60_000;

/** The vendor's installer as a step. */
function installerSteps(provider: string, platform: Platform, version?: string): RepairStep[] | { readonly refused: string } {
    const name = providerName(provider);
    const tool = PROVIDER_TOOL[provider]!;
    const installer = vendorInstaller(tool, platform, version);
    if (installer === null) return { refused: `Genie has no installer for ${name}` };
    if ('refused' in installer) return installer;
    return [{ label: `Running ${name}’s installer`, binary: installer.argv[0]!, args: installer.argv.slice(1), timeoutMs: INSTALLER_TIMEOUT_MS }];
}

/** Why the vendor's installer is not run over a file that is not Genie's; `press` = the button that asked. One rule for all three. */
export function occupiedRefusal(provider: string, occupied: string, press: 'Update' | 'Repair' | 'Install'): string {
    return `${occupied} is not Genie’s, and ${providerName(provider)}’s installer would replace it. ${press === 'Install' ? 'Repair' : press} it the way you installed it, or remove it and press ${press}`;
}

export function planCliRepair(input: { provider: string; platform: Platform; health: ProviderHealth }): RepairStep[] | { readonly refused: string } {
    const name = providerName(input.provider);
    const tool = PROVIDER_TOOL[input.provider];
    if (!tool) return { refused: `Genie does not know how to repair ${input.provider}` };
    if (input.health.installed && input.health.fault === 'signed-out') return { refused: `${name} runs; it is not signed in. Log in to ${name}, which is not a repair` };
    if (cliAnswers(input.health)) return { refused: `${name} runs; there is nothing to repair` };
    if (input.health.occupied !== undefined) return { refused: occupiedRefusal(input.provider, input.health.occupied, 'Repair') };
    return installerSteps(input.provider, input.platform);
}

/**
 * AN AGENT CLI'S UPDATE (Tynn #734), planned from the program the agents RUN (`health.program`, resolved as the launcher
 * resolves it), never from a bare name looked up by cmd.exe, which found the npm `claude.cmd` wherever it sat on PATH and
 * updated a copy no agent ran. Genie's copy of Claude Code updates itself, run by its own path; Codex's is its installer
 * again. When the agents still run another copy (npm's, a wrapper's), the vendor's installer makes Genie's copy, which they
 * run from then on (Tynn #1155). A program the person chose is theirs to update, and so is what sits in the vendor's place.
 *
 * `version` (Tynn #795): the version to install, the one read and announced (a start's update). A native Claude Code runs
 * `install <version>`, its installer is handed it; with none, `update` (the newest at that moment, the row's Update). It
 * reaches a command line, so anything but a plain version is refused before a step is planned.
 */
export function planCliUpdate(input: { provider: string; platform: Platform; health: ProviderHealth; version?: string | null }): RepairStep[] | { readonly refused: string } {
    const name = providerName(input.provider);
    const tool = PROVIDER_TOOL[input.provider];
    if (!tool) return { refused: `Genie does not know how to update ${input.provider}` };
    const version = input.version ?? undefined;
    if (version !== undefined && !PLAIN_VERSION.test(version)) return { refused: `${JSON.stringify(version)} is not a version Genie will install` };
    if (!input.health.installed) return { refused: `${name} does not run, so Repair it first: an update cannot start it` };
    if (!cliAnswers(input.health)) return { refused: `${name} did not answer in time, so its version is not known. Check it again, then update it` };
    const { program, copy } = input.health;
    if (copy?.using === 'chosen') return { refused: `you chose the ${name} at ${copy.path}, so Genie leaves its version to you` };
    if (input.health.occupied !== undefined) return { refused: occupiedRefusal(input.provider, input.health.occupied, 'Update') };
    if (input.provider === 'claude' && copy?.using === 'genie' && program !== null) return [{ label: `Updating ${name}`, binary: program, args: version !== undefined ? ['install', version] : ['update'], timeoutMs: INSTALLER_TIMEOUT_MS }];
    return installerSteps(input.provider, input.platform, version);
}
