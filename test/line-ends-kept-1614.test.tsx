// @vitest-environment happy-dom
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_WORKBENCH, workbench, type Workbench } from '../src/core/editor-workbench.js';
import { FilesHost } from '../src/main/files-host.js';
import { NO_FILES, type GenieBridge } from '../src/renderer/bridge.js';
import { FilesPanelContainer } from '../src/renderer/components/FilesPanelContainer.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/*
 * A TEXT FILE KEEPS ITS LINE ENDS (Tynn #1614). The text field of a page has one kind of line end; the file has its own, one kind or
 * several, and a save writes only what was typed. The second part is the real page, the real editor and a real folder.
 */
registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CR = String.fromCharCode(13), CRLF = `${CR}\n`, BOM = String.fromCharCode(0xfeff);

const loaded = (text: string) => workbench(workbench(EMPTY_WORKBENCH, { kind: 'open', path: 'a', editor: null }), { kind: 'loaded', file: { ok: true, path: 'a', text, sha: 's' } });
const typed = (w: Workbench, text: string) => workbench(w, { kind: 'edit', path: 'a', text });

describe('what was typed in a file with line ends of another kind', () => {
    it.each([
        ['a letter in one line', `a${CRLF}b${CRLF}c${CRLF}`, 'a\nbx\nc\n', `a${CRLF}bx${CRLF}c${CRLF}`],
        ['a line taken out', `a${CRLF}b${CRLF}c`, 'a\nc', `a${CRLF}c`],
        ['a letter where there are two kinds', `a${CRLF}b\nc${CRLF}d\n`, 'a\nb\ncx\nd\n', `a${CRLF}b\ncx${CRLF}d\n`],
        ['all of it', `a${CRLF}b`, 'x\ny', `x${CRLF}y`],
        ['the line ends of an old Mac', `a${CR}b${CR}`, 'a\nbx\n', `a${CR}bx${CR}`],
        ['the line ends of an old Mac beside those of Windows', `a${CR}b${CRLF}c${CR}`, 'a\nbx\nc\n', `a${CR}bx${CRLF}c${CR}`],
        ['lines with nothing in them', `${CRLF}${CRLF}\n`, '\n\nx\n', `${CRLF}${CRLF}x\n`],
        ['a file of one kind is as it was typed', 'a\nb\n', 'a\nbx\n', 'a\nbx\n'],
    ])('%s: every other byte is the same', (_what, before, now, after) => expect(typed(loaded(before), now).buffers.a).toBe(after));

    it.each([
        ['after a line of Windows', `a${CRLF}b\n`, 'a\nnew\nb\n', `a${CRLF}new${CRLF}b\n`],
        ['after a line of Unix', `a\nb${CRLF}`, 'a\nnew\nb\n', `a\nnew\nb${CRLF}`],
        ['at the end, after the last line end', `a\nb${CRLF}`, 'a\nb\nnew\n', `a\nb${CRLF}new${CRLF}`],
        ['at the end of a file without one', `a\nb${CRLF}c`, 'a\nb\nc\nnew', `a\nb${CRLF}c${CRLF}new`],
        ['before the first line', `a${CRLF}b\n`, 'new\na\nb\n', `new${CRLF}a${CRLF}b\n`],
        ['a line made two', `a${CRLF}bc\nd${CRLF}`, 'a\nb\nc\nd\n', `a${CRLF}b\nc\nd${CRLF}`],
    ])('a new line %s has the line end of the line before it', (_where, before, now, after) => expect(typed(loaded(before), now).buffers.a).toBe(after));

    it('two edits, far from each other: the lines between them are the same', () => {
        expect(typed(typed(loaded(`a${CRLF}b\nc${CRLF}d\n`), 'ax\nb\nc\nd\n'), 'ax\nb\nc\ndx\n').buffers.a).toBe(`ax${CRLF}b\nc${CRLF}dx\n`);
    });

    it('nothing changed is no edit, and one that is taken back is none', () => {
        expect(typed(loaded(`a${CRLF}b\n`), 'a\nb\n').buffers).toEqual({});
        expect(typed(typed(loaded(`a${CRLF}b\nc`), 'a\nbx\nc'), 'a\nb\nc').buffers).toEqual({});
    });
});

describe('the Files page', () => {
    let dir = '', root: Root | null = null, host: HTMLElement;
    beforeEach(() => { window.localStorage.clear(); dir = mkdtempSync(join(tmpdir(), 'genie-line-ends-')); });
    afterEach(async () => { await act(async () => { root?.unmount(); }); root = null; document.body.innerHTML = ''; rmSync(dir, { recursive: true, force: true }); });
    const until = (what: string, is: () => boolean) => vi.waitFor(async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); if (!is()) throw new Error(`waiting for ${what}`); }, { timeout: 5_000, interval: 10 });
    const area = () => host.querySelector<HTMLTextAreaElement>('[data-file-column] textarea');
    async function open(name: string, text: string): Promise<void> {
        writeFileSync(join(dir, name), text);
        const disk = new FilesHost({ workspace: () => ({ id: 'shop', path: dir }), agentsOf: () => [], eventsOf: () => [] });
        const files = { ...NO_FILES, children: (id: string, folder: string) => disk.children(id, folder), open: (id: string, path: string) => disk.open(id, path), write: (id: string, path: string, now: string, sha: string | null) => disk.write(id, path, now, sha) } as unknown as GenieBridge['files'];
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
        await act(async () => { root!.render(<FilesPanelContainer workspace={{ id: 'shop', path: dir }} files={files} pinned={false} onClose={() => {}} routeFile={name} />); });
        await until('the text', () => area() !== null);
    }

    it('a file of Windows, one letter typed and saved: only that letter is written', async () => {
        const before = `${BOM}first${CRLF}second${CRLF}mixed\nlast${CRLF}`;
        await open('notes.txt', before);
        // The editor is given what its text field can hold, or it would set the text again after each key, and the way back would be lost.
        expect(area()!.value).not.toContain(CR);
        expect(host.querySelector('[data-dirty-dot]')).toBeNull();
        await act(async () => { const at = area()!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(at, at.value.replaceAll(CRLF, '\n').replace('second', 'seconds')); at.dispatchEvent(new Event('input', { bubbles: true })); });
        await until('it marked', () => host.querySelector('[data-dirty-dot]') !== null);
        expect(host.querySelector('[data-file-status]')!.textContent).toContain('CRLF');
        await act(async () => { host.querySelector<HTMLElement>('[data-action="save-file"]')!.click(); });
        await until('it saved', () => host.querySelector('[data-dirty-dot]') === null);
        expect(readFileSync(join(dir, 'notes.txt'), 'utf8')).toBe(before.replace('second', 'seconds'));
    });
});
