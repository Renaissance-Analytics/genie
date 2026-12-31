// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_WORKBENCH, workbench } from '../src/core/editor-workbench.js';
import type { ClaimingEditor } from '../src/core/plugin-editors.js';
import type { AskedOfWindow } from '../src/core/unsaved-files.js';
import { readUnsavedFile, type NotHanded, type UnsavedPlace } from '../src/core/unsaved-shelf.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import type { FilesPanelProps } from '../src/renderer/components/FilesPanel.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { filesOf, keepFilesWith } from '../src/renderer/kept-files.js';
import type { DocumentModel } from '../src/renderer/document-model.js';
import { bytesToBase64 } from '../src/renderer/plugin-documents.js';
import { PluginEditorsContext } from '../src/renderer/plugin-editors-context.js';
import { filesWindowsRig } from './helpers/unsaved-port.js';

/**
 * A DOCUMENT IN A PLUGIN'S EDITOR IS KEPT TOO (Tynn #1360): as the bytes its Save would write. It opens with them again, unsaved, after
 * another page and after Genie closed. One whose editor cannot give them is said, and is what the question before closing is about.
 * The panel and the plugin's tab are the real ones; the page's text editor is a plain field.
 */
const drawn = vi.hoisted(() => ({ panels: [] as unknown[], cannot: false, written: 0, beside: null as null | ((path: string, model: DocumentModel) => Promise<string | null>), asked: 0 }));
vi.mock('../src/renderer/components/FilesPanel.js', async (original) => ({ ...(await original<object>()), FilesPanel: (props: FilesPanelProps) => { drawn.panels.push(props); return <div>{props.pluginTabs?.map((t) => <div key={t.path}>{t.node}</div>)}</div>; } }));
vi.mock('../src/renderer/components/DocumentEditor.js', () => ({ DocumentEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => <textarea data-doc="" value={value} onChange={(e) => onChange(e.target.value)} /> }));
vi.mock('../src/renderer/plugin-documents.js', async (original) => {
    const real = await original<typeof import('../src/renderer/plugin-documents.js')>();
    return { ...real, bytesFromMarkdown: (path: string, text: string) => { if (drawn.cannot) throw new Error('cannot be written'); drawn.written += 1; return real.bytesFromMarkdown(path, text); } };
});
vi.mock('../src/renderer/document-beside.js', () => ({ writtenBeside: (path: string, model: DocumentModel) => { if (drawn.beside === null) return null; drawn.asked += 1; return drawn.beside(path, model); } }));

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const WS = 'harbour', DOCUMENT: ClaimingEditor = { id: 'document', title: 'Document', extensions: ['.md'], fancyEditor: { export: 'Editor' }, pluginId: 'ai.genie.document', pluginName: 'Document' };
const b64 = (text: string) => bytesToBase64(new TextEncoder().encode(text));
let rig: ReturnType<typeof filesWindowsRig>;
let disk: Record<string, { text: string; sha: string } | null>;
let wrote: unknown[][];
let renamed: string[][];
let mounted: Root[];
beforeEach(() => {
    rig = filesWindowsRig(); keepFilesWith(rig.kept); mounted = []; drawn.panels = []; drawn.cannot = false; drawn.written = 0; drawn.beside = null; drawn.asked = 0; wrote = []; renamed = []; window.localStorage.clear();
    disk = { 'note.md': { text: '# Note', sha: 's1' }, '.env': { text: 'KEY=', sha: 's1' }, 'plain.txt': { text: '', sha: 's1' } };
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => { for (const root of mounted) await act(async () => root.unmount()); vi.restoreAllMocks(); document.body.innerHTML = ''; act(() => filesOf('')); keepFilesWith(null); });

const files = (): GenieBridge['files'] => ({
    ...NO_FILES, windows: rig.port,
    open: async (_w: string, path: string) => ({ ok: true, path, ...disk[path]! }),
    readBytes: async (_w: string, _p: string, path: string) => { const at = disk[path]; return at ? { ok: true, path, base64: b64(at.text), sha: at.sha } : { ok: false, path, error: 'ENOENT' }; },
    write: async (...a: unknown[]) => { wrote.push(a); return { ok: true, sha: 's9' }; },
    writeBytes: async (...a: unknown[]) => { wrote.push(a); return { ok: true, sha: 's9' }; },
    create: async () => ({ ok: true, path: '' }), duplicate: async () => ({ ok: true, path: '' }), trash: async () => ({ ok: true }),
    rename: async (_w: string, from: string, to: string) => { renamed.push([from, to]); disk[to] = disk[from] ?? null; disk[from] = null; return { ok: true, path: to }; },
}) as unknown as GenieBridge['files'];
const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(what: string, is: () => boolean): Promise<void> { for (let i = 0; i < 400; i += 1) { if (is()) return; await wait(10); } throw new Error(`timed out waiting for ${what}`); }
interface Panel { now(): FilesPanelProps; go(): Promise<void>; closed: ReturnType<typeof vi.fn>; editors(list: readonly ClaimingEditor[]): Promise<void> }
async function panel({ editors = [DOCUMENT], popped = false }: { editors?: readonly ClaimingEditor[]; popped?: boolean } = {}): Promise<Panel> {
    const box = document.createElement('div'); document.body.append(box);
    const root = createRoot(box), f = files(), closed = vi.fn(); mounted.push(root);
    const draw = (list: readonly ClaimingEditor[]) => act(async () => root.render(<PluginEditorsContext.Provider value={list}><FilesPanelContainer workspace={{ id: WS, path: '/w/harbour' }} files={f} pinned={false} popped={popped} onClose={closed} /></PluginEditorsContext.Provider>));
    await draw(editors);
    return { now: () => drawn.panels.at(-1) as FilesPanelProps, closed, editors: draw, go: async () => { await act(async () => root.unmount()); mounted = mounted.filter((r) => r !== root); } };
}
const field = () => document.querySelector<HTMLTextAreaElement>('[data-doc]');
const text = () => field()?.value ?? null;
async function edit(to: string): Promise<void> {
    await until('the document', () => field() !== null);
    await act(async () => { const at = field()!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(at, to); at.dispatchEvent(new Event('input', { bubbles: true })); });
}
const open = (p: Panel, path = 'note.md') => act(async () => { p.now().onSelect(path); });
const kept = () => rig.onDisk().map((e) => [e.path, e.text]);
/** Genie is killed, and opens again with what is on disk. */
const killed = async () => { keepFilesWith(null); for (const root of mounted) await act(async () => root.unmount()); mounted = []; const again = rig.again(); rig = { ...rig, ...again }; keepFilesWith(rig.kept); window.localStorage.clear(); };

describe('it is kept', () => {
    it('Genie is killed after a pause: the document opens with what was edited in it, unsaved, and the file is as it was', async () => {
        const p = await panel(); await open(p); await edit('# Note and more');
        await until('it on disk', () => kept().length === 1);
        expect(kept()).toEqual([['note.md', b64('# Note and more')]]);
        await killed();
        const again = await panel(); await until('the document', () => field() !== null);
        expect([text(), again.now().unsaved]).toEqual(['# Note and more', ['note.md']]);
        expect(document.querySelector('[data-plugin-error]')).toBeNull();
        expect(wrote).toEqual([]);
    });

    it('the page is left right after the key: nothing is lost, and Save then writes over the version it was edited on', async () => {
        const p = await panel(); await open(p); await edit('quick'); await p.go();
        const again = await panel(); await until('the document', () => text() === 'quick');
        await act(async () => { await again.now().pluginTabs![0]!.onSave!(); });
        expect(wrote).toEqual([[WS, 'ai.genie.document', 'note.md', b64('quick'), 's1']]);
        await until('nothing kept', () => kept().length === 0);
    });

    it('it is left again before it has opened: it is still kept', async () => {
        const p = await panel(); await open(p); await edit('quick'); await p.go();
        await (await panel()).go();
        expect(kept()).toEqual([['note.md', b64('quick')]]);
    });

    it('the file changed meanwhile: said at once in its editor, and nothing is written', async () => {
        const p = await panel(); await open(p); await edit('mine'); await p.go();
        disk['note.md'] = { text: '# Theirs', sha: 's2' };
        await panel(); await until('the conflict', () => document.querySelector('[data-plugin-error]') !== null);
        expect(document.querySelector('[data-plugin-error]')!.textContent).toContain('note.md changed on disk since you edited it.');
        expect([text(), [...document.querySelectorAll('[data-plugin-error] button')].map((b) => b.textContent), wrote]).toEqual(['mine', ['Reload from disk', 'Keep mine'], []]);
    });

    it('the file has it by now: there is nothing unsaved', async () => {
        const p = await panel(); await open(p); await edit('mine'); await p.go();
        disk['note.md'] = { text: 'mine', sha: 's2' };
        const again = await panel(); await until('it clean', () => again.now().unsaved?.length === 0 && kept().length === 0);
    });

    it('the file cannot be read now: what was edited is there', async () => {
        const p = await panel(); await open(p); await edit('mine'); await p.go();
        disk['note.md'] = null;
        await panel(); await until('the document', () => text() === 'mine');
    });

    it('its plugin is off: it stays kept, is never opened as text, and comes when the plugin is on', async () => {
        const p = await panel(); await open(p); await edit('mine'); await p.go();
        const off = await panel({ editors: [] });
        expect([off.now().pluginTabs, off.now().unsaved, kept().length]).toEqual([[], [], 1]);
        await off.editors([DOCUMENT]); await until('the document', () => text() === 'mine');
    });

    it('it is renamed with edits in it: its editor opens again under the new name with them', () => {
        const tab = { editor: DOCUMENT, dirty: true, rev: 0 }, now = { path: 'note.md', text: b64('mine'), read: { text: '', sha: 's1' }, editor: DOCUMENT.pluginId };
        const after = workbench({ ...EMPTY_WORKBENCH, tabs: ['note.md'], active: 'note.md', plugins: { 'note.md': tab } }, { kind: 'renamed', from: 'note.md', to: 'plan.md', documents: [now] });
        expect(after.plugins['plan.md']).toEqual({ ...tab, kept: { ...now, path: 'plan.md' } });
    });

    it('while somebody types on, it is not written out for every key', async () => {
        const p = await panel(); await open(p);
        for (const to of ['a', 'ab', 'abc', 'abcd']) await edit(to);
        await until('it on disk', () => kept().length === 1);
        await wait(400);
        expect(kept()).toEqual([['note.md', b64('abcd')]]);
        expect(drawn.written).toBeLessThan(4);
    });

    it('while somebody types or scrolls it is never read out, however long that goes on; once they pause it is', async () => {
        const p = await panel(); await open(p); await until('the document', () => field() !== null);
        for (let i = 0; i < 12; i += 1) { await edit(`typed ${i}`); await wait(200); }
        expect([drawn.written, kept()]).toEqual([0, []]);
        for (let i = 0; i < 8; i += 1) { await act(async () => { field()!.dispatchEvent(new Event('scroll')); }); await wait(200); }
        expect([drawn.written, kept()]).toEqual([0, []]);
        await until('it on disk', () => kept().length === 1);
        expect([drawn.written, kept()]).toEqual([1, [['note.md', b64('typed 11')]]]);
    }, 20_000);

    it('a text file that is handed over meanwhile does not read it out either', async () => {
        const p = await panel(); await open(p); await edit('mine'); await open(p, 'plain.txt');
        await act(async () => { p.now().edit!.onChange('words'); });
        await until('the text on disk', () => kept().some(([path]) => path === 'plain.txt'));
        expect([drawn.written, kept()]).toEqual([0, [['plain.txt', 'words']]]);
        await until('both on disk', () => kept().length === 2);
    });

    describe('a large one is turned into bytes beside the window, which goes on meanwhile', () => {
        const LARGE = 'x'.repeat(1_000_000), body = (m: DocumentModel) => (m.kind === 'doc' ? m.body : '');
        beforeEach(() => { disk['note.md'] = { text: LARGE, sha: 's1' }; });

        it('at rest, and not once in the window itself', async () => {
            drawn.beside = async (_path, m) => b64(body(m));
            const p = await panel(); await open(p); await edit(`${LARGE} mine`); await until('it on disk', () => kept().length === 1);
            expect([drawn.asked, drawn.written, kept()]).toEqual([1, 0, [['note.md', b64(`${LARGE} mine`)]]]);
        });

        it('somebody types on meanwhile: that answer is not used, and the newest is kept', async () => {
            const answers: (() => void)[] = [];
            drawn.beside = (_path, m) => new Promise((r) => { answers.push(() => r(b64(body(m)))); });
            const p = await panel(); await open(p); await edit(`${LARGE} a`); await until('the first question', () => answers.length === 1);
            await edit(`${LARGE} ab`); await act(async () => { answers[0]!(); }); await wait(300);
            // Nothing is read, and nothing is asked again before the next pause.
            expect([drawn.written, kept(), answers.length]).toEqual([0, [], 1]);
            await until('the second question', () => answers.length === 2); await act(async () => { answers[1]!(); });
            await until('it on disk', () => kept().length === 1);
            expect([drawn.written, kept()]).toEqual([0, [['note.md', b64(`${LARGE} ab`)]]]);
        });

        it('the page is left meanwhile: nothing is lost', async () => {
            drawn.beside = () => new Promise(() => {});
            const p = await panel(); await open(p); await edit(`${LARGE} mine`); await until('the question', () => drawn.asked === 1);
            await p.go();
            expect(kept()).toEqual([['note.md', b64(`${LARGE} mine`)]]);
        });

        it('it cannot be done there: it is read in the window, and not asked for twice', async () => {
            drawn.beside = async () => null;
            const p = await panel(); await open(p); await edit(`${LARGE} mine`); await until('it on disk', () => kept().length === 1);
            expect([drawn.asked, drawn.written, kept()]).toEqual([1, 1, [['note.md', b64(`${LARGE} mine`)]]]);
        });

        it('CONTROL: a small one is read at once, in the window', async () => {
            disk['note.md'] = { text: '# Note', sha: 's1' }; drawn.beside = async (_path, m) => b64(body(m));
            const p = await panel(); await open(p); await edit('mine'); await until('it on disk', () => kept().length === 1);
            expect([drawn.asked, drawn.written]).toEqual([0, 1]);
        });
    });

    it('its window may close, and Dock it back asks nothing: it goes along', async () => {
        const p = await panel({ popped: true }); await open(p); await edit('mine');
        await act(async () => { p.now().onClose(); });
        expect(document.querySelector('[data-discard-prompt]')).toBeNull();
        expect([p.closed.mock.calls.length, rig.main.mayClose(WS)]).toEqual([1, true]);
        await p.go(); await panel(); await until('the document', () => text() === 'mine');
    });

    it('CONTROL: one that is discarded does not come back', async () => {
        const p = await panel(); await open(p); await edit('mine'); await until('it on disk', () => kept().length === 1);
        await act(async () => { p.now().onCloseTab('note.md'); });
        await act(async () => { document.querySelector<HTMLElement>('[data-action="discard"]')!.click(); });
        await until('nothing kept', () => kept().length === 0);
    });
});

describe('its editor cannot give it', () => {
    it('the tab says that it is not kept, its window stays open, and main knows it by name', async () => {
        const said: unknown[] = []; keepFilesWith({ ...rig.kept, notHanded: (_at, _panel, names) => said.push(names) });
        const p = await panel({ popped: true }); await open(p); drawn.cannot = true; await edit('mine');
        await until('the note', () => p.now().keptNote !== null);
        expect(p.now().keptNote).toBe('Genie cannot read this document out of its editor. Your edits are not kept if Genie closes.');
        expect(rig.main.mayClose(WS)).toBe(false);
        expect(said).toEqual([{ 'note.md': 'late' }, { 'note.md': 'document' }]);
    });

    it('what was kept of it before stays, and is not taken for all of it', async () => {
        const p = await panel(); await open(p); await edit('early'); await until('it on disk', () => kept().length === 1);
        drawn.cannot = true; await edit('early and late'); await until('the note', () => p.now().keptNote !== null);
        expect(kept()).toEqual([['note.md', b64('early')]]);
        expect(rig.shelf.lost().map((l) => [l.path, l.why])).toEqual([['note.md', 'document']]);
    });

    it('it is discarded after another file was kept: what was kept of it before goes too', async () => {
        const p = await panel(); await open(p); await edit('early'); await until('it on disk', () => kept().length === 1);
        drawn.cannot = true; await edit('early and late'); await until('the note', () => p.now().keptNote !== null);
        await open(p, 'plain.txt'); await act(async () => { p.now().edit!.onChange('typed'); }); await until('both on disk', () => kept().length === 2);
        await act(async () => { p.now().onCloseTab('note.md'); });
        await act(async () => { document.querySelector<HTMLElement>('[data-action="discard"]')!.click(); });
        await until('only the other one', () => kept().length === 1);
        expect(kept()).toEqual([['plain.txt', 'typed']]);
    });
});

describe('a document its editor cannot give is renamed', () => {
    const press = (what: string) => act(async () => { document.querySelector<HTMLElement>(`[data-action="${what}"]`)!.click(); });
    /** Edited, and renamed in the tree's own dialog. */
    async function rename(cannot: boolean): Promise<Panel> {
        const p = await panel(); await open(p); drawn.cannot = cannot; await edit('mine');
        await act(async () => { p.now().fileActions!.onAction('rename', 'note.md', 'tree-file'); });
        const name = document.querySelector<HTMLInputElement>('[data-file-op="rename"] input')!;
        await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(name, 'plan.md'); name.dispatchEvent(new Event('input', { bubbles: true })); });
        await act(async () => { name.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        return p;
    }

    it('it asks first, by name, and nothing is renamed; Keep editing leaves all as it was', async () => {
        const p = await rename(true);
        expect([renamed, document.querySelector('[data-discard-prompt]')?.textContent]).toEqual([[], expect.stringContaining('note.md is not saved. Save it, or discard your edits?')]);
        expect(document.querySelector('[data-file-op]')).toBeNull();
        await press('keep-editing');
        expect([renamed, text(), p.now().unsaved, wrote]).toEqual([[], 'mine', ['note.md'], []]);
    });

    it('Save writes it first, and then it is renamed', async () => {
        await rename(true); drawn.cannot = false; await press('save-unsaved');
        await until('the rename', () => renamed.length === 1);
        expect([wrote, renamed]).toEqual([[[WS, 'ai.genie.document', 'note.md', b64('mine'), 's1']], [['note.md', 'plan.md']]]);
    });

    it('a save that fails: nothing is renamed', async () => {
        const p = await rename(true); await press('save-unsaved');
        await until('why not', () => (p.now().problems ?? []).length > 0);
        expect(p.now().problems).toEqual([{ of: 'save:note.md', words: 'note.md was not saved: cannot be written' }]);
        expect([renamed, wrote, text()]).toEqual([[], [], 'mine']);
    });

    it('Discard gives the edits up, and it is renamed', async () => {
        const p = await rename(true); await press('discard');
        await until('the rename', () => renamed.length === 1 && p.now().tabs.includes('plan.md'));
        expect([wrote, p.now().unsaved]).toEqual([[], []]);
    });

    it('CONTROL: one that can be given is renamed without a question, with its edits', async () => {
        const p = await rename(false);
        await until('the rename', () => p.now().tabs.includes('plan.md') && text() === 'mine');
        expect([document.querySelector('[data-discard-prompt]'), p.now().unsaved]).toEqual([null, ['plan.md']]);
    });
});

describe('what a window does when Genie wants to close', () => {
    let ask: (what: AskedOfWindow) => Promise<unknown>;
    const HERE: UnsavedPlace = { machine: '', workspaceId: WS };
    let said: Readonly<Record<string, NotHanded>>[];
    beforeEach(() => { said = []; keepFilesWith({ ...rig.kept, notHanded: (at, id, names) => { said.push(names); rig.kept.notHanded!(at, id, names); }, onAsked: (l) => { ask = l; return () => {}; } }); });
    const asked = async (what: AskedOfWindow) => { let answer: unknown; await act(async () => { answer = await ask(what); }); return answer; };

    it('it says at the first key that there is something, and hands it over at once when asked', async () => {
        const p = await panel(); await open(p); await edit('mine');
        expect(said).toEqual([{ 'note.md': 'late' }]);
        expect(await asked({ what: 'hand-over' })).toBe(true);
        expect([kept(), said.at(-1), rig.shelf.lost()]).toEqual([[['note.md', b64('mine')]], {}, []]);
    });

    it('it saves a file that is not in front', async () => {
        const p = await panel(); await open(p, '.env'); await act(async () => { p.now().edit!.onChange('KEY=1'); }); await open(p, 'note.md');
        expect(await asked({ what: 'save', at: HERE, path: '.env', file: null })).toBe('saved');
        expect(wrote).toEqual([[WS, '.env', 'KEY=1', 's1']]);
        expect(p.now().unsaved).toEqual([]);
    });

    it('it saves a document through its editor', async () => {
        const p = await panel(); await open(p); await edit('mine');
        expect(await asked({ what: 'save', at: HERE, path: 'note.md', file: null })).toBe('saved');
        expect(wrote).toEqual([[WS, 'ai.genie.document', 'note.md', b64('mine'), 's1']]);
    });

    it('no panel shows it: written over the read it was typed on, and only for the machine this window shows', async () => {
        const secret = { path: '.env', text: 'KEY=1', read: { text: 'KEY=', sha: 's1' } };
        act(() => filesOf('', files()));
        expect(await asked({ what: 'save', at: { machine: 'relay:7', workspaceId: WS }, path: '.env', file: secret })).toBe('not-here');
        expect(await asked({ what: 'save', at: HERE, path: '.env', file: secret })).toBe('saved');
        expect(wrote).toEqual([[WS, '.env', 'KEY=1', 's1']]);
    });

    it('a file that changed on disk is not written over', async () => {
        const changed = { ...files(), write: async () => ({ ok: false, reason: 'no', conflict: { path: '.env', onDisk: 'x', sha: 's2' } }) } as unknown as GenieBridge['files'];
        act(() => filesOf('', changed));
        expect(await asked({ what: 'save', at: HERE, path: '.env', file: { path: '.env', text: 'KEY=1', read: { text: 'KEY=', sha: 's1' } } })).toEqual({ why: 'it changed on disk since you opened it.' });
    });
});

it('a document is read back from disk as one, and a broken one is none', () => {
    const doc = { path: 'a.docx', text: 'QQ==', read: { text: '', sha: 's1' }, editor: 'ai.genie.document' };
    expect(readUnsavedFile({ ...doc, more: 1 })).toEqual(doc);
    expect(readUnsavedFile({ ...doc, editor: 7 })).toBeNull();
});
