import { Button, Dropdown, Icon } from '@particle-academy/react-fancy';
import { useLayoutEffect, useRef, useState } from 'react';
import { hiddenTabs, worstState } from '../../core/hidden-tabs.js';
import { TynnLogo } from './TynnLogo.js';

/** One tab of the strip as the menu says it. `icon` null = drawn by its logo; absent = by its state's dot, or by its name alone. */
export interface StripTab {
    readonly value: string;
    readonly name: string;
    readonly state?: string | undefined;
    readonly icon?: string | null | undefined;
}

/** An agent's state as a dot, in the strip and in the menu of the tabs out of view. */
export const STATE_DOT: Record<string, string> = {
    working: 'bg-[var(--accent)]',
    waiting: 'bg-[var(--warning)]',
    broken: 'bg-[var(--danger)]',
};
const dot = (state: string): string => `size-1.5 shrink-0 rounded-full ${STATE_DOT[state] ?? 'bg-[var(--fg-4)]'}`;

/**
 * THE TABS OUT OF VIEW (Tynn #1306): at the strip's end a button with how many there are and the state among them that most needs
 * the person; its menu lists them by name and state, and a click presses that tab itself, so each does here what it does there. Drawn only when the tabs do not fit. It stands in
 * the strip's own place, beside the list that scrolls, so drawing it moves nothing else in the bar.
 */
export function HiddenTabs({ tabs }: { tabs: readonly StripTab[] }) {
    const at = useRef<HTMLSpanElement | null>(null);
    const [hidden, setHidden] = useState<readonly string[]>([]);
    const drawn = tabs.map((t) => `${t.value} ${t.name}`).join('|'), any = hidden.length > 0;
    useLayoutEffect(() => {
        const strip = at.current?.closest('[data-bar-tabs]'), list = strip?.querySelector('[role="tablist"]');
        if (!strip || !list) return undefined;
        const read = (): void => {
            const each = [...list.querySelectorAll('[data-workspace-tab]')].map((el) => { const b = el.getBoundingClientRect(); return { value: el.getAttribute('data-workspace-tab')!, left: b.left, right: b.right }; });
            const now = hiddenTabs(strip.getBoundingClientRect(), list.getBoundingClientRect(), each);
            setHidden((before) => (before.join('|') === now.join('|') ? before : now));
        };
        read();
        list.addEventListener('scroll', read, { passive: true });
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
        for (const el of [strip, list, ...list.querySelectorAll('[data-workspace-tab]')]) sized?.observe(el);
        return () => { list.removeEventListener('scroll', read); sized?.disconnect(); };
        // Read again once the button is drawn: the list has its place less from then on.
    }, [drawn, any]);

    const away = tabs.filter((t) => hidden.includes(t.value));
    const worst = worstState(away.map((t) => t.state));
    const words = `${away.length} more ${away.length === 1 ? 'tab' : 'tabs'}${worst === null ? '' : `, one is ${worst}`}`;
    const pick = (value: string): void => {
        // Also one that is on screen already: scrolled away, it comes back.
        const list = at.current?.closest('[data-bar-tabs]')?.querySelectorAll('[data-workspace-tab]') ?? [];
        const tab = [...list].find((el) => el.getAttribute('data-workspace-tab') === value) as HTMLElement | undefined;
        tab?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        tab?.click();
    };
    return (
        <span ref={at} className="flex shrink-0 items-center">
            {away.length === 0 ? null : (
                <Dropdown placement="bottom-end">
                    <Dropdown.Trigger>
                        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="more-tabs" aria-label={words} title={words} className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 font-mono text-[11px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]">
                            {worst === null ? null : <span data-hidden-state={worst} className={dot(worst)} />}
                            {away.length}
                            <Icon name="chevrons-right" size="xs" />
                        </Button>
                    </Dropdown.Trigger>
                    <Dropdown.Items className="max-h-[70vh] min-w-48 overflow-y-auto">
                        {away.map((t) => (
                            <Dropdown.Item key={t.value} onClick={() => pick(t.value)}>
                                <span data-hidden-tab={t.value} className="flex w-full items-center gap-2 whitespace-nowrap">
                                    <span className="flex w-4 shrink-0 justify-center">{t.state !== undefined ? <span className={dot(t.state)} /> : t.icon === null ? <TynnLogo title={null} /> : t.icon ? <Icon name={t.icon} size="xs" /> : null}</span>
                                    <span>{t.name}</span>
                                    {t.state === undefined ? null : <span className="ml-auto pl-4 text-[11px] text-[var(--fg-4)]">{t.state}</span>}
                                </span>
                            </Dropdown.Item>
                        ))}
                    </Dropdown.Items>
                </Dropdown>
            )}
        </span>
    );
}
