import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatDraftStore } from '../src/main/chat-draft-store.js';

/*
 * THE DRAFTS OF THE CHATS, WHERE THEIR FILE CANNOT BE READ (Tynn #1847): it is the person's own, so it is not taken for none. Real folders;
 * only what another program does to the file is the test's.
 */
const held = vi.hoisted(() => ({ reads: 0, move: false, real: null as unknown as typeof import('node:fs/promises') }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    held.real = real;
    const mine = (path: unknown): boolean => String(path).endsWith('chat-drafts.json');
    const refuse = (): never => { throw Object.assign(new Error('EBUSY: held by the test'), { code: 'EBUSY' }); };
    const over = {
        readFile: async (path: never, ...rest: never[]) => { if (mine(path) && held.reads > 0) { held.reads -= 1; refuse(); } return real.readFile(path, ...rest); },
        rename: async (from: never, to: never) => { if (held.move && mine(from)) refuse(); return real.rename(from, to); },
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

const ALWAYS = 1_000_000;
let home: string;
const open = () => ChatDraftStore.open(home, { delaysMs: [1, 1, 1] });
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'genie-1847c-')); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(async () => { held.reads = 0; held.move = false; vi.restoreAllMocks(); await rm(home, { recursive: true, force: true }); });

const words = (text: string, ref?: string) => ({ v: 1 as const, text, pills: [], attachments: ref === undefined ? [] : [{ id: 'f', name: 'a.txt', type: 'text/plain', bytes: 3, ref }] });
const texts = (s: ChatDraftStore) => Object.fromEntries(Object.entries(s.all()).map(([id, d]) => [id, d.text]));
const bytes = (file: string) => held.real.readFile(file, 'utf8');
const asides = async (s: ChatDraftStore) => Promise.all((await readdir(dirname(s.file))).filter((n) => n.startsWith('chat-drafts.json.unreadable-')).map((n) => bytes(join(dirname(s.file), n))));
/** Two chats have a draft, one of them with a file. */
const before = async () => {
    const s = await open(), ref = await s.putFile(new Uint8Array([1, 2, 3]));
    await s.save('a_lark', words('to lark', ref)); await s.save('a_wren', words('to wren'));
    return { ref, was: await bytes(s.file) };
};

describe('the drafts of the chats', () => {
    it('held for a moment as Genie starts: they are read all the same', async () => {
        await before();
        held.reads = 2;
        expect(texts(await open())).toEqual({ a_lark: 'to lark', a_wren: 'to wren' });
    });

    it('held for longer: the file and what is attached stay, and a save is refused; once it is free both are kept, and what was typed or let go meanwhile is newer', async () => {
        const { ref, was } = await before();
        held.reads = ALWAYS;
        const s = await open();
        expect(texts(s)).toEqual({});
        await expect(s.save('a_lark', words('to lark, and more', ref))).rejects.toThrow(/stays as it is/);
        await expect(s.save('a_wren', null)).rejects.toThrow(/stays as it is/);
        expect([await bytes(s.file), await readdir(s.filesDir)]).toEqual([was, [ref]]);
        held.reads = 0;
        await Promise.all([s.save('a_owl', words('to owl')), s.save('a_finch', words('to finch'))]);
        const all = { a_lark: 'to lark, and more', a_owl: 'to owl', a_finch: 'to finch' };
        expect([texts(s), texts(await open()), await asides(s)]).toEqual([all, all, []]);
        expect(await s.readFile(ref)).toEqual(new Uint8Array([1, 2, 3]));
    });

    it('damaged: the file is set aside with what is attached, and the chats go on', async () => {
        const { ref } = await before(), file = (await open()).file;
        await writeFile(file, '{ not json');
        const s = await open();
        expect([texts(s), await asides(s), await readdir(s.filesDir)]).toEqual([{}, ['{ not json'], [ref]]);
        await s.save('a_owl', words('to owl'));
        expect(texts(await open())).toEqual({ a_owl: 'to owl' });
    });

    it('damaged, and it cannot be set aside: it is not written over; once it can be, it is beside its place', async () => {
        await before();
        const file = (await open()).file;
        await writeFile(file, '{ not json');
        held.move = true;
        const s = await open();
        await expect(s.save('a_owl', words('to owl'))).rejects.toThrow(/stays as it is/);
        expect(await bytes(file)).toBe('{ not json');
        held.move = false;
        await s.save('a_wren', words('to wren'));
        expect([await asides(s), texts(await open())]).toEqual([['{ not json'], { a_owl: 'to owl', a_wren: 'to wren' }]);
    });
});
