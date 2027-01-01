// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { PluginEditorBody } from '../src/renderer/components/PluginEditorBody.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A WORKBOOK THAT DOES NOT OPEN HERE STAYS REACHABLE (Tynn #1660): its tab says why, and opens it in the person's own
 * program where this window can ask for that.
 */
registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ''; });

async function shown(path: string, fancyExport: string, over: Partial<GenieBridge['files']>): Promise<HTMLElement> {
    const box = document.createElement('div');
    document.body.append(box);
    root = createRoot(box);
    const files: GenieBridge['files'] = { ...NO_FILES, readBytes: async () => ({ ok: false, path, error: 'This workbook is too big to open here: it has 2,000,001 cells.' }), ...over };
    await act(async () => root?.render(<PluginEditorBody pluginId="p" fancyExport={fancyExport} workspaceId="harbour" path={path} files={files} onDirtyChange={() => {}} registerSave={() => {}} />));
    await vi.waitFor(() => { expect(box.querySelector('[data-plugin-error]')).not.toBeNull(); });
    return box;
}
const button = (box: HTMLElement) => box.querySelector<HTMLElement>('[data-action="open-file-outside"]');

describe('a workbook that does not open here', () => {
    it('says why, and one press opens it in its own program', async () => {
        const openExternal = vi.fn(async () => ({ ok: true as const }));
        const box = await shown('data/large.xlsx', 'SheetWorkbook', { openExternal });
        expect(box.textContent).toContain('large.xlsx could not be opened: This workbook is too big to open here');
        expect(button(box)?.textContent).toContain('Open in its own program');
        await act(async () => { button(box)?.click(); });
        expect(openExternal).toHaveBeenCalledExactlyOnceWith('harbour', 'data/large.xlsx');
    });

    it('has no such button where this window cannot ask for that, and none on another kind of file', async () => {
        const without = await shown('large.xlsx', 'SheetWorkbook', {});
        expect(button(without)).toBeNull();
        await act(async () => root?.unmount());
        expect(button(await shown('talk.pptx', 'DeckEditor', { openExternal: async () => ({ ok: true }) }))).toBeNull();
    });
});
