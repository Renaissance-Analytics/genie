/** The notice that hooks run in Genie's sessions (Tynn #1192): not built yet, only its shape. */
export interface HooksNoticeView { readonly id: string; readonly account: string }
export function hooksNoticeWords(_account: string): { readonly title: string; readonly lines: readonly string[] } {
    return { title: '', lines: [''] };
}
