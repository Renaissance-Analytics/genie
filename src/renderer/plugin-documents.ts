import { Agent as SlideAgent } from '@particle-academy/dark-slide';
import { Agent as SheetAgent, ArchiveRefused, MissingPartException, ReadLimitExceeded, UnsupportedFormatException, type ReadLimitName } from '@particle-academy/holy-sheet';
import { Agent as DocAgent } from '@particle-academy/last-word';
import { csvToWorkbook, workbookFromRead, workbookToCSV, type CellData, type WorkbookData } from '@particle-academy/fancy-sheets';
import type { Deck } from '@particle-academy/fancy-slides';
import { WORKBOOK_LIMITS, archiveLimitWords, count, lettersIn, mib, tooBigToOpen } from '../core/workbook-limits.js';
import { pluginFileExtension, type VettedFancyEditor } from '../core/plugin-editors.js';
import { formatsInFile, shownFormat } from './sheet-formats.js';

/**
 * THE BYTES ⇄ EDITOR MODEL SEAM of the official plugins (beta.33 item 14; Genie 1 renderer/lib/plugin-editor-models.ts and
 * main/plugins/document-convert.ts). Pure: no React, no DOM, no Electron — the round trips are tested in node.
 *
 *   .md .markdown .mdc   UTF-8 text, both ways (front matter is split off by core/front-matter.ts, upstream)
 *   .docx                last-word: read → markdown, and markdown → a .docx
 *   .xlsx .ods           holy-sheet read → fancy-sheets' workbookFromRead; saved back through holy-sheet (xlsx only)
 *   .csv                 fancy-sheets' own CSV helpers, both ways — CSV text, never xlsx bytes
 *   .pptx                dark-slide read → the fancy-slides Deck (one schema), and back
 *
 * Genie 1 wrote xlsx BYTES into a `.csv` or `.ods` (holy-sheet writes xlsx only): the first save corrupted the file. A CSV
 * now saves as CSV text, and an .ods opens READ-ONLY, saying why, until holy-sheet can write ODS (asked in the report).
 * Each module is loaded only when a plugin tab opens (PluginEditorBody imports this lazily).
 */

export type EditorKind = 'doc' | 'sheet' | 'deck';

export function editorKindOf(fancyExport: VettedFancyEditor | string): EditorKind {
    if (fancyExport === 'SheetWorkbook') return 'sheet';
    if (fancyExport === 'DeckEditor') return 'deck';
    return 'doc';
}

// --- base64 (renderer and node) ---------------------------------------------------------------------------------------

export function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
    let bin = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    return btoa(bin);
}

const utf8 = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes);
const encode = (text: string) => new TextEncoder().encode(text);

// --- documents ----------------------------------------------------------------------------------------------------------

/** The editor's model is MARKDOWN for every document type. */
export function markdownFromBytes(path: string, bytes: Uint8Array): string {
    if (pluginFileExtension(path) === '.docx') return DocAgent.toMarkdown(DocAgent.read(bytes));
    return utf8(bytes);
}

export function bytesFromMarkdown(path: string, markdown: string): Uint8Array {
    if (pluginFileExtension(path) === '.docx') return DocAgent.toBytes(DocAgent.fromMarkdown(markdown));
    return encode(markdown);
}

// --- workbooks ----------------------------------------------------------------------------------------------------------

/** What was read, kept so a save puts back what the sheet editor does not hold (charts, row heights, print setup). */
export type WorkbookSource = { kind: 'csv' } | { kind: 'read'; schema: Record<string, unknown> };

export interface OpenedWorkbook {
    readonly workbook: WorkbookData;
    readonly source: WorkbookSource;
    /** Why this file cannot be saved here, or `null` when it can. */
    readonly readOnly: string | null;
}

const ODS_READ_ONLY = 'Genie can show .ods files but not save them yet (holy-sheet writes .xlsx only).';

export function workbookFromBytes(path: string, bytes: Uint8Array): OpenedWorkbook {
    const ext = pluginFileExtension(path);
    if (ext === '.csv') return { workbook: csvToWorkbook(utf8(bytes), sheetNameOf(path)), source: { kind: 'csv' }, readOnly: null };
    let schema: Record<string, unknown>;
    try {
        schema = SheetAgent.read(bytes, { limits: READ_LIMITS });
    } catch (error) {
        throw workbookRefusal(error, bytes) ?? error;
    }
    const workbook = workbookFromRead(schema);
    const { letters } = WORKBOOK_LIMITS;
    if (lettersIn(schema, letters) > letters) throw new Error(`${TOO_BIG}it has more than ${count(letters)} letters, and the limit is ${count(letters)} letters.`);
    for (const sheet of workbook.sheets) {
        for (const [address, cell] of Object.entries(sheet.cells)) if (cell.format) sheet.cells[address] = { ...cell, format: shownFormat(cell.format) };
    }
    return { workbook, source: { kind: 'read', schema }, readOnly: ext === '.ods' ? ODS_READ_ONLY : null };
}

const READ_LIMITS = { maxCells: WORKBOOK_LIMITS.cells, maxRepeatedCells: WORKBOOK_LIMITS.repeatedCells, maxSheets: WORKBOOK_LIMITS.sheets, maxMergedRegions: WORKBOOK_LIMITS.mergedRanges };

/*
 * A WORKBOOK HOLY-SHEET REFUSES, IN WORDS (Tynn #399). The editor shows what the read throws as its error line, so a
 * refusal becomes one sentence: which limit and the count. Never a blank sheet (a DOCTYPE once read as an empty one) and
 * never a library's own tag or a stack trace. Anything else is left as it was thrown (`null`).
 */
const TOO_BIG = 'This workbook is too big to open here: ';
const READ_LIMIT_WORDS: Record<ReadLimitName, (actual: number, max: number) => string> = {
    maxRows: (a, m) => `a sheet has ${count(a)} rows, and the limit is ${count(m)} rows.`,
    maxColumns: (a, m) => `a sheet has ${count(a)} columns, and the limit is ${count(m)} columns.`,
    maxCells: (a, m) => `it has at least ${count(a)} cells, and the limit is ${count(m)} cells.`,
    maxSharedStrings: (a, m) => `it has ${count(a)} shared strings, and the limit is ${count(m)}.`,
    maxDataValidations: (a, m) => `it has ${count(a)} rules for what a cell may hold, and the limit is ${count(m)}.`,
    maxRepeatedCells: (a, m) => `its cells repeat over at least ${count(a)} cells, and the limit is ${count(m)} repeated cells.`,
    maxRepeatedTextBytes: (a, m) => `the text in its cells comes to at least ${mib(a)}, and the limit is ${mib(m)}.`,
    maxMergedRegions: (a, m) => `it has at least ${count(a)} merged ranges, and the limit is ${count(m)} merged ranges.`,
    maxColumnDefinitions: (a, m) => `a sheet describes its columns ${count(a)} times, and the limit is ${count(m)}.`,
    maxSheets: (a, m) => `it has ${count(a)} sheets, and the limit is ${count(m)} sheets.`,
    maxElements: (a, m) => `one of its parts holds at least ${count(a)} entries, and the limit is ${count(m)}.`,
    maxAttributes: (a, m) => `one of its entries has ${count(a)} settings, and the limit is ${count(m)}.`,
};

export function workbookRefusal(error: unknown, bytes: Uint8Array): Error | null {
    if (error instanceof ReadLimitExceeded) return new Error(TOO_BIG + READ_LIMIT_WORDS[error.limit](error.actual, error.max));
    if (error instanceof UnsupportedFormatException && /DOCTYPE/.test(error.message)) {
        return new Error('This workbook can’t be opened: one of its parts carries a DOCTYPE, which no spreadsheet has.');
    }
    if (error instanceof ArchiveRefused && error.reason === 'archive_limit') return new Error(TOO_BIG + archiveLimitWords(bytes));
    if (error instanceof MissingPartException) return new Error('This workbook can’t be opened: one of its sheets is named in the file but is not in it. The file may be damaged.');
    // Memory only where it is said: any other error of this kind is one of the reading itself.
    if (error instanceof RangeError) return new Error(/allocation failed/i.test(error.message) ? `${TOO_BIG}it takes too much memory to read.` : 'This workbook can’t be opened: Genie could not read it to its end. The file is as it was.');
    return null;
}

/** Why Genie could not open the file again once `bytes`, made of `workbook`, are in it; `null` when it can. */
export function notOpenedAgain(path: string, bytes: Uint8Array, workbook: WorkbookData): string | null {
    return tooBigToOpen(bytes, pluginFileExtension(path) === '.csv' ? null : workbook);
}

export function bytesFromWorkbook(path: string, workbook: WorkbookData, source: WorkbookSource): Uint8Array {
    const ext = pluginFileExtension(path);
    if (ext === '.ods') throw new Error(ODS_READ_ONLY);
    if (ext === '.csv' || source.kind === 'csv') return encode(workbookToCSV(workbook, workbook.sheets[0]?.id));
    const original = Array.isArray(source.schema.sheets) ? (source.schema.sheets as Record<string, unknown>[]) : [];
    const sheets = workbook.sheets.map((s, i) => {
        // The sheet as it was read, matched by name (a sheet can be renamed: then by position) — its extras survive the save.
        const was = original.find((o) => o.name === s.name) ?? original[i] ?? {};
        const { columns: _c, rows: _r, cells: _x, ...extras } = was;
        const inFile = formatsInFile(was.cells);
        return {
            ...extras,
            name: s.name || `Sheet${i + 1}`,
            cells: holyCells(s.cells, inFile),
            ...(s.mergedRegions.length > 0 ? { mergedRegions: s.mergedRegions } : {}),
            ...(Object.keys(s.columnWidths).length > 0 ? { columnWidths: s.columnWidths } : {}),
            ...(s.frozenRows ? { frozenRows: s.frozenRows } : {}),
            ...(s.frozenCols ? { frozenCols: s.frozenCols } : {}),
        };
    });
    const { sheets: _s, activeSheet, ...workbookExtras } = source.schema;
    const first = typeof activeSheet === 'object' && activeSheet !== null && 'name' in activeSheet ? activeSheet.name : null;
    return SheetAgent.toBytes(withoutLooseRules({
        ...workbookExtras,
        // The sheet the file opens on, while there is one of that name.
        ...(sheets.some((s) => s.name === first) ? { activeSheet: first } : {}),
        sheets: sheets.length > 0 ? sheets : [{ name: 'Sheet1', cells: {} }],
    }));
}

/**
 * A rule for what a cell may hold can take its choices from another sheet. When that sheet has been renamed or removed
 * here, the rule cannot be written, and nothing else may be lost over it: it is left out.
 */
function withoutLooseRules(schema: { sheets: Record<string, unknown>[] }): { sheets: Record<string, unknown>[] } {
    if (!schema.sheets.some((sheet) => Array.isArray(sheet.dataValidations))) return schema;
    const loose = new Set(SheetAgent.validate(schema).map((e) => /sheets\[(\d+)\]\.dataValidations\[(\d+)\]/.exec(e.path)).map((m) => (m ? `${m[1]}/${m[2]}` : '')));
    return { ...schema, sheets: schema.sheets.map((sheet, i) => (Array.isArray(sheet.dataValidations) ? { ...sheet, dataValidations: sheet.dataValidations.filter((_rule, k) => !loose.has(`${i}/${k}`)) } : sheet)) };
}

/** fancy-sheets cells → holy-sheet cells. The two share one cell model (value, formula, format, comment); `meta` is ours. */
function holyCells(cells: Record<string, CellData>, inFile: (format: object) => Record<string, unknown>): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [address, c] of Object.entries(cells)) {
        const hasValue = c.value !== null && c.value !== undefined && c.value !== '';
        if (!hasValue && !c.formula && !c.format && !c.comment) continue;
        out[address] = {
            ...(hasValue ? { value: c.value } : {}),
            ...(c.formula ? { formula: c.formula } : {}),
            ...(c.computedValue !== undefined && c.computedValue !== null ? { computedValue: c.computedValue } : {}),
            ...(c.format ? { format: inFile(c.format) } : {}),
            ...(c.comment ? { comment: c.comment } : {}),
        };
    }
    return out;
}

function sheetNameOf(path: string): string {
    const base = path.split(/[\\/]/).pop() ?? path;
    const dot = base.lastIndexOf('.');
    return (dot > 0 ? base.slice(0, dot) : base) || 'Sheet1';
}

// --- decks --------------------------------------------------------------------------------------------------------------

/** dark-slide's schema IS the fancy-slides Deck; only the edges are normalised (an id, a title, a theme name). */
export function deckFromBytes(bytes: Uint8Array): Deck {
    const raw = SlideAgent.read(bytes);
    const theme = typeof raw.theme === 'object' && raw.theme !== null ? (raw.theme as Record<string, unknown>) : {};
    return {
        ...raw,
        id: typeof raw.id === 'string' && raw.id ? raw.id : `deck-${Date.now()}`,
        title: typeof raw.title === 'string' ? raw.title : 'Untitled deck',
        theme: { ...theme, name: typeof theme.name === 'string' ? theme.name : 'default' },
        slides: Array.isArray(raw.slides) ? raw.slides : [],
    } as unknown as Deck;
}

export function bytesFromDeck(deck: Deck): Uint8Array {
    return SlideAgent.toBytes(deck);
}
