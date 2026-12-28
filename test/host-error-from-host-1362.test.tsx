// @vitest-environment happy-dom
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { parseHostRecord, type HostRecord } from '../src/core/engine-protocol.js';
import { inMemoryPair, type ServerConnection, type ServerTransport } from '../src/core/remote-protocol.js';
import { connectSocket } from '../src/main/engine-launch.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { tunnelDoor, tunnelLinkOf } from '../src/main/window-tunnel.js';
import { NoticeToastStack, useNoticeToasts } from '../src/renderer/components/NoticeToasts.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';

/**
 * AN ERROR IN GENIE-HOST IS SHOWN TO THE PERSON (Tynn #1362), over the whole way: the real genie-host in its own process, an error
 * nothing caught in it, its own handler, and the notice the main window draws. Before this it was a line in the host's log.
 *
 * Runs on the test machines (it starts a process); never on the owner's desktop.
 */
const TSX = import.meta.resolve('tsx');
const PRIVATE = ['private-folder-1362', 'token-1362-abcdef'];
const MESSAGE = `cannot write /home/someone/${PRIVATE[0]}/notes.txt with ${PRIVATE[1]}`;
const TITLE = 'Genie’s background host recovered from an internal error.';
let home: string, host: ChildProcess, record: HostRecord, hostLog = '';
const closing: (() => void)[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | null | false> | T | null | false, ms = 20_000): Promise<T> {
    const deadline = Date.now() + ms;
    for (;;) {
        const v = await fn();
        if (v) return v;
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await sleep(100);
    }
}
const raise = (how: 'throw' | 'reject', message: string, times = 1) => { host.stdin!.write(`${JSON.stringify({ how, message, times })}\n`); };

beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie-1362-'));
    await mkdir(join(home, 'runtime'), { recursive: true });
    await writeFile(join(home, 'runtime', 'workspaces.json'), '[]');
    host = spawn(process.execPath, ['--import', TSX, '--import', pathToFileURL(resolve('test/fixtures/raise-in-host.mjs')).href, 'src/main/genie-host.ts'], {
        env: { ...process.env, GENIE_HOME: home, GENIE_HOST_BUILD: '2.0.0-beta.70+t', GENIE_HOST_IDLE_MS: '600000', GENIE_SPAWN_HOST_ENTRY: resolve('src/main/spawn-host.ts') },
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    host.stdout!.on('data', (d) => { hostLog += String(d); });
    host.stderr!.on('data', (d) => { hostLog += String(d); });
    record = await until('host.json', async () => { const r = parseHostRecord(await readFile(join(home, 'runtime', 'host.json'), 'utf8').catch(() => null)); return r && r.pid === host.pid ? r : null; }, 120_000);
    // No window has connected yet: this one waits in the host.
    raise('throw', MESSAGE);
    await until('the error in the log', () => hostLog.includes(MESSAGE));
}, 180_000);
afterAll(async () => {
    for (const c of closing.reverse()) c();
    if (host?.exitCode === null) { host.kill('SIGKILL'); await new Promise((r) => host.once('exit', r)); }
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** This computer's main window, as main.ts and its page open it: the engine's link, the tunnel, and the page's own connection. */
async function mainWindow(): Promise<{ page: RemoteClient; everything: () => string; deck: () => Promise<DeckItem[]> }> {
    const transport = await connectSocket(record.endpoint);
    closing.push(() => transport.close());
    const engine = new SessionEngineClient({ env: () => ({ ...process.env }) });
    expect(await engine.connect(transport, (await readFile(join(home, 'runtime', 'host.token'), 'utf8')).trim())).toMatchObject({ ok: true });
    const doors = new Set<(c: ServerConnection) => void>();
    const door: ServerTransport = { onConnection: (l) => { doors.add(l); return () => { doors.delete(l); }; } };
    const bridge = tunnelDoor(door, tunnelLinkOf(engine));
    closing.push(() => bridge.dispose());
    const pair = inMemoryPair();
    let sent = '';
    for (const l of doors) l({ ...pair.server, send: (text) => { sent += text; pair.server.send(text); }, remoteAddress: 'local-window', preAuth: { kind: 'local', label: 'this Genie window', isOwner: true, workspaceId: null, readonly: false, window: 'main' } });
    // As renderer/local-session.ts connects.
    const page = connectRemote(pair.client, { kind: 'local' }, 'this window', { elevationPrompt: true });
    expect(await page.ready).toMatchObject({ ok: true });
    return { page, everything: () => sent, deck: async () => [...((await page.bridge.snapshot()).deckItems ?? [])] };
}
const shown = (items: readonly DeckItem[]) => items.filter((i) => i.source === 'genie' && i.title === TITLE);

const NOBODY: ReadonlySet<string> = new Set();
function Notices({ items }: { items: readonly DeckItem[] }) {
    const { view, expand } = useNoticeToasts(items, NOBODY, false, () => {});
    return <NoticeToastStack view={view} onExpand={expand} row={{ answering: null, onAnswer: () => {}, onOpenItem: () => {}, formRefusal: null, focusId: null, focusRef: createRef<HTMLDivElement>(), now: 1 }} />;
}

describe('an error genie-host survived', () => {
    it('raised with no window open, is drawn in the main window when it opens, and nothing of the error is said', async () => {
        const w = await mainWindow();
        await until('the error in the window', async () => shown(await w.deck()).length === 1);
        const items = shown(await w.deck());
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const el = document.body.appendChild(document.createElement('div'));
        const root: Root = createRoot(el);
        act(() => root.render(<Notices items={items} />));
        const card = el.querySelector('[data-notice-toast]');
        expect(card?.getAttribute('data-notice-class')).toBe('info');
        expect(card?.textContent).toContain(TITLE);
        expect([...card!.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(['Open the log', 'Report', 'Dismiss']));
        act(() => root.unmount()); el.remove();
        // CONTROL: the log has it whole, and the window was told of it.
        expect(hostLog).toContain(MESSAGE);
        expect(w.everything()).toContain(TITLE);
        for (const word of PRIVATE) expect(w.everything()).not.toContain(word);
    }, 60_000);

    it('raised again and again, is one, with how often; the host goes on; Dismiss clears it', async () => {
        const w = await mainWindow();
        const pushed: DeckItem[][] = [];
        let last = Date.now();
        closing.push(w.page.bridge.subscribe((s) => { pushed.push([...(s.deckItems ?? [])]); last = Date.now(); }));
        // A host that just started sends for reasons of its own, which would carry the error too: only once it is quiet is a push about it.
        await until('the host to be quiet', () => Date.now() - last > 2_000, 40_000);
        raise('reject', `again ${MESSAGE}`, 5);
        // Pushed to an open window: it asks for nothing.
        const five = await until('five of them pushed', () => shown(pushed.at(-1) ?? []).find((i) => i.detail?.includes('This happened 5 times.')) ?? null, 3_000);
        expect(shown(await w.deck())).toHaveLength(2);
        expect(host.exitCode).toBeNull();
        await w.page.bridge.features.act({ kind: 'deck.answer', item: five, optionId: 'dismiss' });
        expect(shown(await w.deck()).map((i) => i.id)).not.toContain(five.id);
        expect(shown(await w.deck())).toHaveLength(1);
        for (const word of PRIVATE) expect(w.everything()).not.toContain(word);
    }, 90_000);
});
