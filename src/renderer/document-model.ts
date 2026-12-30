import type { Deck } from '@particle-academy/fancy-slides';
import type { WorkbookData } from '@particle-academy/fancy-sheets';
import { joinFrontMatter, type ParsedFrontMatter } from '../core/front-matter.js';
import type * as Documents from './plugin-documents.js';
import type { WorkbookSource } from './plugin-documents.js';

/** What a plugin's editor holds of a file. It is plain data: it can be sent to a worker as it is. */
export type DocumentModel =
    | { kind: 'doc'; body: string; split: ParsedFrontMatter | null; frontMatter: string | null }
    | { kind: 'sheet'; workbook: WorkbookData; source: WorkbookSource; readOnly: string | null }
    | { kind: 'deck'; deck: Deck };

/** The file as Save writes it; `written` is a text document's own text. */
export function bytesOf(docs: typeof Documents, path: string, m: DocumentModel): { readonly bytes: Uint8Array; readonly written: string | null } {
    if (m.kind === 'sheet') return { bytes: docs.bytesFromWorkbook(path, m.workbook, m.source), written: null };
    if (m.kind === 'deck') return { bytes: docs.bytesFromDeck(m.deck), written: null };
    const written = m.split ? joinFrontMatter(m.split, m.frontMatter, m.body) : m.body;
    return { bytes: docs.bytesFromMarkdown(path, written), written };
}
