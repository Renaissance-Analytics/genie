// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_WORKBENCH, dirtyPaths, workbench, type WorkbenchAction } from '../src/core/editor-workbench.js';
import { ofPanel, type DockNotice } from '../src/core/dock.js';
import type { ClaimingEditor } from '../src/core/plugin-editors.js';
import { EMPTY_SNAPSHOT, NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { Inspector } from '../src/renderer/components/Inspector.js';
import { PluginEditorBody } from '../src/renderer/components/PluginEditorBody.js';
import { DOCK_NOTICE_MS, useDockNotices } from '../src/renderer/dock-notice.js';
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
/** A row of the tree, whether or not it has the mark of unsaved text after its name. */
const row = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-react-fancy-tree-node] > button')].find((b) => b.textContent?.replace(/●$/, '').trim().endsWith(label)) ?? null;
/** The menu of a row in the tree, or of its empty space, and one of its entries. */
const menu = async (of: string | null, entry: string) => {
    const on = of === null ? find<HTMLElement>('[data-file-menu="tree"]')! : row(of)!;
    await act(async () => { on.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    await press([...document.querySelectorAll<HTMLButtonElement>('[data-react-fancy-context-menu-item]')].find((b) => b.textContent === entry) ?? null, entry);
};

/** The panel over a host that answers when the test says; `at` gives each file's text at once instead. */
function panel(over: Partial<Files> = {}, at: Readonly<Record<string, string>> | null = { 'a.ts': 'one', 'b.ts': 'two' }) {
    WS = `orbit-${++panels}`;
    const told: string[] = [], heard = new Set<(id: string, paths?: readonly string[]) => void>(), open = later<[string, string], Opened>(), write = later<[string, string, string, string | null], Wrote>(), went: string[] = [];
    const op = later<unknown[], Done>();
    const files = {
        ...NO_FILES,
        tree: async () => ['a.ts', 'b.ts'].map((n) => ({ id: n, label: n, type: 'file', ext: 'ts' })),
        state: async () => ({ files: [], activity: [{ agent: 'wren', verb: 'writing', path: 'a.ts', at: 1 }], unreported: ['a.ts'], changed: null }),
        open: async (ws: string, path: string) => (at === null ? open.run(ws, path) : file(path, at[path] ?? '')),
        write: write.run,
        create: (...a: unknown[]) => op.run('create', ...a), rename: (...a: unknown[]) => op.run('rename', ...a), duplicate: (...a: unknown[]) => op.run('duplicate', ...a), trash: (...a: unknown[]) => op.run('trash', ...a),
        onChange: (listener: (id: string, paths?: readonly string[]) => void) => { heard.add(listener); return () => { heard.delete(listener); }; }, children: undefined, subscribe: undefined, gitStatus: undefined, ...over,
    } as unknown as Files;
    const show = () => draw(<FilesPanelContainer workspace={{ id: WS, path: '/w/orbit' }} files={files} pinned={false} onClose={() => { went.push('closed'); }} onPause={(_agent, path, why) => { if (why === 'conflict') told.push(path); }} />);
    /** The host says that these changed on its disk. */
    const pushed = (...paths: string[]) => act(async () => { for (const listener of [...heard]) listener(WS, paths); });
    /** The tree goes away with the file it opens; it is brought back for the next. */
    const pick = async (name: string) => { if (!row(name)) await click('[data-action="toggle-tree"]'); await press(row(name), name); };
    return { open, write, op, went, told, show, pick, pushed };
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
    it('the reason stands in the panel, under the tabs, and in no bubble over what is there; Save says it is its own', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.yes({ ok: false, reason: 'The disk is full.' });
        const why = find<HTMLElement>('[data-action-refused="files.save"]')!;
        expect([why.closest('[data-file-said]') !== null, why.closest('[data-files-panel]') !== null, document.querySelectorAll('[data-action-refused]').length]).toEqual([true, true, 1]);
        expect(document.getElementById(find(SAVE)!.getAttribute('aria-describedby')!)?.textContent).toBe('The disk is full.');
        await click('[data-action="refusal-dismiss"]'); expect([find('[data-action-refused]'), find<HTMLElement>('[data-file-said]')!.childElementCount]).toEqual([null, 0]);
    });
    it('it is not behind a file that fills the window', async () => {
        const p = panel(); await dirty(p); await click('[data-action="preview-full"]'); await ctrlS(); await p.write.yes({ ok: false, reason: 'The disk is full.' });
        expect([text('[data-preview-full="on"] [data-action-refused="files.save"] span'), document.querySelectorAll('[data-action-refused]').length]).toEqual(['The disk is full.', 1]);
        await click('[data-action="preview-full"]');
        expect([find('[data-preview-full] [data-action-refused]'), text('[data-file-said] [data-action-refused="files.save"] span')]).toEqual([null, 'The disk is full.']);
    });
    it('why Keep mine did not write stands there too', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'theirs', sha: 'sha:t' } });
        await click(KEEP); await p.write.yes({ ok: false, reason: 'The disk is full.' }, 1);
        expect([text('[data-file-said] [data-action-refused="files.save"] span'), document.querySelectorAll('[data-action-refused]').length, find('[data-conflict="a.ts"]') !== null]).toEqual(['The disk is full.', 1, true]);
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
    it('an undo while it saves is kept, also when the disk is heard first, and is not saved yet', async () => {
        const disk = { 'a.ts': 'one', 'b.ts': 'two' }, p = panel({}, disk); await dirty(p); await click(SAVE); await type(EDITOR, 'one');
        disk['a.ts'] = 'one, mine'; await p.pushed('a.ts');
        expect([find<HTMLTextAreaElement>(EDITOR)!.value, find(SAVE) !== null]).toEqual(['one', true]);
        await p.write.yes({ ok: true, sha: 'sha:2' }); expect([find<HTMLTextAreaElement>(EDITOR)!.value, works(SAVE)]).toEqual(['one', [null, false]]);
        await click(SAVE); expect(p.write.asked[1]).toEqual([WS, 'a.ts', 'one', 'sha:2']);
    });
    it('an undo while a save was refused is no edit any more', async () => {
        const p = panel(); await dirty(p); await click(SAVE); await type(EDITOR, 'one'); await p.write.yes({ ok: false, reason: 'The disk is full.' });
        expect([find(SAVE), find<HTMLTextAreaElement>(EDITOR)!.value]).toEqual([null, 'one']);
    });
    /** The first press has no answer for 30 seconds; more is typed, and the second is saved. */
    const twice = async () => {
        vi.useFakeTimers(); const p = panel(); await dirty(p, 'a.ts', 'A'); await click(SAVE); await pass(NO_ANSWER_MS);
        await type(EDITOR, 'B'); await click(SAVE); await p.write.yes({ ok: true, sha: 'sha:B' }, 1); expect([p.write.asked.length, find(SAVE)]).toEqual([2, null]); return p;
    };
    it('the yes to an older press changes nothing after a newer one was saved', async () => {
        const p = await twice(); await p.write.yes({ ok: true, sha: 'sha:A' });
        expect([find<HTMLTextAreaElement>(EDITOR)!.value, find(SAVE)]).toEqual(['B', null]);
        await type(EDITOR, 'C'); await click(SAVE); expect(p.write.asked[2]).toEqual([WS, 'a.ts', 'C', 'sha:B']);
    });
    it('the no to an older press opens no conflict after a newer one was saved, and tells no agent', async () => {
        const p = await twice(); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'theirs', sha: 'sha:t' } });
        expect([find('[data-conflict]'), p.told, find<HTMLTextAreaElement>(EDITOR)!.value]).toEqual([null, [], 'B']);
    });
    it('one’s own text on the disk, from a save without an answer, is written over once without a question', async () => {
        const p = panel(); await dirty(p, 'a.ts', 'A'); await click(SAVE); await p.write.no(CLOSED); await type(EDITOR, 'B'); await click(SAVE);
        await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'A', sha: 'sha:A' } }, 1);
        expect([p.write.asked[2], find('[data-conflict]'), p.told, works(SAVE)]).toEqual([[WS, 'a.ts', 'B', 'sha:A'], null, [], ['true', true]]);
        await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'A', sha: 'sha:A' } }, 2);
        expect([p.write.asked.length, find('[data-conflict="a.ts"]') !== null, p.told]).toEqual([3, true, ['a.ts']]);
    });
    it('the older press answers while the newer one is out: what it wrote is one’s own too', async () => {
        vi.useFakeTimers(); const p = panel(); await dirty(p, 'a.ts', 'A'); await click(SAVE); await pass(NO_ANSWER_MS); await type(EDITOR, 'B'); await click(SAVE);
        await p.write.yes({ ok: true, sha: 'sha:A' }); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'A', sha: 'sha:A' } }, 1);
        expect([p.write.asked[2], find('[data-conflict]')]).toEqual([[WS, 'a.ts', 'B', 'sha:A'], null]);
        await p.write.yes({ ok: true, sha: 'sha:B' }, 2); expect([find(SAVE), find<HTMLTextAreaElement>(EDITOR)!.value]).toEqual([null, 'B']);
    });
    it('the no to the older press, while the newer one is out, leaves the question to the newer one', async () => {
        vi.useFakeTimers(); const p = panel(); await dirty(p, 'a.ts', 'A'); await click(SAVE); await pass(NO_ANSWER_MS); await type(EDITOR, 'B'); await click(SAVE);
        const theirs = { ok: false as const, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'theirs', sha: 'sha:t' } };
        await p.write.yes(theirs); expect([p.write.asked.length, find('[data-conflict]'), p.told]).toEqual([2, null, []]);
        await p.write.yes(theirs, 1); expect([p.write.asked.length, find('[data-conflict="a.ts"]') !== null, p.told]).toEqual([2, true, ['a.ts']]);
    });
    it('CONTROL: a text that was saved earlier, and is back on the disk, was put there by somebody', async () => {
        const p = panel(); await dirty(p, 'a.ts', 'A'); await click(SAVE); await p.write.yes({ ok: true, sha: 'sha:A' }); await type(EDITOR, 'B'); await click(SAVE); await p.write.yes({ ok: true, sha: 'sha:B' }, 1);
        await type(EDITOR, 'C'); await click(SAVE); await p.write.yes({ ok: false, reason: 'changed on disk', conflict: { path: 'a.ts', onDisk: 'A', sha: 'sha:A' } }, 2);
        expect([p.write.asked.length, find('[data-conflict="a.ts"]') !== null]).toEqual([3, true]);
    });
    it('what was written is what the next edit starts from; it goes with its tab, by its new name too', () => {
        const run = (...actions: WorkbenchAction[]) => actions.reduce(workbench, EMPTY_WORKBENCH);
        const typed: WorkbenchAction[] = [{ kind: 'open', path: 'a.ts', editor: null }, { kind: 'loaded', file: { ok: true, path: 'a.ts', text: 'one', sha: '1' } }, { kind: 'edit', path: 'a.ts', text: 'mine' }, { kind: 'sending', path: 'a.ts', id: 1, text: 'mine' }];
        const more: WorkbenchAction = { kind: 'edit', path: 'a.ts', text: 'more' }, written: WorkbenchAction = { kind: 'written', id: 1, text: 'mine', sha: '2' };
        const kept = run(...typed, more, written), clean = run(...typed, written), renamed = run(...typed, { kind: 'renamed', from: 'a.ts', to: 'b.ts' }, written);
        expect([dirtyPaths(kept), kept.buffers['a.ts'], kept.texts['a.ts'], dirtyPaths(clean)]).toEqual([['a.ts'], 'more', { ok: true, path: 'a.ts', text: 'mine', sha: '2' }, []]);
        expect([dirtyPaths(renamed), renamed.texts['b.ts']]).toEqual([[], { ok: true, path: 'b.ts', text: 'mine', sha: '2' }]);
        const closed = run(...typed, { kind: 'close', path: 'a.ts' }); expect(workbench(closed, written)).toEqual(closed);
        // Closed, and opened again with what is on the disk by then: that press is not about this reading.
        const again = run(...typed, { kind: 'close', path: 'a.ts' }, { kind: 'open', path: 'a.ts', editor: null }, { kind: 'loaded', file: { ok: true, path: 'a.ts', text: 'newer', sha: '3' } });
        expect(workbench(again, written)).toEqual(again);
        const theirs = run(...typed, { kind: 'saved', path: 'a.ts', text: 'theirs', sha: 't' }); expect(workbench(theirs, written)).toEqual(theirs);
    });
});

describe('what git is asked', () => {
    it('Show diff works until it is there, and says why not', async () => {
        const last = later<[string, string], string | null>(), p = panel({ lastCommitted: last.run } as Partial<Files>); await p.show(); await p.pick('a.ts'); await click(DIFF); await click(DIFF);
        expect([last.asked.length, works(DIFF)]).toEqual([1, ['true', true]]);
        await last.no('git did not start'); expect([text('[data-file-said] [data-action-refused="files.show-diff"] span'), works(DIFF)]).toEqual(['git did not start', [null, false]]);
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
        const p = panel(); await p.show(); await menu(null, 'New file'); await type(NAME, 'c.ts'); await click(GO); await p.op.yes({ ok: false, reason: 'a file of that name is there already' });
        expect([text(WHY), works(GO), find<HTMLInputElement>(NAME)!.readOnly, find(PROBLEM), text(LEAVE)]).toEqual(['a file of that name is there already', [null, false], false, null, 'Cancel']);
    });
    it('no answer for 30 seconds says to look first, and it can be pressed again', async () => {
        const p = panel(); vi.useFakeTimers(); await p.show(); await menu(null, 'New folder'); await type(NAME, 'docs'); await click(GO); await pass(NO_ANSWER_MS);
        expect([text('[data-file-op-late]'), works(GO)]).toEqual(['No answer yet. Look in the tree before you try again.', [null, false]]);
        await click(GO); expect(p.op.asked.length).toBe(2);
        // The first had made it: the second one's no is nothing to say.
        await p.op.yes({ ok: true, path: 'docs' }); await p.op.yes({ ok: false, reason: 'a folder of that name is there already' }, 1);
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
    describe('what the dock says', () => {
        type Said = ReturnType<typeof useDockNotices>;
        let dock!: Said;
        const Dock = ({ agents }: { agents: readonly { id: string; state: string }[] }) => { dock = useDockNotices(agents); return <p data-dock="">{dock.notice === null ? '' : 'reason' in dock.notice ? dock.notice.reason : dock.notice.kind}</p>; };
        const at = (state: string) => draw(<Dock agents={[{ id: 'a1', state }, { id: 'a2', state: 'idle' }]} />), now = () => text('[data-dock]');
        const say = (notice: DockNotice) => act(async () => { dock.say(notice); }), over = async (is: (notice: DockNotice) => boolean) => { await act(async () => { dock.over(is); }); };
        const wait = async () => { await pass(DOCK_NOTICE_MS + 1); return now(); };
        const panelNo: DockNotice = { kind: 'refused', reason: 'It could not be moved.', workspaceId: 'w1' }, startNo: DockNotice = { kind: 'refused', reason: 'It did not start.', workspaceId: null, agentId: 'a1' };
        const PASSING: readonly DockNotice[] = [{ kind: 'replaced', replaced: 'chat', pinned: 'files' }, { kind: 'held', reason: 'It waits.', agentId: 'a1' }];
        it('what was refused stays, a panel and a Start alike; what only passes goes', async () => {
            vi.useFakeTimers(); await at('stopped');
            await say(panelNo); expect(await wait()).toBe('It could not be moved.'); await over(() => true); expect(now()).toBe('');
            await say(startNo); expect(await wait()).toBe('It did not start.'); await over(() => true);
            for (const passing of PASSING) { await say(passing); expect(now()).not.toBe(''); expect(await wait()).toBe(''); }
        });
        it('what only passes is said in front of what stays, for its time, and then that is there again', async () => {
            vi.useFakeTimers(); await at('stopped');
            const other: DockNotice = { kind: 'held', reason: 'The other waits.', agentId: 'a3' };
            for (const [passing, words] of [[other, 'The other waits.'], [PASSING[0]!, 'replaced']] as const) {
                await say(startNo); await say(passing); expect(now()).toBe(words); expect(await wait()).toBe('It did not start.');
            }
        });
        it('what is refused is said at once, and what only passes comes back for the rest of its time', async () => {
            vi.useFakeTimers(); await at('stopped'); await say(PASSING[1]!); await pass(1_000); await say(panelNo); expect(now()).toBe('It could not be moved.');
            await over((notice) => notice === dock.notice); expect(now()).toBe('It waits.'); await pass(DOCK_NOTICE_MS - 1_000); expect(now()).toBe('');
        });
        it('two that were refused are both there, one after the other', async () => {
            await at('stopped'); await say(startNo); await say(panelNo); expect(now()).toBe('It could not be moved.');
            await over((notice) => notice === dock.notice); expect(now()).toBe('It did not start.');
            // The same one again takes its own place.
            await say({ ...startNo, reason: 'Still not.' }); expect(now()).toBe('Still not.'); await over((notice) => notice === dock.notice); expect(now()).toBe('');
        });
        it('a panel that was moved ends what was said about it, and nothing else', async () => {
            await at('stopped'); await say(startNo); await say(panelNo); await over((notice) => ofPanel(notice, 'w2')); expect(now()).toBe('It could not be moved.');
            await over((notice) => ofPanel(notice, 'w1')); expect(now()).toBe('It did not start.');
        });
        it('a refused Start is over when that agent runs, and not while it runs on as it did', async () => {
            await at('stopped'); await say(startNo); for (const state of ['broken', 'starting']) { await at(state); expect(now()).toBe('It did not start.'); }
            await at('idle'); expect(now()).toBe('');
            // A Restart that was refused: it runs, and was not restarted.
            await say(startNo); await at('working'); expect(now()).toBe('It did not start.');
        });
        it('one that is held goes as soon as its agent is no longer stopped', async () => { await at('stopped'); await say(PASSING[1]!); expect(now()).toBe('It waits.'); await at('starting'); expect(now()).toBe(''); });
        it('the app says whose Start it was, and takes it back when it is asked again or the panel is moved', () => {
            const app = readFileSync('src/renderer/App.tsx', 'utf8'), start = app.slice(app.indexOf('const startSaid ='), app.indexOf('// As this window draws it'));
            expect(start.indexOf("overOnDock((notice) => 'agentId' in notice && notice.agentId === agentId)")).toBeGreaterThan(-1);
            expect(start.match(/workspaceId: null, agentId [}]/g)).toHaveLength(2);
            expect(app.match(/ofPanel[(]notice, id[)]/g)).toHaveLength(2);
        });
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
    // What an editor loads with its first file, loaded before the tests: that first load alone took over a second on a busy machine.
    beforeAll(async () => { await Promise.all([import('../src/renderer/plugin-documents.js'), import('../src/renderer/components/DocumentEditor.js')]); }, 60_000);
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
    it('the yes to an older save changes nothing after a newer one was saved', async () => {
        const b = await body(); await type(DOC, 'mine'); const first = b.save(); await b.asked(1); await type(DOC, 'mine and more'); const second = b.save(); await b.asked(2);
        await b.write.yes({ ok: true, sha: 's2' }, 1); await act(async () => { await second; }); await b.write.yes({ ok: true, sha: 's1' }); await act(async () => { await first; });
        await type(DOC, 'and more still'); void b.save(); await b.asked(3); expect(b.write.asked[2]!.at(-1)).toBe('s2');
    });
    it('the no to an older save opens no conflict after a newer one was saved', async () => {
        const b = await body(); await type(DOC, 'mine'); const first = b.save(); await b.asked(1); await type(DOC, 'mine and more'); const second = b.save(); await b.asked(2);
        await b.write.yes({ ok: true, sha: 's2' }, 1); await act(async () => { await second; }); await b.write.yes({ ok: false, reason: 'It changed on disk.', conflict: { path: 'a.md', sha: 's0' } }); await act(async () => { await first; });
        expect(find('[data-plugin-error]')).toBeNull();
    });
    it('Keep mine works until its answer', async () => {
        const b = await body(); await type(DOC, 'mine'); const first = b.save(); await b.asked(1); await b.write.yes({ ok: false, reason: 'It changed on disk.', conflict: { path: 'a.md', sha: 'st' } }); await act(async () => { await first; });
        await click(KEEP); await b.asked(2); expect([b.write.asked[1]!.at(-1), works(KEEP)]).toEqual(['st', ['true', true]]);
        await b.write.yes({ ok: true, sha: 's3' }, 1); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); expect([find('[data-plugin-error]'), b.marks.at(-1)]).toEqual([null, false]);
    });
});
