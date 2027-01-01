// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Agent as SheetAgent } from '@particle-academy/holy-sheet';
import type { WorkbookData } from '@particle-academy/fancy-sheets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openRefusal } from '../src/core/files-panel.js';
import type { DocumentContent, UnsavedFile } from '../src/core/unsaved-files.js';
import { WORKBOOK_LIMITS as LIMITS } from '../src/core/workbook-limits.js';
import type { WorkbookTurn } from '../src/core/workbook-read.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { PluginEditorBody, type PluginSave } from '../src/renderer/components/PluginEditorBody.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { base64ToBytes, bytesToBase64, workbookFromBytes } from '../src/renderer/plugin-documents.js';

/**
 * A WORKBOOK THAT GENIE COULD NOT OPEN AGAIN IS ASKED ABOUT BEFORE IT IS WRITTEN (Tynn #1660): why, "Save it anyway" and "Keep
 * editing". Never refused, and nothing is lost. And one that waits for its turn to be read says so.
 */
const at = vi.hoisted(() => ({ change: null as null | ((next: unknown) => void), shown: null as unknown, beside: null as null | ((turn: (turn: 'waiting' | 'reading') => void) => Promise<unknown>) }));
vi.mock('@particle-academy/fancy-sheets', async (original) => ({
    ...(await original<object>()),
    SheetWorkbook: ({ data, onChange }: { data: unknown; onChange: (next: unknown) => void }) => { at.shown = data; at.change = onChange; return <p data-sheet="" />; },
}));
vi.mock('../src/renderer/workbook-beside.js', async (original) => {
    const real = await original<typeof import('../src/renderer/workbook-beside.js')>();
    const workbookBeside: typeof real.workbookBeside = (path, bytes, here, _signal, _reader, onTurn) => (at.beside ? at.beside((turn) => { onTurn?.(turn); }).then(() => here(path, bytes)) : Promise.resolve(here(path, bytes)));
    return { ...real, workbookBeside };
});

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; at.change = null; at.beside = null; document.body.innerHTML = ''; });

async function opened(path = 'berths.xlsx', changed: string | null = null, kept?: UnsavedFile) {
    const box = document.createElement('div');
    document.body.append(box);
    root = createRoot(box);
    const written: { bytes: Uint8Array; expected: string | null }[] = [], dirty: boolean[] = [];
    let save: PluginSave = async () => undefined, content: DocumentContent | null = null;
    const files: GenieBridge['files'] = {
        ...NO_FILES,
        readBytes: async () => ({ ok: true, path, sha: 'sha:first', base64: bytesToBase64(path.endsWith('.csv') ? new TextEncoder().encode('Berth\n') : SheetAgent.toBytes({ sheets: [{ name: 'Berths', rows: [['North']] }] })) }),
        writeBytes: async (_ws, _plugin, _path, base64, expected) => { written.push({ bytes: base64ToBytes(base64), expected }); if (changed !== null && expected !== changed) return { ok: false, reason: 'It changed on disk.', conflict: { path, sha: changed } }; return { ok: true, sha: `sha:${written.length}` }; },
    };
    await act(async () => root?.render(<PluginEditorBody pluginId="p" fancyExport="SheetWorkbook" workspaceId="harbour" path={path} files={files} onDirtyChange={(d) => { dirty.push(d); }} registerSave={(s) => { save = s; }} registerContent={(c) => { content = c; }} kept={kept} />));
    const ready = () => vi.waitFor(async () => { await act(async () => {}); expect(at.change).not.toBeNull(); });
    const type = (value: string) => act(async () => {
        const book = at.shown as WorkbookData;
        at.change?.({ ...book, sheets: book.sheets.map((s, i) => (i === 0 ? { ...s, cells: { ...s.cells, B1: { value } } } : s)) });
    });
    const press = (action: string) => act(async () => { box.querySelector<HTMLElement>(`[data-action="${action}"]`)?.click(); });
    const saves = async () => { let out: Awaited<ReturnType<PluginSave>> = undefined; await act(async () => { out = await save(); }); return out; };
    return { box, written, dirty, ready, type, press, saves, now: () => content?.now(), asked: () => box.querySelector('[data-would-not-open]')?.textContent ?? null };
}
const BIG = 'x'.repeat(LIMITS.fileBytes);

describe('a workbook that would not open here again', () => {
    it('CONTROL: an ordinary one is saved and nothing is asked', async () => {
        const o = await opened(); await o.ready();
        await o.type('note');
        expect(await o.saves()).toBe(true);
        expect([o.written.length, o.asked()]).toEqual([1, null]);
    });

    it.each(['berths.xlsx', 'berths.csv'])('%s: it says why before anything is written, and what was typed stays unsaved', async (path) => {
        const o = await opened(path); await o.ready();
        await o.type(BIG);
        expect(await o.saves()).toBeUndefined();
        expect(o.written).toEqual([]);
        expect(o.dirty.at(-1)).toBe(true);
        expect(o.asked()).toContain(`${path} is not saved yet: the file would be 8.0 MiB, and Genie opens files under 8.0 MiB. If you save it anyway, Genie will not open this file again. A spreadsheet program on this computer, such as Excel or LibreOffice, still does.`);
    });

    it('"Save it anyway" writes all of it against the file that was read, and it is not asked again', async () => {
        const o = await opened(); await o.ready();
        await o.type(BIG);
        await o.saves();
        await o.press('save-anyway');
        await vi.waitFor(() => { expect(o.written).toHaveLength(1); });
        const [first] = o.written;
        expect(first?.expected).toBe('sha:first');
        expect(openRefusal(first!.bytes.length)).not.toBeNull();
        expect(workbookFromBytes('a.xlsx', first!.bytes).workbook.sheets[0]?.cells.B1?.value).toBe(BIG);
        expect([o.asked(), o.dirty.at(-1)]).toEqual([null, false]);
        await o.type(`${BIG}y`);
        expect(await o.saves()).toBe(true);
        expect([o.written.length, o.written[1]?.expected]).toEqual([2, 'sha:1']);
    });

    it('where the file changed on disk meanwhile, "Save it anyway" asks about that, and its button says nothing of its own', async () => {
        const o = await opened('berths.xlsx', 'sha:theirs'); await o.ready();
        await o.type(BIG);
        await o.saves();
        await o.press('save-anyway');
        await vi.waitFor(() => { expect(o.box.querySelector('[data-action="keep-mine"]')).not.toBeNull(); });
        expect(document.querySelector('[data-action-refused]')).toBeNull();
        await o.press('keep-mine');
        await vi.waitFor(() => { expect(o.dirty.at(-1)).toBe(false); });
        expect(o.written.map((w) => w.expected)).toEqual(['sha:first', 'sha:theirs']);
    });

    it('"Keep editing" writes nothing; made smaller it is saved, and too big again it is asked again', async () => {
        const o = await opened(); await o.ready();
        await o.type(BIG);
        await o.saves();
        await o.press('keep-editing');
        expect([o.asked(), o.written.length, o.dirty.at(-1)]).toEqual([null, 0, true]);
        await o.type('note');
        expect(await o.saves()).toBe(true);
        await o.type(BIG);
        expect(await o.saves()).toBeUndefined();
        expect(o.asked()).not.toBeNull();
    });
});

it('a workbook that waits for its turn says so, and says "Opening" once it is read', async () => {
    let tell: (turn: WorkbookTurn) => void = () => {}, go: () => void = () => {};
    at.beside = (turn) => { tell = turn; return new Promise((resolve) => { go = () => { resolve(null); }; }); };
    const o = await opened();
    const words = () => o.box.querySelector('[data-plugin-opening]')?.textContent;
    await vi.waitFor(async () => { await act(async () => { tell('waiting'); }); expect(words()).toBe('Waiting: Genie reads 2 workbooks at a time.'); });
    await act(async () => { tell('reading'); });
    expect(words()).toBe('Opening berths.xlsx…');
    await act(async () => { go(); });
    await o.ready();
});

it('one that was edited and not saved opens with that again, read beside the window, and Save writes it over the version it was edited on (Tynn #1360)', async () => {
    const before = await opened(); await before.ready();
    await before.type('note');
    const now = before.now();
    if (!now?.ok) throw new Error('its editor gave nothing');
    await act(async () => root?.unmount()); at.change = null; at.shown = null;
    let beside = 0;
    at.beside = async () => { beside += 1; };
    const o = await opened('berths.xlsx', null, { path: 'berths.xlsx', text: now.base64, read: { text: '', sha: now.sha }, editor: 'p' });
    await o.ready();
    expect([beside, (at.shown as WorkbookData).sheets[0]?.cells.B1?.value, o.dirty]).toEqual([1, 'note', []]);
    expect(await o.saves()).toBe(true);
    // Written anew on Save, so the file is compared by what is in it, cell by cell, not by its bytes.
    const cellsOf = (bytes: Uint8Array) => workbookFromBytes('berths.xlsx', bytes).workbook.sheets.map((s) => [s.name, s.cells]);
    expect(o.written.map((w) => w.expected)).toEqual(['sha:first']);
    expect(cellsOf(o.written[0]!.bytes)).toEqual(cellsOf(base64ToBytes(now.base64)));
    expect(workbookFromBytes('berths.xlsx', o.written[0]!.bytes).workbook.sheets[0]?.cells).toMatchObject({ A1: { value: 'North' }, B1: { value: 'note' } });
});
