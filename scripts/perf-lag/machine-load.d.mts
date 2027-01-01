export interface MachineReading { at: number; idleMs: number; stolenMs: number; processors: number }
export interface MachineOver { processors: number; free: number; stolenMs: number; silentMs: number; busy: boolean }
export function sharedClockMs(): number;
export function readProcStat(text: string): { idleMs: number; stolenMs: number; processors: number };
export function startMachineLoad(file: string): { stop(): void; readings(): MachineReading[] };
export function parseReadings(text: string): MachineReading[];
export function machineOver(readings: readonly MachineReading[], fromMs: number, toMs: number): MachineOver | null;
