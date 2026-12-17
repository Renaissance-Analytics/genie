// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { QuestionForm } from '../src/renderer/components/QuestionForm.js';

/*
 * PASTE OR DROP AN IMAGE INTO A QUESTION'S NOTE (Tynn #1105). Ctrl/Cmd+V of a screenshot, or a dropped image file, puts
 * it under that question's note as a thumbnail with a Remove button, before anything is sent; the limits (types, count,
 * size) are written beside it. What is not an image BY ITS BYTES is refused in words, and so is a fourth image or one over
 * 5 MB. On Answer, the form hands the images — bytes and the question each belongs to — with the picks and the notes.
 */
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const TEXT = new TextEncoder().encode('not an image, though it is called shot.png');

const item: DeckItem = {
    id: 'q_1', source: 'agent-question', agentId: 'a1', agentName: 'lark', workspaceId: 'moic', title: 'Layout + 1 more', blocking: true, priority: 'normal', at: 1, forwardedFrom: null,
    answer: { kind: 'form', fields: 2, questions: [
        { header: 'Layout', question: 'Which layout?', options: [{ label: 'Cards' }, { label: 'Table' }] },
        { header: 'Colour', question: 'Which colour?', options: [{ label: 'Blue' }, { label: 'Green' }] },
    ] },
} as DeckItem;

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
let submitted: unknown[][];
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    submitted = [];
    // happy-dom may lack object URLs; the thumbnail needs one.
    if (typeof URL.createObjectURL !== 'function') Object.assign(URL, { createObjectURL: () => 'blob:thumb', revokeObjectURL: () => {} });
    act(() => root.render(<QuestionForm item={item} answering={null} onSubmit={(...a: unknown[]) => { submitted.push(a); }} />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

const note = (i: number) => host.querySelector<HTMLTextAreaElement>(`[data-question-note="${i}"]`)!;
const thumbs = (i: number) => [...host.querySelectorAll(`[data-question-note-images="${i}"] [data-question-note-image]`)];
const refusal = (i: number) => host.querySelector(`[data-question-note-image-refusal="${i}"]`)?.textContent ?? null;
const file = (bytes: Uint8Array, name: string, type: string) => new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
const flush = async () => { for (let k = 0; k < 10; k++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function paste(i: number, files: File[], text = '') {
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: {
        files, types: files.length > 0 ? ['Files'] : ['text/plain'], getData: (t: string) => (t === 'text/plain' ? text : ''),
        items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })),
    } });
    act(() => { note(i).dispatchEvent(e); });
    await flush();
    return e;
}
async function drop(i: number, files: File[]) {
    const e = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { files, types: ['Files'], items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f })) } });
    act(() => { note(i).dispatchEvent(e); });
    await flush();
    return e;
}
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const answer = async () => {
    click(host.querySelector('[data-question-option="Cards"]'));
    click(host.querySelector('[data-question-option="Blue"]'));
    act(() => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
};

describe('an image in a question\'s note', () => {
    it('the limits are written under every note: PNG, JPEG, GIF or WebP, up to 3 images, 5 MB each', () => {
        for (const i of [0, 1]) {
            const limits = host.querySelector(`[data-question-note-image-limits="${i}"]`)?.textContent ?? '';
            expect(limits).toMatch(/PNG, JPEG, GIF or WebP/);
            expect(limits).toMatch(/3 images/);
            expect(limits).toMatch(/5 MB/);
        }
    });

    it('Ctrl/Cmd+V of an image puts it under THAT question\'s note as a thumbnail with a Remove button', async () => {
        const e = await paste(1, [file(PNG, 'image.png', 'image/png')]);
        expect(e.defaultPrevented).toBe(true);
        expect(thumbs(0)).toHaveLength(0);
        expect(thumbs(1)).toHaveLength(1);
        expect(thumbs(1)[0]!.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
        expect(thumbs(1)[0]!.querySelector('[data-action="question-note-image-remove"]')?.getAttribute('aria-label')).toMatch(/Remove/);
    });

    it('a dropped image file lands the same way', async () => {
        const e = await drop(0, [file(PNG, 'mock.png', 'image/png')]);
        expect(e.defaultPrevented).toBe(true);
        expect(thumbs(0)).toHaveLength(1);
    });

    it('Answer hands the images over with the picks and notes: the bytes, and the question each is under', async () => {
        await paste(1, [file(PNG, 'image.png', 'image/png')]);
        await answer();
        expect(submitted).toHaveLength(1);
        const [selections, notes, images] = submitted[0]! as [string[][], string[], Array<{ question: number; name: string; bytes: Uint8Array }>];
        expect(selections).toEqual([['Cards'], ['Blue']]);
        expect(notes).toEqual(['', '']);
        expect(images.map((x) => [x.question, x.name])).toEqual([[1, 'image.png']]);
        expect([...images[0]!.bytes]).toEqual([...PNG]);
    });

    it('Remove takes it out before sending: nothing goes', async () => {
        await paste(0, [file(PNG, 'image.png', 'image/png')]);
        click(thumbs(0)[0]!.querySelector('[data-action="question-note-image-remove"]'));
        expect(thumbs(0)).toHaveLength(0);
        await answer();
        expect((submitted[0]![2] as unknown[] | undefined) ?? []).toEqual([]);
    });

    it('what is not an image BY ITS BYTES is refused in words, whatever its name or type says', async () => {
        await paste(0, [file(TEXT, 'shot.png', 'image/png')]);
        expect(thumbs(0)).toHaveLength(0);
        expect(refusal(0)).toMatch(/shot\.png.*PNG, JPEG, GIF or WebP/);
    });

    it('a fourth image is refused, by the count', async () => {
        await paste(0, [file(PNG, 'a.png', 'image/png'), file(PNG, 'b.png', 'image/png')]);
        await paste(1, [file(PNG, 'c.png', 'image/png'), file(PNG, 'd.png', 'image/png')]);
        expect(thumbs(0).length + thumbs(1).length).toBe(3);
        expect(refusal(1)).toMatch(/at most 3 images/);
    });

    it('an image over 5 MB is refused, by its size', async () => {
        const big = new Uint8Array(5 * 1024 * 1024 + 1); big.set(PNG);
        await paste(0, [file(big, 'huge.png', 'image/png')]);
        expect(thumbs(0)).toHaveLength(0);
        expect(refusal(0)).toMatch(/huge\.png.*5 MB/);
    });

    it('CONTROL: pasting TEXT is the textarea\'s own paste — not stopped, no thumbnail, no refusal', async () => {
        const e = await paste(0, [], 'just words');
        expect(e.defaultPrevented).toBe(false);
        expect(thumbs(0)).toHaveLength(0);
        expect(refusal(0)).toBeNull();
    });
});

describe('the question window lets its own thumbnails draw', () => {
    // The thumbnail is an object URL the page makes from the pasted bytes (blob:). The question page's own policy allowed
    // only 'self' and data: images, so in the real window every thumbnail was a broken image (Azure CDP, 2026-12-16).
    it('question.html allows blob: images — its own object URLs — and no other origin', () => {
        const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]*)"/.exec(readFileSync('question.html', 'utf8'))?.[1] ?? '';
        const img = (/(?:^|;)\s*img-src ([^;]*)/.exec(csp)?.[1] ?? '').trim().split(/\s+/);
        expect(img).toEqual(["'self'", 'data:', 'blob:']);
    });
});
