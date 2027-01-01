// @vitest-environment happy-dom
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { needsYouCount, type DeckItem } from '../src/core/deck.js';
import { memoryPair } from '../src/core/line-transport.js';
import { dismissMainError, MainErrorBook, retryHostCopy } from '../src/core/main-errors.js';
import { inMemoryPair, LOCAL_EVENTS, parseMessage, transportHub, type ClientTransport, type PreAuth, type ServerConnection, type ServerTransport, type WireMessage } from '../src/core/remote-protocol.js';
import type { RendererNotice } from '../src/core/renderer-notice.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { buildHostApi, type HostApiDeps } from '../src/main/host-api.js';
import { ProtocolTunnels, type TunnelEvent } from '../src/main/protocol-tunnels.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { ERRORS_SAID_EVERY_MS, sayErrors } from '../src/main/window-errors.js';
import { tunnelDoor, tunnelLinkOf } from '../src/main/window-tunnel.js';
import { NoticeToastStack, useNoticeToasts } from '../src/renderer/components/NoticeToasts.js';

/**
 * WHAT GENIE'S WINDOW RECORDS OF ITS OWN IS DRAWN (Tynn #1361), over the whole way: the book in the window's process, its
 * tunnel, genie-host's connection for that window, the snapshot the page is given, and the notice drawn from it. Nothing on
 * the way is handed in by the test. Since genie-host serves the page (2026-11-19) the book was kept and never sent.
 */
const TOKEN = 'e'.repeat(64);
const MAIN: PreAuth = { kind: 'local', label: 'this Genie window', isOwner: true, workspaceId: null, readonly: false, window: 'main' };
const FROM_HOST: DeckItem = { id: 'genie:limit-alert:one', source: 'genie', notice: 'info', agentId: null, agentName: null, workspaceId: null, title: 'The host’s own notice', blocking: false, priority: 'normal', at: 1, answer: { kind: 'inline', options: [{ id: 'dismiss', label: 'Dismiss', tone: 'neutral' }] }, forwardedFrom: null };
const PAGE_BACK: RendererNotice = { at: 1_700_000_000_000, reason: 'oom', rendererMb: 2048, reloads: 1 };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };
const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });

/** A genie-host from before this: it reads the page's notice out of what a window says, and closes on what it does not know. */
class OlderTunnels extends ProtocolTunnels {
    override receive(owner: string, op: unknown, tunnel: unknown, payload: unknown, send: (event: TunnelEvent) => void): void {
        if (op !== 'notice') return super.receive(owner, op, tunnel, payload, send);
        const v = (payload ?? {}) as Partial<RendererNotice>;
        super.receive(owner, op, tunnel, typeof v.at === 'number' ? { at: v.at, reason: v.reason, rendererMb: v.rendererMb, reloads: v.reloads } : null, send);
    }
}

async function machine(book: MainErrorBook, options: { older?: boolean; olderWindow?: boolean; notice?: RendererNotice | null } = {}) {
    let push: ((s: unknown) => void) | null = null;
    const relay: ((c: ServerConnection) => void)[] = [];
    const snapshot = () => ({ agents: [], workspaces: [], deckItems: [FROM_HOST], signals: {} });
    const none = () => () => {};
    const said = { onNotice: () => { push?.(snapshot()); } };
    const tunnels = options.older ? new OlderTunnels(said) : new ProtocolTunnels(said);
    const hub = transportHub(tunnels);
    hub.add({ onConnection: (cb) => { relay.push(cb); return () => {}; } });
    const alone = buildHostApi({
        snapshot, subscribeSnapshot: (l: (s: unknown) => void) => { push = l; return () => { push = null; }; }, subscribeAgentRecords: none, find: () => null, detailFor: () => null, cwdFor: () => '/w',
        host: { subscribe: none }, terminals: { onData: none, onExit: none, list: () => [] }, features: {}, updates: null, workspaceOps: {}, agentOps: {},
    } as unknown as HostApiDeps);
    const home = await mkdtemp(join(tmpdir(), 'genie-1361-'));
    const access = await RemoteAccessHost.open({ home, hostName: 'box', api: hostRemoteApi({ hostName: 'box', own: {}, alone, workspaceOfAgent: () => null }), transport: hub, now: () => 1_000_000, localSnapshot: (id) => tunnels.windowSnapshotOf(id) });
    cleanups.push(async () => { await access.close(); await rm(home, { recursive: true, force: true }); });

    const server = new SessionEngineServer({ token: TOKEN, build: 't', protocol: tunnels });
    const [hostSide, windowSide] = memoryPair();
    server.accept(hostSide, { local: true });
    const client = new SessionEngineClient({});
    expect(await client.connect(windowSide, TOKEN)).toMatchObject({ ok: true });
    cleanups.push(() => windowSide.close());

    const doors = new Set<(c: ServerConnection) => void>();
    const door: ServerTransport = { onConnection: (l) => { doors.add(l); return () => { doors.delete(l); }; } };
    // Which connection is the main window's is known by its place here, as main.ts knows it by the window that opened it.
    const mains = new Set<string>();
    const bridge = tunnelDoor(door, tunnelLinkOf(client), {
        notice: (id) => (mains.has(id) ? options.notice ?? null : null),
        ...(options.olderWindow ? {} : { errors: (id: string) => (mains.has(id) ? book.deckItems() : []) }),
    });
    cleanups.push(() => bridge.dispose());
    cleanups.push(sayErrors(book, () => bridge.refreshWindow()));

    const open = async (preAuth: PreAuth, main: boolean) => {
        const pair = inMemoryPair();
        // The window's own door reads its connection's id out of the welcome as it passes it on (main/local-protocol-door.ts).
        const send = (text: string): void => {
            const r = parseMessage(text);
            if (main && r.ok && r.message.kind === 'welcome') mains.add(r.message.connectionId);
            pair.server.send(text);
        };
        for (const l of doors) l({ ...pair.server, send, remoteAddress: 'local-window', preAuth });
        const page = listen(pair.client);
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'local' }, label: 'this Genie window' }));
        await settle();
        return page;
    };
    return {
        mainWindow: () => open(MAIN, true),
        otherWindow: () => open({ ...MAIN, window: 'remote' }, false),
        otherMachine: async () => {
            const pair = inMemoryPair();
            for (const cb of relay) cb({ ...pair.server, remoteAddress: 'relay:Work laptop', preAuth: { label: 'Work laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false } });
            const page = listen(pair.client);
            pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: 'relay' }, label: 'Work laptop' }));
            await settle();
            return page;
        },
    };
}

function listen(t: ClientTransport) {
    const frames: WireMessage[] = [];
    let closed = false, id = 0;
    t.onMessage((text) => {
        const r = parseMessage(text);
        if (!r.ok) return;
        frames.push(r.message);
    });
    t.onClose(() => { closed = true; });
    return {
        closed: () => closed,
        close: () => t.close(),
        /** The Deck as the page reads it when it opens. */
        read: async (): Promise<DeckItem[]> => {
            const call = ++id;
            t.send(JSON.stringify({ kind: 'call', id: call, method: 'snapshot', args: [] }));
            await settle();
            return ((frames.find((f) => f.kind === 'result' && f.id === call) as { value?: { deckItems?: DeckItem[] } } | undefined)?.value?.deckItems) ?? [];
        },
        /** The Deck as it was last pushed to the page. */
        pushed: (): DeckItem[] => (frames.filter((f) => f.kind === 'event' && f.channel === LOCAL_EVENTS.snapshot).at(-1) as { payload: { snapshot: { deckItems: DeckItem[] } } } | undefined)?.payload.snapshot.deckItems ?? [],
        everything: () => JSON.stringify(frames),
    };
}

// What the page draws of it, and the presses, answered as main.ts answers them.
let host: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const BOARD: ReadonlySet<string> = new Set();
let answered: Promise<unknown>[] = [];
function Notices({ items, ports, dnd }: { items: readonly DeckItem[]; ports: DeckAnswerPorts; dnd: boolean }) {
    const { view, expand } = useNoticeToasts(items, BOARD, dnd, () => {});
    const press = (item: DeckItem, optionId: string) => { answered.push(answerDeck({ kind: 'deck.answer', item: { id: item.id } as DeckItem, optionId }, ports).then(() => null, (e: Error) => e.message)); };
    return <NoticeToastStack view={view} onExpand={expand} row={{ answering: null, onAnswer: press, onOpenItem: () => {}, formRefusal: null, focusId: null, focusRef: createRef<HTMLDivElement>(), now: 1 }} />;
}
const draw = (items: readonly DeckItem[], ports: DeckAnswerPorts, dnd = false): void => { act(() => root.render(<Notices items={items} ports={ports} dnd={dnd} />)); };
const cards = () => [...host.querySelectorAll('[data-notice-toast]')].map((el) => el.textContent ?? '');
const press = async (label: string): Promise<unknown> => {
    answered = [];
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
    expect(button, `the button ${label}`).toBeDefined();
    act(() => { button!.click(); });
    const said = await answered[0];
    await settle();
    return said;
};
const portsOf = (book: MainErrorBook, more: Partial<NonNullable<DeckAnswerPorts['mainErrors']>> = {}): DeckAnswerPorts => ({
    deckItems: () => [FROM_HOST], mainErrors: { deckItems: () => book.deckItems(), dismiss: (id: string) => dismissMainError(book, id, async () => {}), ...more },
} as unknown as DeckAnswerPorts);
const mine = (items: readonly DeckItem[]) => items.filter((i) => i.id !== FROM_HOST.id);

describe('an error Genie’s window survived is drawn in that window', () => {
    it('at once, with its buttons, beside the host’s own notices', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book)).mainWindow();
        expect(mine(await page.read())).toEqual([]);
        book.record('uncaught-exception', new Error('write EPIPE'));
        await settle();
        const ports = portsOf(book);
        draw(page.pushed(), ports);
        expect(cards()).toHaveLength(2);
        expect(cards().some((c) => c.includes('Genie recovered from an internal error.'))).toBe(true);
        expect(cards().some((c) => c.includes('The host’s own notice'))).toBe(true);
        for (const label of ['Open the log', 'Report', 'Dismiss']) expect([...host.querySelectorAll('button')].map((b) => b.textContent?.trim())).toContain(label);
    });

    it('one from before the window was open is there when it opens', async () => {
        const book = new MainErrorBook();
        book.record('unhandled-rejection', 'too early');
        const page = await (await machine(book)).mainWindow();
        expect(mine(await page.read()).map((i) => i.title)).toEqual(['Genie recovered from an internal error.']);
    });

    it('again and again it is one, with how often', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book)).mainWindow();
        const same = new Error('write EPIPE');
        for (let n = 0; n < 3; n++) book.record('uncaught-exception', same);
        await new Promise((r) => setTimeout(r, ERRORS_SAID_EVERY_MS + 50));
        await settle();
        expect(mine(page.pushed())).toHaveLength(1);
        expect(mine(page.pushed())[0]!.detail).toContain('This happened 3 times.');
    });

    it('one that needs the person waits behind the count under Do Not Disturb, and counts', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book)).mainWindow();
        const before = needsYouCount(await page.read());
        book.record('host-copy', new Error('no space left'));
        await settle();
        draw([], portsOf(book), true);
        draw(page.pushed(), portsOf(book), true);
        expect(cards()).toEqual([]);
        expect(host.querySelector('[data-notice-more]')?.getAttribute('data-notice-more')).toBe('1');
        expect(needsYouCount(page.pushed())).toBe(before + 1);
    });

    it('nobody else has it: another window of this machine and another machine see the host’s own notices alone', async () => {
        const book = new MainErrorBook();
        const m = await machine(book);
        const page = await m.mainWindow(), other = await m.otherWindow(), away = await m.otherMachine();
        book.record('uncaught-exception', new Error('mine alone'));
        await settle();
        // CONTROL in the same run: the main window has it.
        expect(mine(await page.read())).toHaveLength(1);
        for (const one of [other, away]) {
            expect((await one.read()).map((i) => i.id)).toEqual([FROM_HOST.id]);
            expect(one.everything()).not.toContain('genie:main-error:');
        }
    });

    it('a window that connects again has each once; one put away meanwhile stays away', async () => {
        const book = new MainErrorBook();
        const m = await machine(book);
        const first = await m.mainWindow();
        book.record('uncaught-exception', new Error('stays'));
        const away = book.record('unhandled-rejection', new Error('goes')).error.id;
        await new Promise((r) => setTimeout(r, ERRORS_SAID_EVERY_MS + 50));
        await settle();
        expect(mine(await first.read())).toHaveLength(2);
        first.close();
        await settle();
        book.dismiss(away);
        const again = await m.mainWindow();
        const items = mine(await again.read());
        expect(items).toHaveLength(1);
        expect(items[0]!.id).not.toBe(away);
    });
});

describe('a copy of the host that could not be made', () => {
    it('is drawn with Try again: it fails once and says so, then works, and Dismiss clears it', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book)).mainWindow();
        const tries: (string | null)[] = ['still no space', null];
        const ports = portsOf(book, { retryHostCopy: (id) => retryHostCopy(book, id, async () => tries.shift() ?? null) });
        book.record('host-copy', new Error('no space left'));
        await settle();
        const show = async () => { await new Promise((r) => setTimeout(r, ERRORS_SAID_EVERY_MS + 50)); await settle(); draw(page.pushed(), ports); };
        draw(page.pushed(), ports);
        expect(cards().some((c) => c.includes('Genie could not copy its background host'))).toBe(true);
        expect(await press('Try again')).toContain('Genie still could not make the copy.');
        await show();
        expect(mine(page.pushed())).toHaveLength(1);
        expect(mine(page.pushed())[0]!.detail).toBe('still no space');
        expect(await press('Try again')).toBeNull();
        await show();
        expect(cards().some((c) => c.includes('Genie’s copy of its background host is made.'))).toBe(true);
        book.dismiss(mine(page.pushed())[0]!.id);
        await show();
        expect(mine(page.pushed())).toEqual([]);
        expect(cards()).toHaveLength(1);
    });
});

describe('a window and a host of different builds', () => {
    it('a host from before this keeps the window connected, with the page’s notice and without the errors', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book, { older: true, notice: PAGE_BACK })).mainWindow();
        book.record('uncaught-exception', new Error('not known there'));
        await settle();
        expect((await page.read()).map((i) => i.id)).toEqual([FROM_HOST.id]);
        expect(page.closed()).toBe(false);
        expect(page.everything()).toContain('"reason":"oom"');
    });

    it('a window from before this works with a host of now as it did', async () => {
        const book = new MainErrorBook();
        const page = await (await machine(book, { olderWindow: true, notice: PAGE_BACK })).mainWindow();
        book.record('uncaught-exception', new Error('never said'));
        await settle();
        expect((await page.read()).map((i) => i.id)).toEqual([FROM_HOST.id]);
        expect(page.closed()).toBe(false);
        expect(page.everything()).toContain('"reason":"oom"');
    });
});

describe('what genie-host takes from a window', () => {
    /** One tunnel, bound, that says `errors`; what the window's snapshot is then given. */
    const taken = (errors: unknown, window = 'main'): DeckItem[] => {
        const tunnels = new ProtocolTunnels();
        tunnels.onConnection((c) => { c.send(JSON.stringify({ kind: 'welcome', connectionId: 'rc_1' })); });
        tunnels.receive('w', 'open', 't1', { window, label: 'x' }, () => {});
        tunnels.receive('w', 'notice', 't1', { errors }, () => {});
        return ((tunnels.windowSnapshotOf('rc_1') as { deckItems?: DeckItem[] } | null)?.deckItems) ?? [];
    };
    const good = (): DeckItem => { const b = new MainErrorBook(); b.record('uncaught-exception', new Error('x')); return b.deckItems()[0]!; };

    it('an error of Genie’s own, as it was said', () => {
        const one = good();
        expect(taken([one])).toEqual([one]);
    });

    it('nothing under another name, for an agent, or of another shape', () => {
        expect(taken([{ ...good(), id: 'todo_1' }, { ...good(), title: 7 }, { ...good(), at: 'soon' }, { ...good(), answer: { kind: 'form' } }, null, 'x', good()])).toHaveLength(1);
        expect(taken([{ ...good(), agentId: 'a_1', source: 'agent-question' }]).map((i) => [i.agentId, i.source])).toEqual([[null, 'genie']]);
        expect(taken('all of them')).toEqual([]);
    });

    it('nothing from a window that shows another machine', () => {
        expect(taken([good()], 'remote')).toEqual([]);
        // CONTROL: the main window's is taken.
        expect(taken([good()])).toHaveLength(1);
    });

    it('no more than the book holds, and no longer than a notice is', () => {
        const many = Array.from({ length: 60 }, (_, n) => ({ ...good(), id: `genie:main-error:${n}` }));
        expect(taken(many)).toHaveLength(21);
        const long = taken([{ ...good(), title: 't'.repeat(100_000), detail: 'd'.repeat(100_000) }])[0]!;
        expect(long.title.length).toBeLessThanOrEqual(2_000);
        expect(long.detail!.length).toBeLessThanOrEqual(4_000);
    });
});

describe('an error that comes very fast', () => {
    it('is said a few times a second, and the last state is always said', () => {
        const book = new MainErrorBook();
        let now = 0;
        const waiting: { at: number; fn: () => void }[] = [];
        const heard: number[] = [];
        sayErrors(book, () => { heard.push(book.list()[0]?.count ?? 0); }, { now: () => now, schedule: (ms, fn) => { const one = { at: now + ms, fn }; waiting.push(one); return () => { waiting.splice(waiting.indexOf(one), 1); }; } });
        const same = new Error('write EPIPE');
        for (let n = 0; n < 1_000; n++) { now += 1; for (const w of waiting.filter((x) => x.at <= now)) { waiting.splice(waiting.indexOf(w), 1); w.fn(); } book.record('uncaught-exception', same); }
        for (const w of waiting.splice(0)) { now = w.at; w.fn(); }
        expect(heard[0]).toBe(1);
        expect(heard.length).toBeLessThanOrEqual(1_000 / ERRORS_SAID_EVERY_MS + 2);
        expect(heard.at(-1)).toBe(1_000);
    });

    it('and one that cannot be said raises no error of its own', () => {
        const book = new MainErrorBook();
        let tried = 0;
        const later: (() => void)[] = [];
        sayErrors(book, () => { tried++; throw new Error('the link is gone'); }, { now: () => 0, schedule: (_ms, fn) => { later.push(fn); return () => {}; } });
        book.record('uncaught-exception', new Error('a'));
        book.record('uncaught-exception', new Error('b'));
        expect(() => { for (const fn of later) fn(); }).not.toThrow();
        expect(tried).toBe(2);
    });
});
