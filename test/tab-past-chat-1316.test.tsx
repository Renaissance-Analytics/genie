// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useTabPastChat } from '../src/renderer/tab-past-chat.js';

/**
 * TAB AND THE CHAT OVER THE PAGE (Tynn #1316): what lies behind the chat never gets the focus unseen. The window is 720 px wide and
 * the chat stands from 340; a control's place is its `data-at`. The real thing, with real keys, is in scripts/narrow-words-cdp.mjs.
 */
function Page({ over }: { over: boolean }) {
    useTabPastChat(over);
    return (
        <>
            <button id="rail" data-at="0" />
            <div data-toast-region=""><button id="seen" data-at="100" /><button id="hid1" data-at="500" /><button id="low" data-at="120" /><button id="hid2" data-at="600" tabIndex={0} /><button id="off" data-at="600" disabled /></div>
            <div data-chat="pinned"><button id="shut" disabled /><button id="close" data-at="700" /><button id="send" data-at="690" /></div>
        </>
    );
}
let host: HTMLDivElement, root: Root;
const box = Element.prototype.getBoundingClientRect;
beforeEach(() => {
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    Element.prototype.getBoundingClientRect = function (this: Element) {
        const [left, width] = this.matches('[data-chat]') ? [340, 380] : [Number(this.getAttribute('data-at') ?? 0), 20];
        return { left, right: left + width, width, top: 0, bottom: 20, height: 20, x: left, y: 0, toJSON: () => null } as DOMRect;
    };
});
afterEach(() => { act(() => root.unmount()); host.remove(); Element.prototype.getBoundingClientRect = box; });
const draw = (over: boolean): void => { act(() => root.render(<Page over={over} />)); };
const el = (id: string): HTMLElement => document.getElementById(id)!;
/** The key goes down, and the browser moves the focus to `to`. */
const tab = (to: string, back = false): string => { act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: back, bubbles: true })); el(to).focus(); }); return document.activeElement!.id; };

describe('Tab, with the chat over the page', () => {
    it('passes what lies behind the chat, on to the next one that is seen, and then into the chat', () => {
        draw(true);
        expect([tab('seen'), tab('hid1'), tab('hid2'), tab('send')]).toEqual(['seen', 'low', 'close', 'send']);
    });

    it('and backwards, out of the page where nothing before it is seen', () => {
        draw(true);
        expect([tab('hid2', true), tab('hid1', true), tab('rail', true)]).toEqual(['low', 'seen', 'rail']);
        el('seen').setAttribute('data-at', '400');
        expect(tab('hid1', true)).toBe('rail');
    });

    it('CONTROL: beside a docked chat every control is reached, and Genie’s own move of the focus stays', () => {
        draw(false);
        expect(tab('hid1')).toBe('hid1');
        draw(true);
        // After a Tab, too: once the key is up, or with a press, a move of the focus is not the key's.
        for (const ended of [new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }), new MouseEvent('pointerdown', { bubbles: true })]) {
            expect(tab('seen')).toBe('seen');
            act(() => { document.dispatchEvent(ended); el('hid2').focus(); });
            expect(document.activeElement!.id).toBe('hid2');
        }
    });
});
