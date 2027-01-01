/** One process. `cpu`: the time it has worked, in 100 ns; `threads`, and how many of them are `suspended`. */
export interface Left { pid: number; ppid: number; created: number; cmd: string; cpu: number; threads: number; suspended: number }
export interface LeftPorts { table(): Promise<Left[]>; kill(pid: number): void; log(line: string): void }
export function leftSuspended(rows: readonly Left[], file: string): Left[];
export function clearSuspended(file: string, ports?: LeftPorts): Promise<number>;
export function machinePorts(log?: (line: string) => void): LeftPorts;
