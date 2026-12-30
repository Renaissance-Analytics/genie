// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILES_ELSEWHERE, NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { inMemoryPair } from '../src/core/remote-protocol.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/* A WINDOW THAT SHOWS ANOTHER COMPUTER HAS NONE OF ITS FILES (Tynn #1360): the page says so in plain words, and there is nothing to type in. */
registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { document.body.replaceChildren(); });

async function page(files: GenieBridge['files'], onClose = () => {}, single?: string) {
    const at = document.body.appendChild(document.createElement('div')), root = createRoot(at);
    await act(async () => { root.render(<FilesPanelContainer workspace={{ id: 'harbour', name: 'harbour', path: '/w/harbour' }} files={files} pinned={false} onPin={() => {}} onClose={onClose} routeFile="notes.txt" {...(single ? { single } : {})} />); await Promise.resolve(); });
    return { at, end: () => act(async () => { root.unmount(); }) };
}
const remote = (profile?: 'mobile') => connectRemote(inMemoryPair().client, { kind: 'token', token: 'none' }, 'laptop', profile ? { profile } : undefined).bridge.files;

describe('files, in a window that shows another computer', () => {
    it('says it in plain words, with nothing to type in and nothing that waits', async () => {
        const { at, end } = await page(remote());
        expect(at.querySelector('[data-files-elsewhere]')?.textContent).toContain(FILES_ELSEWHERE);
        expect(FILES_ELSEWHERE).toBe('This window shows another computer. Its files open only in Genie on that computer.');
        expect(at.textContent).not.toMatch(/host|attached/);
        expect(at.querySelectorAll('textarea, input, [contenteditable], [data-files-skeleton]').length).toBe(0);
        await end();
    });

    it('a pane of one file says it too', async () => {
        const { at, end } = await page(remote(), undefined, 'notes.txt');
        expect(at.textContent).toContain(FILES_ELSEWHERE);
        await end();
    });

    it('can be closed', async () => {
        const closed = vi.fn(), { at, end } = await page(remote(), closed);
        await act(async () => { at.querySelector<HTMLElement>('[data-action="close-files"]')!.click(); });
        expect(closed).toHaveBeenCalledTimes(1);
        await end();
    });

    it('CONTROL: a phone reads the files over there, and a window of this computer has its panel', async () => {
        expect(remote('mobile').elsewhere).toBeUndefined();
        const { at, end } = await page(NO_FILES);
        expect([at.querySelector('[data-files-panel]') !== null, at.querySelector('[data-files-elsewhere]')]).toEqual([true, null]);
        await end();
    });
});
