// @vitest-environment happy-dom
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendGrace, type HeldSend } from '../src/core/send-grace.js';
import { NO_ANSWER, NOT_GONE, UnsentKeeper, type UnsentPort } from '../src/core/unsent.js';
import { UnsentStore } from '../src/main/unsent-store.js';
import { browserUnsent, type TabLocks } from '../src/renderer/unsent-device.js';

/**
 * TYPED TEXT IS NEVER LOST (Tynn #1718): from the press until its host has it, or the person takes it away, a message is on this device's
 * disk. The page goes at every point of that way here, without a word of warning, and the next one is looked at.
 */
let home: string, said: string[], open: Set<number>;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-unsent-')); said = []; open = new Set([1]); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });
const disk = (): UnsentStore => UnsentStore.open(home, { log: (line) => said.push(line), open: (w) => open.has(w) });
/** A window's own door to the disk, as main and its preload are. */
const portOf = (store: UnsentStore, window = 1): UnsentPort => ({
    take: async (machine) => structuredClone(store.take(machine, window)), save: (machine, m) => { store.save(machine, structuredClone(m), window); }, drop: (machine, id) => { store.drop(machine, id); },
    putFile: (bytes) => store.putFile(bytes), readFile: (kept) => store.readFile(kept),
});
/** What went without anybody's press. */
const byItself: string[] = [];
const page = (port: UnsentPort, machine = '') => { const keep = new UnsentKeeper(port, machine), sends = new SendGrace((h) => { byItself.push(h.text); }, { keep, machine }); return { keep, sends, load: async () => { const back = await keep.load(); sends.restore(back.sends); return back; } }; };
const never = () => new Promise<never>(() => {});
const FILE = () => ({ id: 'f1', name: 'plan.txt', type: 'text/plain', bytes: 7, file: new File(['made up'], 'plan.txt', { type: 'text/plain' }) });
const states = (sends: SendGrace) => sends.held().map((h) => [h.text, h.stage, h.reason, h.unknown === true]);
/** Genie is opened again: another process, another window. */
const again = async (machine = '') => { open.clear(); open.add(2); const p = page(portOf(disk(), 2), machine); const back = await p.load(); return { ...p, back }; };

describe('the page goes, and the message is there again with what is known of it', () => {
    it('in the seconds it can be taken back: it was not sent, and is not sent by itself', async () => {
        const { sends } = page(portOf(disk()));
        sends.hold('a', 'look at the header', { deliver: never });
        byItself.length = 0;
        const next = await again();
        expect(states(next.sends)).toEqual([['look at the header', 'refused', NOT_GONE, false]]);
        next.sends.flush();
        expect(byItself).toEqual([]);
        expect(next.sends.held()[0]!.stage).toBe('refused');
    });
    it('while its files are read: the same', async () => {
        const { sends } = page(portOf(disk()));
        sends.send('a', 'with a file', { deliver: never, attachments: [FILE()] });
        expect(states((await again()).sends)).toEqual([['with a file', 'refused', NOT_GONE, false]]);
    });
    it('gone, and no answer: it may have arrived', async () => {
        const { sends } = page(portOf(disk()));
        const { id } = sends.send('a', 'did you get this', { deliver: (_h, leaves) => { leaves(); return never(); } });
        const next = await again();
        expect(states(next.sends)).toEqual([['did you get this', 'refused', NO_ANSWER, true]]);
        expect(next.sends.held()[0]!.id, 'sent again it has the same id, and a host that has it takes it once').toBe(id);
        // And once more before anything is done about it.
        expect(states((await again()).sends)).toEqual([['did you get this', 'refused', NO_ANSWER, true]]);
    });
    it('refused: with the reason, its words, its draft and its file', async () => {
        const store = disk(), { sends } = page(portOf(store));
        sends.send('a', 'the words', { attachments: [FILE()], draft: { v: 1, text: 'the words', pills: [], attachments: [] }, deliver: async () => ({ kind: 'failed', reason: 'the message is too long' }) });
        await vi.waitFor(() => expect(readdirSync(join(home, 'unsent-messages'))).toHaveLength(1));
        await vi.waitFor(() => expect(readFileSync(join(home, 'unsent-messages.json'), 'utf8')).toContain('"kept"'));
        const next = await again(), h = next.sends.held()[0]!;
        expect(states(next.sends)).toEqual([['the words', 'refused', 'the message is too long', false]]);
        expect(h.draft?.text).toBe('the words');
        expect(await h.attachments![0]!.file!.text()).toBe('made up');
        // Sent again it goes with its file, and then nothing of it is left.
        const gone = vi.fn(async (_h: HeldSend, leaves: () => void) => { leaves(); return { kind: 'sent' }; });
        expect(next.sends.sendNow(h.id, gone)).toBe(true);
        await vi.waitFor(() => expect(next.sends.held()[0]!.stage).toBe('sent'));
        expect(gone.mock.calls[0]![0].attachments![0]!.file).toBeInstanceOf(File);
        expect((await again()).sends.held()).toEqual([]);
        expect(readdirSync(join(home, 'unsent-messages'))).toEqual([]);
    });
    it('its agent did not run: it is among what the chat’s Restart sends', async () => {
        const { sends } = page(portOf(disk()));
        const { id } = sends.send('a', 'when you are up', { deliver: async () => ({ kind: 'kept' }) });
        await vi.waitFor(() => expect(sends.held()).toEqual([]));
        const next = await again();
        expect(next.back.kept).toMatchObject([{ id, chat: 'a', text: 'when you are up', attachments: [] }]);
        expect(next.sends.held()).toEqual([]);
        next.keep.gone(id);
        expect((await again()).back.kept).toEqual([]);
    });
    it('CONTROL: what its host has, what was taken back and what was removed are not there again', async () => {
        const { sends } = page(portOf(disk()));
        sends.send('a', 'one', { deliver: async () => ({ kind: 'sent' }) });
        const two = sends.hold('b', 'two'), three = sends.send('c', 'three', { deliver: async () => ({ kind: 'failed', reason: 'no' }) });
        sends.undo(two.id);
        await vi.waitFor(() => expect(sends.held('c')[0]!.stage).toBe('refused'));
        sends.undo(three.id);
        expect((await again()).sends.held()).toEqual([]);
    });
});

describe('whose it is', () => {
    it('an agent of the same name on another machine never gets it', async () => {
        const store = disk(), here = page(portOf(store)), there = page(portOf(store), 'relay:atlas');
        here.sends.send('genie', 'for this one', { deliver: async () => ({ kind: 'failed', reason: 'no' }) });
        there.sends.send('genie', 'for that one', { deliver: async () => ({ kind: 'failed', reason: 'no' }) });
        await vi.waitFor(() => expect(there.sends.held()[0]!.stage).toBe('refused'));
        expect(there.sends.held()[0]!.machine).toBe('relay:atlas');
        expect((await again()).sends.held('genie').map((h) => [h.text, h.machine])).toEqual([['for this one', '']]);
        expect((await again('relay:atlas')).sends.held('genie').map((h) => [h.text, h.machine])).toEqual([['for that one', 'relay:atlas']]);
    });
    it('what one window is sending is not unsent in another that is open, and is once that one is gone', async () => {
        const store = disk(), first = page(portOf(store, 1));
        open.add(2);
        first.sends.send('a', 'on its way', { deliver: never });
        const second = page(portOf(store, 2));
        await second.load();
        expect(second.sends.held()).toEqual([]);
        open.delete(1);
        const third = page(portOf(store, 2));
        await third.load();
        expect(third.sends.held()).toHaveLength(1);
    });
});

describe('the file', () => {
    it('is written by the time the press is over, and is the owner’s alone', () => {
        const { sends } = page(portOf(disk()));
        sends.hold('a', 'at once');
        expect(readFileSync(join(home, 'unsent-messages.json'), 'utf8')).toContain('at once');
    });
    it('one that cannot be read is set aside with its files, never written over', async () => {
        writeFileSync(join(home, 'unsent-messages.json'), '{ not json');
        const { sends } = page(portOf(disk()));
        sends.hold('a', 'new');
        const aside = readdirSync(home).find((n) => n.includes('unreadable'));
        expect(readFileSync(join(home, aside!), 'utf8')).toBe('{ not json');
        expect(said.join()).toContain('could not be read');
    });
    it('a name that is not one of its own is never read', async () => {
        writeFileSync(join(home, 'secret'), 'x');
        expect(await disk().readFile('../secret')).toBeNull();
        expect(existsSync(join(home, 'secret'))).toBe(true);
    });
});

describe('a browser’s own storage (the phone)', () => {
    beforeEach(() => { window.localStorage.clear(); });
    it('loaded again in the middle: there, by machine, with its file', async () => {
        const { sends } = page(browserUnsent(window.localStorage), 'ws://desk');
        sends.send('a', 'from the phone', { attachments: [FILE()], deliver: (_h, leaves) => { leaves(); return never(); } });
        await vi.waitFor(() => expect(Object.keys(window.localStorage).filter((k) => k.startsWith('genie.unsent-file.'))).toHaveLength(1));
        const next = page(browserUnsent(window.localStorage), 'ws://desk');
        await next.load();
        expect(states(next.sends)).toEqual([['from the phone', 'refused', NO_ANSWER, true]]);
        expect(await next.sends.held()[0]!.attachments![0]!.file!.text()).toBe('made up');
        const other = page(browserUnsent(window.localStorage), 'ws://other');
        await other.load();
        expect(other.sends.held()).toEqual([]);
        next.sends.undo(next.sends.held()[0]!.id);
        expect(window.localStorage.length).toBe(0);
    });
    it('no room for the file: the words are kept, and say that it has to be attached again when they are sent', async () => {
        const full = { ...Object.fromEntries(['getItem', 'removeItem', 'key'].map((k) => [k, (window.localStorage as unknown as Record<string, (...a: unknown[]) => unknown>)[k]!.bind(window.localStorage)])), get length() { return window.localStorage.length; },
            setItem: (k: string, v: string) => { if (k.startsWith('genie.unsent-file.')) throw new Error('QuotaExceededError'); window.localStorage.setItem(k, v); } } as unknown as Storage;
        const { sends } = page(browserUnsent(full));
        sends.send('a', 'a large photo', { attachments: [FILE()], deliver: never });
        await new Promise((r) => setTimeout(r, 10));
        const next = page(browserUnsent(full));
        await next.load();
        expect(next.sends.held()[0]).toMatchObject({ text: 'a large photo', stage: 'refused' });
        expect(next.sends.held()[0]!.attachments![0]!.file).toBeUndefined();
    });
    it('another tab that is open keeps what it is sending to itself', async () => {
        const held: string[] = [], locks: TabLocks = { request: async (name, until) => { held.push(name); await until(); }, query: async () => ({ held: held.map((name) => ({ name })) }) };
        page(browserUnsent(window.localStorage, locks)).sends.send('a', 'in the first tab', { deliver: never });
        const second = page(browserUnsent(window.localStorage, locks));
        await second.load();
        expect(second.sends.held()).toEqual([]);
        held.length = 0;
        const third = page(browserUnsent(window.localStorage, locks));
        await third.load();
        expect(third.sends.held()).toHaveLength(1);
    });
});

describe('messages to one agent leave in the order they were pressed', () => {
    const answers = new Map<string, (o: unknown) => void>();
    let left: string[];
    beforeEach(() => { answers.clear(); left = []; });
    const deliver = (h: HeldSend, leaves: () => void): Promise<unknown> => { left.push(h.text); leaves(); return new Promise((r) => { answers.set(h.text, r); }); };
    const tell = async (text: string, o: unknown = { kind: 'sent' }) => { answers.get(text)!(o); await new Promise((r) => setTimeout(r, 0)); };
    const timers = () => { const due: Array<{ fn: () => void; at: number; id: number }> = []; let now = 0, n = 0; return {
        options: { now: () => now, setTimer: (fn: () => void, ms: number) => { const t = { fn, at: now + ms, id: n++ }; due.push(t); return t; }, clearTimer: (t: unknown) => { const i = due.indexOf(t as never); if (i >= 0) due.splice(i, 1); } },
        pass: (ms: number) => { now += ms; for (const t of due.filter((x) => x.at <= now).sort((a, b) => b.id - a.id)) { if (due.includes(t)) { due.splice(due.indexOf(t), 1); t.fn(); } } },
    }; };
    it('a later text waits for an earlier file, can be taken back meanwhile, and another agent’s does not wait', async () => {
        const g = new SendGrace(() => {});
        g.send('a', 'the file', { deliver, attachments: [FILE()] });
        const second = g.send('a', 'about the file', { deliver }), third = g.send('a', 'never mind', { deliver });
        g.send('b', 'to another', { deliver });
        expect(left).toEqual(['the file', 'to another']);
        expect(g.held('a').map((h) => [h.sending, h.behind === true])).toEqual([[true, false], [false, true], [false, true]]);
        expect(g.undo(third.id)?.text).toBe('never mind');
        await tell('the file');
        expect(left).toEqual(['the file', 'to another', 'about the file']);
        expect(g.held('a').find((h) => h.id === second.id)?.sending).toBe(true);
    });
    it('the file is refused, or its row comes before its answer: what waits behind it goes', async () => {
        const g = new SendGrace(() => {});
        const file = g.send('a', 'refused file', { deliver, attachments: [FILE()] });
        g.send('a', 'one', { deliver });
        await tell('refused file', { kind: 'failed', reason: 'no' });
        expect(left).toEqual(['refused file', 'one']);
        g.sendNow(file.id);
        g.send('a', 'two', { deliver });
        expect(left).toEqual(['refused file', 'one', 'refused file']);
        g.arrived([file.id]);
        expect(left.at(-1)).toBe('two');
    });
    it('CONTROL: words alone do not wait for each other’s answer', () => {
        const g = new SendGrace(() => {});
        g.send('a', 'one', { deliver }); g.send('a', 'two', { deliver });
        expect(left).toEqual(['one', 'two']);
    });
    it('one pressed while an earlier one can still be taken back goes after it, at the same moment', () => {
        const t = timers(), g = new SendGrace(() => {}, { ...t.options, ms: 5_000 });
        g.hold('a', 'first', { deliver });
        t.pass(2_000);
        g.send('a', 'second', { deliver });
        expect(left).toEqual([]);
        t.pass(3_000);
        expect(left).toEqual(['first', 'second']);
    });
    it('Send now on a later one: what was pressed before it goes before it', () => {
        const g = new SendGrace(() => {});
        g.hold('a', 'first', { deliver });
        const later = g.hold('a', 'second', { deliver });
        g.sendNow(later.id);
        expect(left).toEqual(['first', 'second']);
    });
});

describe('taken back into a message box that is kept nowhere (a window on another computer, a phone)', () => {
    const refused = async () => {
        const p = page(portOf(disk()));
        const { id } = p.sends.send('a', 'the words', { attachments: [FILE()], deliver: async () => ({ kind: 'failed', reason: 'the message is too long' }) });
        await vi.waitFor(() => expect(p.sends.held()[0]!.stage).toBe('refused'));
        await vi.waitFor(() => expect(readdirSync(join(home, 'unsent-messages'))).toHaveLength(1));
        return { ...p, id };
    };
    it('it is out of the thread, and on the disk until the edited one is sent: the page loaded again has it, file and all', async () => {
        const { sends, id } = await refused();
        expect(sends.undo(id, () => 'box')?.text).toBe('the words');
        expect(sends.held()).toEqual([]);
        const next = await again();
        expect(states(next.sends)).toEqual([['the words', 'refused', 'the message is too long', false]]);
        expect(await next.sends.held()[0]!.attachments![0]!.file!.text()).toBe('made up');
    });
    it('so is one taken back in its five seconds, by Undo or Esc', async () => {
        const { sends } = page(portOf(disk()));
        sends.undo(sends.hold('a', 'one', { deliver: never }).id, () => 'box');
        sends.hold('a', 'two', { deliver: never });
        expect(sends.unsendLatest('a', () => 'box')?.text).toBe('two');
        expect(states((await again()).sends)).toEqual([['one', 'refused', NOT_GONE, false], ['two', 'refused', NOT_GONE, false]]);
    });
    it('the edited one was sent, or the box was emptied: it is over, and another agent’s is not', async () => {
        const { sends, id } = await refused();
        sends.undo(id, () => 'box');
        sends.undo(sends.hold('b', 'for another', { deliver: never }).id, () => 'box');
        sends.boxDone('a');
        expect(readdirSync(join(home, 'unsent-messages'))).toEqual([]);
        expect(states((await again()).sends)).toEqual([['for another', 'refused', NOT_GONE, false]]);
    });
    it('the box itself is closed: it stands in the thread again', async () => {
        const { sends, id } = await refused();
        sends.undo(id, () => 'box');
        sends.unbox();
        expect(states(sends)).toEqual([['the words', 'refused', 'the message is too long', false]]);
        expect(sends.sendNow(id)).toBe(true);
    });
});

it('its agent was deleted: what was unsent to it goes with it, wherever it stands, and no other’s', async () => {
    const { sends } = page(portOf(disk()));
    sends.send('a', 'refused', { attachments: [FILE()], deliver: async () => ({ kind: 'failed', reason: 'no' }) });
    sends.hold('a', 'waits', { deliver: never });
    sends.undo(sends.hold('a', 'in the box', { deliver: never }).id, () => 'box');
    sends.hold('b', 'another’s', { deliver: never });
    await vi.waitFor(() => expect(readdirSync(join(home, 'unsent-messages'))).toHaveLength(1));
    expect(sends.chats()).toEqual(['a', 'b']);
    sends.forget('a');
    expect(sends.chats()).toEqual(['b']);
    expect(readdirSync(join(home, 'unsent-messages'))).toEqual([]);
    expect((await again()).sends.held().map((h) => h.text)).toEqual(['another’s']);
});

it('what came from a file is read field by field: a state it does not know is one that may have gone', async () => {
    const raw = { id: 'x1', chat: 'a', text: 'kept words', state: 'later', draft: 7, files: [{ id: 3 }], seen: 'no' };
    const keep = new UnsentKeeper({ take: async () => [raw, null, { id: 'x2' }], save: () => {}, drop: () => {}, putFile: async () => null, readFile: async () => null } as UnsentPort, '');
    expect((await keep.load()).sends).toMatchObject([{ id: 'x1', text: 'kept words', stage: 'refused', unknown: true }]);
});
