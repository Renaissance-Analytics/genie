import type { PointerEvent as ReactPointerEvent } from 'react';

/**
 * AN EDGE THAT IS DRAGGED FOLLOWS THE MOUSE OVER EVERYTHING (Tynn #1698). A hosted site is a page of its own: once the mouse is over it, this window
 * hears nothing more, so the edge stood still there and the letting go was never heard. The handle therefore captures the pointer: every move and
 * the end of it come here, wherever the mouse is. The site keeps its own mouse at every moment, also when a drag is broken off.
 *
 * `move` hears each move; `done` is called once, however the drag ends.
 */
export function followDrag(_e: ReactPointerEvent<HTMLElement>, _on: { readonly move: (ev: PointerEvent) => void; readonly done?: () => void }): void { /* not yet */ }
