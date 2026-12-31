import { workbookFromBytes, type OpenedWorkbook } from './plugin-documents.js';

export interface WorkbookQuestion { readonly path: string; readonly bytes: Uint8Array }
export type WorkbookAnswer = { readonly kind: 'opened'; readonly opened: OpenedWorkbook } | { readonly kind: 'refused'; readonly why: string };

/** One workbook, read away from the window (Tynn #1660): in a process of its own, or in a worker where a page has none. */
export function workbookAnswer({ path, bytes }: WorkbookQuestion): WorkbookAnswer {
    try {
        return { kind: 'opened', opened: workbookFromBytes(path, bytes) };
    } catch (error) {
        return { kind: 'refused', why: error instanceof Error ? error.message : String(error) };
    }
}
