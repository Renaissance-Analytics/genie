import { Button } from '@particle-academy/react-fancy';
import { ActButton } from '../../src/renderer/components/ActButton.js';
import { HostButton } from '../../src/renderer/components/HostButton.js';

type Element = { type?: unknown; props?: unknown };

/** A button in a tree that is not drawn: react-fancy's own, or one of ours that shows what the host makes of the press. */
export const isButton = (el: Element): boolean => el.type === Button || el.type === HostButton || el.type === ActButton;

/** Its press, without a page: what it would do when clicked. */
export function pressElement(el: Element): void {
    const p = el.props as { onClick?: unknown; run?: unknown; ask?: unknown; onAction?: unknown };
    if (typeof p.onClick === 'function') p.onClick();
    else if (typeof p.run === 'function') p.run((theirs: unknown) => theirs);
    else if (p.ask !== undefined && typeof p.onAction === 'function') p.onAction(p.ask);
    else throw new Error('this element has no press');
}
