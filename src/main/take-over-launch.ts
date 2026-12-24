import type { McpServer } from '@particle-academy/prism-acp';
import type { AgentRecord } from '../core/identity.js';
import type { ProviderProgramPorts } from '../core/provider-program.js';
import { claudeLaunchSettingsFile, withClaudeLaunchSettings } from './claude-launch-settings.js';

/** WHAT A TAKE OVER RUNS (Tynn #1230): the provider's own CLI, and what Genie starts it with. `ended` when the TUI is over. */
export type TakeOverLaunch = { readonly ok: true; readonly command: string; ended(): void } | { readonly ok: false; readonly reason: string };

export interface TakeOverLaunchPorts {
    /** The CLI's own file, found the way a session finds it, or `undefined`: its bare name. */
    readonly configured: (provider: string) => string | undefined;
    readonly lookup: Pick<ProviderProgramPorts, 'platform' | 'env' | 'isFile' | 'readText'>;
    /** The agent's own Tynn server with its key, or `null`: it has none. */
    readonly tynn: (record: AgentRecord) => Promise<McpServer | null>;
    /** Folders to make this Take Over's private one in, the first that will do. */
    readonly places: readonly string[];
    /** Only this user may read it. */
    readonly restrict: (folder: string) => Promise<void>;
    readonly log?: (line: string) => void;
}

export async function takeOverLaunch(record: AgentRecord, ports: TakeOverLaunchPorts): Promise<TakeOverLaunch> {
    const tui = ports.configured(record.provider) ?? record.provider;
    const command = record.provider === 'claude' ? withClaudeLaunchSettings(tui, claudeLaunchSettingsFile(ports.places[0]!, ports.log)) : tui;
    return { ok: true, command, ended: () => {} };
}
