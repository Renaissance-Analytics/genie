// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UNSAVED_DELAY_MS } from '../src/core/unsaved-shelf.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import type { FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { filesOf, keepFilesWith } from '../src/renderer/kept-files.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/** A TAB WITH UNSAVED EDITS HAS ITS DOT ALSO WHILE ANOTHER ONE IS IN FRONT (Tynn #1360): nobody has to open it to see that. */
const drawn = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('../src/renderer/components/FilesPanel.js', async (original) => {
    const real = await original<typeof import('../src/renderer/components/FilesPanel.js')>();
    return { ...real, FilesPanel: (props: FilesPanelProps) => { drawn.props = props; return <real.FilesPanel {...props} />; } };
});

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let rig: ReturnType<typeof shelfRig>, root: Root | null;
beforeEach(() => { vi.useFakeTimers(); rig = shelfRig(); keepFilesWith(rig.kept); root = null; window.localStorage.clear(); });
const leave = async () => { await act(async () => root?.unmount()); root = null; document.body.innerHTML = ''; };
afterEach(async () => { await leave(); vi.useRealTimers(); act(() => filesOf('')); keepFilesWith(null); });

const files: GenieBridge['files'] = {
    ...NO_FILES,
    open: async (_w, path) => ({ ok: true, path, text: `text of ${path}`, sha: 's1' }),
    write: async () => ({ ok: true, sha: 's2' }),
};
const panel = () => drawn.props as FilesPanelProps;
async function start() {
    const made = createRoot(document.body.appendChild(document.createElement('div')));
    root = made;
    await act(async () => made.render(<FilesPanelContainer workspace={{ id: 'harbour', path: '/w/harbour' }} files={files} pinned={false} onClose={() => {}} />));
}
const open = (path: string) => act(async () => { panel().onSelect(path); });
const type = (text: string) => act(async () => { panel().edit!.onChange(text); });
const dotOf = (path: string) => document.querySelector(`[data-file-tab="${path}"] [data-dirty-dot]`);
const dots = () => [...document.querySelectorAll('[data-file-tab]')].filter((tab) => tab.querySelector('[data-dirty-dot]') !== null).map((tab) => [tab.getAttribute('data-file-tab'), tab.getAttribute('data-dirty')]);

it('typed in one, another opened: the dot stays with the one that was typed in, and only with it', async () => {
    await start(); await open('a.txt'); await type('typed'); await open('b.txt');
    expect(panel().active).toBe('b.txt');
    expect(dots()).toEqual([['a.txt', 'true']]);
});

it('after Genie closed and opened again it is there before the tab is opened', async () => {
    await start(); await open('a.txt'); await type('typed'); await open('b.txt'); await type('typed too'); await open('c.txt');
    await act(async () => { await vi.advanceTimersByTimeAsync(UNSAVED_DELAY_MS); });
    keepFilesWith(null); await leave(); rig = rig.again(); keepFilesWith(rig.kept);
    await start();
    expect(dots().map(([path]) => path).sort()).toEqual(['a.txt', 'b.txt']);
});

it('it goes when the file is saved, and when what was typed is taken back', async () => {
    await start(); await open('a.txt'); await type('typed'); await open('b.txt'); await type('typed too');
    await act(async () => { panel().edit!.onSave(); });
    expect(dots()).toEqual([['a.txt', 'true']]);
    await open('a.txt'); await type('text of a.txt'); await open('b.txt');
    expect(dots()).toEqual([]);
});

it('Ctrl+S is named only on the tab it saves: the one in front', async () => {
    await start(); await open('a.txt'); await type('typed'); await open('b.txt'); await type('typed too');
    expect([dotOf('a.txt')?.getAttribute('title'), dotOf('b.txt')?.getAttribute('title')]).toEqual(['Unsaved changes', 'Unsaved changes (Ctrl+S saves)']);
});
