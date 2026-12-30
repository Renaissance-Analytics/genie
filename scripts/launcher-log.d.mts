export interface ProgramEnd { ms: number; code: string; beside: boolean; counted: boolean }
export function endIn(log: string, pid: number, from: number): ProgramEnd | null;
