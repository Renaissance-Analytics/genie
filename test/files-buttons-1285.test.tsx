// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_WORKBENCH, dirtyPaths, workbench } from '../src/core/editor-workbench.js';
import { noticeAfterMove, type DockNotice } from '../src/core/dock.js';
import type { ClaimingEditor } from '../src/core/plugin-editors.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { Inspector } from '../src/renderer/components/Inspector.js';
import { PluginEditorBody } from '../src/renderer/components/PluginEditorBody.js';
import { DOCK_NOTICE_MS, useDockNotice } from '../src/renderer/dock-notice.js';
import { moveFilePanel } from '../src/renderer/file-window-action.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { revertAt } from '../src/renderer/revert-at.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE FILE PANEL SHOWS WHAT IT DOES (Tynn #1285): a file that is opened, saved, compared or put back, and what the tree's menu asks
 * for. A no is said where it was pressed, or in the panel when that is gone; no answer is not a no.
 */
vi.mock('@particle-academy/fancy-code', async (original) => ({
    ...(await original<object>()),
    CodeEditor: Object.assign(({ value, onChange, readOnly }: { value: string; onChange?: (text: string) => void; readOnly?: boolean }) => <textarea data-editor="" readOnly={readOnly === true} value={value} onChange={(e) => onChange?.(e.target.value)} />, { Panel: () => null }),
}));
vi.mock('../src/renderer/components/DocumentEditor.js', () => ({ DocumentEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => <textarea data-doc="" value={value} onChange={(e) => onChange(e.target.value)} /> }));

registerAppIcons();
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); vi.useRealTimers(); box.remove(); document.body.innerHTML = ''; });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const find = <E extends HTMLElement = HTMLButtonElement>(selector: string) => document.querySelector<E>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const press = (el: HTMLElement | null, what: string) => { if (!el) throw new Error(`nothing to press: ${what}`); return act(async () => { el.click(); }); };
const click = (selector: string) => press(find(selector), selector);
const type = (selector: string, value: string) => act(async () => {
    const el = find<HTMLInputElement | HTMLTextAreaElement>(selector)!, kind = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(kind.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true }));
});
const works = (selector: string) => [find(selector)?.getAttribute('aria-busy') ?? null, find(selector)?.disabled ?? null];
const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const CLOSED = 'the connection closed';
/** Work that answers when the test says. */
function later<A extends readonly unknown[], R>() {
    const asked: A[] = [], open: { yes: (r: R) => void; no: (e: Error) => void }[] = [];
    return { asked, run: (...args: A) => { asked.push(args); return new Promise<R>((yes, no) => { open.push({ yes, no }); }); }, yes: (r: R, at = 0) => act(async () => { open[at]!.yes(r); }), no: (why: string, at = 0) => act(async () => { open[at]!.no(new Error(why)); }) };
}
type Files = GenieBridge['files'];
type Opened = Awaited<ReturnType<Files['open']>>;
type Wrote = Awaited<ReturnType<Files['write']>>;
type Done = { ok: true; path: string } | { ok: false; reason: string };
const file = (path: string, body: string, sha = `sha:${body}`): Opened => ({ ok: true, path, text: body, sha });
/** Each panel has a workspace of its own: the window keeps what is under way by it. */
let panels = 0, WS = 'orbit-0';
const EDITOR = '[data-editor]', SAVE = '[data-action="save-file"]', KEEP = '[data-action="keep-mine"]', DIFF = '[data-action="show-diff"]', OPENING = '[data-file-opening]', AGAIN = '[data-action="read-again"]';
const DOING = '[data-file-doing]', PROBLEM = '[data-file-problem]', FORM = '[data-file-op]', NAME = '[data-file-op] input', GO = '[data-action="confirm-file-op"]', LEAVE = '[data-action="cancel-file-op"]', WHY = '[data-problem="file-op"]';
const row = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-react-fancy-tree-node] > button')].find((b) => b.textContent?.trim().endsWith(label)) ?? null;
/** The menu of a row in the tree, or of its empty space, and one of its entries. */
const menu = async (of: string | null, entry: string) => {
    const on = of === null ? find<HTMLElement>('[data-file-menu="tree"]')! : row(of)!;
    await act(async () => { on.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    await press([...document.querySelectorAll<HTMLButtonElement>('[data-react-fancy-context-menu-item]')].find((b) => b.textContent === entry) ?? null, entry);
};

/** The panel over a host that answers when the test says; `at` gives each file's text at once instead. */
function panel(over: Partial<Files> = {}, at: Readonly<Record<string, string>> | null = { 'a.ts': 'one', 'b.ts': 'two' }) {
    WS = `orbit-${++panels}`;
    const open = later<[string, string], Opened>(), write = later<[string, string, string, string | null], Wrote>(), went: string[] = [];
    const op = later<unknown[], Done>();
    const files = {
        ...NO_FILES,
        tree: async () => ['a.ts', 'b.ts'].map((n) => ({ id: n, label: n, type: 'file', ext: 'ts' })),
        state: async () => ({ files: [], activity: [], unreported: ['a.ts'], changed: null }),
        open: async (ws: string, path: string) => (at === null ? open.run(ws, path) : file(path, at[path] ?? '')),
        write: write.run,
        create: (...a: unknown[]) => op.run('create', ...a), rename: (...a: unknown[]) => op.run('rename', ...a), duplicate: (...a: unknown[]) => op.run('duplicate', ...a), trash: (...a: unknown[]) => op.run('trash', ...a),
        onChange: () => () => {}, children: undefined, subscribe: undefined, gitStatus: undefined, ...over,
    } as unknown as Files;
    const show = () => draw(<FilesPanelContainer workspace={{ id: WS, path: '/w/orbit' }} files={files} pinned={false} onClose={() => { went.push('closed'); }} />);
    /** The tree goes away with the file it opens; it is brought back for the next. */
    const pick = async (name: string) => { if (!row(name)) await click('[data-action="toggle-tree"]'); await press(row(name), name); };
    return { open, write, op, went, show, pick };
}

describe('opening a file', () => {
    it('says that it opens until its text is there, never that no file is open', async () => {
        const p = panel({}, null); await p.show(); expect(box.textContent).toContain('No file open');
        await p.pick('a.ts');
        expect([text(OPENING), box.textContent!.includes('No file open'), find(EDITOR)]).toEqual(['Opening a.ts…', false, null]);
        await p.open.yes(file('a.ts', 'one'));
        expect([find(OPENING), find<HTMLTextAreaElement>(EDITOR)?.value]).toEqual([null, 'one']);
    });
    it('no answer for 30 seconds is said, and it can be read again', async () => {
        vi.useFakeTimers(); const q = panel({}, null); await q.show(); await q.pick('b.ts');
        await pass(NO_ANSWER_MS); expect([text(OPENING)?.startsWith('No answer yet'), q.open.asked.length]).toEqual([true, 1]);
        await click(AGAIN); expect([text(OPENING), q.open.asked.length]).toEqual(['Opening b.ts…', 2]);
        await q.open.yes(file('b.ts', 'two'), 1); expect(find<HTMLTextAreaElement>(EDITOR)?.value).toBe('two');
    });
});

describe('saving', () => {
    const dirty = async (p: ReturnType<typeof panel>, name = 'a.ts', body = 'one, mine') => { await p.show(); await p.pick(name); await type(EDITOR, body); };
    const ctrlS = () => act(async () => { find<HTMLElement>(EDITOR)!.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })); });
    it('works until its answer and takes one press, by its button and by Ctrl+S alike', async () => {
        const p = panel(); await dirty(p); await ctrlS(); await ctrlS(); await click(SAVE);
        expect([p.write.asked, works(SAVE), text(SAVE)]).toEqual([[[WS, 'a.ts', 'one, mine', 'sha:one']], ['true', true], 'Saving…']);
        await p.write.yes({ ok: true, sha: 'sha:2' });
        expect([find(SAVE), find<HTMLTextAreaElement>(EDITOR)!.value]).toEqual([null, 'one, mine']);
    });
    it('what is typed while it saves is kept, and is saved next against what was written', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await type(EDITOR, 'one, mine and more'); await p.write.yes({ ok: true, sha: 'sha:2' });
        expect([find<HTMLTextAreaElement>(EDITOR)!.value, works(SAVE)]).toEqual(['one, mine and more', [null, false]]);
        await click(SAVE); expect(p.write.asked[1]).toEqual([WS, 'a.ts', 'one, mine and more', 'sha:2']);
    });
    it('a no is said at the button, for that file alone', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.yes({ ok: false, reason: 'The disk is full.' });
        expect([text('[data-action-refused] span'), find(PROBLEM), works(SAVE)]).toEqual(['The disk is full.', null, [null, false]]);
        await p.pick('b.ts'); await type(EDITOR, 'two, mine');
        expect([works(SAVE), find('[data-action-refused]')]).toEqual([[null, false], null]);
    });
    it('a file that holds what was typed already is saved: an answer that was lost is no conflict', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.no(CLOSED); await click(SAVE);
        await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'one, mine', sha: 'sha:2' } }, 1);
        expect([find('[data-conflict]'), find(SAVE)]).toEqual([null, null]);
    });
    it('Keep mine works until its answer, and writes over what it was shown', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'theirs', sha: 'sha:t' } });
        expect(find('[data-conflict="a.ts"]')).not.toBeNull(); await click(KEEP); await click(KEEP);
        expect([p.write.asked.length, p.write.asked[1], works(KEEP)]).toEqual([2, [WS, 'a.ts', 'one, mine', 'sha:t'], ['true', true]]);
        await p.write.yes({ ok: true, sha: 'sha:3' }, 1); expect(find('[data-conflict]')).toBeNull();
    });
    it('a save of another file leaves its conflict as it is', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'theirs', sha: 'sha:t' } });
        await p.pick('b.ts'); await type(EDITOR, 'two, mine'); await click(SAVE); await p.write.yes({ ok: true, sha: 'sha:b' }, 1); await p.pick('a.ts');
        expect(find('[data-conflict="a.ts"]')).not.toBeNull();
    });
    it('what was written is what the next edit starts from; a tab that is gone stays gone', () => {
        const one = workbench(workbench(EMPTY_WORKBENCH, { kind: 'open', path: 'a.ts', editor: null }), { kind: 'loaded', file: { ok: true, path: 'a.ts', text: 'one', sha: '1' } });
        const typed = workbench(one, { kind: 'edit', path: 'a.ts', text: 'more' });
        const kept = workbench(typed, { kind: 'written', path: 'a.ts', text: 'mine', sha: '2' }), clean = workbench(typed, { kind: 'written', path: 'a.ts', text: 'more', sha: '2' });
        expect([dirtyPaths(kept), kept.buffers['a.ts'], kept.texts['a.ts'], dirtyPaths(clean)]).toEqual([['a.ts'], 'more', { ok: true, path: 'a.ts', text: 'mine', sha: '2' }, []]);
        const closed = workbench(typed, { kind: 'close', path: 'a.ts' });
        expect(workbench(closed, { kind: 'written', path: 'a.ts', text: 'mine', sha: '2' })).toEqual(closed);
    });
});

describe('what git is asked', () => {
    it('Show diff works until it is there, and says why not', async () => {
        const last = later<[string, string], string | null>(), p = panel({ lastCommitted: last.run } as Partial<Files>); await p.show(); await p.pick('a.ts'); await click(DIFF); await click(DIFF);
        expect([last.asked.length, works(DIFF)]).toEqual([1, ['true', true]]);
        await last.no('git did not start'); expect([text('[data-action-refused] span'), works(DIFF)]).toEqual(['git did not start', [null, false]]);
        await click(DIFF); await last.yes(null, 1); expect(find('[data-blind-diff-none="a.ts"]')).not.toBeNull();
    });
    it('Retry works until git answered, and the notice stays while it does', async () => {
        const git = later<[string], Record<string, 'modified'>>(), p = panel({ gitStatus: git.run } as Partial<Files>); await p.show(); await git.no('late');
        const RETRY = '[data-git-read-retry]'; await click(RETRY); await click(RETRY);
        expect([git.asked.length, works(RETRY), find('[data-git-read-problem]') !== null]).toEqual([2, ['true', true], true]);
        await git.yes({}, 1); expect(find('[data-git-read-problem]')).toBeNull();
    });
});

describe('the tree’s file dialog', () => {
    it('says what goes on, takes one press, and opens the file it made', async () => {
        const p = panel(); await p.show(); await menu(null, 'New file'); await type(NAME, 'c.ts'); await click(GO); await click(GO);
        await act(async () => { find<HTMLFormElement>(FORM)!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect([p.op.asked, works(GO), text(GO), find<HTMLInputElement>(NAME)!.readOnly, text(LEAVE), find(DOING)]).toEqual([[['create', WS, 'c.ts', 'file']], ['true', true], 'Creating…', true, 'Close', null]);
        await p.op.yes({ ok: true, path: 'c.ts' }); expect([find(FORM), find('[data-file-tab="c.ts"]') !== null, find(DOING)]).toEqual([null, true, null]);
    });
    it('a no is said in it, and its name can be changed', async () => {
        const p = panel(); await p.show(); await menu(null, 'New file'); await type(NAME, 'c.ts'); await click(GO); await p.op.yes({ ok: false, reason: 'c.ts already exists' });
        expect([text(WHY), works(GO), find<HTMLInputElement>(NAME)!.readOnly, find(PROBLEM), text(LEAVE)]).toEqual(['c.ts already exists', [null, false], false, null, 'Cancel']);
    });
    it('no answer for 30 seconds says to look first, and it can be pressed again', async () => {
        const p = panel(); vi.useFakeTimers(); await p.show(); await menu(null, 'New folder'); await type(NAME, 'docs'); await click(GO); await pass(NO_ANSWER_MS);
        expect([text('[data-file-op-late]'), works(GO)]).toEqual(['No answer yet. Look in the tree before you try again.', [null, false]]);
        await click(GO); expect(p.op.asked.length).toBe(2);
        // The first had made it: the second one's no is nothing to say.
        await p.op.yes({ ok: true, path: 'docs' }); await p.op.yes({ ok: false, reason: 'docs already exists' }, 1);
        expect([find(FORM), find(PROBLEM)]).toEqual([null, null]);
    });
    it('closed while it goes on: the panel says so, nothing opens, and another dialog stays', async () => {
        const p = panel(); await p.show(); await menu(null, 'New file'); await type(NAME, 'c.ts'); await click(GO); await click(LEAVE);
        expect([find(FORM), text(DOING)]).toEqual([null, 'Creating c.ts…']);
        await menu(null, 'New folder'); await type(NAME, 'docs'); await p.op.yes({ ok: true, path: 'c.ts' });
        expect([find<HTMLInputElement>(NAME)?.value, find('[data-file-tab="c.ts"]'), find(DOING)]).toEqual(['docs', null, null]);
    });
    it('closed, and then refused: said in the panel until it is put away', async () => {
        const p = panel(); await p.show(); await menu('b.ts', 'Delete'); await click(GO); await click(LEAVE); await p.op.yes({ ok: false, reason: 'The trash is full.' });
        expect(text(`${PROBLEM} span`)).toBe('b.ts was not moved to the trash: The trash is full.');
        await click('[data-action="file-problem-dismiss"]'); expect(find(PROBLEM)).toBeNull();
    });
    it('no answer is not a no: closed, and the line lost after that', async () => {
        const p = panel(); await p.show(); await menu('b.ts', 'Delete'); await click(GO); await click(LEAVE); await p.op.no(CLOSED);
        expect(text(`${PROBLEM} span`)).toBe('No answer about b.ts. Look in the tree before you try again.');
        // Another thing that is asked for does not put it away; the same one, asked again, does.
        await menu('a.ts', 'Duplicate'); expect(text(`${PROBLEM} span`)).toContain('No answer about b.ts.');
        await menu('b.ts', 'Delete'); await click(GO); expect(find(PROBLEM)).toBeNull();
    });
});

describe('the other entries of the menu', () => {
    it('Duplicate says so in the panel, takes one press, and opens the copy', async () => {
        const p = panel(); await p.show(); await menu('b.ts', 'Duplicate'); await menu('b.ts', 'Duplicate');
        expect([p.op.asked.length, text(DOING)]).toEqual([1, 'Duplicating b.ts…']);
        await p.op.yes({ ok: true, path: 'b-copy.ts' }); expect([find(DOING), find('[data-file-tab="b-copy.ts"]') !== null]).toEqual([null, true]);
    });
    it('one that could not be shown in its folder is said, with no file open', async () => {
        const reveal = later<[string, string], { ok: true } | { ok: false; reason: string }>(), p = panel({ reveal: reveal.run } as Partial<Files>); await p.show();
        const entry = 'Reveal in file manager'; await menu('b.ts', entry); expect(text(DOING)).toBe('Showing b.ts in its folder…');
        await reveal.yes({ ok: false, reason: 'It is gone.' });
        expect([find(DOING), text(`${PROBLEM} span`), find(EDITOR)]).toEqual([null, 'b.ts could not be shown: It is gone.', null]);
    });
    it('Export waits for as long as the person picks a place, and one put away says nothing', async () => {
        const out = later<[string, string], { ok: true; path: string } | { ok: false; canceled: true }>(), p = panel({ export: out.run } as Partial<Files>); vi.useFakeTimers(); await p.show(); await menu('b.ts', 'Export…');
        await pass(10 * NO_ANSWER_MS); expect(text(DOING)).toBe('Exporting b.ts…');
        await out.yes({ ok: false, canceled: true }); expect([find(DOING), find(PROBLEM)]).toEqual([null, null]);
    });
    it('no answer for 30 seconds is said there', async () => {
        const reveal = later<[string, string], { ok: true }>(), p = panel({ reveal: reveal.run } as Partial<Files>); vi.useFakeTimers(); await p.show(); await menu('b.ts', 'Reveal in file manager'); await pass(NO_ANSWER_MS);
        expect(text(DOING)).toBe('No answer yet: b.ts');
    });
});

describe('a panel that is moved, and an edit that is put back', () => {
    it('a move answers whether it was made', async () => {
        const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
        const moved = await moveFilePanel(async () => {}, () => {}, () => {}), refused = await moveFilePanel(async () => { throw new Error('no'); }, () => {}, () => {}), none = await moveFilePanel(() => undefined, () => {}, () => {});
        expect([moved, refused, none]).toEqual([{ moved: true }, { moved: false }, { moved: false }]); quiet.mockRestore();
    });
    it('the dock’s button works until its panel is out', async () => {
        const move = later<[string], { moved: boolean }>(), OUT = '[data-dock-notice] [data-action="pop-out-files"]', nothing = () => {};
        await draw(<Shell route="genie://dashboard?group=workspace" snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'orbit-dock', path: '/w/orbit', agentsKnown: true }] }} servable={['dashboard']} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
            onNavigate={nothing} onOpenAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing} onCloseChat={nothing} answeringApproval={null} onAnswerApproval={nothing} onAnswerDeckItem={nothing}
            dockNotice={{ kind: 'refused', reason: 'The file panel has unsaved edits.', workspaceId: 'orbit-dock' }} onPopOutFiles={move.run} onDismissDockNotice={nothing} />);
        await click(OUT); await click(OUT); expect([move.asked, works(OUT)]).toEqual([[['orbit-dock']], ['true', true]]);
        await move.yes({ moved: false }); expect(works(OUT)).toEqual([null, false]);
    });
    it('what the dock says stays while there is something to do about it, and goes with the move', async () => {
        vi.useFakeTimers(); let set!: ReturnType<typeof useDockNotice>[1];
        const Dock = () => { const [notice, put] = useDockNotice(); set = put; return <p data-dock="">{notice === null ? '' : 'reason' in notice ? notice.reason : notice.kind}</p>; };
        await draw(<Dock />); const say = (notice: DockNotice) => act(async () => { set(notice); }), over = async () => { await pass(DOCK_NOTICE_MS + 1); return text('[data-dock]'); };
        const refused: DockNotice = { kind: 'refused', reason: 'It could not be moved.', workspaceId: 'w1' };
        await say(refused); expect(await over()).toBe('It could not be moved.');
        await say({ kind: 'replaced', replaced: 'chat', pinned: 'files' }); expect(await over()).toBe('');
        await say({ kind: 'refused', reason: 'It did not start.', workspaceId: null }); expect(await over()).toBe('');
        const other: DockNotice = { kind: 'refused', reason: 'x', workspaceId: 'w2' };
        expect([noticeAfterMove(refused, 'w1'), noticeAfterMove(other, 'w1'), noticeAfterMove(null, 'w1')]).toEqual([null, other, null]);
    });
    const EVENT = { kind: 'tool', rawInput: { file_path: 'a.ts', old_string: 'one', new_string: 'two' } } as never;
    it('writes the text before it against what was read, and answers why not', async () => {
        const wrote: unknown[] = [], files = (read: Opened, answer: Wrote) => ({ open: async () => read, write: async (...a: unknown[]) => { wrote.push(a); return answer; } }) as unknown as Files;
        expect(await revertAt(files(file('a.ts', 'two', 's'), { ok: true, sha: 't' }), WS, 'a.ts', EVENT)).toEqual({ ok: true });
        expect(wrote).toEqual([[WS, 'a.ts', 'one', 's']]);
        expect(await revertAt(files({ ok: false, path: 'a.ts', error: 'It is gone.' }, { ok: true, sha: 't' }), WS, 'a.ts', EVENT)).toEqual({ ok: false, reason: 'It is gone.' });
        expect(await revertAt(files(file('a.ts', 'else'), { ok: true, sha: 't' }), WS, 'a.ts', EVENT)).toMatchObject({ ok: false });
        expect(await revertAt(files(file('a.ts', 'two'), { ok: false, reason: 'The disk is full.' }), WS, 'a.ts', EVENT)).toEqual({ ok: false, reason: 'The disk is full.' });
    });
    it('its button works until then, and says why not', async () => {
        const back = later<[], unknown>(), REVERT = '[data-action="revert-edit"]';
        await draw(<Inspector content={{ kind: 'diff', path: 'a.ts', before: 'one', after: 'two' } as never} onClose={() => {}} revertOf="orbit:a.ts:1" onRevert={back.run} />);
        await click(REVERT); await click(REVERT); expect([back.asked.length, works(REVERT)]).toEqual([1, ['true', true]]);
        await back.yes({ ok: false, reason: 'It was changed since.' }); expect([text('[data-action-refused] span'), works(REVERT)]).toEqual(['It was changed since.', [null, false]]);
    });
});

describe('a file in a plugin’s editor', () => {
    const DOC = '[data-doc]', editor: Pick<ClaimingEditor, 'pluginId'> = { pluginId: 'ai.genie.document' };
    const body = async () => {
        const write = later<unknown[], { ok: true; sha: string } | { ok: false; reason: string; conflict?: { path: string; sha: string } }>(), marks: boolean[] = [];
        let save: () => Promise<unknown> = async () => {};
        const files = { ...NO_FILES, readBytes: async () => ({ ok: true, path: 'a.md', base64: btoa('one'), sha: 's1' }), writeBytes: write.run } as unknown as Files;
        await draw(<PluginEditorBody pluginId={editor.pluginId} fancyExport="Editor" workspaceId={WS} path="a.md" files={files} onDirtyChange={(d) => { marks.push(d); }} registerSave={(fn) => { save = fn; }} />);
        for (let i = 0; i < 40 && !find(DOC); i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
        return { write, marks, save: () => save(), asked: async (n: number) => { for (let i = 0; i < 40 && write.asked.length < n; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); } };
    };
    it('a save answers whoever pressed it why not', async () => {
        const b = await body(); await type(DOC, 'mine'); const answer = b.save(); await b.asked(1); await b.write.yes({ ok: false, reason: 'The disk is full.' });
        expect([await answer, find('[data-plugin-error]')]).toEqual([{ ok: false, reason: 'The disk is full.' }, null]);
    });
    it('what is typed while it saves is kept, and still not saved', async () => {
        const b = await body(); await type(DOC, 'mine'); const done = b.save(); await b.asked(1); await type(DOC, 'mine and more'); await b.write.yes({ ok: true, sha: 's2' }); await act(async () => { await done; });
        expect([find<HTMLTextAreaElement>(DOC)!.value, b.marks.at(-1)]).toEqual(['mine and more', true]);
        void b.save(); await b.asked(2); expect(b.write.asked[1]!.at(-1)).toBe('s2');
    });
    it('Keep mine works until its answer', async () => {
        const b = await body(); await type(DOC, 'mine'); const first = b.save(); await b.asked(1); await b.write.yes({ ok: false, reason: 'It changed on disk.', conflict: { path: 'a.md', sha: 'st' } }); await act(async () => { await first; });
        await click(KEEP); await b.asked(2); expect([b.write.asked[1]!.at(-1), works(KEEP)]).toEqual(['st', ['true', true]]);
        await b.write.yes({ ok: true, sha: 's3' }, 1); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); expect([find('[data-plugin-error]'), b.marks.at(-1)]).toEqual([null, false]);
    });
});
