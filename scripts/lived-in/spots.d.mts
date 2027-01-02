export function scrollBarMovesNothing(spots: (bar: 'hidden' | 'scroll') => Promise<string[]>): Promise<{ readonly ok: boolean; readonly without: string[]; readonly withBar: string[] }>;
