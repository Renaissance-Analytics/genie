// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { WorkInHand } from '../src/renderer/work-in-hand.js';

/**
 * TYPED TEXT IS NEVER LOST (Tynn #1312). Asked for a workspace's terminals while their window is open, Genie brings the window up
 * and goes back to the terminals in it. The chat's box keeps its own text, chat by chat; a form does not, so with something
 * typed in one, or a dialog open, the window comes up where it is.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;
let work: WorkInHand;
beforeEach(() => { box = document.createElement('div'); document.body.append(box); root = createRoot(box); work = new WorkInHand(document); });
afterEach(() => { work.stop(); act(() => root.unmount()); box.remove(); });

const q = <T extends HTMLElement>(sel: string): T => { const el = box.querySelector<T>(sel); if (!el) throw new Error(`no ${sel}`); return el; };
/** As a person does it: into the field, then its new value. */
function type(el: HTMLElement, text: string): void {
    act(() => {
        el.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        if (el instanceof HTMLInputElement) Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
        else if (el instanceof HTMLTextAreaElement) Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
        else el.textContent = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
    });
}
function Form({ open = true }: { open?: boolean }) {
    const [name, setName] = useState('Harbour');
    return open ? <form><input data-f="name" value={name} onChange={(e) => setName(e.target.value)} /><textarea data-f="note" defaultValue="" /><input data-f="tick" type="checkbox" /></form> : null;
}

describe('a form keeps no text of its own', () => {
    it('something typed in an open form is held', () => {
        act(() => root.render(<Form />));
        type(q('[data-f="note"]'), 'Half a no');
        expect(work.held()).toBe(true);
    });

    it('a filled field that was changed is held, and is not once it says what it said', () => {
        act(() => root.render(<Form />));
        type(q('[data-f="name"]'), 'Harbours');
        expect(work.held()).toBe(true);
        type(q('[data-f="name"]'), 'Harbour');
        expect(work.held()).toBe(false);
    });

    it('a box that was ticked in it is held', () => {
        act(() => root.render(<Form />));
        act(() => { const tick = q<HTMLInputElement>('[data-f="tick"]'); tick.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); tick.checked = true; tick.dispatchEvent(new Event('change', { bubbles: true })); });
        expect(work.held()).toBe(true);
    });

    it('the form was sent or closed: nothing is held any more', () => {
        act(() => root.render(<Form />));
        type(q('[data-f="note"]'), 'Half a no');
        act(() => root.render(<Form open={false} />));
        expect(work.held()).toBe(false);
    });

    it('a dialog is open, with nothing typed in it yet: held', () => {
        act(() => root.render(<div role="dialog" aria-modal="true">Step 2 of 3</div>));
        expect(work.held()).toBe(true);
    });

    it('a file with unsaved edits: held', () => {
        act(() => root.render(<span data-dirty-dot="">●</span>));
        expect(work.held()).toBe(true);
    });

    it('CONTROL: an open form nobody touched, and a word in a search box, are not', () => {
        act(() => root.render(<><Form /><input data-f="find" type="search" defaultValue="" /></>));
        expect(work.held()).toBe(false);
        type(q('[data-f="find"]'), 'atlas');
        expect(work.held()).toBe(false);
    });
});

describe('the chat’s box keeps its own text', () => {
    const thread = (agentId: string, name: string): ChatThread => ({ agentId, name, fidelity: 'declared', unread: null, context: null, messages: [] });
    const chat = (t: ChatThread) => act(() => root.render(<ChatFlyout thread={t} onSend={() => {}} onClose={() => {}} />));
    const field = (agentId: string) => q(`[data-chat-draft="${agentId}"] textarea, [data-chat-draft="${agentId}"] [contenteditable]`);
    const textIn = (agentId: string) => { const el = field(agentId); return el instanceof HTMLTextAreaElement ? el.value : el.textContent; };

    it('typed and not sent: the window may go to another page, whose chat is another agent’s, and the text is still there', () => {
        chat(thread('a1', 'atlas'));
        type(field('a1'), 'Half a mess');
        expect(work.held()).toBe(false);
        chat(thread('a2', 'wren'));
        expect(textIn('a1')).toBe('Half a mess');
        expect(textIn('a2')).toBe('');
        chat(thread('a1', 'atlas'));
        expect(textIn('a1')).toBe('Half a mess');
        expect(q('[data-chat-draft="a1"]').hidden).toBe(false);
    });
});

describe('the window asks before it goes', () => {
    const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

    it('main asks the window to show the page, and never moves it itself', () => {
        const main = read('main/main.ts'), at = main.indexOf('function openTerminalsWindow('), body = main.slice(at, main.indexOf('\n}\n', at));
        expect(body).toContain("there.webContents.send('genie:show-page', route)");
        expect(body).not.toContain('executeJavaScript');
        expect(read('main/preload.ts')).toContain("ipcRenderer.on('genie:show-page', listener)");
    });

    it('the window goes only with nothing in hand', () => {
        expect(read('renderer/App.tsx')).toMatch(/onShowPage\?\.\(\(asked\) => \{ if \(!work\.held\(\)\) navigateRef\.current\(asked\); \}\)/);
    });
});
