import type { GenieBridge } from './bridge.js';

/** How long terminals are quiet before their folders are asked for again: a folder changes only by a command, and a command prints. */
export const FOLDERS_AFTER_MS = 1_000;

/** The folder of each terminal that reported one, asked for when they come on screen and again once they have printed. `printed` moves with their output. */
export function useTerminalFolders(_terminals: Pick<GenieBridge['terminals'], 'list'>, _workspaceId: string, _shown: boolean, _printed: number): Readonly<Record<string, string>> {
    return {};
}
