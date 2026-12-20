// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MovePreview, MoveStatus } from '../src/core/workspace-move.js';
import { HostPathPickerContext } from '../src/renderer/components/HostPathPicker.js';
import { MoveWorkspaceCard, forgetMoveFollows, type MoveWorkspaceOps } from '../src/renderer/components/MoveWorkspaceCard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * THE MOVE DIALOG'S FOLLOW-UPS (Tynn #1140, issue #827).
 *
 * - CANCEL: while the move drains, copies or checks (the host says `cancellable`), the dialog offers "Cancel move" beside
 *   Hide. Hide only hides the dialog; Cancel move asks the host to stop and roll back. A cancelled move says so: nothing was
 *   moved, the workspace is where it was.
 * - SAME DISK: the preview says the move is a rename on the same disk (nothing copied); the steps it then shows have no
 *   file-by-file check and no trash.
 *
 * Interaction is a claim about a live DOM, so this renders in happy-dom. Fixtures name no person.
 */
registerAppIcons();

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; forgetMoveFollows(); });

const q = (selector: string): HTMLElement | null => document.querySelector(selector);
const click = async (selector: string) => { const el = q(selector); if (!el) throw new Error(`no ${selector}`); await act(async () => { el.click(); }); };
const until = async (what: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!what()) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
    }
};

const GB = 1024 ** 3;
const PREVIEW: MovePreview = { ok: true, source: '/srv/work/orbit', target: '/mnt/big/orbit', sizeBytes: Math.round(2.5 * GB), files: 48_210, truncated: false, freeBytes: 812 * GB, problem: null, sameDisk: false };
const status = (over: Partial<MoveStatus>): MoveStatus => ({ workspaceId: 'orbit', phase: 'copying', source: '/srv/work/orbit', target: '/mnt/big/orbit', total: { files: 48_210, bytes: Math.round(2.5 * GB) }, copied: { files: 24_000, bytes: Math.round(1.25 * GB) }, error: null, trashedTo: null, notes: [], startedAt: 0, endedAt: null, method: 'copy', cancellable: true, ...over });

function ops(script: { preview?: MovePreview; statuses: MoveStatus[]; afterCancel?: MoveStatus[] }) {
    const calls: string[] = [];
    let queue = [...script.statuses];
    let last: MoveStatus | null = null;
    let started = false;
    const o: MoveWorkspaceOps = {
        preview: async (d) => { calls.push(`preview ${d}`); return script.preview ?? PREVIEW; },
        start: async (d) => { calls.push(`start ${d}`); started = true; return { ok: true }; },
        status: async () => { if (!started) return null; if (queue.length > 0) last = queue.shift()!; return last; },
        cancel: async () => { calls.push('cancel'); queue = [...(script.afterCancel ?? [])]; return { ok: true }; },
    };
    return { o, calls };
}

function render(o: MoveWorkspaceOps) {
    act(() => {
        root.render(
            <HostPathPickerContext.Provider value={(async () => '/mnt/big') as never}>
                <MoveWorkspaceCard workspaceName="orbit" path="/srv/work/orbit" ops={o} pollMs={10} />
            </HostPathPickerContext.Provider>,
        );
    });
}
async function startMove() {
    await click('[data-action="ws-move-open"]');
    await click('[data-action="move-browse"]');
    await until(() => q('[data-move-size]') !== null);
    await click('[data-action="move-confirm"]');
}

describe('Cancel move', () => {
    it('while it copies, Cancel move sits beside Hide; pressing it asks the host, and the cancelled move says the workspace stayed', async () => {
        const { o, calls } = ops({
            statuses: [status({ phase: 'copying' })],
            afterCancel: [
                status({ phase: 'rolling-back', cancellable: false }),
                status({ phase: 'cancelled', cancellable: false, error: 'Cancelled. Nothing was moved: the workspace stays at /srv/work/orbit.', endedAt: 1 }),
            ],
        });
        render(o);
        await startMove();
        await until(() => q('[data-action="move-abort"]') !== null);
        expect(q('[data-action="move-abort"]')?.textContent).toMatch(/Cancel move/);
        expect(q('[data-action="move-cancel"]')?.textContent).toMatch(/Hide/);
        await click('[data-action="move-abort"]');
        expect(calls).toContain('cancel');
        await until(() => q('[data-move-cancelled]') !== null);
        expect(q('[data-move-progress]')?.getAttribute('data-move-phase')).toBe('cancelled');
        expect(q('[data-move-cancelled]')?.textContent).toMatch(/Nothing was moved/);
        expect(q('[data-move-cancelled]')?.textContent).toMatch(/\/srv\/work\/orbit/);
        expect(q('[data-action="move-abort"]')).toBeNull();
        expect(q('[data-action="move-close"]')).not.toBeNull();
        expect(q('[data-action="move-again"]')).not.toBeNull();
    });

    it('once the host says it can no longer be cancelled (fixing paths, switching), Cancel move is gone', async () => {
        const { o } = ops({ statuses: [status({ phase: 'fixing', cancellable: false })] });
        render(o);
        await startMove();
        await until(() => q('[data-move-progress]')?.getAttribute('data-move-phase') === 'fixing');
        expect(q('[data-action="move-abort"]')).toBeNull();
        expect(q('[data-action="move-cancel"]')?.textContent).toMatch(/Hide/);
    });

    it('a host that cannot cancel (an older one) shows no Cancel move', async () => {
        const { o } = ops({ statuses: [status({ phase: 'copying' })] });
        const { cancel: _c, ...older } = o;
        render(older as MoveWorkspaceOps);
        await startMove();
        await until(() => q('[data-move-progress]') !== null);
        expect(q('[data-action="move-abort"]')).toBeNull();
    });
});

describe('same disk', () => {
    it('the preview says it is a rename on the same disk; another disk says it is copied and checked', async () => {
        const same = ops({ preview: { ...PREVIEW, sameDisk: true, freeBytes: 1 * GB }, statuses: [] });
        render(same.o);
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-method]') !== null);
        expect(q('[data-move-method]')?.textContent).toMatch(/same disk/i);
        expect(q('[data-move-method]')?.textContent).toMatch(/renamed/i);
        expect((q('[data-action="move-confirm"]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('another disk', async () => {
        const other = ops({ statuses: [] });
        render(other.o);
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-method]') !== null);
        expect(q('[data-move-method]')?.textContent).toMatch(/copied/i);
    });

    it('a rename’s steps have no file-by-file check and no trash, and say nothing is copied', async () => {
        const { o } = ops({ statuses: [status({ phase: 'copying', method: 'rename', cancellable: false, total: null, copied: { files: 0, bytes: 0 } }), status({ phase: 'done', method: 'rename', cancellable: false, endedAt: 1 })] });
        render(o);
        await startMove();
        await until(() => q('[data-move-progress]') !== null);
        expect(q('[data-move-step="verifying"]')).toBeNull();
        expect(q('[data-move-step="trashing"]')).toBeNull();
        expect(q('[data-move-step="copying"]')?.textContent).toMatch(/not copied/i);
        await until(() => q('[data-move-done]') !== null);
    });
});
