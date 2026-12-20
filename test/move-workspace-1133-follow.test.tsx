// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MovePreview, MoveStatus } from '../src/core/workspace-move.js';
import { HostPathPickerContext } from '../src/renderer/components/HostPathPicker.js';
import { MoveWorkspaceCard, MoveWorkspaceFollowers, forgetMoveFollows, type MoveWorkspaceOps } from '../src/renderer/components/MoveWorkspaceCard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A MOVE STAYS ON SCREEN WHEN ITS SETTINGS PAGE GOES AWAY (Tynn #1133). The move hibernates the workspace while its files
 * copy, and a hibernated workspace is in no page (its Settings included), so the Settings card that started the move is
 * unmounted for as long as the copy takes — measured in the real app (row move-workspace, run 1220-141546-4f58e5): the move
 * finished on the host and the agent resumed in the new folder, but the dialog was gone at "draining" and never came back.
 *
 * - A move this window started is followed by the window, not by the card: with the card gone, the window's follower shows
 *   the same progress until it is done.
 * - Never twice: while the card is on screen, the follower draws nothing.
 * - Closed once it is over, it is gone: the card coming back does not open it again.
 *
 * Fixtures name no person.
 */
registerAppIcons();

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; forgetMoveFollows(); });

const q = (selector: string): HTMLElement | null => document.querySelector(selector);
const all = (selector: string): number => document.querySelectorAll(selector).length;
const click = async (selector: string) => { const el = q(selector); if (!el) throw new Error(`no ${selector}`); await act(async () => { el.click(); }); };
const until = async (what: () => boolean, ms = 3000) => {
    const end = Date.now() + ms;
    while (!what()) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await act(async () => { await new Promise((r) => setTimeout(r, 15)); });
    }
};

const GB = 1024 ** 3;
const PREVIEW: MovePreview = { ok: true, source: '/srv/work/orbit', target: '/mnt/big/orbit', sizeBytes: Math.round(2.5 * GB), files: 48_210, truncated: false, freeBytes: 812 * GB, problem: null, sameDisk: null };
const status = (over: Partial<MoveStatus>): MoveStatus => ({ workspaceId: 'orbit', phase: 'copying', source: '/srv/work/orbit', target: '/mnt/big/orbit', total: { files: 48_210, bytes: Math.round(2.5 * GB) }, copied: { files: 24_000, bytes: Math.round(1.25 * GB) }, error: null, trashedTo: null, notes: [], startedAt: 0, endedAt: null, method: 'copy', cancellable: false, ...over });

/** A host whose move advances only when the test says so. */
function hostMove() {
    let started = false;
    let now: MoveStatus | null = null;
    const o: MoveWorkspaceOps = {
        preview: async () => PREVIEW,
        start: async () => { started = true; now = status({ phase: 'draining', copied: { files: 0, bytes: 0 } }); return { ok: true as const }; },
        status: async () => (started ? now : null),
    };
    return { o, set: (s: MoveStatus) => { now = s; } };
}

function render(o: MoveWorkspaceOps, withCard: boolean) {
    act(() => {
        root.render(
            <HostPathPickerContext.Provider value={(async () => '/mnt/big') as never}>
                {withCard ? <MoveWorkspaceCard workspaceId="orbit" workspaceName="orbit" path="/srv/work/orbit" ops={o} pollMs={10} /> : null}
                <MoveWorkspaceFollowers pollMs={10} />
            </HostPathPickerContext.Provider>,
        );
    });
}

async function startMove(o: MoveWorkspaceOps) {
    render(o, true);
    await click('[data-action="ws-move-open"]');
    await click('[data-action="move-browse"]');
    await until(() => q('[data-move-size]') !== null);
    await click('[data-action="move-confirm"]');
    await until(() => q('[data-move-progress]') !== null);
}

describe('a move outlives its Settings card', () => {
    it('with the card gone (the workspace hibernated for the copy), the window still shows the progress until it is done', async () => {
        const m = hostMove();
        await startMove(m.o);
        expect(q('[data-move-progress]')?.getAttribute('data-move-phase')).toBe('draining');
        render(m.o, false);
        expect(q('[data-ws-card="move"]')).toBeNull();
        await until(() => q('[data-move-progress]') !== null);
        m.set(status({ phase: 'copying' }));
        await until(() => q('[data-move-progress]')?.getAttribute('data-move-phase') === 'copying');
        expect(q('[data-move-progress]')?.textContent).toMatch(/1\.3 GB of 2\.5 GB/);
        m.set(status({ phase: 'done', copied: { files: 48_210, bytes: Math.round(2.5 * GB) }, trashedTo: '/srv/work/.trash/genie-1-abcdef/item', endedAt: 1 }));
        await until(() => q('[data-move-done]') !== null);
        expect(q('[data-move-done]')?.textContent).toMatch(/\/mnt\/big\/orbit/);
    });

    it('never twice: while the card is on screen the follower draws nothing, and the card coming back takes it over', async () => {
        const m = hostMove();
        await startMove(m.o);
        expect(all('[data-move-dialog]')).toBe(1);
        render(m.o, false);
        await until(() => q('[data-move-progress]') !== null);
        expect(all('[data-move-dialog]')).toBe(1);
        render(m.o, true);
        await until(() => q('[data-move-progress]') !== null);
        expect(all('[data-move-dialog]')).toBe(1);
    });

    it('closed once it is over, it is gone: the card coming back does not open it again', async () => {
        const m = hostMove();
        await startMove(m.o);
        render(m.o, false);
        m.set(status({ phase: 'done', copied: { files: 48_210, bytes: Math.round(2.5 * GB) }, trashedTo: null, endedAt: 1 }));
        await until(() => q('[data-move-done]') !== null);
        await click('[data-action="move-close"]');
        expect(q('[data-move-dialog]')).toBeNull();
        render(m.o, true);
        await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
        expect(q('[data-move-dialog]')).toBeNull();
    });
});
