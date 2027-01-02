import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import type { QuestionDraft } from '../src/core/question-drafts.js';
import { FormDraftStore } from '../src/main/form-draft-store.js';
import { QuestionDraftStore } from '../src/main/question-draft-store.js';
import { openUnsavedFiles } from '../src/main/unsaved-file-store.js';
import { UnsentStore } from '../src/main/unsent-store.js';

/*
 * A FILE OF THE PERSON'S THAT CANNOT BE SET ASIDE STAYS WHERE IT IS (Tynn #1847). Each of these stores puts a file it cannot read beside
 * its place, and did it with the last step of an atomic write, which removes what it was to move when the move fails: that is right for a
 * temp file, and there it was the person's own. Real folders; only what another program does to a file is the test's.
 */
const held = vi.hoisted(() => ({ move: false, remove: false, read: null as string | null, which: /-drafts[.]json$/, times: Infinity, real: null as unknown as typeof import('node:fs') }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    held.real = real;
    const refuse = (code: string): never => { throw Object.assign(new Error(`${code}: held by the test`), { code }); };
    const over = {
        readFileSync: (path: never, ...rest: never[]) => (held.read !== null && held.which.test(String(path)) && (held.times -= 1) >= 0 ? refuse(held.read) : real.readFileSync(path, ...rest)),
        rmSync: (path: never, ...rest: never[]) => (held.remove && /[.]meanwhile-/.test(String(path)) ? refuse('EBUSY') : real.rmSync(path, ...rest)),
        // What is held is the person's file; a temp file moves over it or not as the system says.
        renameSync: (from: never, to: never) => (held.move && String(from).endsWith('.json') ? refuse('EBUSY') : real.renameSync(from, to)),
    };
    return { ...real, ...over, default: { ...real, ...over } };
});

let home: string;
const said: string[] = [];
const options = { log: (line: string) => { said.push(line); }, delayMs: 60_000 };
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1847-')); said.length = 0; });
afterEach(() => { held.move = false; held.remove = false; held.read = null; held.which = /-drafts[.]json$/; held.times = Infinity; rmSync(home, { recursive: true, force: true }); });
const bytes = (path: string): string => held.real.readFileSync(path, 'utf8');
const asides = (dir: string): string[] => readdirSync(dir).filter((name) => name.includes('.unreadable-')).map((name) => bytes(join(dir, name)));

const q = { id: 'q', source: 'agent-question', agentId: 'agent_kai', agentName: 'kai', workspaceId: 'ws', title: 'Engine', blocking: true, priority: 'normal', at: 10, answer: { kind: 'form', fields: 1, questions: [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }] }, forwardedFrom: null };
const draft = (id: string, note: string): QuestionDraft => ({ selections: [[]], notes: [note], revision: 0, item: { ...q, id } as unknown as DeckItem });

/** The two that keep one list: what each calls its file, and how one thing is typed, let go and read back. */
const LISTS = [
    {
        name: 'what is typed in forms', file: 'form-drafts.json',
        open() { const s = FormDraftStore.open(home, options); return { type: (id: string, text: string) => { s.save('', id, { title: text }); s.flush(); }, drop: (id: string) => { s.save('', id, null); s.flush(); }, all: () => Object.fromEntries(Object.entries(s.all()[''] ?? {}).map(([id, w]) => [id, w['title']])) }; },
    },
    {
        name: 'what is written in questions', file: 'question-drafts.json',
        open() { const s = QuestionDraftStore.open(home, options); return { type: (id: string, text: string) => { s.save('window', id, draft(id, text)); s.flush(); }, drop: (id: string) => { s.save('window', id, null); s.flush(); }, all: () => Object.fromEntries(Object.entries(s.of('window')).map(([id, d]) => [id, d.notes[0]])) }; },
    },
];

describe.each(LISTS)('$name', ({ file, open }) => {
    const path = () => join(home, file);

    it('a broken file that cannot be set aside is not removed and not written over; once it can be, it is beside its place', () => {
        writeFileSync(path(), '{ not json');
        held.move = true;
        const store = open();
        expect(bytes(path())).toBe('{ not json');
        store.type('a', 'meanwhile');
        expect(bytes(path())).toBe('{ not json');
        expect(said.join()).toContain('stays as it is');
        held.move = false;
        store.type('b', 'later');
        expect(asides(home)).toEqual(['{ not json']);
        expect(open().all()).toEqual({ a: 'meanwhile', b: 'later' });
    });

    it.each(['EBUSY', 'EPERM', 'EACCES'])('a whole file that cannot be read for the moment (%s) is not written over; what was typed or let go meanwhile is newer', (code) => {
        const before = open();
        before.type('kept', 'from before'); before.type('changed', 'old'); before.type('gone', 'old');
        const was = bytes(path());
        held.read = code;
        const store = open();
        store.type('changed', 'new'); store.type('gone', 'x'); store.drop('gone'); store.type('fresh', 'typed meanwhile');
        expect(bytes(path())).toBe(was);
        held.read = null;
        store.type('last', 'and on');
        expect(open().all()).toEqual({ kept: 'from before', changed: 'new', fresh: 'typed meanwhile', last: 'and on' });
        expect(asides(home)).toEqual([]);
    });

    it('one that was let go while the file could not be read, and was never typed here, does not come back', () => {
        open().type('sent', 'old');
        held.read = 'EBUSY';
        const store = open();
        store.drop('sent');
        held.read = null;
        store.type('a', 'x');
        expect(open().all()).toEqual({ a: 'x' });
    });

    it('Genie is closed while the list still cannot be read: what was typed meanwhile is there at the next start, and the list once it can be read', () => {
        const before = open();
        before.type('kept', 'from before'); before.type('changed', 'old'); before.type('gone', 'old');
        const was = bytes(path());
        held.read = 'EBUSY';
        const first = open();
        first.type('changed', 'new'); first.drop('gone'); first.type('fresh', 'typed meanwhile');
        const second = open();
        expect(second.all()).toEqual({ changed: 'new', fresh: 'typed meanwhile' });
        second.type('fresh', 'typed on');
        expect(bytes(path())).toBe(was);
        held.read = null;
        expect(open().all()).toEqual({ kept: 'from before', changed: 'new', fresh: 'typed on' });
        const last = open();
        last.type('fresh', 'the last word');
        expect(open().all()).toEqual({ kept: 'from before', changed: 'new', fresh: 'the last word' });
        expect(readdirSync(home).filter((name) => name.includes('.meanwhile-')), 'one list again').toEqual([]);
    });

    it.each([['stands still', 0], ['is set back by an hour', -3_600_000]])('what was typed last holds over eight starts while the list cannot be read, also when the clock %s', (_, back) => {
        open().type('a', 'on disk');
        held.read = 'EBUSY';
        const began = Date.now();
        const clock = vi.spyOn(Date, 'now');
        try {
            for (let n = 1; n <= 8; n += 1) { clock.mockReturnValue(began + n * back); open().type('a', `typed ${n}`); }
            held.read = null;
            expect(open().all()).toEqual({ a: 'typed 8' });
        } finally { clock.mockRestore(); }
    });

    /** The list cannot be read while `words` are typed, so they are in one of their own beside it. */
    const beside = (words: Record<string, string>): string => {
        held.read = 'EBUSY'; held.which = new RegExp(`${file.replace('.', '[.]')}$`);
        const store = open(), before = readdirSync(home);
        for (const [id, text] of Object.entries(words)) store.type(id, text);
        held.read = null;
        return readdirSync(home).find((name) => name.includes('.meanwhile-') && !before.includes(name))!;
    };

    it('a list beside it that cannot be read for the moment: what is typed or let go now is newer than what it has, and the rest of it comes back', () => {
        open().type('kept', 'from before');
        beside({ changed: 'old', gone: 'old', only: 'typed meanwhile' });
        held.read = 'EBUSY'; held.which = /[.]meanwhile-/;
        const store = open();
        expect(store.all()).toEqual({ kept: 'from before' });
        store.type('changed', 'new'); store.type('gone', 'x'); store.drop('gone');
        held.read = null;
        expect(open().all()).toEqual({ kept: 'from before', changed: 'new', only: 'typed meanwhile' });
    });

    it('it is newer though the clock was set back before it was typed', () => {
        beside({ a: 'old' });
        held.read = 'EBUSY'; held.which = /[.]meanwhile-/;
        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
        try { open().type('a', 'new'); } finally { clock.mockRestore(); }
        held.read = null;
        expect(open().all()).toEqual({ a: 'new' });
    });

    it('a list beside it that can be read again before a write is in that write, and is gone', () => {
        beside({ only: 'typed meanwhile' });
        held.read = 'EBUSY'; held.which = /[.]meanwhile-/;
        const store = open();
        store.type('a', 'x');
        held.read = null;
        store.type('b', 'y');
        expect([store.all(), open().all()]).toEqual([{ only: 'typed meanwhile', a: 'x', b: 'y' }, { only: 'typed meanwhile', a: 'x', b: 'y' }]);
        expect(readdirSync(home).filter((name) => name.includes('.meanwhile-'))).toEqual([]);
    });

    it('a list beside it that is in the list and could not be removed is not laid over what was typed since, nor when the list itself comes back late', () => {
        beside({ a: 'old', b: 'old' });
        held.remove = true;
        const store = open();
        store.type('a', 'new'); store.drop('b');
        expect(readdirSync(home).filter((name) => name.includes('.meanwhile-')), 'CONTROL: it is still there').toHaveLength(1);
        expect(open().all()).toEqual({ a: 'new' });
        held.read = 'EBUSY'; held.which = new RegExp(`${file.replace('.', '[.]')}$`);
        const late = open();
        held.read = null;
        late.type('c', 'x');
        expect(late.all()).toEqual({ a: 'new', c: 'x' });
        held.remove = false;
        open().type('c', 'y');
        expect(readdirSync(home).filter((name) => name.includes('.meanwhile-'))).toEqual([]);
        expect(open().all()).toEqual({ a: 'new', c: 'y' });
    });

    it('held for a moment as Genie starts: it is read all the same', () => {
        open().type('a', 'on disk');
        held.read = 'EBUSY'; held.times = 2;
        expect(open().all()).toEqual({ a: 'on disk' });
        expect(said).toEqual([]);
    });

    it('CONTROL: with nothing in the way, a broken file is set aside at once and the list goes on', () => {
        writeFileSync(path(), '{ not json');
        const store = open();
        expect(asides(home)).toEqual(['{ not json']);
        store.type('a', 'x');
        expect(open().all()).toEqual({ a: 'x' });
    });
});

describe('the images of questions', () => {
    const image = (n: number) => ({ question: 0, name: `${n}.png`, bytes: new Uint8Array([n, 2, 3]) });
    const withImage = (id: string, n: number) => ({ ...draft(id, 'see this'), images: [image(n)] }) as unknown as QuestionDraft;
    const shown = (s: QuestionDraftStore, id: string) => [...(s.of('window')[id]!.images![0]! as { bytes: Uint8Array }).bytes];

    it.each([['the list', /question-drafts[.]json$/], ['a list beside it', /[.]meanwhile-/]])('one that only %s names stays while that cannot be read', (_, which) => {
        if (which.test('question-drafts.json')) { const s = QuestionDraftStore.open(home, options); s.save('window', 'a', withImage('a', 1)); s.flush(); }
        else {
            held.read = 'EBUSY'; held.which = /question-drafts[.]json$/;
            const s = QuestionDraftStore.open(home, options); s.save('window', 'a', withImage('a', 1)); s.flush();
        }
        held.read = 'EBUSY'; held.which = which;
        const now = QuestionDraftStore.open(home, options);
        now.save('window', 'b', draft('b', 'typed now')); now.flush();
        expect(readdirSync(join(home, 'question-drafts'))).toHaveLength(1);
        held.read = null;
        const again = QuestionDraftStore.open(home, options);
        expect(shown(again, 'a')).toEqual([1, 2, 3]);
        // CONTROL once every list is read, one that no draft names goes.
        again.save('window', 'a', null); again.flush();
        expect(readdirSync(join(home, 'question-drafts'))).toEqual([]);
    });
});

describe('messages that are being sent', () => {
    it('held for a moment as Genie starts: they are read all the same', () => {
        UnsentStore.open(home, options).save('', { id: 'm1', chat: 'a', text: 'on its way', pressedAt: 1, state: 'going' }, 1);
        held.read = 'EBUSY'; held.which = /unsent-messages[.]json$/; held.times = 2;
        expect(UnsentStore.open(home, options).take('', 1).map((m) => m.text)).toEqual(['on its way']);
        expect(said).toEqual([]);
    });
});

describe('what is typed in a file and not saved', () => {
    const HERE = { machine: '', workspaceId: 'shop' }, typed = (path: string) => ({ path, text: 'typed', read: { text: 'was', sha: 's' } });
    const dir = () => join(home, 'unsaved-files'), texts = () => openUnsavedFiles(home, { log: options.log }).take(HERE, 'p').files.map((f) => f.path);

    it.each(['EBUSY', 'EPERM', 'EACCES'])('a whole one whose read is refused (%s) is not set aside: it stays as it is, and is there at the next start', (code) => {
        openUnsavedFiles(home, { log: options.log }).put(HERE, 'p', [typed('a.txt')], []);
        const there = readdirSync(dir());
        held.read = code; held.which = /unsaved-files.*[.]json$/;
        expect(texts()).toEqual([]);
        expect(readdirSync(dir())).toEqual(there);
        expect(said.join()).toContain('stays as it is');
        held.read = null;
        expect(texts()).toEqual(['a.txt']);
    });

    it('held for a moment as Genie starts: it is read all the same', () => {
        openUnsavedFiles(home, { log: options.log }).put(HERE, 'p', [typed('a.txt')], []);
        held.read = 'EBUSY'; held.which = /unsaved-files.*[.]json$/; held.times = 2;
        expect(texts()).toEqual(['a.txt']);
    });

    it('a broken one that cannot be set aside is not removed; once it can be, it is beside its place', () => {
        const dir = join(home, 'unsaved-files'), name = '11111111-1111-4111-8111-111111111111.json';
        mkdirSync(dir);
        writeFileSync(join(dir, name), '{"format":1,"path":"a.txt"');
        held.move = true;
        openUnsavedFiles(home, { log: options.log });
        expect(readdirSync(dir)).toEqual([name]);
        expect(bytes(join(dir, name))).toBe('{"format":1,"path":"a.txt"');
        held.move = false;
        openUnsavedFiles(home, { log: options.log });
        expect(asides(dir)).toEqual(['{"format":1,"path":"a.txt"']);
    });
});

describe('the last step of an atomic write is only given a temp file', () => {
    // It removes what it was to move when the move fails. `from` and `rest` are temp files where they are used today.
    const TEMP = /^(?:tmp|temp|temporary|fresh|part|from|rest|`[^`]*[.](?:tmp|part)`)$/;
    const CALL = /(?<![.\w])renameOver(?:Sync)?\(\s*(`[^`]*`|[^,()]+?)\s*,/g;
    const wrong = (source: string): string[] => [...source.matchAll(CALL)].map((m) => m[1]!).filter((from) => !TEMP.test(from) && !from.includes(':'));
    const files: string[] = [];
    const walk = (dir: string): void => { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
    walk('src/main'); walk('src/core');

    it('in every place that calls it', () => {
        expect([wrong('renameOverSync(this.#file, aside);'), wrong('await renameOver(file, aside);'), wrong('renameOverSync(`${file}.tmp`, file);'), wrong('renameOverSync(part, file);')]).toEqual([['this.#file'], ['file'], [], []]);
        const calls = files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(CALL)]);
        expect(calls.length, 'CONTROL: the search finds the calls').toBeGreaterThan(50);
        expect(files.filter((f) => !f.endsWith('atomic-rename.ts')).flatMap((f) => wrong(readFileSync(f, 'utf8')).map((from) => `${f}: ${from}`))).toEqual([]);
    });
});
