// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { terminalNames } from '../src/core/terminal-names.js';
import { emptyWorkspace, terminalOpened } from '../src/core/workspace-view.js';
import { NO_TERMINALS } from '../src/renderer/bridge.js';
import { Workspace } from '../src/renderer/components/Workspace.js';
import { FOLDERS_AFTER_MS, useTerminalFolders } from '../src/renderer/terminal-folders.js';

/** THE HEAD OF A TERMINAL IN A TAB (Tynn #1723) says which folder it is in, never the id Genie keeps it under. */
const ID = 'term_9e1d5d03-7c1f-4b52-9a51-0d6c1f0a2b33';
const t = (id: string, cwd?: string, shell = '/bin/bash', pid = 7) => ({ id, shell, pid, ...(cwd === undefined ? {} : { cwd }) });
const names = (list: ReturnType<typeof t>[], root = '/work/shop') => list.map((x) => terminalNames(list, root).get(x.id)?.name);

describe('what a terminal is called', () => {
    it('is the folder it is in, on every system', () => {
        expect(names([t('a', '/work/shop/api')])).toEqual(['api']);
        expect(names([t('a', 'C:\\work\\shop\\web\\')], 'C:\\work\\shop')).toEqual(['web']);
        expect(names([t('a', '/')])).toEqual(['/']);
    });

    it('is the folder of the workspace, where it was started, when its shell reports none', () => expect(names([t('a')])).toEqual(['shop']));

    it('has the program too where two are in folders of the same name, and only there', () => {
        expect(names([t('a', '/work/shop/api'), t('b', '/work/old/api', '/usr/bin/zsh'), t('c', '/work/shop/web')])).toEqual(['api · bash', 'api · zsh', 'web']);
    });

    it('says the whole path, the program and the id on hover, and only where it was started when no folder was reported', () => {
        const title = (x: ReturnType<typeof t>) => terminalNames([x], '/work/shop').get(x.id)?.title;
        expect(title(t(ID, '/work/shop/api'))).toBe(`/work/shop/api · bash (pid 7) · ${ID}`);
        expect(title(t(ID))).toBe(`Started in /work/shop · bash (pid 7) · ${ID}`);
    });
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('the folders', () => {
    const rig = (answers: Array<() => Promise<readonly { id: string; pid: number; shell: string; cwd?: string }[]>>) => {
        const list = vi.fn(() => (answers.shift() ?? (() => Promise.resolve([])))());
        const terminals = { list };
        const Probe = ({ shown, printed }: { shown: boolean; printed: number }) => <p>{JSON.stringify(useTerminalFolders(terminals, 'shop', shown, printed))}</p>;
        return { list, draw: (shown: boolean, printed: number) => act(() => root.render(<Probe shown={shown} printed={printed} />)) };
    };

    it('are asked for once they are on screen, and again when the terminals have printed and are quiet', async () => {
        const r = rig([() => Promise.resolve([t('a', '/work/shop')]), () => Promise.resolve([t('a', '/work/shop/api')])]);
        r.draw(false, 0); await pass(FOLDERS_AFTER_MS); expect(r.list).not.toHaveBeenCalled();
        r.draw(true, 0); await pass(0); expect(host.textContent).toBe('{"a":"/work/shop"}');
        // While it prints nobody is asked; once it is quiet, one time.
        for (let n = 1; n <= 5; n += 1) { r.draw(true, n); await pass(FOLDERS_AFTER_MS / 2); }
        expect(r.list).toHaveBeenCalledTimes(1);
        await pass(FOLDERS_AFTER_MS); expect(r.list).toHaveBeenCalledTimes(2);
        expect(host.textContent).toBe('{"a":"/work/shop/api"}');
        await pass(FOLDERS_AFTER_MS * 10); expect(r.list).toHaveBeenCalledTimes(2);
    });

    it('are known though more is printed before the answer is there', async () => {
        let answer = (_: readonly { id: string; pid: number; shell: string; cwd?: string }[]) => {};
        const r = rig([() => new Promise((done) => { answer = done; })]);
        r.draw(true, 0); await pass(0); r.draw(true, 1);
        await act(async () => answer([t('a', '/work/shop/api')]));
        expect(host.textContent).toBe('{"a":"/work/shop/api"}');
    });

    it('stay as they were when the host does not answer, and are none from a host that does not tell them', async () => {
        const r = rig([() => Promise.resolve([t('a', '/work/shop/api')]), () => Promise.reject(new Error('gone')), () => Promise.resolve([t('a')])]);
        r.draw(true, 0); await pass(0);
        r.draw(true, 1); await pass(FOLDERS_AFTER_MS); expect(r.list).toHaveBeenCalledTimes(2); expect(host.textContent).toBe('{"a":"/work/shop/api"}');
        r.draw(true, 2); await pass(FOLDERS_AFTER_MS); expect(host.textContent).toBe('{}');
    });
});

describe('the head of a terminal in a tab', () => {
    const tabs = (ref: string) => JSON.stringify({ tabs: [{ id: 'tab-1', name: 'Ops', layout: 'single', cells: [{ kind: 'terminal', ref }] }] });
    const state = terminalOpened(emptyWorkspace(), { id: ID, workspaceId: 'shop', shell: '/bin/bash', pid: 7, exited: null }, '');
    const head = async (ref: string, cwd?: string) => {
        const terminals = { ...NO_TERMINALS, list: () => Promise.resolve([t(ID, cwd)]) };
        const ops = { asleep: false, agentCount: 0, settings: { values: { workspace_tabs: tabs(ref) }, onSet: () => {} } } as never;
        act(() => root.render(<Workspace view={'tab:tab-1' as never} workspace={{ id: 'shop', path: '/work/shop' }} terminals={terminals} ops={ops} initialState={state} rows={[]} />)); await pass(0);
        const el = host.querySelector('[data-cell="0"] [data-panel-name]');
        return { words: el?.textContent, title: el?.getAttribute('title') ?? '' };
    };

    it('is its folder, and the id is on hover', async () => {
        const h = await head(ID, '/work/shop/api');
        expect(h.words).toBe('api'); expect(h.title).toContain('/work/shop/api'); expect(h.title).toContain(ID);
    });

    it('of a terminal that is gone is the plain word, with no id in it', async () => expect((await head('term_gone')).words).toBe('Terminal'));
});
