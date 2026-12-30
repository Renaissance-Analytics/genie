// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addPress } from '../src/core/feature-press.js';
import type { SourceAnalysis } from '../src/core/envelope-plan.js';
import type { AddedLater } from '../src/renderer/adding.js';
import { AddWorkspaceModal, type AddWorkspaceModalProps } from '../src/renderer/components/AddWorkspaceModal.js';
import { AddWorkspaceWizard, type AddWorkspaceWizardProps, type SourceReadView } from '../src/renderer/components/AddWorkspaceWizard.js';
import { hostSays, NO_ANSWER_MS } from '../src/renderer/components/HostButton.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { openExistingFolder } from '../src/renderer/open-existing.js';

/**
 * ADDING A WORKSPACE SHOWS WHAT IT DOES (Tynn #1285): the card that reads a folder, New workspace, and the set-up's last step, which
 * may clone for minutes. The dialog can always be closed; what comes after that opens nothing, and is said when it went wrong.
 */
registerAppIcons();
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { hostSays({ featuresAtWork: [] }); root.unmount(); }); vi.useRealTimers(); box.remove(); document.body.innerHTML = ''; });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const find = <E extends HTMLElement = HTMLButtonElement>(selector: string) => document.querySelector<E>(selector);
const text = (selector: string) => find(selector)?.textContent ?? null;
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
const type = (selector: string, value: string) => act(async () => {
    const el = find<HTMLInputElement>(selector)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true }));
});
const works = (selector: string) => [find(selector)?.getAttribute('aria-busy') ?? null, find(selector)?.disabled ?? null];
/** Off by itself, or with the form it is in. */
const off = (selector: string) => { const el = find(selector)!; return el.disabled || el.closest('fieldset[disabled]') !== null; };
/** Work that answers when the test says. */
function later<A extends readonly unknown[], R>() {
    const asked: A[] = [], open: { yes: (r: R) => void; no: (e: Error) => void }[] = [];
    return { asked, run: (...args: A) => { asked.push(args); return new Promise<R>((yes, no) => { open.push({ yes, no }); }); }, yes: (r: R, at = 0) => act(async () => { open[at]!.yes(r); }), no: (why: string, at = 0) => act(async () => { open[at]!.no(new Error(why)); }) };
}
const EXISTING = '[data-add-source="existing"]', CREATE = '[data-action="create-workspace"]', NAME = '[data-field="workspace-name"]', LEAVE = '[data-action="cancel-add"]', WHY = '[data-add-error]', GOES_ON = '[data-add-goes-on]';
const NOT_ADDED = 'The workspace was not added', LOOK = 'It may still be added. Look in the sidebar before you try again.';

describe('Open existing folder', () => {
    const ports = (over: object = {}) => {
        const read = later<[string], { ok: boolean; reason?: string }>(), got: unknown[] = [];
        return { read, got, all: { pick: async () => '/a/folder' as string | null, read: read.run as ((path: string) => Promise<{ ok: boolean }>) | undefined, plan: async (path: string) => ({ ok: true, plan: path }), onRead: (r: unknown) => { got.push(['read', r]); }, onPlan: (p: unknown) => { got.push(['plan', p]); }, ...over } };
    };
    const theirs = <T,>(choice: Promise<T>) => choice;
    it('reads what was picked, and goes on with it', async () => {
        const p = ports(), done = openExistingFolder(p.all, theirs, () => true);
        await vi.waitFor(() => { expect(p.read.asked).toHaveLength(1); });
        await p.read.yes({ ok: true }); await done;
        expect([p.read.asked, p.got]).toEqual([[['/a/folder']], [['read', { ok: true }]]]);
    });
    it('a folder it could not read is answered to the card, and nothing opens', async () => {
        const p = ports(), done = openExistingFolder(p.all, theirs, () => true);
        await vi.waitFor(() => { expect(p.read.asked).toHaveLength(1); });
        await p.read.yes({ ok: false, reason: 'It is a whole drive.' });
        expect([await done, p.got]).toEqual([{ ok: false, reason: 'It is a whole drive.' }, []]);
    });
    it('put away, the picker asks nothing; and picking is the person’s time, not the host’s', async () => {
        const waited: unknown[] = [], p = ports({ pick: async () => null });
        await openExistingFolder(p.all, (choice) => { waited.push(choice); return choice; }, () => true);
        expect([p.read.asked, p.got, waited.length]).toEqual([[], [], 1]);
    });
    it('nobody waits for it any more: it opens nothing, and says nothing', async () => {
        const p = ports(); let here = true; const done = openExistingFolder(p.all, theirs, () => here);
        await act(async () => {}); here = false; await p.read.yes({ ok: false, reason: 'no' });
        expect([await done, p.got]).toEqual([undefined, []]);
        const q = ports({ pick: async () => '/b' }); await openExistingFolder(q.all, theirs, () => false);
        expect(q.read.asked).toEqual([]);
    });
    it('a host without the set-up gives a plan, as before', async () => {
        const p = ports({ read: undefined }); await openExistingFolder(p.all, theirs, () => true);
        expect(p.got).toEqual([['plan', { ok: true, plan: '/a/folder' }]]);
    });
});

describe('the Add workspace dialog', () => {
    type Made = Awaited<ReturnType<AddWorkspaceModalProps['create']>>;
    const modal = (over: Partial<AddWorkspaceModalProps> = {}) => {
        const create = later<Parameters<AddWorkspaceModalProps['create']>, Made>(), went: string[] = [], said: AddedLater[] = [];
        const show = (open = true) => draw(<AddWorkspaceModal open={open} primaryWorkspace="/w" sep="/" browseParent={async () => null} create={create.run} github={null} onGithub={() => {}} onCreated={(id) => { went.push(id); }}
            onOpenExisting={() => {}} onGit={() => {}} onTynn={() => {}} onClose={() => { went.push('closed'); }} onLater={(s) => { said.push(s); }} {...over} />);
        const named = async (name: string) => { await show(); await click('[data-add-source="new"]'); await type(NAME, name); };
        return { create, went, said, show, named };
    };
    it('the card shows that the folder is read, takes one press, stays there, and says why not', async () => {
        const read = later<[unknown, () => boolean], unknown>(), m = modal({ onOpenExisting: read.run as AddWorkspaceModalProps['onOpenExisting'] });
        await m.show(); await click(EXISTING); await click(EXISTING);
        expect([read.asked.length, works(EXISTING), text(EXISTING)?.includes('Open existing folder'), text(EXISTING)?.includes('Reading the folder…')]).toEqual([1, ['true', true], true, true]);
        await read.yes({ ok: false, reason: 'It is a whole drive.' });
        expect([works(EXISTING), text('[data-action-refused] span')]).toEqual([[null, false], 'It is a whole drive.']);
    });
    it('what is read is wanted while the choice is on screen, and no longer once another way was taken or the dialog closed', async () => {
        const read = later<[unknown, () => boolean], unknown>(), m = modal({ onOpenExisting: read.run as AddWorkspaceModalProps['onOpenExisting'] });
        await m.show(); await click(EXISTING); const wanted = read.asked[0]![1];
        const seen = [wanted()]; await click('[data-add-source="new"]'); seen.push(wanted()); await click(LEAVE); seen.push(wanted()); await m.show(false); seen.push(wanted());
        await read.yes(undefined);
        expect(seen).toEqual([true, false, true, false]);
    });
    it('New workspace works until its answer, takes one press, and its fields wait with it', async () => {
        const m = modal(); await m.named('orbit one'); await click(CREATE); await click(CREATE);
        expect([m.create.asked.length, works(CREATE), text(CREATE), off(NAME), text(LEAVE), off(LEAVE), find(GOES_ON) !== null]).toEqual([1, ['true', true], 'Creating the workspace…', true, 'Close', false, true]);
        await m.create.yes({ ok: true, id: 'orbit-one', path: '/w/orbit-one.agi' });
        expect([m.went, m.said]).toEqual([['orbit-one', 'closed'], []]);
    });
    it('a no is said in the form, once, and the next press takes it away', async () => {
        const m = modal(); await m.named('orbit two'); await click(CREATE); await m.create.yes({ ok: false, reason: 'orbit-two.agi is not empty.' });
        expect([text(WHY), find('[data-action-refused]'), works(CREATE), text(LEAVE), find(GOES_ON)]).toEqual(['orbit-two.agi is not empty.', null, [null, false], 'Cancel', null]);
        await click(CREATE); expect(find(WHY)).toBeNull();
        await m.create.no('Error invoking remote method \'x\': Error: the connection closed', 1);
        expect(text(WHY)).toBe('The connection closed before an answer came. Look at what is shown now before you try again.');
    });
    it('closed while it goes on, its answer opens nothing; what went wrong is said in the window', async () => {
        for (const [name, answer, said] of [
            ['orbit three', { ok: true, id: 'orbit-three', path: '/w/x' }, []],
            ['orbit four', { ok: false, reason: 'The disk is full.' }, [{ title: NOT_ADDED, body: 'orbit four: The disk is full.', stays: true }]],
            ['orbit five', { ok: true, id: 'orbit-five', path: '/w/x', published: { remote: null, repo: null, pushed: false, tynn: 'not-linked', problems: [{ step: 'github', message: 'GitHub said no.' }] } }, [{ title: 'orbit five was added', body: 'GitHub said no.', stays: true }]],
        ] as [string, Made, AddedLater[]][]) {
            const m = modal(); await m.show(false); await m.named(name); await click(CREATE); await click(LEAVE);
            expect(m.went, name).toEqual(['closed']);
            await m.show(false); await m.show(); await m.create.yes(answer);
            expect([m.went, m.said, find('[data-add-workspace-source]') !== null], name).toEqual([['closed'], said, true]);
        }
    });
    it('closed, and no answer ever comes: that is not a no, and says where to look', async () => {
        const m = modal(); await m.named('orbit ten'); await click(CREATE); await click(LEAVE); await m.show(false);
        await m.create.no('the connection closed');
        const n = modal(); await n.show(false); await n.named('orbit eleven'); await click(CREATE); await click(LEAVE); await n.show(false);
        await n.create.no("Error invoking remote method 'x': Error: it broke");
        expect([m.said, n.said]).toEqual([
            [{ title: 'No answer about orbit ten', body: LOOK, stays: true }],
            [{ title: 'No answer about orbit eleven', body: `${LOOK} (it broke)`, stays: true }],
        ]);
    });
    it('over the network the lost line comes as an answer: that is not a no either', async () => {
        const m = modal(); await m.named('orbit twelve'); await click(CREATE); await click(LEAVE); await m.show(false);
        await m.create.yes({ ok: false, reason: 'the connection closed' });
        expect(m.said).toEqual([{ title: 'No answer about orbit twelve', body: LOOK, stays: true }]);
        const n = modal(); await n.named('orbit thirteen'); await click(CREATE); await n.create.yes({ ok: false, reason: 'the connection closed' });
        expect(text(WHY)).toBe('The connection closed before an answer came. Look at what is shown now before you try again.');
    });
    it('pressed again when no answer came: the first press is done, and the second one’s no is not said', async () => {
        const m = modal(); await m.named('orbit nine'); vi.useFakeTimers(); await click(CREATE);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); }); await click(CREATE);
        expect(m.create.asked.length).toBe(2);
        await m.create.yes({ ok: true, id: 'orbit-nine', path: '/w/x' }); await m.show(false);
        await m.create.yes({ ok: false, reason: 'orbit-nine is there already.' }, 1);
        expect([m.went, m.said]).toEqual([['orbit-nine', 'closed'], []]);
    });
    it('the same one is under way in another window: so says its button here, and another name is free', async () => {
        const m = modal(); await m.named('orbit six');
        await act(async () => { hostSays({ featuresAtWork: [addPress.made('/w', 'orbit six')] }); });
        expect([works(CREATE), text(CREATE)]).toEqual([['true', true], 'Creating the workspace…']);
        await act(async () => { hostSays({ featuresAtWork: [addPress.made('/w', 'orbit seven')] }); });
        expect(works(CREATE)).toEqual([null, false]);
    });
    it('no answer for 30 seconds is said, and the form is the person’s again', async () => {
        const m = modal(); await m.named('orbit eight'); vi.useFakeTimers(); await click(CREATE);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([text(CREATE), works(CREATE), off(NAME)]).toEqual(['No answer yet', [null, false], false]);
    });
});

describe('the set-up', () => {
    const analysis: SourceAnalysis = { root: '/src/acme', sourceKind: 'plain-folder', repos: [], knowledge: [], other: [], rootEntries: null, submodules: [] };
    const FOLDER: SourceReadView = { ok: true, existing: true, path: '/src/one.agi' }, CLONE: SourceReadView = { ok: true, existing: true, path: '/stage/two.agi', staged: true, url: 'https://git.example/two.agi.git' };
    const plain = (root_: string, staged: boolean): SourceReadView => ({ ok: true, existing: false, analysis: { ...analysis, root: root_ }, staged, ...(staged ? { url: 'https://git.example/x.git' } : {}) });
    const ADD = '[data-action="add-existing"]', BUILD = '[data-action="build-workspace"]', NEXT = '[data-action="wizard-next"]';
    type Built = Awaited<ReturnType<AddWorkspaceWizardProps['build']>>;
    const wizard = () => {
        const ask = later<unknown[], Built>(), went: string[] = [], said: AddedLater[] = [];
        const show = (read: SourceReadView | null) => draw(<AddWorkspaceWizard read={read} primaryWorkspace="/w" sep="/" browseParent={async () => null} build={(...a) => ask.run('build', ...a)} registerExisting={(...a) => ask.run('register', ...a)} cloneExisting={(...a) => ask.run('clone', ...a)}
            discard={(path) => { went.push(`discard ${path}`); }} onAdded={(id) => { went.push(`added ${id}`); }} onClose={() => { went.push('closed'); }} onLater={(s) => { said.push(s); }} />);
        const last = async (read: SourceReadView) => { await show(read); for (let i = 0; i < 3; i += 1) await click(NEXT); };
        return { ask, went, said, show, last };
    };
    it('Add workspace works until its answer, takes one press, and opens what it added', async () => {
        const w = wizard(); await w.show(FOLDER); await click(ADD); await click(ADD);
        expect([w.ask.asked, works(ADD), text(ADD), text(LEAVE), off(LEAVE)]).toEqual([[['register', '/src/one.agi']], ['true', true], 'Adding the workspace…', 'Close', false]);
        await w.ask.yes({ ok: true, id: 'one' });
        expect(w.went).toEqual(['added one']);
    });
    it('a build says so for as long as it takes, and its steps wait with it', async () => {
        const w = wizard(); await w.last(plain('/src/three', false)); await click(BUILD); await click(BUILD);
        expect([w.ask.asked.length, works(BUILD), text(BUILD), off(NAME), off('[data-action="wizard-back"]'), text(LEAVE), find(GOES_ON) !== null]).toEqual([1, ['true', true], 'Building the workspace…', true, true, 'Close', true]);
        await w.ask.yes({ ok: false, reason: 'git could not clone it.' });
        expect([text(WHY), find('[data-action-refused]'), works(BUILD), text(LEAVE), off(NAME)]).toEqual(['git could not clone it.', null, [null, false], 'Cancel', false]);
    });
    it('is under way in another window: so says its button here', async () => {
        const w = wizard(); await w.last(plain('/src/four', false));
        await act(async () => { hostSays({ featuresAtWork: [addPress.built('/src/four')] }); });
        expect([works(BUILD), text(BUILD)]).toEqual([['true', true], 'Building the workspace…']);
        await w.show(FOLDER); await act(async () => { hostSays({ featuresAtWork: [addPress.listed('/src/one.agi')] }); });
        expect(works(ADD)).toEqual(['true', true]);
        await w.show(CLONE); await act(async () => { hostSays({ featuresAtWork: [addPress.cloned('https://git.example/two.agi.git', '/w')] }); });
        expect(works(ADD)).toEqual(['true', true]);
    });
    it('closed while it builds, its clone is left to the build, and goes when that failed', async () => {
        const w = wizard(); await w.last(plain('/stage/five', true)); await click(BUILD); await click(LEAVE);
        expect(w.went).toEqual(['closed']);
        await w.show(null); await w.ask.yes({ ok: false, reason: 'The disk is full.' });
        expect([w.went, w.said]).toEqual([['closed', 'discard /stage/five'], [{ title: NOT_ADDED, body: 'five: The disk is full.', stays: true }]]);
    });
    it('closed, and done after that: nothing opens, another one that is set up meanwhile stays, and nothing is said', async () => {
        const w = wizard(); await w.show(FOLDER); await click(ADD); await w.show(plain('/src/six', false)); await w.ask.yes({ ok: true, id: 'one' });
        expect([w.went, w.said, find('[data-wizard-steps]') !== null]).toEqual([[], [], true]);
    });
    it('closed while a press before it has no answer yet: the clone is left alone then too', async () => {
        const w = wizard(); await w.last(plain('/stage/seven', true)); vi.useFakeTimers(); await click(BUILD);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([text(BUILD), text(LEAVE)]).toEqual(['No answer yet', 'Close']);
        await click(LEAVE); expect(w.went).toEqual(['closed']);
    });
    it('closed, and the line is lost after that: the build may go on, so its clone stays', async () => {
        const w = wizard(); await w.last(plain('/stage/nine', true)); await click(BUILD); await click(LEAVE); await w.show(null);
        await w.ask.no('the connection closed');
        expect([w.went, w.said]).toEqual([['closed'], [{ title: 'No answer about nine', body: LOOK, stays: true }]]);
    });
    it('over the network the lost line comes as an answer: the build may go on, so its clone stays', async () => {
        const w = wizard(); await w.last(plain('/stage/twelve', true)); await click(BUILD); await click(LEAVE); await w.show(null);
        await w.ask.yes({ ok: false, reason: 'the connection closed' });
        expect([w.went, w.said]).toEqual([['closed'], [{ title: 'No answer about twelve', body: LOOK, stays: true }]]);
    });
    it('the line is lost while it is open, and it is closed then: its clone stays', async () => {
        const w = wizard(); await w.last(plain('/stage/ten', true)); await click(BUILD); await w.ask.no('the connection closed');
        expect([text(WHY) !== null, works(BUILD), text(LEAVE)]).toEqual([true, [null, false], 'Close']);
        await click(LEAVE); expect(w.went).toEqual(['closed']);
    });
    it('a second press that is refused says nothing about the first, which has no answer: its clone stays, closed before or after', async () => {
        for (const [name, before] of [['eleven', true], ['twelve', false]] as const) {
            const w = wizard(); await w.show(null); await w.last(plain(`/stage/${name}`, true)); vi.useFakeTimers(); await click(BUILD);
            await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); }); await click(BUILD); expect(w.ask.asked.length).toBe(2);
            if (before) { await click(LEAVE); await w.show(null); }
            await w.ask.yes({ ok: false, reason: 'It is there already.' }, 1);
            if (!before) await click(LEAVE);
            expect([w.went, w.said], name).toEqual([['closed'], before ? [{ title: `No answer about ${name}`, body: `${LOOK} (It is there already.)`, stays: true }] : []]); vi.useRealTimers();
        }
    });
    it('CONTROL: refused by the host while it is open, its clone goes when it is closed', async () => {
        const w = wizard(); await w.last(plain('/stage/thirteen', true)); await click(BUILD); await w.ask.yes({ ok: false, reason: 'The disk is full.' });
        expect(text(LEAVE)).toBe('Cancel'); await click(LEAVE); expect(w.went).toEqual(['discard /stage/thirteen', 'closed']);
    });
    it('CONTROL: closed before anything was asked, its clone goes', async () => {
        const w = wizard(); await w.show(plain('/stage/eight', true)); await click(LEAVE);
        expect(w.went).toEqual(['discard /stage/eight', 'closed']);
    });
});
