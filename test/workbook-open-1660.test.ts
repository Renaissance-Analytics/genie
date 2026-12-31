import { readFileSync } from 'node:fs';
import { Agent as SheetAgent, FormatSniffer, zipSync, type ZipFile } from '@particle-academy/holy-sheet';
import { formatCellValue, type CellData, type WorkbookData } from '@particle-academy/fancy-sheets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openRefusal } from '../src/core/files-panel.js';
import { WORKBOOK_LIMITS as LIMITS, tooBigToOpen } from '../src/core/workbook-limits.js';
import { bytesFromWorkbook, notOpenedAgain, workbookFromBytes, workbookRefusal, type OpenedWorkbook } from '../src/renderer/plugin-documents.js';
import { LONGEST_READ_MS } from '../src/core/workbook-read.js';
import { workbookBeside, type WorkerSays } from '../src/renderer/workbook-beside.js';

/*
 * A WORKBOOK IN THE FILES EDITOR (Tynn #1660): how big one may be when it is open, what it looks like, and what is in the
 * file again after a save. A workbook over a limit says which limit it was; the ones people have open as before.
 */
const enc = (text: string) => new TextEncoder().encode(text);
const ODS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const odsText = (rows: string) => `<office:document-content ${ODS}><office:body><office:spreadsheet><table:table table:name="S">${rows}</table:table></office:spreadsheet></office:body></office:document-content>`;
function ods(rows: string): Uint8Array {
    return zipSync([{ name: 'mimetype', data: enc('application/vnd.oasis.opendocument.spreadsheet') }, { name: 'content.xml', data: enc(odsText(rows)) }]);
}
const cell = (text: string, more = '') => `<table:table-cell office:value-type="string"${more}><text:p>${text}</text:p></table:table-cell>`;
const row = (cells: string, more = '') => `<table:table-row${more}>${cells}</table:table-row>`;

/** One sheet per name; each gets the number formats as cells A1, A2, … with the value given. */
function xlsx(options: { formats?: readonly string[]; values?: readonly number[]; sheets?: readonly string[]; after?: string; view?: string } = {}): Uint8Array {
    const { formats = [], values = [], sheets = ['S'], after = '', view = '' } = options;
    const escaped = (code: string) => code.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const parts: ZipFile[] = [
        { name: '[Content_Types].xml', data: enc('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
        { name: 'xl/workbook.xml', data: enc(`<workbook xmlns="${M}" xmlns:r="${R}">${view}<sheets>${sheets.map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="r${i}"/>`).join('')}</sheets></workbook>`) },
        { name: 'xl/_rels/workbook.xml.rels', data: enc(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_n, i) => `<Relationship Id="r${i}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="s" Type="${R}/styles" Target="styles.xml"/></Relationships>`) },
        { name: 'xl/styles.xml', data: enc(`<styleSheet xmlns="${M}"><numFmts>${formats.map((f, i) => `<numFmt numFmtId="${170 + i}" formatCode="${escaped(f)}"/>`).join('')}</numFmts><fonts><font/></fonts><fills><fill/></fills><borders><border/></borders><cellXfs><xf numFmtId="0"/>${formats.map((_f, i) => `<xf numFmtId="${170 + i}" applyNumberFormat="1"/>`).join('')}</cellXfs></styleSheet>`) },
        ...sheets.map((_n, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc(`<worksheet xmlns="${M}"><sheetData>${(formats.length > 0 ? formats : ['']).map((_f, k) => `<row r="${k + 1}"><c r="A${k + 1}"${formats.length > 0 ? ` s="${k + 1}"` : ''}><v>${values[k] ?? 1}</v></c></row>`).join('')}</sheetData>${i === 0 ? after : ''}</worksheet>`) })),
    ];
    return zipSync(parts);
}

const refusal = (open: () => unknown): string => { try { open(); } catch (error) { return error instanceof Error ? error.message : String(error); } return 'it opened'; };
const TOO_BIG = 'This workbook is too big to open here: ';

describe('the limits of a workbook', () => {
    it('CONTROL: ordinary ones open with their values', () => {
        expect(workbookFromBytes('a.ods', ods(row(cell('North')) + row(cell('South')))).workbook.sheets[0]?.cells.A2?.value).toBe('South');
        expect(workbookFromBytes('a.xlsx', xlsx({ after: '<mergeCells><mergeCell ref="B1:C2"/></mergeCells>' })).workbook.sheets[0]?.mergedRegions).toEqual([{ start: 'B1', end: 'C2' }]);
    });

    const words = (bytes: Uint8Array): string => refusal(() => workbookFromBytes('a.xlsx', bytes));
    it.each<[string, () => string | null, string]>([
        ['file size', () => openRefusal(LIMITS.fileBytes), 'this file is 8 MB; Genie will not open it'],
        ['repeated cells', () => words(ods(row(cell('x', ' table:number-columns-repeated="10"'), ` table:number-rows-repeated="${LIMITS.repeatedCells / 10 + 1}"`))), `${TOO_BIG}its cells repeat over at least 250,009 cells, and the limit is 250,000 repeated cells.`],
        ['sheets', () => words(xlsx({ sheets: Array.from({ length: LIMITS.sheets + 1 }, (_, i) => `S${i}`) })), `${TOO_BIG}it has 1,001 sheets, and the limit is 1,000 sheets.`],
        ['merged ranges', () => words(xlsx({ after: `<mergeCells>${'<mergeCell ref="A1:B2"/>'.repeat(LIMITS.mergedRanges + 1)}</mergeCells>` })), `${TOO_BIG}it has at least 100,001 merged ranges, and the limit is 100,000 merged ranges.`],
        ['letters', () => words(ods(row(cell('North '.repeat(LIMITS.letters / 600), ' table:number-columns-repeated="101"')))), `${TOO_BIG}it has more than 100,000,000 letters, and the limit is 100,000,000 letters.`],
    ])('a workbook over its limit of %s is refused with the reason', (_name, said, reason) => {
        expect(said()).toBe(reason);
    });

    it('a workbook over its limit of written cells is refused with the reason', () => {
        const bytes = SheetAgent.toBytes({ sheets: [{ name: 'S', rows: Array.from({ length: LIMITS.cells / 10 + 1 }, () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) }] });
        expect(words(bytes)).toMatch(/^This workbook is too big to open here: it has at least 1,000,0[0-9]+ cells, and the limit is 1,000,000 cells[.]$/);
    }, 90_000);

    it('a column filled down with one value opens, all of it', () => {
        const down = LIMITS.repeatedCells, { cells } = workbookFromBytes('a.ods', ods(row(cell('Open'), ` table:number-rows-repeated="${down}"`))).workbook.sheets[0]!;
        expect([Object.keys(cells).length, cells[`A${down}`]?.value]).toEqual([down, 'Open']);
    });

    it.each<[string, () => { sheets: { name: string; rows: unknown[][] }[] }]>([
        ['1,000 sheets', () => ({ sheets: Array.from({ length: LIMITS.sheets }, (_, i) => ({ name: `S${i}`, rows: [[i]] })) })],
        ['1,001 sheets', () => ({ sheets: Array.from({ length: LIMITS.sheets + 1 }, (_, i) => ({ name: `S${i}`, rows: [[i]] })) })],
        ['200,000 cells', () => ({ sheets: [{ name: 'S', rows: Array.from({ length: 20_000 }, () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) }] })],
        ['more cells than one may have', () => ({ sheets: [{ name: 'S', rows: Array.from({ length: LIMITS.cells / 10 + 1 }, () => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) }] })],
        ['forty long texts', () => ({ sheets: [{ name: 'S', rows: Array.from({ length: 40 }, () => ['x'.repeat(1_000_000)]) }] })],
    ])('one written with %s is told to be too big exactly when it does not open', (_name, made) => {
        const schema = made(), bytes = SheetAgent.toBytes(schema);
        expect(tooBigToOpen(bytes, schema) === null).toBe(openRefusal(bytes.length) === null && refusal(() => workbookFromBytes('a.xlsx', bytes)) === 'it opened');
    }, 90_000);

    it('a workbook whose sheet is not in the file says so in words', () => {
        const { files } = FormatSniffer.sniff(xlsx());
        const book = zipSync(Object.entries(files).filter(([name]) => name !== 'xl/worksheets/sheet1.xml').map(([name, data]) => ({ name, data })));
        expect(refusal(() => workbookFromBytes('a.xlsx', book))).toMatch(/^This workbook can’t be opened: one of its sheets [^[]*\.$/);
    });
});

const shown = (book: { workbook: WorkbookData }, address: string): string => { const one = book.workbook.sheets[0]?.cells[address]; return formatCellValue(one?.value ?? null, one); };
const styles = (bytes: Uint8Array): string => new TextDecoder().decode(FormatSniffer.sniff(bytes).files['xl/styles.xml']).replace(/&quot;/g, '"').replace(/&amp;/g, '&');
function withCell(opened: OpenedWorkbook, address: string, change: (cell: CellData) => CellData): WorkbookData {
    const [first, ...others] = opened.workbook.sheets;
    if (!first) throw new Error('no sheet');
    return { ...opened.workbook, sheets: [{ ...first, cells: { ...first.cells, [address]: change(first.cells[address] ?? { value: null }) } }, ...others] };
}

describe('a workbook that could not be read says only what is known', () => {
    const why = (error: unknown) => workbookRefusal(error, new Uint8Array())?.message;
    it('memory where there was none left, and nothing of it for any other error of the program', () => {
        expect(why(new RangeError('Array buffer allocation failed'))).toBe(`${TOO_BIG}it takes too much memory to read.`);
        for (const said of ['Maximum call stack size exceeded', 'Invalid string length', 'Invalid array length', 'Invalid time value']) expect(why(new RangeError(said)), said).toBe('This workbook can’t be opened: Genie could not read it to its end. The file is as it was.');
    });
});

describe('a workbook that Genie could not open again once it is saved', () => {
    const big = () => { const opened = workbookFromBytes('a.xlsx', xlsx()); return { ...opened, workbook: withCell(opened, 'B1', () => ({ value: 'x'.repeat(LIMITS.fileBytes) })) }; };
    it.each(['a.xlsx', 'a.csv'])('%s: it is written all the same, and why it does not open is known before', (path) => {
        const { workbook, source } = big(), from = path === 'a.csv' ? { kind: 'csv' as const } : source;
        const bytes = bytesFromWorkbook(path, workbook, from);
        expect(openRefusal(bytes.length)).not.toBeNull();
        expect(notOpenedAgain(path, bytes, workbook)).toBe('the file would be 8.0 MiB, and Genie opens files under 8.0 MiB.');
    });
    it('CONTROL: an ordinary one opens again', () => {
        const { workbook, source } = workbookFromBytes('a.xlsx', xlsx());
        expect(notOpenedAgain('a.xlsx', bytesFromWorkbook('a.xlsx', workbook, source), workbook)).toBeNull();
    });
    it('merged ranges are counted too', () => {
        const opened = workbookFromBytes('a.xlsx', xlsx()), [first] = opened.workbook.sheets;
        const workbook = { ...opened.workbook, sheets: [{ ...first!, mergedRegions: Array.from({ length: LIMITS.mergedRanges + 1 }, () => ({ start: 'A1', end: 'B2' })) }] };
        expect(notOpenedAgain('a.xlsx', new Uint8Array(1), workbook)).toBe('it has 100,001 merged ranges, and the limit is 100,000 merged ranges.');
    });
});

describe('how numbers look, and what the file has after a save', () => {
    const LOOKS: readonly (readonly [string, number, string])[] = [
        ['0', 2024, '2024'],
        ['0.00', 2024.5, '2024.50'],
        ['#,##0', 2024, '2,024'],
        ['#,##0.00;(#,##0.00)', 1234.5, '1,234.50'],
        ['0.0%', 0.125, '12.5%'],
        ['"$"#,##0.00', 1234.5, '$1,234.50'],
        ['"kr"#,##0', 1234, '1,234'],
        ['"Qty "0', 12, '12'],
        ['00000', 7, '7'],
        ['0.00E+00', 1234, '1234'],
    ];
    const formats = LOOKS.map(([code]) => code), values = LOOKS.map(([, value]) => value);

    it.each(LOOKS.map(([code, value, text], i) => [code, value, text, `A${i + 1}`] as const))('%s shows %d as %s', (_code, _value, text, address) => {
        expect(shown(workbookFromBytes('a.xlsx', xlsx({ formats, values })), address)).toBe(text);
    });

    it('a save keeps every one of them as the file had it, and the values', () => {
        const opened = workbookFromBytes('a.xlsx', xlsx({ formats, values }));
        const saved = bytesFromWorkbook('a.xlsx', withCell(opened, 'B1', () => ({ value: 'note' })), opened.source);
        // Excel's own numbers for the first three; a plain currency is written with its negative half said, which looks the same.
        const written = (code: string): string => (code === '"$"#,##0.00' ? '"$"#,##0.00;-"$"#,##0.00' : code);
        for (const code of formats.filter((f) => !['0', '0.00', '#,##0'].includes(f))) expect(styles(saved), code).toContain(`"${written(code)}"`);
        const again = workbookFromBytes('a.xlsx', saved);
        for (const [i, [code, value, text]] of LOOKS.entries()) {
            expect(again.workbook.sheets[0]?.cells[`A${i + 1}`]?.value, code).toBe(value);
            expect(shown(again, `A${i + 1}`), code).toBe(text);
        }
    });

    it('a format the person chose is the one that is saved', () => {
        const opened = workbookFromBytes('a.xlsx', xlsx({ formats: ['"kr"#,##0', '0.00'], values: [1234, 0.5] }));
        const one = withCell(opened, 'A1', (c) => ({ ...c, format: { ...c.format, displayFormat: 'currency', currency: 'EUR', decimals: 2 } }));
        const both = withCell({ ...opened, workbook: one }, 'A2', (c) => ({ ...c, format: { ...c.format, displayFormat: 'percentage', decimals: 0 } }));
        const saved = bytesFromWorkbook('a.xlsx', both, opened.source);
        expect(styles(saved)).not.toContain('kr');
        const again = workbookFromBytes('a.xlsx', saved);
        expect(shown(again, 'A1')).toBe('€1,234.00');
        expect(shown(again, 'A2')).toBe('50%');
    });

    it('bold on such a number leaves its format as the file had it', () => {
        const opened = workbookFromBytes('a.xlsx', xlsx({ formats: ['"kr"#,##0'], values: [1234] }));
        const saved = bytesFromWorkbook('a.xlsx', withCell(opened, 'A1', (c) => ({ ...c, format: { ...c.format, bold: true } })), opened.source);
        expect(styles(saved)).toContain('"kr"#,##0');
        expect(workbookFromBytes('a.xlsx', saved).workbook.sheets[0]?.cells.A1?.format?.bold).toBe(true);
    });

    it('a date keeps its layout and its time of day', () => {
        const opened = workbookFromBytes('a.xlsx', xlsx({ formats: ['d mmm yyyy', 'dd/mm/yyyy hh:mm'], values: [45_000, 45_000.5] }));
        expect(shown(opened, 'A1')).toBe('2023-03-15');
        const saved = bytesFromWorkbook('a.xlsx', withCell(opened, 'B1', () => ({ value: 'note' })), opened.source);
        expect(styles(saved)).toContain('d mmm yyyy');
        expect(styles(saved)).toContain('dd/mm/yyyy hh:mm');
        const sheet = new TextDecoder().decode(FormatSniffer.sniff(saved).files['xl/worksheets/sheet1.xml']);
        expect(sheet).toContain('<v>45000</v>');
        expect(sheet).toContain('<v>45000.5</v>');
    });
});

describe('a save after a sheet was renamed or removed', () => {
    const RULES = '<dataValidations><dataValidation type="list" sqref="B1"><formula1>"Yes,No"</formula1></dataValidation><dataValidation type="list" sqref="B2"><formula1>Lists!$A$1:$A$3</formula1></dataValidation></dataValidations>';
    const book = () => workbookFromBytes('a.xlsx', xlsx({ sheets: ['Data', 'Lists'], after: RULES, view: '<bookViews><workbookView activeTab="1"/></bookViews>' }));
    const read = (bytes: Uint8Array) => JSON.stringify(SheetAgent.read(bytes));

    it('CONTROL: with its sheets as they were, both dropdowns and the sheet it opens on are kept', () => {
        const opened = book();
        const again = SheetAgent.read(bytesFromWorkbook('a.xlsx', opened.workbook, opened.source));
        expect(JSON.stringify(again)).toContain('"Yes","No"');
        expect(JSON.stringify(again)).toMatch(/Lists'?!/);
        expect(again.activeSheet).toMatchObject({ name: 'Lists' });
    });

    it.each<[string, (sheets: WorkbookData['sheets']) => WorkbookData['sheets']]>([
        ['renamed', (sheets) => sheets.map((s) => (s.name === 'Lists' ? { ...s, name: 'Choices' } : s))],
        ['removed', (sheets) => sheets.filter((s) => s.name !== 'Lists')],
    ])('%s: it is saved, with every rule that does not need that sheet', (_name, change) => {
        const opened = book();
        const saved = bytesFromWorkbook('a.xlsx', { ...opened.workbook, sheets: change(opened.workbook.sheets) }, opened.source);
        expect(read(saved)).toContain('"Yes","No"');
        expect(read(saved)).not.toContain('Lists');
    });
});

/** A worker of the test: it says what the test tells it to. */
class StandIn extends EventTarget {
    static made: StandIn[] = [];
    readonly asked: unknown[] = [];
    ended = false;
    constructor() { super(); StandIn.made.push(this); }
    postMessage(value: unknown): void { this.asked.push(value); }
    terminate(): void { this.ended = true; }
    says(data: WorkerSays): void { this.dispatchEvent(new MessageEvent('message', { data })); }
    fails(): void { this.dispatchEvent(Object.assign(new Event('error'), { message: 'it ended' })); }
}

describe('a workbook is read in a worker of its own', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); StandIn.made = []; });
    const OPENED: OpenedWorkbook = { workbook: { sheets: [], activeSheetId: 's0' }, source: { kind: 'csv' }, readOnly: null };
    const bytes = new Uint8Array([1]);
    function begin(signal?: AbortSignal) {
        vi.stubGlobal('Worker', StandIn);
        const here = vi.fn(() => OPENED);
        const opening = workbookBeside('a.xlsx', bytes, here, signal);
        const settled = opening.then((value) => ({ value }), (error: Error) => ({ error: error.message }));
        const worker = StandIn.made[0];
        if (!worker) throw new Error('no worker was started');
        return { here, settled, worker };
    }

    it('it gets the file once it is ready, its answer is the workbook, and it is ended', async () => {
        const { here, settled, worker } = begin();
        expect(worker.asked).toEqual([]);
        worker.says({ kind: 'ready' });
        expect(worker.asked).toEqual([{ path: 'a.xlsx', bytes }]);
        worker.says({ kind: 'opened', opened: OPENED });
        expect(await settled).toEqual({ value: OPENED });
        expect(worker.ended).toBe(true);
        expect(here).not.toHaveBeenCalled();
    });

    it('a workbook it refuses is refused in the same words', async () => {
        const { settled, worker } = begin();
        worker.says({ kind: 'refused', why: 'This workbook is too big to open here: x.' });
        expect(await settled).toEqual({ error: 'This workbook is too big to open here: x.' });
    });

    it('after 20 seconds it is ended, and the person reads so', async () => {
        vi.useFakeTimers();
        const { here, settled, worker } = begin();
        worker.says({ kind: 'ready' });
        await vi.advanceTimersByTimeAsync(LONGEST_READ_MS - 1);
        expect(worker.ended).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(worker.ended).toBe(true);
        expect(await settled).toEqual({ error: 'This workbook takes too long to open here: Genie stopped reading it after 20 seconds.' });
        expect(here).not.toHaveBeenCalled();
    });

    it('one that ends while it reads is not tried again in the window', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { here, settled, worker } = begin();
        worker.says({ kind: 'ready' });
        worker.fails();
        expect(await settled).toEqual({ error: 'This workbook was not opened: what reads it ended before it was done. The file is as it was.' });
        expect(here).not.toHaveBeenCalled();
    });

    it('one that never starts leaves the reading to the window', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const { here, settled, worker } = begin();
        worker.fails();
        expect(await settled).toEqual({ value: OPENED });
        expect(here).toHaveBeenCalledOnce();
    });

    it('a tab that is closed meanwhile ends it', async () => {
        const closed = new AbortController();
        const { settled, worker } = begin(closed.signal);
        worker.says({ kind: 'ready' });
        closed.abort();
        expect(worker.ended).toBe(true);
        expect(await settled).toHaveProperty('error');
    });

    it('the editor opens a workbook this way only', () => {
        const body = readFileSync('src/renderer/components/PluginEditorBody.tsx', 'utf8');
        expect(body).toContain('workbookBeside(path, bytes, docs.workbookFromBytes, closed.signal, window.genie?.workbooks, (turn) => { if (alive) setTurn(turn); })');
        expect(body).not.toContain('workbookFromBytes(');
    });
});
