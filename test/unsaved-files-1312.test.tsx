// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_FILES, NO_TERMINALS, type GenieBridge } from '../src/renderer/bridge.js';
import type { FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import type { PluginEditorBodyProps, PluginSave } from '../src/renderer/components/PluginEditorBody.js';
import { NO_ANSWER_MS } from '../src/renderer/working.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { keepFilesWith } from '../src/renderer/kept-files.js';
import { PluginEditorsContext } from '../src/renderer/plugin-editors-context.js';
import { Workspace } from '../src/renderer/components/Workspace.js';
import type { ClaimingEditor } from '../src/core/plugin-editors.js';
import { installQuit, quitSequence } from '../src/core/quit.js';
import { filesWindowsRig } from './helpers/unsaved-port.js';

/** What a document's save answers. */
type Answer = Awaited<ReturnType<PluginSave>>;

/**
 * WHAT IS TYPED IN A FILE IS NEVER LOST WITH ITS PANEL (Tynn #1312). A workspace's files go into a window of their own and come
 * back by Bring back, Dock it back or that window's own close button. Unsaved text goes along, each time. A plugin's document
 * cannot, so its window stays open, says which one it is and offers Save and Discard, and the main window says that it waits.
 */
const drawn = vi.hoisted(() => ({ panels: [] as unknown[], bodies: new Map<string, unknown>() }));
vi.mock('../src/renderer/components/FilesPanel.js', async (original) => ({ ...(await original<object>()), FilesPanel: (props: FilesPanelProps) => { drawn.panels.push(props); return <div>{props.pluginTabs?.map((t) => <div key={t.path}>{t.node}</div>)}</div>; } }));
vi.mock('../src/renderer/components/PluginEditorBody.js', () => ({ PluginEditorBody: (props: PluginEditorBodyProps) => { drawn.bodies.set(props.path, props); return null; } }));

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const WS = 'harbour', EDITORS: readonly ClaimingEditor[] = [{ id: 'document', title: 'Document', extensions: ['.md'], fancyEditor: { export: 'Editor' }, pluginId: 'ai.genie.document', pluginName: 'Document' }];
let rig: ReturnType<typeof filesWindowsRig>;
let disk: Record<string, { text: string; sha: string }>;
let write: ReturnType<typeof vi.fn>;
let mounted: { root: Root; box: HTMLElement }[];
beforeEach(() => {
    rig = filesWindowsRig(); keepFilesWith(rig.kept); mounted = []; drawn.panels = []; drawn.bodies.clear(); window.localStorage.clear();
    disk = { 'a.txt': { text: 'one', sha: 's1' }, 'b.txt': { text: 'two', sha: 's1' }, 'note.md': { text: '# Note', sha: 's1' } };
    write = vi.fn(async (_ws: string, path: string, text: string, sha: string | null) => (disk[path]!.sha === sha ? { ok: true, sha: 's9' } : { ok: false, reason: 'changed', conflict: { path, onDisk: disk[path]!.text, sha: disk[path]!.sha } }));
    vi.spyOn(rig.port.unsaved, 'hold');
});
afterEach(async () => { vi.useRealTimers(); for (const m of mounted) await act(async () => m.root.unmount()); document.body.innerHTML = ''; keepFilesWith(null); });

const files = (): GenieBridge['files'] => ({ ...NO_FILES, open: async (_w, path) => ({ ok: true, path, ...disk[path]! }), write: write as unknown as GenieBridge['files']['write'], windows: rig.port });
interface Panel { now(): FilesPanelProps; go(): Promise<void>; closed: ReturnType<typeof vi.fn>; out: ReturnType<typeof vi.fn> }
/** One panel in one window. `go` is the panel leaving the page. */
async function panel(popped: boolean, over: { single?: string } = {}): Promise<Panel> {
    const box = document.createElement('div'); document.body.append(box);
    const root = createRoot(box), closed = vi.fn(), out = vi.fn(), at = drawn.panels.length, f = files();
    mounted.push({ root, box });
    await act(async () => root.render(<PluginEditorsContext.Provider value={EDITORS}><FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={f} pinned={false} popped={popped} onClose={closed} {...(popped ? {} : { onPopOut: out })} {...over} /></PluginEditorsContext.Provider>));
    // Drawn by this one: panels are drawn one at a time here, so the last is it.
    expect(drawn.panels.length).toBeGreaterThan(at);
    return { now: () => drawn.panels[drawn.panels.length - 1] as FilesPanelProps, go: async () => { await act(async () => root.unmount()); mounted = mounted.filter((m) => m.root !== root); }, closed, out };
}
const open = async (p: Panel, path: string) => { await act(async () => { p.now().onSelect(path); }); };
const type = async (p: Panel, text: string) => { await act(async () => { p.now().edit!.onChange(text); }); };
const textOf = (p: Panel) => { const o = p.now().open; return o?.ok ? o.text : null; };
const body = (path: string) => drawn.bodies.get(path) as PluginEditorBodyProps;
const button = (action: string) => document.querySelector<HTMLElement>(`[data-discard-prompt] [data-action="${action}"]`);
const press = async (action: string) => { const b = button(action); if (!b) throw new Error(`no ${action}`); await act(async () => { b.click(); }); };

describe('text goes along', () => {
    it('the window closes with its page still up: what was typed is in the next panel, unsaved', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'one and more');
        // As Bring back and the window's close button end it: the page is told, and nothing is taken apart.
        window.dispatchEvent(new Event('pagehide'));
        const docked = await panel(false);
        expect(textOf(docked)).toBe('one and more');
        expect(docked.now().edit!.dirty).toBe(true);
        expect(docked.now().unsaved).toEqual(['a.txt']);
    });

    it('Dock it back asks nothing about text, and leaves it itself: a page that closes its own window is told nothing', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'one and more');
        const left: number[] = []; out.closed.mockImplementation(() => { left.push(rig.shelf.take({ machine: '', workspaceId: WS }, 'the next one').files.length); });
        await act(async () => { out.now().onClose(); });
        expect(out.closed).toHaveBeenCalledTimes(1);
        expect(button('discard')).toBeNull();
        expect(left).toEqual([1]);
    });

    it('several files, and the one in front stays in front', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'one!'); await open(out, 'b.txt'); await type(out, 'two!'); await open(out, 'a.txt');
        await out.go();
        const docked = await panel(false);
        expect(docked.now().unsaved).toEqual(['a.txt', 'b.txt']);
        expect(textOf(docked)).toBe('one!');
        await open(docked, 'b.txt');
        expect(textOf(docked)).toBe('two!');
    });

    it('out of the main window as well, and when the window was there before the docked panel had gone', async () => {
        const docked = await panel(false);
        await open(docked, 'a.txt'); await type(docked, 'typed first');
        await act(async () => { docked.now().onPopOut!(); });
        expect(docked.out).toHaveBeenCalledTimes(1);
        const out = await panel(true);
        expect(textOf(out)).not.toBe('typed first');
        await docked.go();
        await act(async () => { rig.tellFree({ machine: '', workspaceId: WS }); });
        expect(textOf(out)).toBe('typed first');
    });

    it('a file that changed meanwhile is a conflict at once, and not overwritten', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'mine');
        await out.go();
        disk['a.txt'] = { text: 'theirs', sha: 's2' };
        const docked = await panel(false);
        expect(write).not.toHaveBeenCalled();
        expect(docked.now().edit!.conflict).toMatchObject({ onDisk: 'theirs', baseline: 'one' });
        expect(textOf(docked)).toBe('mine');
    });

    it('it is saved from the docked panel, over the read it was typed on, and is then not unsaved', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'one and more');
        await out.go();
        const docked = await panel(false);
        await act(async () => { docked.now().edit!.onSave(); });
        expect(write.mock.calls).toEqual([[WS, 'a.txt', 'one and more', 's1']]);
        expect(docked.now().unsaved).toEqual([]);
        expect(textOf(docked)).toBe('one and more');
    });

    it('CONTROL: what was saved, or given up on closing its tab, does not come back', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'saved'); await act(async () => { out.now().edit!.onSave(); });
        disk['a.txt'] = { text: 'saved', sha: 's9' };
        await open(out, 'b.txt'); await type(out, 'given up');
        await act(async () => { out.now().onCloseTab('b.txt'); }); await press('discard');
        await out.go();
        expect((await panel(false)).now().unsaved).toEqual([]);
    });

    it('CONTROL: closing the docked panel still asks, and Discard means it', async () => {
        const docked = await panel(false);
        await open(docked, 'a.txt'); await type(docked, 'given up');
        await act(async () => { docked.now().onClose(); });
        expect(docked.closed).not.toHaveBeenCalled();
        await press('discard');
        expect(docked.closed).toHaveBeenCalledTimes(1);
        await docked.go();
        expect((await panel(false)).now().unsaved).toEqual([]);
    });

    it('CONTROL: a pane of one file takes nothing', async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'mine');
        await out.go();
        const pane = await panel(false, { single: 'b.txt' });
        expect(pane.now().tabs).toEqual(['b.txt']);
        await pane.go();
        expect(textOf(await panel(false))).toBe('mine');
    });
});

it('a document that comes back as a tab opens in its own editor, also when that is known before the tab is', async () => {
    const first = await panel(true); await open(first, 'note.md'); await first.go();
    drawn.bodies.clear();
    const box = document.createElement('div'); document.body.append(box);
    const root = createRoot(box); mounted.push({ root, box });
    let read = (): void => {};
    const f = { ...files(), open: (_w: string, path: string) => new Promise<{ ok: true; path: string; text: string; sha: string }>((done) => { read = () => done({ ok: true, path, ...disk[path]! }); }) };
    const show = (editors: readonly ClaimingEditor[]) => act(async () => root.render(<PluginEditorsContext.Provider value={editors}><FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={f} pinned={false} popped onClose={() => {}} /></PluginEditorsContext.Provider>));
    await show([]);
    await show(EDITORS);
    await act(async () => { read(); });
    expect([...drawn.bodies.keys()]).toEqual(['note.md']);
});

describe('a document cannot go along', () => {
    const dirty = async () => {
        const out = await panel(true);
        await open(out, 'a.txt'); await type(out, 'one and more');
        await open(out, 'note.md');
        await act(async () => { body('note.md').onDirtyChange(true); });
        return out;
    };

    it('its window may not close, and main says what it waits for', async () => {
        const told: unknown[] = []; rig.main.onWaiting((w) => told.push(w));
        await dirty();
        expect(rig.main.mayClose(WS)).toBe(false);
        expect(told).toEqual([[{ workspaceId: WS, paths: ['note.md'] }]]);
    });

    it('asked to close, the window says which it is, with Save and Discard; Keep editing ends the wait', async () => {
        const out = await dirty();
        rig.main.mayClose(WS);
        await act(async () => { rig.ask(WS); });
        expect(document.querySelector('[data-discard-prompt]')?.textContent).toContain('note.md is not saved.');
        expect(button('save-unsaved')).not.toBeNull(); expect(button('discard')).not.toBeNull();
        await press('keep-editing');
        expect(out.closed).not.toHaveBeenCalled();
        expect(rig.main.waiting()).toEqual([]);
        expect(rig.main.mayClose(WS)).toBe(false);
    });

    it('asked again while it asks: one question, and nothing is lost', async () => {
        const out = await dirty();
        for (let i = 0; i < 3; i += 1) { expect(rig.main.mayClose(WS)).toBe(false); await act(async () => { rig.ask(WS); }); }
        expect(document.querySelectorAll('[data-discard-prompt]')).toHaveLength(1);
        expect(rig.main.waiting()).toEqual([{ workspaceId: WS, paths: ['note.md'] }]);
        expect(out.closed).not.toHaveBeenCalled();
        expect(out.now().unsaved).toEqual(['a.txt', 'note.md']);
        await press('keep-editing');
        expect(document.querySelector('[data-discard-prompt]')).toBeNull();
    });

    it('asked again while it saves: it is saved once, and the window goes once', async () => {
        const out = await dirty();
        let done = (_ok: true): void => {};
        const saved = vi.fn(() => new Promise<true>((r) => { done = r; }));
        await act(async () => { body('note.md').registerSave(saved); });
        await act(async () => { rig.ask(WS); });
        await press('save-unsaved');
        await act(async () => { rig.ask(WS); });
        expect(button('save-unsaved')?.hasAttribute('disabled')).toBe(true);
        await act(async () => { body('note.md').onDirtyChange(false); done(true); });
        expect(saved).toHaveBeenCalledTimes(1);
        expect(out.closed).toHaveBeenCalledTimes(1);
    });

    it('Discard lets the window go, with the text still along', async () => {
        const out = await dirty();
        const may: boolean[] = []; out.closed.mockImplementation(() => { may.push(rig.main.mayClose(WS)); });
        await act(async () => { out.now().onClose(); });
        await press('discard');
        expect(may).toEqual([true]);
        expect((await panel(false)).now().unsaved).toEqual(['a.txt']);
    });

    it('Save saves it, and then the window goes', async () => {
        const out = await dirty();
        const saved = vi.fn(async () => { body('note.md').onDirtyChange(false); return true as const; });
        await act(async () => { body('note.md').registerSave(saved); });
        const may: boolean[] = []; out.closed.mockImplementation(() => { may.push(rig.main.mayClose(WS)); });
        await act(async () => { rig.ask(WS); });
        await press('save-unsaved');
        expect(saved).toHaveBeenCalledTimes(1);
        expect(may).toEqual([true]);
        expect((await panel(false)).now().unsaved).toEqual(['a.txt']);
    });

    it('a save that did not go well keeps the window, on that document', async () => {
        const out = await dirty();
        await open(out, 'a.txt');
        await act(async () => { body('note.md').registerSave(async () => undefined); });
        rig.main.mayClose(WS);
        await act(async () => { rig.ask(WS); });
        await press('save-unsaved');
        expect(out.closed).not.toHaveBeenCalled();
        expect(out.now().active).toBe('note.md');
        expect(rig.main.waiting()).toEqual([]);
        expect(rig.main.mayClose(WS)).toBe(false);
    });

    it.each([
        ['answers why not', async () => ({ ok: false as const, reason: 'The disk is full.' })],
        ['fails on its way', async () => { throw new Error('The disk is full.'); }],
    ])('a save that %s keeps the window, and the panel says why', async (_name, save) => {
        const out = await dirty();
        await act(async () => { body('note.md').registerSave(save); });
        await act(async () => { rig.ask(WS); });
        await press('save-unsaved');
        expect([out.closed.mock.calls.length, out.now().active, out.now().problems]).toEqual([0, 'note.md', [{ of: 'save:note.md', words: 'note.md was not saved: The disk is full.' }]]);
    });

    describe('the question can be closed at any time (Tynn #1285)', () => {
        const prompt = () => document.querySelector('[data-discard-prompt]');
        /** The question is open, and Save was pressed. Each save waits for `answer`. */
        const pressed = async () => {
            const out = await dirty(), answers: ((ok: Answer) => void)[] = [];
            const save = vi.fn(() => new Promise<Answer>((r) => { answers.push(r); }));
            await act(async () => { body('note.md').registerSave(save); });
            await act(async () => { rig.main.mayClose(WS); rig.ask(WS); });
            await press('save-unsaved');
            return { out, save, answer: (ok: Answer, n = 0) => act(async () => { if (ok === true) body('note.md').onDirtyChange(false); answers[n]!(ok); }) };
        };

        it('a host that never answers: Keep editing closes it at once, the panel stays and says that it saves', async () => {
            const { out } = await pressed();
            expect(button('discard')?.hasAttribute('disabled')).toBe(true);
            expect(prompt()?.textContent).toContain('Saving…');
            await press('keep-editing');
            expect(prompt()).toBeNull();
            expect([out.closed.mock.calls.length, rig.main.waiting(), out.now().doing]).toEqual([0, [], { words: 'Saving note.md…', late: false }]);
        });

        it('saved after Keep editing: nothing goes away', async () => {
            const { out, answer } = await pressed();
            await press('keep-editing'); await answer(true);
            expect([prompt(), out.closed.mock.calls.length, out.now().doing, out.now().problems, out.now().unsaved]).toEqual([null, 0, null, [], ['a.txt']]);
        });

        it('not saved after Keep editing: the panel says why, and the file that is being read stays in front', async () => {
            const { out, answer } = await pressed();
            await press('keep-editing'); await open(out, 'a.txt'); await answer({ ok: false, reason: 'The disk is full.' });
            expect([prompt(), out.closed.mock.calls.length, out.now().active, out.now().problems]).toEqual([null, 0, 'a.txt', [{ of: 'save:note.md', words: 'note.md was not saved: The disk is full.' }]]);
        });

        it('no answer for 30 seconds: the question says so, and may be answered', async () => {
            vi.useFakeTimers();
            const { out, save, answer } = await pressed();
            await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
            expect(document.querySelector('[data-discard-late]')?.textContent).toBe('No answer yet. It may still be saved.');
            expect(['keep-editing', 'discard', 'save-unsaved'].map((b) => button(b)?.hasAttribute('disabled'))).toEqual([false, false, false]);
            await press('save-unsaved');
            expect(save).toHaveBeenCalledTimes(2);
            // The first one is refused at last: the second is still out, so the question waits for that.
            await answer(undefined);
            expect([prompt() === null, out.closed.mock.calls.length]).toEqual([false, 0]);
            await answer(true, 1);
            expect([prompt(), out.closed.mock.calls.length]).toEqual([null, 1]);
        });

        it('asked again after Keep editing while it still saves: no Discard until it answered, and Save waits for that same save', async () => {
            const { out, save, answer } = await pressed();
            await press('keep-editing');
            await act(async () => { rig.ask(WS); });
            expect(button('discard')?.hasAttribute('disabled')).toBe(true);
            await press('save-unsaved'); await answer(true);
            expect([save.mock.calls.length, prompt(), out.closed.mock.calls.length]).toEqual([1, null, 1]);
        });
    });

    it('it is asked before the panel goes into a window of its own too', async () => {
        const docked = await panel(false);
        await open(docked, 'note.md');
        await act(async () => { body('note.md').onDirtyChange(true); });
        await act(async () => { docked.now().onPopOut!(); });
        expect(docked.out).not.toHaveBeenCalled();
        expect(button('save-unsaved')).not.toBeNull();
        await press('discard');
        expect(docked.out).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: with nothing unsaved the window closes unasked', async () => {
        const out = await panel(true);
        await open(out, 'note.md');
        expect(rig.main.mayClose(WS)).toBe(true);
        await act(async () => { rig.ask(WS); });
        expect(out.closed).toHaveBeenCalledTimes(1);
    });

    it('the main window says what it waits for, and only then', () => {
        const page = (filesWaiting?: readonly string[]) => renderToStaticMarkup(<Workspace view="terminals" workspace={{ id: WS, name: 'Harbour', path: '/w/harbour' }} terminals={NO_TERMINALS} panel="files" files={NO_FILES} filesPopped filesWaiting={filesWaiting} />);
        expect(page(['docs/note.md'])).toContain('note.md is not saved. Save or discard in the files window.');
        expect(page()).not.toContain('data-files-waiting');
        expect(page()).toContain('files are open in their own window.');
    });
});

describe('main', () => {
    const main = readFileSync('src/main/main.ts', 'utf8');

    it('a window that is gone waits for nothing', () => {
        rig.main.popOut(WS); rig.main.hold(WS, ['note.md']); rig.main.mayClose(WS);
        rig.main.windowClosed(WS);
        expect(rig.main.waiting()).toEqual([]);
        expect(rig.main.mayClose(WS)).toBe(true);
    });

    it('the files window is asked before it closes, comes up when it stays, and never holds up a quit', () => {
        const closing = main.slice(main.indexOf("win.on('close', (event)"), main.indexOf("win.on('close', (event)") + 260);
        expect(closing).toMatch(/if \(quit\.quitting \|\| mayClose\(win\)\) return;\s*event\.preventDefault\(\);\s*bringUp\(win/);
        const files = main.slice(main.indexOf('function openFilesWindow('), main.indexOf('function openTerminalsWindow('));
        expect(files).toContain('filesWindows.mayClose(workspaceId)');
        expect(files).toContain('webContents.isCrashed()');
        expect(files).toContain("send('genie:files-unsaved-asked', workspaceId)");
    });

    it('nor the restart of an update, or any other end of Genie: each has chosen its quit before the windows close', () => {
        for (const launched of [true, false]) for (const scope of [undefined, { kind: 'client-only' }, { kind: 'full', why: 'another host' }] as const) {
            const how = installQuit(scope, launched);
            if (how === 'stay') continue;
            const quit = quitSequence();
            expect(quit.quitting).toBe(false);
            quit.choose(how);
            expect(quit.quitting).toBe(true);
        }
        const chosenFirst = (from: string, chosen: string) => {
            const part = main.slice(main.indexOf(from), main.indexOf('app.quit()', main.indexOf(from)));
            expect(main.indexOf(from), from).toBeGreaterThan(0);
            expect(part, from).toContain(chosen);
        };
        chosenFirst('replica.onInstalling(', 'quit.choose(how)');
        chosenFirst('function endClient(', "quit.choose('exit-window')");
        chosenFirst("window.on('session-end'", 'quit.force()');
        // The library's own hand-over closes the windows before anything is chosen: the updater's process calls it, never this one.
        expect(main).not.toContain('quitAndInstall');
    });

    it('every call a window waits in is answered', () => {
        const preload = readFileSync('src/main/preload.ts', 'utf8');
        const sync = [...preload.matchAll(/sendSync\('([^']+)'/g)].map((m) => m[1]!);
        expect(sync.sort()).toEqual(['genie:files-unsaved-hold', 'genie:unsaved-files-leave', 'genie:unsaved-files-take']);
        // The other two are answered in test/unsaved-file-store-1360.test.ts.
        for (const channel of ['genie:files-unsaved-hold']) {
            const from = main.indexOf(`ipcMain.on('${channel}'`);
            expect(from, channel).toBeGreaterThan(0);
            expect(main.slice(from, main.indexOf('ipcMain.', from + 10)), channel).toContain('event.returnValue =');
        }
    });
});
