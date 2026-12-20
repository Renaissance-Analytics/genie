// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MovePreview, MoveStatus } from '../src/core/workspace-move.js';
import { HostPathPickerContext } from '../src/renderer/components/HostPathPicker.js';
import { MoveWorkspaceCard, forgetMoveFollows, type MoveWorkspaceOps } from '../src/renderer/components/MoveWorkspaceCard.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * SETTINGS → WORKSPACE → MOVE WORKSPACE, DRAWN (Tynn #1133; the owner, 2026-12-18: "we need a "Move Workspace" option in the
 * workspace settings for moving an entire workspace, including untracked files, into a new folder/disk").
 *
 * - A card in the workspace's Settings opens the Move dialog.
 * - The dialog picks a destination on the HOST's disk (the window's one host picker), and before anything happens shows
 *   the workspace's size, the destination's free space, and the exact folder it will land in; a problem the host names
 *   (no room, a folder that already has files) is said and Move stays off.
 * - Move starts it on the host; the dialog shows each step (stopping, copying with how much, checking, fixing paths,
 *   switching, starting again, trashing the old folder) until it is done or failed.
 * - Done says where it is now and where the old folder went. Failed says why, and that the workspace stayed where it was.
 *
 * Interaction is a claim about a live DOM, so this renders in happy-dom. Fixtures name no person.
 */
registerAppIcons();

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
// A started move is followed by the window until its dialog is closed (MoveWorkspaceFollowers); each test starts with none.
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; forgetMoveFollows(); });

const q = (selector: string): HTMLElement | null => document.querySelector(selector);
const click = async (selector: string) => { const el = q(selector); if (!el) throw new Error(`no ${selector}`); await act(async () => { el.click(); }); };
const typeInto = async (selector: string, value: string) => {
    const field = q(selector) as HTMLInputElement | null;
    if (!field) throw new Error(`no ${selector}`);
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
};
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

function ops(script: { preview?: MovePreview; start?: { ok: true } | { ok: false; reason: string }; statuses?: MoveStatus[] } = {}) {
    const calls: string[] = [];
    const queue = [...(script.statuses ?? [])];
    let last: MoveStatus | null = null;
    // No move runs before Move is pressed: the host answers no status until then.
    let started = false;
    const o: MoveWorkspaceOps = {
        preview: async (d) => { calls.push(`preview ${d}`); return script.preview ?? PREVIEW; },
        start: async (d) => { calls.push(`start ${d}`); const r = script.start ?? { ok: true as const }; started = r.ok; return r; },
        status: async () => { if (!started) return null; if (queue.length > 0) last = queue.shift()!; return last; },
    };
    return { o, calls };
}

function render(o: MoveWorkspaceOps, pick: ((opts: { mode: string; initialPath?: string }) => Promise<string | null>) | null = null) {
    act(() => {
        root.render(
            <HostPathPickerContext.Provider value={pick as never}>
                <MoveWorkspaceCard workspaceName="orbit" path="/srv/work/orbit" ops={o} pollMs={10} />
            </HostPathPickerContext.Provider>,
        );
    });
}

describe('the card and the dialog', () => {
    it('Settings has a Move workspace card that opens the dialog', async () => {
        const { o } = ops();
        render(o);
        expect(q('[data-ws-card="move"]')?.textContent).toMatch(/Move workspace/);
        expect(q('[data-move-dialog]')).toBeNull();
        await click('[data-action="ws-move-open"]');
        expect(q('[data-move-dialog]')).not.toBeNull();
        expect(q('[data-move-dialog]')?.textContent).toMatch(/\/srv\/work\/orbit/);
    });

    it('a destination picked on the host shows the size, the free space and where it lands; Move is then on', async () => {
        const { o, calls } = ops();
        const picks: string[] = [];
        render(o, async (opts) => { picks.push(`${opts.mode} ${opts.initialPath ?? ''}`); return '/mnt/big'; });
        await click('[data-action="ws-move-open"]');
        expect((q('[data-action="move-confirm"]') as HTMLButtonElement).disabled).toBe(true);
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-size]') !== null);
        expect(picks).toEqual(['directory /srv/work']);
        expect(calls).toEqual(['preview /mnt/big']);
        expect(q('[data-move-size]')?.textContent).toMatch(/2\.5 GB/);
        expect(q('[data-move-size]')?.textContent).toMatch(/48,210 files/);
        expect(q('[data-move-free]')?.textContent).toMatch(/812\.0 GB/);
        expect(q('[data-move-target]')?.textContent).toBe('/mnt/big/orbit');
        expect(q('[data-move-problem]')).toBeNull();
        expect((q('[data-action="move-confirm"]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('a typed destination is checked too; a problem the host names is said, and Move stays off', async () => {
        const { o, calls } = ops({ preview: { ...PREVIEW, freeBytes: 1 * GB, problem: 'This workspace needs 2.7 GB and /mnt/small has 1.0 GB free.' } });
        render(o);
        await click('[data-action="ws-move-open"]');
        await typeInto('[data-move-destination]', '/mnt/small');
        await click('[data-action="move-check"]');
        await until(() => q('[data-move-problem]') !== null);
        expect(calls).toEqual(['preview /mnt/small']);
        expect(q('[data-move-problem]')?.textContent).toMatch(/needs 2\.7 GB/);
        expect((q('[data-action="move-confirm"]') as HTMLButtonElement).disabled).toBe(true);
    });
});

describe('moving', () => {
    it('Move starts it on the host, then each step shows until it is done: where it is now, where the old folder went', async () => {
        const { o, calls } = ops({
            statuses: [
                status({ phase: 'draining', copied: { files: 0, bytes: 0 } }),
                status({ phase: 'copying' }),
                status({ phase: 'verifying', copied: { files: 48_210, bytes: Math.round(2.5 * GB) } }),
                status({ phase: 'done', copied: { files: 48_210, bytes: Math.round(2.5 * GB) }, trashedTo: '/srv/work/.trash/genie-1-abcdef/item', endedAt: 1 }),
            ],
        });
        render(o, async () => '/mnt/big');
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-size]') !== null);
        await click('[data-action="move-confirm"]');
        expect(calls).toContain('start /mnt/big');
        await until(() => q('[data-move-progress]') !== null);
        expect(q('[data-move-step="copying"]')).not.toBeNull();
        expect(q('[data-move-step="trashing"]')).not.toBeNull();
        await until(() => q('[data-move-done]') !== null);
        expect(q('[data-move-done]')?.textContent).toMatch(/\/mnt\/big\/orbit/);
        expect(q('[data-move-done]')?.textContent).toMatch(/\/srv\/work\/\.trash\/genie-1-abcdef\/item/);
        expect(q('[data-move-step="copying"]')?.getAttribute('data-state')).toBe('done');
    });

    it('while copying, it says how much of how much', async () => {
        const { o } = ops({ statuses: [status({ phase: 'copying' })] });
        render(o, async () => '/mnt/big');
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-size]') !== null);
        await click('[data-action="move-confirm"]');
        await until(() => q('[data-move-step="copying"]')?.getAttribute('data-state') === 'active');
        expect(q('[data-move-progress]')?.textContent).toMatch(/1\.3 GB of 2\.5 GB/);
        expect(q('[data-move-progress]')?.getAttribute('data-move-phase')).toBe('copying');
    });

    it('a move that fails says why, and that the workspace stayed where it was', async () => {
        const { o } = ops({ statuses: [status({ phase: 'failed', error: 'ENOSPC: no space left on device. The workspace stays at /srv/work/orbit.', endedAt: 1 })] });
        render(o, async () => '/mnt/big');
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-size]') !== null);
        await click('[data-action="move-confirm"]');
        await until(() => q('[data-move-failed]') !== null);
        expect(q('[data-move-failed]')?.textContent).toMatch(/ENOSPC/);
        expect(q('[data-move-failed]')?.textContent).toMatch(/\/srv\/work\/orbit/);
    });

    it('a start the host refuses is said in its words, and nothing runs', async () => {
        const { o } = ops({ start: { ok: false, reason: 'A move of this workspace is already running.' } });
        render(o, async () => '/mnt/big');
        await click('[data-action="ws-move-open"]');
        await click('[data-action="move-browse"]');
        await until(() => q('[data-move-size]') !== null);
        await click('[data-action="move-confirm"]');
        await until(() => q('[data-move-problem]') !== null);
        expect(q('[data-move-problem]')?.textContent).toMatch(/already running/);
        expect(q('[data-move-progress]')).toBeNull();
    });
});
