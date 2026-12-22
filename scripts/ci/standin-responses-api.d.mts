export function startStandinModel(): Promise<{ served(): number; settings: string; provider: string; close(): Promise<void> }>;
export function repliesIn(text: string): number[];
