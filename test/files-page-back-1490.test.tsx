// @vitest-environment happy-dom
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FilesHost } from '../src/main/files-host.js';
import { FilesWatchHub } from '../src/main/files-watch-hub.js';
import { workerWatchSource } from '../src/main/files-watch-worker.js';
import { HOST_LOCAL_OWNER, hostFilesWatch } from '../src/main/host-local-watches.js';
import { LocalFilesWatches } from '../src/main/local-files-watches.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { localFilesWatchClient } from '../src/renderer/local-files-watch-client.js';

/**
 * AN OPEN FILES PAGE SHOWS A FOLDER THAT IS BACK BY ITSELF (Tynn #1490). The files in it were there before it was watched, so none of
 * them says anything. Everything here is the real thing from the watch on a real folder to the page; only the wire between is a call.
 */
registerAppIcons();
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let dir = '', end: (() => void)[] = [];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); dir = mkdtempSync(join(tmpdir(), 'genie-page-back-')); });
afterEach(() => { for (const f of end.splice(0).reverse()) f(); document.body.innerHTML = ''; rmSync(dir, { recursive: true, force: true }); });

/** Windows refuses to move a folder while anybody has something in it open, a virus scanner too. It is let go of soon; one held for good still fails here. */
const move = (from: string, to: string) => vi.waitFor(() => { renameSync(from, to); }, { timeout: 4_000, interval: 50 });

async function page(at: string, routeFile?: string) {
    let path = at;
    const workspace = () => ({ id: 'shop', path });
    const disk = new FilesHost({ workspace, agentsOf: () => [], eventsOf: () => [] });
    let hub: FilesWatchHub | null = null;
    const watches = hostFilesWatch({ hub: () => hub, workspace, recordDiskChanges: (id, changes) => disk.recordDiskChanges(id, changes) });
    hub = new FilesWatchHub({ source: workerWatchSource({ againMs: 50 }), send: (_owner, event) => watches.deliver(event), workspacePath: () => path });
    const views = new LocalFilesWatches(watches.port), wire = new Set<(push: unknown) => void>();
    watches.port.subscribe((event) => { const push = views.event(event); if (push) for (const w of wire) w(JSON.parse(JSON.stringify(push))); });
    const client = localFilesWatchClient({
        read: async <T,>(method: string, ...args: unknown[]) => (method === 'files.watch' ? await views.watch(args[0], args[1], args[2]) : method === 'files.unwatch' ? views.unwatch(args[0]) : views.state(args[0])) as T,
        decode: async <T,>(result: unknown) => result as T,
        on: (listener) => { wire.add(listener); return () => { wire.delete(listener); }; },
        refusal: (reason) => { throw new Error(reason); },
    });
    const files = { ...NO_FILES, children: (id: string, folder: string) => disk.children(id, folder), open: (id: string, file: string) => disk.open(id, file), ...client.files } as unknown as GenieBridge['files'];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    await act(async () => { root.render(<FilesPanelContainer workspace={{ id: 'shop', path }} files={files} pinned={false} onClose={() => {}} {...(routeFile ? { routeFile } : {})} />); });
    end.push(() => { act(() => root.unmount()); client.dispose(); views.dispose(); hub!.close(); });
    const soon = (check: () => void) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); check(); }, { timeout: 4_000, interval: 30 });
    return {
        host, soon, hub, asked: HOST_LOCAL_OWNER,
        shows: (name: string) => host.textContent!.includes(name),
        text: () => host.querySelector<HTMLTextAreaElement>('[data-file-column] textarea')?.value ?? null,
        locatedAt: (to: string) => { path = to; hub!.visibilityChanged(); },
    };
}

describe('an open Files page', () => {
    it('ITS FOLDER WAS GONE WHEN IT WAS OPENED and is back: what is in it is listed, with nothing pressed', async () => {
        const place = join(dir, 'shop');
        const p = await page(place);
        await new Promise((r) => setTimeout(r, 200));
        expect(p.shows('kept.txt')).toBe(false);
        // Moved there whole, as a drive that is plugged in again: its files are older than the watch.
        mkdirSync(join(dir, 'aside'));
        writeFileSync(join(dir, 'aside', 'kept.txt'), 'kept');
        utimesSync(join(dir, 'aside', 'kept.txt'), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
        await move(join(dir, 'aside'), place);
        await p.soon(() => expect(p.shows('kept.txt')).toBe(true));
    });

    it('ITS FOLDER WENT AWAY WHILE IT WAS OPEN and is back: listed again, and the open file is read again', async () => {
        const place = join(dir, 'shop'), aside = join(dir, 'aside');
        mkdirSync(place);
        writeFileSync(join(place, 'kept.txt'), 'before');
        const p = await page(place, 'kept.txt');
        await p.soon(() => { expect(p.shows('kept.txt')).toBe(true); expect(p.text()).toBe('before'); });
        await new Promise((r) => setTimeout(r, 300));
        await move(place, aside);
        await p.soon(() => expect(p.text()).toBeNull());
        writeFileSync(join(aside, 'kept.txt'), 'changed elsewhere');
        writeFileSync(join(aside, 'more.txt'), 'new');
        await move(aside, place);
        await p.soon(() => { expect(p.shows('more.txt')).toBe(true); expect(p.text()).toBe('changed elsewhere'); });
    });

    it('IT WAS LOCATED SOMEWHERE ELSE: the page shows what is there', async () => {
        const elsewhere = join(dir, 'elsewhere');
        mkdirSync(elsewhere);
        writeFileSync(join(elsewhere, 'kept.txt'), 'kept');
        const p = await page(join(dir, 'shop'));
        await new Promise((r) => setTimeout(r, 200));
        expect(p.shows('kept.txt')).toBe(false);
        p.locatedAt(elsewhere);
        await p.soon(() => expect(p.shows('kept.txt')).toBe(true));
        expect(existsSync(join(dir, 'shop'))).toBe(false);
    });
});
