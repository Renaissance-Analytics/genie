// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { folderForOthers, terminalNames } from '../src/core/terminal-names.js';
import { emptyWorkspace, terminalExited, terminalHidden, terminalOpened } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Workspace } from '../src/renderer/components/Workspace.js';
import { FOLDERS_AFTER_MS, useTerminalFolders } from '../src/renderer/terminal-folders.js';

/** THE HEAD OF A TERMINAL IN A TAB (Tynn #1723) says which folder it is in, never the id Genie keeps it under. */
const ID = 'term_9e1d5d03-7c1f-4b52-9a51-0d6c1f0a2b33';
const t = (id: string, folder?: string, shell = '/bin/bash', number = 1) => ({ id, shell, pid: 7, number, ...(folder === undefined ? {} : { folder }) });
const names = (list: ReturnType<typeof t>[], root = '/work/shop') => list.map((x) => terminalNames(list, root).get(x.id)?.name);

describe('what a terminal is called', () => {
    it('is the folder it is in, on every system', () => {
        expect(names([t('a', '/work/shop/api')])).toEqual(['api']);
        expect(names([t('a', 'C:\\work\\shop\\web\\')], 'C:\\work\\shop')).toEqual(['web']);
        expect(names([t('a', '/')])).toEqual(['/']);
    });

    it('is the folder of the workspace, where it was started, when its shell reports none', () => expect(names([t('a')])).toEqual(['shop']));

    it('has as much of the path as tells it from another folder of the same name, and no more', () => {
        expect(names([t('a', '/work/shop/api'), t('b', '/work/blog/api', '/usr/bin/zsh'), t('c', '/work/shop/web')])).toEqual(['shop/api', 'blog/api', 'web']);
        expect(names([t('a', '/one/shop/api'), t('b', '/two/shop/api'), t('c', '/api')])).toEqual(['one/shop/api', 'two/shop/api', 'api']);
    });

    it('has the program where two are in one folder, and its number where the program is the same too', () => {
        expect(names([t('a', '/work/shop/api'), t('b', '/work/shop/api', '/usr/bin/zsh', 2)])).toEqual(['api · bash', 'api · zsh']);
        expect(names([t('a', '/work/shop/api'), t('b', '/work/shop/api', '/bin/bash', 2), t('c', '/work/shop/api', '/usr/bin/zsh', 3)])).toEqual(['api · bash', 'api · bash 2', 'api · zsh']);
        // One that is gone gives its number to nobody who lives.
        expect(names([t('b', '/work/shop/api', '/bin/bash', 2), t('d', '/work/shop/api', '/bin/bash', 4)])).toEqual(['api · bash 2', 'api · bash 4']);
        // Both at once: another folder of that name, and two in one of them.
        expect(names([t('a', '/work/shop/api'), t('b', '/work/shop/api', '/bin/bash', 2), t('c', '/work/blog/api', '/bin/bash', 3)])).toEqual(['shop/api · bash', 'shop/api · bash 2', 'blog/api']);
    });

    it('says the whole path, the program and the id on hover, and only where it was started when no folder was reported', () => {
        const title = (x: ReturnType<typeof t>) => terminalNames([x], '/work/shop').get(x.id)?.title;
        expect(title(t(ID, '/work/shop/api'))).toBe(`/work/shop/api · bash (pid 7) · ${ID}`);
        expect(title(t(ID))).toBe(`Started in the workspace’s folder · bash (pid 7) · ${ID}`);
    });
});

describe('what a terminal is called in a row of tabs', () => {
    const short = (...list: ReturnType<typeof t>[]) => list.map((x) => terminalNames(list, '/work/shop').get(x.id)?.short);

    it('is its program, with its number where another runs the same, in whichever folder', () => {
        expect(short(t('a'), t('b', undefined, '/usr/bin/zsh', 2))).toEqual(['bash', 'zsh']);
        expect(short(t('a', '/work/shop/api'), t('b', '/work/shop/web', '/bin/bash', 2), t('c', undefined, '/usr/bin/zsh', 3), t('d', undefined, '/bin/bash', 4))).toEqual(['bash', 'bash 2', 'zsh', 'bash 4']);
    });

    it('has no .exe, and neither has the head of a tab', () => {
        const two = [t('a', 'C:\\work\\shop', 'C:\\tools\\pwsh.exe'), t('b', 'C:\\work\\shop', 'C:\\tools\\pwsh.EXE', 2), t('c', 'C:\\work\\shop', 'cmd.exe', 3)];
        expect(short(...two)).toEqual(['pwsh', 'pwsh 2', 'cmd']);
        expect(names(two, 'C:\\work\\shop')).toEqual(['shop · pwsh', 'shop · pwsh 2', 'shop · cmd']);
    });
});

describe('the folder as anybody else is told it', () => {
    const others = (folder: string, root = '/home/robin/work/shop', home = '/home/robin') => folderForOthers(folder, root, home);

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
    const rig = (answers: Array<() => Promise<readonly { id: string; pid: number; shell: string; folder?: string; number?: number }[]>>) => {
        const list = vi.fn(() => (answers.shift() ?? (() => Promise.resolve([])))());
        const terminals = { list };
        const Probe = ({ shown, printed }: { shown: string; printed: number }) => <p>{JSON.stringify(useTerminalFolders(terminals, 'shop', shown, printed))}</p>;
        return { list, draw: (shown: boolean | string, printed: number) => act(() => root.render(<Probe shown={shown === true ? 'a' : shown || ''} printed={printed} />)) };
    };

    it('are asked for once they are on screen, and again when the terminals have printed and are quiet', async () => {
        const r = rig([() => Promise.resolve([t('a', '/work/shop')]), () => Promise.resolve([t('a', '/work/shop/api')])]);
        r.draw(false, 0); await pass(FOLDERS_AFTER_MS); expect(r.list).not.toHaveBeenCalled();
        r.draw(true, 0); await pass(0); expect(host.textContent).toBe('{"a":{"folder":"/work/shop","number":1}}');
        // While it prints nobody is asked; once it is quiet, one time.
        for (let n = 1; n <= 5; n += 1) { r.draw(true, n); await pass(FOLDERS_AFTER_MS / 2); }
        expect(r.list).toHaveBeenCalledTimes(1);
        await pass(FOLDERS_AFTER_MS); expect(r.list).toHaveBeenCalledTimes(2);
        expect(host.textContent).toBe('{"a":{"folder":"/work/shop/api","number":1}}');
        await pass(FOLDERS_AFTER_MS * 10); expect(r.list).toHaveBeenCalledTimes(2);
    });

    it('are known though more is printed before the answer is there', async () => {
        let answer = (_: readonly { id: string; pid: number; shell: string; folder?: string; number?: number }[]) => {};
        const r = rig([() => new Promise((done) => { answer = done; })]);
        r.draw(true, 0); await pass(0); r.draw(true, 1);
        await act(async () => answer([t('a', '/work/shop/api')]));
        expect(host.textContent).toBe('{"a":{"folder":"/work/shop/api","number":1}}');
    });

    it('are asked for at once when a terminal comes, and one that has ended keeps its own', async () => {
        const r = rig([() => Promise.resolve([t('a')]), () => Promise.resolve([t('b', undefined, '/bin/bash', 2)])]);
        r.draw('a', 0); await pass(0); r.draw('a b', 0); await pass(0);
        expect(r.list).toHaveBeenCalledTimes(2); expect(host.textContent).toBe('{"a":{"number":1},"b":{"number":2}}');
    });

    it('stay as they were when the host does not answer, and are none where no shell reports one', async () => {
        const r = rig([() => Promise.resolve([t('a', '/work/shop/api')]), () => Promise.reject(new Error('gone')), () => Promise.resolve([t('a')])]);
        r.draw(true, 0); await pass(0);
        r.draw(true, 1); await pass(FOLDERS_AFTER_MS); expect(r.list).toHaveBeenCalledTimes(2); expect(host.textContent).toBe('{"a":{"folder":"/work/shop/api","number":1}}');
        r.draw(true, 2); await pass(FOLDERS_AFTER_MS); expect(host.textContent).toBe('{"a":{"number":1}}');
    });
});

describe('the head of a terminal in a tab', () => {
    const tabs = (ref: string) => JSON.stringify({ tabs: [{ id: 'tab-1', name: 'Ops', layout: 'single', cells: [{ kind: 'terminal', ref }] }] });
    const state = terminalOpened(emptyWorkspace(), { id: ID, workspaceId: 'shop', shell: '/bin/bash', pid: 7, exited: null }, '');
    const head = async (ref: string, listed: { id: string; pid: number; shell: string; folder?: string; number?: number } = t(ID)) => {
        const terminals = { ...NO_TERMINALS, list: () => Promise.resolve([listed]) };
        const ops = { asleep: false, agentCount: 0, settings: { values: { workspace_tabs: tabs(ref) }, onSet: () => {} } } as never;
        act(() => root.render(<Workspace view={'tab:tab-1' as never} workspace={{ id: 'shop', path: '/work/shop' }} terminals={terminals} ops={ops} initialState={state} rows={[]} />)); await pass(0);
        const el = host.querySelector('[data-cell="0"] [data-panel-name]');
        return { words: el?.textContent, title: el?.getAttribute('title') ?? '' };
    };

    it('is its folder, and the id is on hover', async () => {
        const h = await head(ID, t(ID, '/work/shop/api'));
        expect(h.words).toBe('api'); expect(h.title).toContain('/work/shop/api'); expect(h.title).toContain(ID);
    });

    it('is as it was with a Genie that does not tell the numbers yet', async () => {
        const h = await head(ID, { id: ID, pid: 7, shell: '/bin/bash' });
        expect(h.words).toBe(`Terminals · ${ID}`); expect(h.title).toBe(`Terminals · ${ID}`);
    });

    it('of a terminal that is gone is the plain word, with no id in it', async () => expect((await head('term_gone')).words).toBe('Terminal'));
});

describe('the tabs over the terminals of a workspace', () => {
    const one = (id: string, pid: number, shell = '/bin/bash') => ({ id, workspaceId: 'shop', shell, pid, exited: null });
    const four = () => terminalHidden([one('t1', 11), one('t2', 12), one('t3', 13, '/usr/bin/zsh'), one('t4', 14)].reduce((s, x) => terminalOpened(s, x, ''), emptyWorkspace()), 't4');
    const places = [t('t1', '/work/shop'), t('t2', '/work/shop/api', '/bin/bash', 2), t('t3', '/work/shop', '/usr/bin/zsh', 3), t('t4', '/work/shop', '/bin/bash', 4)];
    const draw = async (listed: readonly { id: string; pid: number; shell: string; folder?: string; number?: number }[], state = four()) => {
        act(() => root.render(<Workspace view="terminals" workspace={{ id: 'shop', path: '/work/shop' }} terminals={{ ...NO_TERMINALS, list: () => Promise.resolve(listed) }} initialState={state} rows={[]} />)); await pass(0);
    };
    const tabs = () => [...host.querySelectorAll('[data-terminal-tab] button span[title]')];
    const hidden = () => host.querySelector('[data-terminal-show="t4"]');

    it('tell terminals of one program apart by their number, the hidden ones too', async () => {
        await draw(places);
        expect(tabs().map((e) => e.textContent)).toEqual(['bash', 'bash 2', 'zsh']); expect(hidden()?.textContent).toBe('bash 4');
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

    it('say the program alone with a Genie that does not tell the numbers yet', async () => {
        await draw(places.map(({ id, pid, shell }) => ({ id, pid, shell })));
        expect(tabs().map((e) => [e.textContent, e.getAttribute('title')])).toEqual([['bash', '/bin/bash'], ['bash', '/bin/bash'], ['zsh', '/usr/bin/zsh']]);
    });
});
