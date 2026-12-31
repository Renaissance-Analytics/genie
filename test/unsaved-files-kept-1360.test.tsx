// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_FILES, NO_TERMINALS, type GenieBridge } from '../src/renderer/bridge.js';
import { ConnectRemote } from '../src/renderer/components/FeatureSurfaces.js';
import { FilesPanel, type FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { UNSAVED_DELAY_MS } from '../src/core/unsaved-shelf.js';
import { Workspace, type WorkspaceOpsProps } from '../src/renderer/components/Workspace.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { browserFiles, UNSAVED_PREFIX } from '../src/renderer/kept-files-device.js';
import { filesOf, keepFilesWith, letFilesGo, unsavedIn } from '../src/renderer/kept-files.js';
import { shelfRig } from './helpers/unsaved-shelf.js';

/**
 * WHAT IS TYPED IN A FILE IS THERE AGAIN (Tynn #1360): after another page, in a pane of one file, on another machine, and after Genie
 * closed, however it closed. A file that changed or is gone meanwhile asks at once, and nothing is written without a press.
 */
const drawn = vi.hoisted(() => ({ panels: [] as unknown[] }));
vi.mock('../src/renderer/components/FilesPanel.js', async (original) => ({ ...(await original<object>()), FilesPanel: (props: FilesPanelProps) => { drawn.panels.push(props); return null; } }));

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const WS = 'harbour';
let rig: ReturnType<typeof shelfRig>;
let disk: Record<string, { text: string; sha: string } | string>;
let write: ReturnType<typeof vi.fn>;
let mounted: Root[];
beforeEach(() => {
    vi.useFakeTimers();
    rig = shelfRig(); keepFilesWith(rig.kept); mounted = []; drawn.panels = []; window.localStorage.clear();
    disk = { 'a.txt': { text: 'one', sha: 's1' }, 'b.txt': { text: 'two', sha: 's1' }, '.env': { text: 'KEY=', sha: 's1' } };
    write = vi.fn(async () => ({ ok: true, sha: 's9' }));
});
afterEach(async () => { for (const root of mounted) await act(async () => root.unmount()); vi.useRealTimers(); document.body.innerHTML = ''; act(() => filesOf('')); keepFilesWith(null); });

const files = (): GenieBridge['files'] => ({ ...NO_FILES, open: async (_w, path) => { const at = disk[path]!; return typeof at === 'string' ? { ok: false, path, error: at } : { ok: true, path, ...at }; }, write: write as unknown as GenieBridge['files']['write'] });
interface Panel { now(): FilesPanelProps; go(): Promise<void> }
async function panel(over: { single?: string; workspace?: string } = {}): Promise<Panel> {
    const box = document.createElement('div'); document.body.append(box);
    const root = createRoot(box), f = files();
    mounted.push(root);
    const { workspace = WS, ...rest } = over;
    await act(async () => root.render(<FilesPanelContainer workspace={{ id: workspace, path: `/w/${workspace}` }} files={f} pinned={false} onClose={() => {}} {...rest} />));
    return {
        // One panel is drawn at a time here, so the last is it.
        now: () => drawn.panels.at(-1) as FilesPanelProps,
        go: async () => { await act(async () => root.unmount()); mounted = mounted.filter((r) => r !== root); },
    };
}
const open = async (p: Panel, path: string) => { const { onSelect } = p.now(); await act(async () => { onSelect(path); }); };
const type = async (p: Panel, text: string) => { const { edit } = p.now(); await act(async () => { edit!.onChange(text); }); };
const pause = (ms = UNSAVED_DELAY_MS) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const textOf = (p: Panel) => { const o = p.now().open; return o?.ok ? o.text : null; };
/** Genie is killed: no page is told, nothing leaves; it opens again with what is on disk. */
const killed = async () => { keepFilesWith(null); for (const root of mounted) await act(async () => root.unmount()); mounted = []; rig = rig.again(); keepFilesWith(rig.kept); window.localStorage.clear(); };

describe('it is kept', () => {
    it('Genie is killed 300 ms after the last key: the file is in its tab again, unsaved', async () => {
        const first = await panel();
        await open(first, 'a.txt'); await type(first, 'one and more');
        expect(rig.onDisk()).toEqual([]);
        await pause();
        expect(rig.onDisk()).toEqual([{ machine: '', workspaceId: WS, path: 'a.txt', text: 'one and more' }]);
        await killed();
        const again = await panel();
        expect([again.now().tabs, again.now().unsaved, textOf(again)]).toEqual([['a.txt'], ['a.txt'], 'one and more']);
        expect(again.now().edit!.conflict).toBeNull();
        expect(write).not.toHaveBeenCalled();
    });

    it('while somebody types on and on, it is on disk every 300 ms, not only after a pause', async () => {
        const p = await panel(); await open(p, 'a.txt');
        for (let i = 0; i < 4; i += 1) { await type(p, `one ${i}`); await pause(100); }
        expect(rig.onDisk().map((e) => e.text)).toEqual(['one 2']);
    });

    it('a large file is written less often: its pause follows its size', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'x'.repeat(3_000_000)); await pause();
        expect(rig.onDisk()).toEqual([]);
        await pause(700);
        expect(rig.onDisk()).toHaveLength(1);
    });

    it('the page is left before those 300 ms: nothing is lost', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'quick'); await p.go();
        expect(rig.onDisk().map((e) => e.text)).toEqual(['quick']);
    });

    it('a pane of one file: its text is there when the pane comes again, and in the file panel', async () => {
        const pane = await panel({ single: 'a.txt' }); await type(pane, 'in a pane'); await pane.go();
        const again = await panel({ single: 'a.txt' });
        expect([textOf(again), again.now().edit!.dirty]).toEqual(['in a pane', true]);
        await again.go();
        expect((await panel()).now().unsaved).toEqual(['a.txt']);
    });

    it('a file on another machine is that machine’s, and its workspace of the same name has nothing of ours', async () => {
        act(() => filesOf('relay:7'));
        const there = await panel(); await open(there, 'a.txt'); await type(there, 'over there'); await there.go();
        act(() => filesOf(''));
        const here = await panel(); expect(here.now().unsaved).toEqual([]); await here.go();
        await killed(); act(() => filesOf('relay:7'));
        expect(textOf(await panel())).toBe('over there');
    });

    it('the machine changes under a panel: its tabs do not come along, and its text stays with the machine', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'ours');
        await act(async () => { filesOf('relay:7'); });
        expect(p.now().unsaved).toEqual([]);
        expect(rig.onDisk()).toEqual([{ machine: '', workspaceId: WS, path: 'a.txt', text: 'ours' }]);
    });
});

describe('it goes only when the person says so', () => {
    it.each([
        ['saved', async (p: Panel) => { const { edit } = p.now(); await act(async () => { edit!.onSave(); }); }],
        ['typed back', (p: Panel) => type(p, 'one')],
    ])('%s: nothing of it is kept', async (_how, does) => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'one and more'); await pause();
        expect(rig.onDisk()).toHaveLength(1);
        await does(p);
        expect(rig.onDisk()).toEqual([]);
    });

    it('discarded with its tab: nothing of it is kept, and the other file is', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'x'); await open(p, 'b.txt'); await type(p, 'y'); await pause();
        const { onCloseTab } = p.now(); await act(async () => { onCloseTab('a.txt'); });
        await act(async () => { document.querySelector<HTMLElement>('[data-discard-prompt] [data-action="discard"]')!.click(); });
        expect(rig.onDisk().map((e) => e.path)).toEqual(['b.txt']);
    });

    it('what is typed while it is saved is unsaved, over what was written', async () => {
        let written = (): void => {};
        write.mockImplementationOnce(() => new Promise((done) => { written = () => done({ ok: true, sha: 's2' }); }));
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'mine'); await pause();
        const { edit } = p.now(); await act(async () => { edit!.onSave(); });
        await type(p, 'mine and more'); await act(async () => { written(); }); await pause();
        expect([textOf(p), p.now().unsaved]).toEqual(['mine and more', ['a.txt']]);
        expect(rig.onDisk().map((e) => e.text)).toEqual(['mine and more']);
        const again = p.now().edit!; await act(async () => { again.onSave(); });
        expect(write).toHaveBeenLastCalledWith(WS, 'a.txt', 'mine and more', 's2');
        expect(rig.onDisk()).toEqual([]);
    });

    it('a save that is refused keeps it', async () => {
        write.mockImplementation(async () => ({ ok: false, reason: 'The disk is full.' }));
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'mine'); await pause();
        const { edit } = p.now(); await act(async () => { edit!.onSave(); }); await pause();
        expect(rig.onDisk().map((e) => e.text)).toEqual(['mine']);
    });
});

describe('the file on disk is not what it was typed over', () => {
    const typedThenKilled = async (text = 'mine') => { const p = await panel(); await open(p, 'a.txt'); await type(p, text); await pause(); await killed(); };

    it('it changed: the choice is there at once, and nothing is written', async () => {
        await typedThenKilled(); disk['a.txt'] = { text: 'theirs', sha: 's2' };
        const p = await panel();
        expect(p.now().edit!.conflict).toEqual({ path: 'a.txt', onDisk: 'theirs', sha: 's2', baseline: 'one' });
        expect([textOf(p), write.mock.calls.length]).toEqual(['mine', 0]);
        const { edit } = p.now(); await act(async () => { edit!.onKeepMine(); });
        expect(write.mock.calls).toEqual([[WS, 'a.txt', 'mine', 's2']]);
        expect(rig.onDisk()).toEqual([]);
    });

    it('it is gone: said so; Keep mine writes it again, as a new file', async () => {
        await typedThenKilled(); disk['a.txt'] = "ENOENT: no such file or directory, stat 'a.txt'";
        const p = await panel();
        expect(p.now().edit!.conflict).toMatchObject({ sha: null });
        const { edit } = p.now(); await act(async () => { edit!.onKeepMine(); });
        expect(write.mock.calls).toEqual([[WS, 'a.txt', 'mine', null]]);
    });

    it('it is gone, and so are the edits when the person gives them up', async () => {
        await typedThenKilled(); disk['a.txt'] = 'ENOENT: no such file or directory';
        const p = await panel(), { edit } = p.now();
        await act(async () => { edit!.onTakeTheirs(); });
        expect([p.now().tabs, rig.onDisk(), write.mock.calls.length]).toEqual([[], [], 0]);
    });

    it('CONTROL: a host that cannot read it now says nothing about the file', async () => {
        await typedThenKilled(); disk['a.txt'] = 'the connection dropped';
        const p = await panel();
        expect([p.now().edit!.conflict, textOf(p)]).toEqual([null, 'mine']);
    });

    it('the connection to the machine was gone when it came back: held against the disk once there is one, in a workspace of the same name', async () => {
        const at = { machine: 'relay:7', workspaceId: WS }, there = { path: 'a.txt', text: 'mine', read: { text: 'one', sha: 's1' } };
        rig.shelf.leave(at, 'before', [there]);
        await act(async () => { filesOf('relay:7'); });
        disk['a.txt'] = 'the connection is closed';
        const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); mounted.push(root);
        const draw = (f: GenieBridge['files']) => act(async () => root.render(<FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={f} pinned={false} onClose={() => {}} />));
        const last = () => drawn.panels.at(-1) as FilesPanelProps;
        await draw(files());
        expect([last().unsaved, last().edit!.conflict]).toEqual([['a.txt'], null]);
        disk['a.txt'] = { text: 'theirs', sha: 's2' };
        await draw(files());
        expect(last().edit!.conflict).toMatchObject({ onDisk: 'theirs', sha: 's2' });
        expect(write).not.toHaveBeenCalled();
    });

    it('a slow answer of the connection before is not taken for the new machine’s', async () => {
        rig.shelf.leave({ machine: '', workspaceId: WS }, 'before', [{ path: 'a.txt', text: 'mine', read: { text: 'one', sha: 's1' } }]);
        let late = (): void => {};
        const old = { ...files(), open: () => new Promise((done) => { late = () => done({ ok: true, path: 'a.txt', text: 'from the old one', sha: 's7' }); }) } as unknown as GenieBridge['files'];
        const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); mounted.push(root);
        const draw = (f: GenieBridge['files']) => act(async () => root.render(<FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={f} pinned={false} onClose={() => {}} />));
        await draw(old); const answer = late; await draw(files());
        await act(async () => { answer(); });
        expect((drawn.panels.at(-1) as FilesPanelProps).edit!.conflict).toBeNull();
    });

    it('it is saved before the disk was looked at: the text of that save is the person’s own, and nothing is asked', async () => {
        rig.shelf.leave({ machine: '', workspaceId: WS }, 'before', [{ path: 'a.txt', text: 'mine', read: { text: 'one', sha: 's1' } }]);
        let looked = (): void => {}, written = (): void => {};
        write.mockImplementationOnce(() => new Promise((done) => { written = () => done({ ok: true, sha: 's9' }); }));
        const slow = { ...files(), open: () => new Promise((done) => { looked = () => done({ ok: true, path: 'a.txt', text: 'mine', sha: 's9' }); }) } as unknown as GenieBridge['files'];
        const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); mounted.push(root);
        await act(async () => root.render(<FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={slow} pinned={false} onClose={() => {}} />));
        const now = () => drawn.panels.at(-1) as FilesPanelProps, asks = () => now().edit!.conflict;
        const first = now().edit!; await act(async () => { void first.onSave(); });
        const then = now().edit!; await act(async () => { then.onChange('mine and more'); });
        await act(async () => { looked(); });
        expect(asks()).toBeNull();
        await act(async () => { written(); });
        const at = now().open;
        expect([asks(), at?.ok && at.text, now().unsaved]).toEqual([null, 'mine and more', ['a.txt']]);
    });

    it('it has that very text by now: there is nothing unsaved', async () => {
        await typedThenKilled(); disk['a.txt'] = { text: 'mine', sha: 's2' };
        const p = await panel();
        expect([p.now().unsaved, p.now().edit!.conflict, rig.onDisk()]).toEqual([[], null, []]);
    });

    it('two files that changed: each asks in its own tab', async () => {
        const p0 = await panel(); await open(p0, 'a.txt'); await type(p0, 'mine a'); await open(p0, 'b.txt'); await type(p0, 'mine b'); await pause(); await killed();
        disk['a.txt'] = { text: 'their a', sha: 's2' }; disk['b.txt'] = { text: 'their b', sha: 's2' };
        const p = await panel();
        await open(p, 'a.txt'); expect(p.now().edit!.conflict).toMatchObject({ path: 'a.txt', onDisk: 'their a' });
        await open(p, 'b.txt'); expect(p.now().edit!.conflict).toMatchObject({ path: 'b.txt', onDisk: 'their b' });
    });
});

describe('what the tab says', () => {
    it('a file that may hold secrets: nothing on disk, said once, and still there on the next page', async () => {
        const p = await panel(); await open(p, '.env'); expect(p.now().keptNote).toBeNull();
        await type(p, 'KEY=1'); await pause();
        expect([rig.onDisk(), p.now().keptNote]).toEqual([[], 'This file may hold secrets. Your edits are not kept if Genie closes.']);
        await open(p, 'a.txt'); expect(p.now().keptNote).toBeNull();
        await p.go();
        const next = await panel(); await open(next, '.env');
        expect(textOf(next)).toBe('KEY=1');
    });

    it('a disk that refuses: said, and no longer once it is written', async () => {
        rig.refuses.now = true;
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'x'); await pause();
        expect(p.now().keptNote).toBe('Genie could not write them down. Your edits are not kept if Genie closes.');
        rig.refuses.now = false; await type(p, 'xy'); await pause();
        expect([p.now().keptNote, rig.onDisk().map((e) => e.text)]).toEqual([null, ['xy']]);
    });

    it('two versions of one file: the newer one comes, the tab says there is another, and that comes when this one is done with', async () => {
        for (const text of ['older', 'newer']) rig.shelf.put({ machine: '', workspaceId: WS }, text, [{ path: 'a.txt', text, read: { text: 'one', sha: 's1' } }], []);
        await killed();
        const p = await panel();
        expect([textOf(p), p.now().keptNote]).toEqual(['newer', 'Another unsaved version of this file is kept. It comes when you save or discard this one.']);
        disk['a.txt'] = { text: 'newer', sha: 's9' };
        const { edit } = p.now(); await act(async () => { edit!.onSave(); });
        expect([textOf(p), p.now().keptNote]).toEqual(['older', null]);
        expect(p.now().edit!.conflict).toMatchObject({ onDisk: 'newer', sha: 's9' });
    });

    it('CONTROL: an ordinary file says nothing', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'x'); await pause();
        expect(p.now().keptNote).toBeNull();
    });
});

describe('what is removed with it is asked about by name', () => {
    const show = async (node: ReactNode) => { const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); mounted.push(root); await act(async () => root.render(node)); return box; };
    const press = (box: HTMLElement, action: string) => act(async () => { box.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); });
    const ops = (unsavedFiles: readonly string[] | null | undefined): WorkspaceOpsProps => ({ asleep: false, agentCount: 1, removePreview: true, unsavedFiles, lastOutcome: null, onHibernate: () => {}, onWake: () => {}, onPreviewRemove: () => {}, onConfirmRemove: () => {}, onCancelRemove: () => {} });

    it.each([
        [['a.txt', 'src/b.ts'], 'Unsaved edits are lost: a.txt, src/b.ts.'],
        [null, 'Genie could not see whether there are unsaved edits. They would be lost.'],
        [[], null],
    ])('the question about a workspace, with %j', async (paths, words) => {
        const box = await show(<Workspace view="home" workspace={{ id: WS, name: 'Harbour', path: '/w/harbour' }} terminals={NO_TERMINALS} files={NO_FILES} ops={ops(paths)} />);
        expect(box.querySelector('[data-remove-confirm]')).not.toBeNull();
        expect(box.querySelector('[data-lost-edits]')?.textContent ?? null).toBe(words);
    });

    it('it knows the last key typed, and after the yes nothing is kept, though the panel still goes', async () => {
        const p = await panel(); await open(p, 'a.txt'); await type(p, 'just now');
        let named: readonly string[] = [];
        await act(async () => { named = await unsavedIn('', WS); });
        expect(named).toEqual(['a.txt']);
        await act(async () => { letFilesGo('', WS); });
        await p.go();
        expect(rig.onDisk()).toEqual([]);
    });

    it('a machine: forgotten at once without edits there; with them it asks, and Cancel keeps both', async () => {
        const url = 'wss://harbour:7421/genie', forgot: string[] = [];
        const page = () => show(<ConnectRemote state={null} remembered={[]} onConnect={() => {}} onDisconnect={() => {}} known={[{ url, name: 'harbour', lastConnectedAt: null, paired: true }]} onForgetHost={(u) => forgot.push(u)} now={1} />);
        await press(await page(), 'forget-host');
        expect(forgot).toEqual([url]);
        rig.shelf.leave({ machine: url, workspaceId: WS }, 'p', [{ path: 'a.txt', text: 'x', read: { text: '', sha: 's' } }]);
        const box = await page();
        await press(box, 'forget-host');
        expect([forgot.length, box.querySelector('[data-lost-edits]')?.textContent]).toEqual([1, 'Unsaved edits are lost: a.txt.']);
        await press(box, 'cancel-forget-host');
        expect([forgot.length, box.querySelector('[data-forget-question]'), rig.onDisk().length]).toEqual([1, null, 1]);
        await press(box, 'forget-host'); await press(box, 'confirm-forget-host');
        expect(forgot).toEqual([url, url]);
    });
});

describe('the panel itself', () => {
    it('draws the note, and for a file that is gone the two choices, without Compare', async () => {
        const { FilesPanel: Real } = await vi.importActual<{ FilesPanel: typeof FilesPanel }>('../src/renderer/components/FilesPanel.js');
        const box = document.createElement('div'); document.body.append(box); const root = createRoot(box); mounted.push(root);
        const edit = { dirty: true, conflict: { path: 'a.txt', onDisk: '', sha: null, baseline: 'one' }, onChange: () => {}, onSave: () => {}, onKeepMine: () => {}, onTakeTheirs: () => {} };
        await act(async () => root.render(<Real workspace={{ id: WS, path: '/w/harbour' }} tree={[]} state={null} tabs={['a.txt']} open={{ ok: true, path: 'a.txt', text: 'mine', sha: 's1' }} pinned={false} onSelect={() => {}} onCloseTab={() => {}} onClose={() => {}} edit={edit} keptNote="Said here." />));
        expect(box.querySelector('[data-kept-note]')?.textContent).toBe('Said here.');
        expect(box.querySelector('[data-conflict-gone]')?.textContent).toBe('a.txt is not on disk any more.');
        expect(box.querySelector('[data-action="compare"]')).toBeNull();
        expect([box.querySelector('[data-action="keep-mine"]')?.textContent, box.querySelector('[data-action="take-theirs"]')?.textContent]).toEqual(['Keep mine', 'Discard mine']);
    });
});

describe('a browser', () => {
    const at = { machine: 'wss://harbour:7421/genie', workspaceId: WS }, one = { path: 'a.txt', text: 'typed', read: { text: 'one', sha: 's1' } };
    it('keeps it in its own storage, through a reload', async () => {
        await browserFiles(window.localStorage).put(at, 'p1', [one], []);
        expect(browserFiles(window.localStorage).take(at, 'p2', {}).files).toEqual([one]);
    });

    it('two pages of it: what one types does not write over what the other took', async () => {
        const first = browserFiles(window.localStorage); await first.put(at, 'p1', [one], []);
        const second = browserFiles(window.localStorage); second.take(at, 'p2', {});
        await first.put(at, 'p1', [{ ...one, text: 'typed on' }], []);
        await second.put(at, 'p2', [{ ...one, text: 'typed elsewhere' }], []);
        const texts = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i)!).filter((k) => k.startsWith(UNSAVED_PREFIX)).map((k) => (JSON.parse(window.localStorage.getItem(k)!) as { text: string }).text);
        expect(texts.sort()).toEqual(['typed elsewhere', 'typed on']);
    });

    it('its storage is full: the tab is told, and the page still has it', async () => {
        const storage = { length: 0, getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} } as unknown as Storage, port = browserFiles(storage);
        expect((await port.put(at, 'p1', [one], [])).notKept).toEqual({ 'a.txt': 'disk' });
        port.leave(at, 'p1', [one]);
        expect(port.take(at, 'p2', {}).files).toEqual([one]);
    });
});
