// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OpenResult } from '../src/main/files-host.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * EVERY CHANGE OF AN OPEN FILE IS READ (Tynn #1490). A read that began before a change may answer with what was there before it, so its
 * answer is not the last word: the file is read again after it. One read of a file at a time, as before.
 */
registerAppIcons();
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); });
afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; document.body.innerHTML = ''; });

const says = (text: string): OpenResult => ({ ok: true, path: 'kept.txt', text, sha: `sha of ${text}` });
const GONE: OpenResult = { ok: false, path: 'kept.txt', error: 'ENOENT: no such file or directory' };

async function panel() {
    const reads: { path: string; answer: (result: OpenResult) => void }[] = [], listeners = new Set<(id: string, paths?: readonly string[]) => void>();
    const files = {
        ...NO_FILES,
        children: async () => [],
        open: (_id: string, path: string) => new Promise<OpenResult>((answer) => { reads.push({ path, answer }); }),
        onChange: (listener: (id: string, paths?: readonly string[]) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    } as unknown as GenieBridge['files'];
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<FilesPanelContainer workspace={{ id: 'shop', path: '/shop' }} files={files} pinned={false} onClose={() => {}} routeFile="kept.txt" />); });
    return {
        reads,
        changed: (paths?: readonly string[]) => { for (const listener of [...listeners]) listener('shop', paths); },
        /** The oldest read that waits, for its caller to answer. */
        next: () => { const read = reads.shift(); if (!read) throw new Error('nothing is being read'); return read; },
        text: () => host.querySelector<HTMLTextAreaElement>('[data-file-column] textarea')?.value ?? null,
    };
}
/** Opened and read: nothing is under way. */
async function opened() {
    const p = await panel();
    while (p.reads.length > 0) await act(async () => { p.next().answer(says('before')); });
    expect(p.text()).toBe('before');
    return p;
}

describe('a file that is open and changes', () => {
    it('CONTROL: a change with no read under way is read once', async () => {
        const p = await opened();
        await act(async () => { p.changed(['kept.txt']); });
        expect(p.reads.length).toBe(1);
        await act(async () => { p.next().answer(says('after')); });
        expect(p.text()).toBe('after');
        expect(p.reads.length).toBe(0);
    });

    for (const [name, paths] of [['naming it', ['kept.txt']], ['naming nothing, as when its folder is back', undefined]] as const) {
        it(`A CHANGE WHILE IT IS BEING READ, ${name}, is read after that`, async () => {
            const p = await opened();
            await act(async () => { p.changed(paths); });
            await act(async () => { p.changed(paths); });
            expect(p.reads.length).toBe(1);
            await act(async () => { p.next().answer(GONE); });
            expect(p.reads.length).toBe(1);
            await act(async () => { p.next().answer(says('after')); });
            expect(p.text()).toBe('after');
            expect(p.reads.length).toBe(0);
        });
    }

    it('A CHANGE THAT COMES RIGHT AFTER THE ANSWER, before the page is drawn, is read too', async () => {
        const p = await opened();
        await act(async () => { p.changed(); });
        await act(async () => { p.next().answer(GONE); await new Promise((r) => setTimeout(r, 0)); p.changed(); });
        expect(p.reads.length).toBe(1);
        await act(async () => { p.next().answer(says('after')); });
        expect(p.text()).toBe('after');
    });

    it('many changes during one read are one read more', async () => {
        const p = await opened();
        await act(async () => { p.changed(['kept.txt']); });
        await act(async () => { for (let i = 0; i < 5; i += 1) p.changed(['kept.txt', 'other.txt']); });
        await act(async () => { p.next().answer(says('between')); });
        expect(p.reads.map((r) => r.path)).toEqual(['kept.txt']);
        await act(async () => { p.next().answer(says('after')); });
        expect(p.reads.length).toBe(0);
        expect(p.text()).toBe('after');
    });

    it('a change of another file while it is being read reads nothing more', async () => {
        const p = await opened();
        await act(async () => { p.changed(['kept.txt']); });
        await act(async () => { p.changed(['other.txt']); });
        await act(async () => { p.next().answer(says('after')); });
        expect(p.reads.length).toBe(0);
        expect(p.text()).toBe('after');
    });
});
