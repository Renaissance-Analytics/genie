import type { ToolStatus } from '../core/toolchain.js';
import { execFileRunner } from './command-runner.js';
import { probeToolNamed, probeTools, type CommandRunner, type LatestIndex } from './toolchain-prober.js';

/** Running a command is its own file (command-runner.ts): what only runs one does not bring the Toolchain's tables along. */
export * from './command-runner.js';

/** The prober over the real runner. The index is injected so an offline machine still answers `unknown`. */
export function probeToolLive(name: string, latest: LatestIndex, runner: CommandRunner = execFileRunner): Promise<ToolStatus | null> {
    return probeToolNamed(name, runner, latest);
}

export function probeToolsLive(latest: LatestIndex, runner: CommandRunner = execFileRunner): Promise<ToolStatus[]> {
    return probeTools(runner, latest);
}
