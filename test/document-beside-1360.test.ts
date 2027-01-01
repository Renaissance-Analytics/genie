import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentModel } from '../src/renderer/document-model.js';

/* A DOCUMENT IS TURNED INTO BYTES IN A WORKER (Tynn #1360). `null` is "not there": the window then does it itself, so no answer may be waited for for ever. */
const MODEL: DocumentModel = { kind: 'doc', body: 'words', split: null, frontMatter: null };
type Sent = { id: number; path: string; model: DocumentModel };
class Fake {
    static all: Fake[] = [];
    sent: Sent[] = []; ended = false; private heard = new Map<string, (event: unknown) => void>();
    constructor() { Fake.all.push(this); }
    addEventListener(name: string, heard: (event: unknown) => void) { this.heard.set(name, heard); }
    postMessage(what: Sent) { this.sent.push(what); }
    terminate() { this.ended = true; }
    say(name: string, event: unknown) { this.heard.get(name)?.(event); }
}
let beside: typeof import('../src/renderer/document-beside.js');
beforeEach(async () => { Fake.all = []; vi.resetModules(); vi.useFakeTimers(); vi.spyOn(console, 'error').mockImplementation(() => {}); vi.stubGlobal('Worker', Fake); beside = await import('../src/renderer/document-beside.js'); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('a document written beside the window', () => {
    it('no worker here: says so at once', () => { vi.stubGlobal('Worker', undefined); expect(beside.writtenBeside('a.docx', MODEL)).toBeNull(); });

    it('each answer goes to its own question, in one worker', async () => {
        const one = beside.writtenBeside('a.docx', MODEL), two = beside.writtenBeside('b.docx', MODEL), [worker] = Fake.all as [Fake];
        expect([Fake.all.length, worker.sent.map((s) => s.path)]).toEqual([1, ['a.docx', 'b.docx']]);
        worker.say('message', { data: { id: worker.sent[1]!.id, base64: 'Qg==' } }); worker.say('message', { data: { id: worker.sent[0]!.id, base64: null } });
        expect([await one, await two]).toEqual([null, 'Qg==']);
    });

    it('it stops: nobody waits, and the next question has a new one', async () => {
        const one = beside.writtenBeside('a.docx', MODEL);
        Fake.all[0]!.say('error', { message: 'gone' });
        expect([await one, Fake.all[0]!.ended]).toEqual([null, true]);
        void beside.writtenBeside('a.docx', MODEL);
        expect(Fake.all.length).toBe(2);
    });

    it('it does not answer: nobody waits longer than ten seconds', async () => {
        const one = beside.writtenBeside('a.docx', MODEL);
        await vi.advanceTimersByTimeAsync(10_000);
        expect([await one, Fake.all[0]!.ended]).toEqual([null, true]);
    });

    it('a document that cannot be sent is none', async () => {
        const send = vi.spyOn(Fake.prototype, 'postMessage').mockImplementation(() => { throw new Error('not cloned'); });
        expect(await beside.writtenBeside('a.docx', MODEL)).toBeNull();
        send.mockRestore();
    });
});
