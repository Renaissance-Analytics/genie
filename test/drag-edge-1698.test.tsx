// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { followDrag } from '../src/renderer/drag-edge.js';

/** AN EDGE THAT IS DRAGGED FOLLOWS THE MOUSE ALSO OVER A HOSTED SITE (Tynn #1698). The real mouse over a real site is in scripts/site-inside-cdp.mjs. */
let handle: HTMLDivElement, captured: number[], moves: number[], ends: number;
const send = (to: EventTarget, type: string, x: number, more: { buttons?: number; pointerId?: number } = {}) => {
    const ev = new MouseEvent(type, { bubbles: true, clientX: x, buttons: more.buttons ?? 1 });
    Object.defineProperty(ev, 'pointerId', { value: more.pointerId ?? 7 }); to.dispatchEvent(ev);
};
const start = () => followDrag({ currentTarget: handle, pointerId: 7, preventDefault() {} } as unknown as ReactPointerEvent<HTMLElement>, { move: (ev) => { moves.push(ev.clientX); }, done: () => { ends += 1; } });
beforeEach(() => {
    handle = document.createElement('div'); document.body.append(handle); captured = []; moves = []; ends = 0;
    handle.setPointerCapture = (id: number) => { captured.push(id); };
});
afterEach(() => { send(window, 'pointerup', 0); document.body.replaceChildren(); });

describe('a drag', () => {
    it('captures the pointer it began with, and hears its moves until it is let go', () => {
        start(); expect(captured).toEqual([7]);
        send(handle, 'pointermove', 10); send(handle, 'pointermove', 20); expect([moves, ends]).toEqual([[10, 20], 0]);
        send(handle, 'pointerup', 20, { buttons: 0 }); expect(ends).toBe(1);
        send(handle, 'pointermove', 30); expect([moves, ends]).toEqual([[10, 20], 1]);
    });
    it.each(['pointercancel', 'lostpointercapture'])('ends once when it is broken off: %s', (how) => {
        start(); send(handle, 'pointermove', 10); send(handle, how, 10); expect(ends).toBe(1); send(handle, 'pointerup', 10, { buttons: 0 }); send(handle, 'pointermove', 40);
        expect([moves, ends]).toEqual([[10], 1]);
    });
    it('ends where its letting go was not heard: a move without a button does not drag', () => {
        start(); send(handle, 'pointermove', 10); send(window, 'pointermove', 90, { buttons: 0 }); send(window, 'pointermove', 95); expect([moves, ends]).toEqual([[10], 1]);
    });
    it('another finger or pen neither moves nor ends it', () => {
        start(); send(window, 'pointermove', 50, { pointerId: 8 }); send(window, 'pointerup', 50, { pointerId: 8 }); send(handle, 'pointermove', 10); expect([moves, ends]).toEqual([[10], 0]);
    });
    it('goes on, over this window, where the pointer cannot be captured any more', () => {
        handle.setPointerCapture = () => { throw new DOMException('gone', 'NotFoundError'); };
        start(); send(window, 'pointermove', 10); send(window, 'pointerup', 10); expect([moves, ends]).toEqual([[10], 1]);
    });
});

it('every edge that is dragged goes through it: nothing else of the window listens for the moves of a pointer', () => {
    const files = (readdirSync('src/renderer', { recursive: true }) as string[]).filter((f) => /[.]tsx?$/.test(f)).map((f) => f.replaceAll(String.fromCharCode(92), '/')).sort();
    expect(files.filter((f) => /addEventListener[(]['"]pointermove/.test(readFileSync(join('src/renderer', f), 'utf8')))).toEqual(['drag-edge.ts']);
    expect(files.filter((f) => /followDrag[(]e,/.test(readFileSync(join('src/renderer', f), 'utf8')))).toEqual(['components/ChatFlyout.tsx', 'components/PlanColumn.tsx', 'components/Workspace.tsx']);
});
