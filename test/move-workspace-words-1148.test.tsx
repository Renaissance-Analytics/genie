// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MovePreview } from '../src/core/workspace-move.js';
import { HostPathPickerContext } from '../src/renderer/components/HostPathPicker.js';
import { MoveWorkspaceCard, forgetMoveFollows, type MoveWorkspaceOps } from '../src/renderer/components/MoveWorkspaceCard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * WHAT THE MOVE DIALOG PROMISES IS WHAT THE MOVE DOES (Tynn #1148). On the same disk the folder is renamed: nothing is copied,
 * nothing is checked file by file, nothing goes to the trash. The dialog said all three, right under its own line that said
 * nothing is copied.
 */
registerAppIcons();
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; forgetMoveFollows(); });

const q = (s: string) => document.querySelector<HTMLElement>(s);
const until = async (what: () => boolean) => { const end = Date.now() + 3_000; while (!what()) { if (Date.now() > end) throw new Error('timed out waiting'); await act(async () => { await new Promise((r) => setTimeout(r, 15)); }); } };
async function dialog(sameDisk: boolean | null) {
    const preview: MovePreview = { ok: true, source: '/srv/work/orbit', target: '/srv/new/orbit', sizeBytes: 2_500_000_000, files: 48_210, truncated: false, freeBytes: 812_000_000_000, problem: null, sameDisk };
    const ops: MoveWorkspaceOps = { preview: async () => preview, start: async () => ({ ok: true }), status: async () => null, cancel: async () => ({ ok: true }) };
    act(() => root.render(<HostPathPickerContext.Provider value={(async () => '/srv/new') as never}><MoveWorkspaceCard workspaceName="orbit" path="/srv/work/orbit" ops={ops} pollMs={10} /></HostPathPickerContext.Provider>));
    await act(async () => { q('[data-action="ws-move-open"]')!.click(); });
}
async function checked() {
    await act(async () => { q('[data-action="move-browse"]')!.click(); });
    await until(() => q('[data-move-size]') !== null);
    return q('[data-move-promise]')?.textContent ?? null;
}

describe('the promise under the preview', () => {
    it('the same disk: renamed, and renamed back when a later step fails; no copy, no check, no trash', async () => {
        await dialog(true);
        expect(await checked()).toBe('Nothing goes to the trash. If a later step fails, the folder is renamed back. If the disk refuses the rename, Genie copies instead: the old folder then goes to a .trash folder beside it, never deleted.');
    });

    it('CONTROL: another disk: the old folder is kept until the copy is checked, then goes to the trash', async () => {
        await dialog(false);
        expect(await checked()).toBe('The old folder is kept until the copy is checked file by file and Genie runs from the new one; then it goes to a .trash folder beside it, never deleted. If anything fails, the workspace stays where it is.');
    });

    it('before the destination is known, it promises neither', async () => {
        await dialog(true);
        expect(q('[data-move-dialog]')).not.toBeNull();
        expect(q('[data-move-promise]')).toBeNull();
        expect(q('[data-move-dialog]')!.textContent).not.toContain('.trash');
    });
});
