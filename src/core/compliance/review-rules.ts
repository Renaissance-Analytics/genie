/** Shapes only: what a review's session is told and may be (Tynn #514). */
export const REVIEW_TOOLS = ['Read', 'Grep', 'Glob'] as const;
export function reviewPrompt(_provider: string, step: string): string { return step; }
export function reviewRefusal(_provider: string, _platform: string, _others: readonly { readonly name: string; readonly provider: string }[]): string | null { return null; }
export function codexServerNames(_text: string): string[] { return []; }
