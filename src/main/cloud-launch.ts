import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { choosesCloud, choosesProvider, cloudEnv, payingSettings, type CloudPlace } from '../core/cloud-accounts.js';

/** What a Claude Code process is started with, as prism-acp takes it. */
interface LaunchEnv { readonly parentEnv?: Readonly<Record<string, string | undefined>>; readonly allowEnv?: readonly string[] }

/**
 * A LAUNCH ON A CLOUD ACCOUNT (Tynn #752): that account's own names, and no other that says who asks or who pays, whether it came from
 * the workspace or from Genie's own environment. Whatever else the launch had stays.
 */
export function cloudLaunchOptions<T extends LaunchEnv>(place: CloudPlace | undefined, launch: T): T {
    if (place === undefined) return launch;
    const ours = cloudEnv(place);
    const kept = (name: string) => !choosesProvider(name) && !choosesCloud(name);
    return {
        ...launch,
        parentEnv: { ...Object.fromEntries(Object.entries(launch.parentEnv ?? process.env).filter(([name]) => kept(name))), ...ours },
        allowEnv: [...(launch.allowEnv ?? []).filter(kept), ...Object.keys(ours)],
    };
}

const NOT_STARTED = (label: string) => `so Genie does not start this agent on ${label}: somebody else could be billed. Switch to another account, or ask an agent on another one to change those settings.`;

/**
 * SETTINGS THAT WOULD CHANGE WHO PAYS (Tynn #752). What a settings file says wins over what a process is started with, and a workspace has
 * files of its own; so do the person's own settings, which follow them to every account. An agent is not started over one that names
 * another cloud account. `null`: nothing does.
 */
export function whoPaysProblem(launch: { readonly label: string; readonly cwd: string; readonly configDir: string | null }): string | null {
    const workspace = 'The Claude settings of this workspace', person = 'Your own Claude settings';
    const files: ReadonlyArray<readonly [string, string]> = [
        [workspace, join(launch.cwd, '.claude', 'settings.json')],
        [workspace, join(launch.cwd, '.claude', 'settings.local.json')],
        ...(launch.configDir === null ? [] : [[person, join(launch.configDir, 'settings.json')] as const]),
    ];
    for (const [whose, file] of files) {
        let settings: unknown;
        try {
            settings = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        } catch (error) {
            if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) continue;
            return `${whose} could not be read, ${NOT_STARTED(launch.label)}`;
        }
        const names = payingSettings(settings);
        if (names.length > 0) return `${whose} say who pays (${names.join(', ')}), ${NOT_STARTED(launch.label)}`;
    }
    return null;
}
