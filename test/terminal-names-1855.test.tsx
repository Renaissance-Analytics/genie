// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { folderFrom, terminalName, type TerminalPlace } from '../src/core/terminal-names.js';
import { emptyWorkspace, terminalExited, terminalHidden, terminalOpened, type WorkspaceState } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Workspace } from '../src/renderer/components/Workspace.js';
import { FOLDERS_AFTER_MS, useTerminalFolders, type TerminalKnown } from '../src/renderer/terminal-folders.js';

/** THE HEAD OF A TERMINAL IN A TAB (Tynn #1855) says which folder it is in, never the id Genie keeps it under. */
const ID = 'term_9e1d5d03-7c1f-4b52-9a51-0d6c1f0a2b33';
/** A terminal as the host lists it: its folder from the workspace on, and the whole path for the person whose Genie it is. */
const t = (id: string, folder?: string, shell = '/bin/bash', number = 1, more: TerminalPlace = {}) => ({ id, shell, pid: 7, number, ...(folder === undefined ? {} : { folder }), ...more });
const called = (x: ReturnType<typeof t>) => terminalName(x, x);

describe('what a terminal is called', () => {
    it('is its folder, in the workspace by the last two of the way down from there, then its program', () => {
        expect(['shop', 'shop/api', 'shop/packages/api', 'shop/a/b/packages/api', 'letters', '~', '~/api', '/'].map((folder) => called(t('a', folder)).name))
            .toEqual(['shop · bash', 'api · bash', 'packages/api · bash', 'packages/api · bash', 'letters · bash', '~ · bash', 'api · bash', '/ · bash']);
    });

    it('has every number above 1, whoever else is there', () => {
        expect([1, 2, 7].map((n) => [called(t('a', 'shop/api', '/bin/bash', n)).name, called(t('a', 'shop/api', '/bin/bash', n)).short])).toEqual([['api · bash', 'bash'], ['api · bash 2', 'bash 2'], ['api · bash 7', 'bash 7']]);
    });

    it('has no .exe', () => expect(['C:\\tools\\pwsh.exe', 'C:\\tools\\pwsh.EXE', 'cmd.exe'].map((shell) => called(t('a', 'shop', shell)).short)).toEqual(['pwsh', 'pwsh', 'cmd']));

    it('where Genie does not know the folder, it says that and names none', () => {
        expect(called(t(ID, undefined, '/bin/bash', 2))).toEqual({ name: 'bash 2 · folder not known', short: 'bash 2', title: `Folder not known · bash (pid 7) · ${ID}` });
    });

    it('says the whole path, the program and the id on hover, and where the folder is only the one it was started in', () => {
        expect(called(t(ID, 'shop/api', '/bin/bash', 1, { path: '/work/shop/api' })).title).toBe(`/work/shop/api · bash (pid 7) · ${ID}`);
        expect(called(t(ID, 'shop/api')).title).toBe(`shop/api · bash (pid 7) · ${ID}`);
        expect(called(t(ID, 'shop/api', '/bin/bash', 1, { path: '/work/shop/api', started: true })).title).toBe(`Started in /work/shop/api · bash (pid 7) · ${ID}`);
    });

    it('once it has ended says so, so that a new one with its number is not called the same', () => {
        expect([terminalName({ ...t('a'), ended: true }, t('a', 'shop', '/bin/bash', 2)).short, called(t('b', 'shop', '/bin/bash', 2)).short]).toEqual(['bash 2 (ended)', 'bash 2']);
    });
});

describe('the folder as every window is told it', () => {
    const others = (folder: string, root = '/home/robin/work/shop', home = '/home/robin') => folderFrom(folder, root, home);

    it('in the workspace: from the workspace’s own folder on', () => {
        expect(others('/home/robin/work/shop')).toBe('shop'); expect(others('/home/robin/work/shop/api/src')).toBe('shop/api/src');
        expect(others('c:\\Users\\Robin\\Work\\shop\\api', 'C:\\Users\\robin\\work\\shop', 'C:\\Users\\robin')).toBe('shop/api');
    });

    it('outside it: its name alone, also beside it, above it and by a way back out of it', () => {
        expect(others('/home/robin/private/letters')).toBe('letters'); expect(others('/home/robin/work/shop-old')).toBe('shop-old');
        expect(others('/home/robin/work')).toBe('work'); expect(others('/home/robin/work/shop/../letters')).toBe('letters'); expect(others('/')).toBe('/');
    });

    it('never the person’s own folder by its name, which is their user name', () => {
        expect(others('/home/robin')).toBe('~'); expect(others('/c/Users/Robin', 'C:\\work\\shop', 'C:\\Users\\robin')).toBe('~');
        expect(others('/home/robin/api', '/home/robin')).toBe('~/api');
    });
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the folders', () => {
    type Listed = readonly ReturnType<typeof t>[];
    const rig = (...answers: Array<() => Promise<Listed>>) => {
        const list = vi.fn(() => (answers.shift() ?? (() => Promise.resolve([])))());
        const terminals = { list };
        let now: Readonly<Record<string, TerminalKnown>> = {};
        const Probe = ({ shown, printed }: { shown: string; printed: string }) => { now = useTerminalFolders(terminals, 'shop', shown, printed); return null; };
        return { list, draw: (shown: string, printed = '0') => act(() => root.render(<Probe shown={shown} printed={printed} />)), folders: () => Object.fromEntries(Object.entries(now).map(([id, p]) => [id, p.folder ?? null])), number: (id: string) => now[id]?.number, gone: () => Object.keys(now).filter((id) => now[id]?.gone === true) };
    };
    const says = (...list: Listed) => () => Promise.resolve(list);

    it('are asked for once they are on screen, and again when one has printed and is quiet', async () => {
        const r = rig(says(t('a', 'shop')), says(t('a', 'shop/api')));
        r.draw(''); await pass(FOLDERS_AFTER_MS); expect(r.list).not.toHaveBeenCalled();
        r.draw('a'); await pass(0); expect(r.folders()).toEqual({ a: 'shop' });
        // While it prints nobody is asked; once it is quiet, one time.
        for (let n = 1; n <= 5; n += 1) { r.draw('a', String(n)); await pass(FOLDERS_AFTER_MS / 2); }
        expect(r.list).toHaveBeenCalledTimes(1);
        await pass(FOLDERS_AFTER_MS); expect(r.list).toHaveBeenCalledTimes(2); expect(r.folders()).toEqual({ a: 'shop/api' });
        await pass(FOLDERS_AFTER_MS * 10); expect(r.list).toHaveBeenCalledTimes(2);
    });

    it('of a quiet one are asked for though another never stops printing', async () => {
        const r = rig(says(t('a', 'shop'), t('b', 'shop', '/bin/bash', 2)), says(t('a', 'shop/api'), t('b', 'shop', '/bin/bash', 2)));
        r.draw('a b', '0 0'); await pass(0);
        // `b` prints four times a second; in `a` one command was run.
        for (let n = 1; n <= 8; n += 1) { r.draw('a b', `9 ${n}`); await pass(FOLDERS_AFTER_MS / 4); }
        expect(r.list).toHaveBeenCalledTimes(2); expect(r.folders()).toEqual({ a: 'shop/api', b: 'shop' });
    });

    it('are known though more is printed before the answer is there', async () => {
        let answer = (_: Listed) => {};
        const r = rig(() => new Promise((done) => { answer = done; }));
        r.draw('a'); await pass(0); r.draw('a', '1');
        await act(async () => answer([t('a', 'shop/api')]));
        expect(r.folders()).toEqual({ a: 'shop/api' });
    });

    it('are asked for at once when a terminal comes, and one that has ended keeps its own', async () => {
        const r = rig(says(t('a', 'shop/api')), says(t('b', undefined, '/bin/bash', 2)));
        r.draw('a'); await pass(0); r.draw('a b', '0 0'); await pass(0);
        expect(r.list).toHaveBeenCalledTimes(2); expect(r.folders()).toEqual({ a: 'shop/api', b: null }); expect(r.number('b')).toBe(2);
    });

    it('stay as they were when the host does not answer, and when it was started again and does not know them yet', async () => {
        const r = rig(says(t('a', 'shop/api')), () => Promise.reject(new Error('gone')), says(t('a')), says(t('a', 'shop/web')));
        r.draw('a'); await pass(0);
        for (const [n, folder] of [['1', 'shop/api'], ['2', 'shop/api'], ['3', 'shop/web']] as const) { r.draw('a', n); await pass(FOLDERS_AFTER_MS); expect(r.folders(), n).toEqual({ a: folder }); }
        expect(r.list).toHaveBeenCalledTimes(4);
    });

    it('one the host lists no more has ended and keeps its folder; one it lists again has not', async () => {
        const two = [t('a', 'shop'), t('b', 'shop/api', '/bin/bash', 2)], r = rig(says(...two), says(two[0]!), () => Promise.reject(new Error('gone')), says(two[0]!, t('b', undefined, '/bin/bash', 2)));
        r.draw('a b', '0 0'); await pass(0); expect(r.gone()).toEqual([]);
        // No answer says nothing of any of them; after a start of the host it is there again, its folder not yet.
        for (const [n, gone] of [['1', ['b']], ['2', ['b']], ['3', []]] as const) { r.draw('a b', `${n} 0`); await pass(FOLDERS_AFTER_MS); expect(r.gone(), n).toEqual(gone); expect(r.folders(), n).toEqual({ a: 'shop', b: 'shop/api' }); }
    });

    it('a list asked for before a terminal was opened says nothing of it, also when it comes last', async () => {
        let late = (_: Listed) => {};
        const r = rig(() => new Promise((done) => { late = done; }), says(t('a', 'shop'), t('b', 'shop', '/bin/bash', 2)), says(t('a', 'shop')));
        r.draw('a'); await pass(0); r.draw('a b', '0 0'); await pass(0); expect(r.number('b')).toBe(2);
        await act(async () => late([t('a', 'shop')])); expect(r.gone()).toEqual([]);
        // CONTROL the same list, asked for afterwards, does.
        r.draw('a b', '1 0'); await pass(FOLDERS_AFTER_MS); expect(r.gone()).toEqual(['b']);
    });

    it('CONTROL one nobody ever knew stays not known', async () => { const r = rig(says(t('a'))); r.draw('a'); await pass(0); expect(r.folders()).toEqual({ a: null }); });
});

describe('the head of a terminal in a tab', () => {
    const tabs = (ref: string) => JSON.stringify({ tabs: [{ id: 'tab-1', name: 'Ops', layout: 'single', cells: [{ kind: 'terminal', ref }] }] });
    const state = terminalOpened(emptyWorkspace(), { id: ID, workspaceId: 'shop', shell: '/bin/bash', pid: 7, exited: null }, '');
    const head = async (ref: string, listed: { id: string; pid: number; shell: string } & TerminalPlace = t(ID)) => {
        const terminals = { ...NO_TERMINALS, list: () => Promise.resolve([listed]) };
        const ops = { asleep: false, agentCount: 0, settings: { values: { workspace_tabs: tabs(ref) }, onSet: () => {} } } as never;
        act(() => root.render(<Workspace view={'tab:tab-1' as never} workspace={{ id: 'shop', path: '/work/shop' }} terminals={terminals} ops={ops} initialState={state} rows={[]} />)); await pass(0);
        const el = host.querySelector('[data-cell="0"] [data-panel-name]');
        return { words: el?.textContent, title: el?.getAttribute('title') ?? '' };
    };

    it('is its folder and its program, and the whole path and the id are on hover', async () => {
        const h = await head(ID, t(ID, 'shop/api', '/bin/bash', 1, { path: '/work/shop/api' }));
        expect(h.words).toBe('api · bash'); expect(h.title).toBe(`/work/shop/api · bash (pid 7) · ${ID}`);
    });

    it('never names the workspace’s folder for one Genie does not know', async () => expect((await head(ID, t(ID))).words).toBe('bash · folder not known'));

    it('is as it was with a Genie that does not tell the numbers yet', async () => {
        const h = await head(ID, { id: ID, pid: 7, shell: '/bin/bash' });
        expect(h.words).toBe(`Terminals · ${ID}`); expect(h.title).toBe(`Terminals · ${ID}`);
    });

    it('of a terminal that is gone is the plain word, with no id in it', async () => expect((await head('term_gone')).words).toBe('Terminal'));
});

describe('the tabs over the terminals of a workspace', () => {
    const one = (id: string, pid: number, shell = '/bin/bash') => ({ id, workspaceId: 'shop', shell, pid, exited: null });
    const four = () => terminalHidden([one('t1', 11), one('t2', 12), one('t3', 13, '/usr/bin/zsh'), one('t4', 14)].reduce((s, x) => terminalOpened(s, x, ''), emptyWorkspace()), 't4');
    const places = [t('t1', 'shop', '/bin/bash', 1, { path: '/work/shop' }), t('t2', 'shop/api', '/bin/bash', 2, { path: '/work/shop/api' }), t('t3', 'shop', '/usr/bin/zsh', 3, { path: '/work/shop' }), t('t4', 'shop', '/bin/bash', 4, { path: '/work/shop' })];
    const draw = async (listed: readonly ({ id: string; pid: number; shell: string } & TerminalPlace)[], state: WorkspaceState = four()) => {
        act(() => root.render(<Workspace key={JSON.stringify(state)} view="terminals" workspace={{ id: 'shop', path: '/work/shop' }} terminals={{ ...NO_TERMINALS, list: () => Promise.resolve(listed) }} initialState={state} rows={[]} />)); await pass(0);
    };
    const tabs = () => [...host.querySelectorAll('[data-terminal-tab] button span[title]')];
    const hidden = () => host.querySelector('[data-terminal-show="t4"]');

    it('tell terminals of one program apart by their number, the hidden ones too', async () => {
        await draw(places);
        expect(tabs().map((e) => e.textContent)).toEqual(['bash', 'bash 2', 'zsh 3']); expect(hidden()?.textContent).toBe('bash 4');
    });

    it('say the folder, the pid and the id on hover', async () => {
        await draw(places);
        expect(tabs()[1]?.getAttribute('title')).toBe('/work/shop/api · bash (pid 12) · t2');
        expect(hidden()?.getAttribute('title')).toBe('Show bash 4: /work/shop · bash (pid 14) · t4');
    });

    it('are asked about by the same name before one is closed', async () => {
        await draw(places);
        act(() => host.querySelector<HTMLElement>('[data-terminal-close="t2"]')!.click());
        expect(host.querySelector('[data-terminal-close-confirm="t2"]')?.textContent).toContain('Close bash 2?');
    });

    it('keep their names while others are closed and opened, and the question and the buttons say the same', async () => {
        const names = () => Object.fromEntries([...host.querySelectorAll('[data-terminal-tab]')].map((e) => [e.getAttribute('data-terminal-tab'), e.querySelector('button span[title]')?.textContent]));
        const [a, b, c] = [one('t1', 11), one('t2', 12), one('t5', 15)], of = (...list: typeof a[]) => list.reduce((s, x) => terminalOpened(s, x, ''), emptyWorkspace());
        const asked = () => { act(() => host.querySelector<HTMLElement>('[data-terminal-close="t2"]')!.click()); return host.querySelector('[data-terminal-close-confirm="t2"] span span')?.textContent; };
        const buttons = () => ['suspend', 'hide', 'close'].map((what) => host.querySelector(`[data-terminal-${what}="t2"]`)?.getAttribute('aria-label'));
        const SAID = ['Suspend the output of bash 2', 'Hide bash 2 (keeps running)', 'Close bash 2'];
        await draw(places, of(a, b)); expect(names()).toEqual({ t1: 'bash', t2: 'bash 2' }); expect(buttons()).toEqual(SAID); expect(asked()).toBe('Close bash 2?');
        // The first is closed.
        await draw([places[1]!], of(b)); expect(names()).toEqual({ t2: 'bash 2' }); expect(buttons()).toEqual(SAID); expect(asked()).toBe('Close bash 2?');
        // A new one has the number that is free.
        await draw([places[1]!, t('t5', 'shop')], of(b, c)); expect(names()).toEqual({ t2: 'bash 2', t5: 'bash' }); expect(asked()).toBe('Close bash 2?');
    });

    it('one that has ended is not called as the new one that has its number', async () => {
        const state = terminalOpened(terminalExited(terminalOpened(emptyWorkspace(), one('t2', 12), ''), 't2', 0), one('t5', 15), '');
        await draw([places[1]!, t('t5', 'shop', '/bin/bash', 2)], state);
        const said = [...host.querySelectorAll('[data-terminal-tab] button span[title]')].map((e) => e.textContent);
        // The tab shows how it ended, once; where it is only named, the name says it.
        expect(said).toEqual(['bash 2', 'bash 2']); expect(host.querySelector('[data-terminal-tab="t2"]')?.textContent).toBe('bash 2exit 0'); expect(host.querySelector('[data-terminal-close="t2"]')?.getAttribute('aria-label')).toBe('Close bash 2 (ended)');
    });

    describe('one that ended while nobody looked at it', () => {
        /** Three are open, the last of them hidden; then the host lists `left`, and a new one comes with a number that is free. */
        const ended = async (left: readonly ReturnType<typeof t>[], close = vi.fn<(id: string) => void>()) => {
            const three = terminalHidden([one('t1', 11), one('t2', 12), one('t4', 14)].reduce((s, x) => terminalOpened(s, x, ''), emptyWorkspace()), 't4');
            let listed: readonly ReturnType<typeof t>[] = [places[0]!, places[1]!, places[3]!];
            const terminals = { ...NO_TERMINALS, close, list: () => Promise.resolve(listed), open: () => { listed = [...left, t('t5', 'shop', '/bin/bash', 2)]; return Promise.resolve({ id: 't5', pid: 15, shell: '/bin/bash', scrollback: '' }); } };
            act(() => root.render(<Workspace view="terminals" workspace={{ id: 'shop', path: '/work/shop' }} terminals={terminals} initialState={three} rows={[]} />)); await pass(0);
            expect(tabs().map((e) => e.textContent)).toEqual(['bash', 'bash 2']); expect(hidden()?.textContent).toBe('bash 4');
            act(() => host.querySelector<HTMLElement>('[data-terminal-add]')!.click()); await pass(0); await pass(0);
            return close;
        };
        const press = async (what: string) => { act(() => host.querySelector<HTMLElement>(what)!.click()); await pass(0); };

        it('says so, and the new one with its number is not called the same', async () => {
            await ended([places[0]!, places[3]!]);
            expect(tabs().map((e) => e.textContent)).toEqual(['bash', 'bash 2 (ended)', 'bash 2']); expect(hidden()?.textContent).toBe('bash 4');
            expect(host.querySelector('[data-terminal-close="t2"]')?.getAttribute('aria-label')).toBe('Close bash 2 (ended)');
        });

        it('says so in the list of the hidden ones too', async () => { await ended([places[0]!, places[1]!]); expect(hidden()?.textContent).toBe('bash 4 (ended)'); });

        it('closes at once: nothing of it runs, and the host is not asked to end what it does not have', async () => {
            const close = await ended([places[0]!, places[3]!]);
            await press('[data-terminal-close="t2"]');
            expect(host.querySelector('[data-terminal-close-confirm]')).toBeNull(); expect(tabs().map((e) => e.textContent)).toEqual(['bash', 'bash 2']); expect(close).not.toHaveBeenCalled();
            // CONTROL one that runs asks first, and is ended.
            await press('[data-terminal-close="t5"]'); expect(close).not.toHaveBeenCalled(); await press('[data-action="confirm-close-terminal"]'); expect(close).toHaveBeenCalledWith('t5'); expect(tabs().map((e) => e.textContent)).toEqual(['bash']);
        });
    });

    it('one that was seen to end closes too, though the host has it no more', async () => {
        const state = terminalExited(terminalOpened(emptyWorkspace(), one('t2', 12), ''), 't2', 0), close = () => { throw new Error('terminal is gone or closed'); };
        act(() => root.render(<Workspace view="terminals" workspace={{ id: 'shop', path: '/work/shop' }} terminals={{ ...NO_TERMINALS, close }} initialState={state} rows={[]} />)); await pass(0);
        act(() => host.querySelector<HTMLElement>('[data-terminal-close="t2"]')!.click()); await pass(0); expect(tabs()).toEqual([]);
    });

    it('say the program alone with a Genie that does not tell the numbers yet', async () => {
        await draw(places.map(({ id, pid, shell }) => ({ id, pid, shell })));
        expect(tabs().map((e) => [e.textContent, e.getAttribute('title')])).toEqual([['bash', '/bin/bash'], ['bash', '/bin/bash'], ['zsh', '/usr/bin/zsh']]);
    });
});
