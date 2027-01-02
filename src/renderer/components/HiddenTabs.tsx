import { Button, Dropdown, Icon } from '@particle-academy/react-fancy';
import { useLayoutEffect, useRef, useState } from 'react';
import { hiddenTabs, stateWords, worstState } from '../../core/hidden-tabs.js';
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

/** When an arrow key was last pressed on a strip. Kept outside: between two agents their page, and the strip on it, is made anew. */
let arrowAt = 0;
/** The button's own place in the strip: of one width, so no number in it moves a tab. */
const MORE_PX = 58;
/** As wide as a tab with its whole name is, also while a strip smaller than the tab cuts it (WorkspaceTabs: a name takes 160 px at most). */
const NAME_PX = 160;
function wide(tab: HTMLElement): number {
    const name = tab.querySelector('[data-strip-name]');
    return tab.getBoundingClientRect().width + (name === null ? 0 : Math.max(0, Math.min(NAME_PX, name.scrollWidth) - name.clientWidth));
}

/**
 * THE TABS THERE IS NO ROOM FOR (Tynn #1306, #1664): at the strip's end a button with how many there are and the state among them that
 * most needs the person; its list names them, each with what its dot means, and a click presses that tab itself. Which they are is
 * decided here, by their widths, and put on the tabs (`data-not-drawn`): a tab stands whole in the strip or by name in this list.
 */
export function HiddenTabs({ tabs, selected }: { tabs: readonly StripTab[]; selected: string }) {
    const at = useRef<HTMLSpanElement | null>(null);
    const [hidden, setHidden] = useState<readonly string[]>([]);
    const drawn = tabs.map((t) => `${t.value} ${t.name}`).join('|');
    useLayoutEffect(() => {
        const strip = at.current?.closest('[data-bar-tabs]'), list = strip?.querySelector('[role="tablist"]');
        if (!strip || !list) return undefined;
        const each = [...list.querySelectorAll<HTMLElement>('[data-workspace-tab]')], valueOf = (el: HTMLElement): string => el.getAttribute('data-workspace-tab')!;
        const read = (): void => {
            const now = hiddenTabs(strip.getBoundingClientRect().width, MORE_PX, each.map((el) => ({ value: valueOf(el), width: wide(el) })), selected);
            for (const el of each) el.toggleAttribute('data-not-drawn', now.includes(valueOf(el)));
            setHidden((before) => (before.join('|') === now.join('|') ? before : now));
        };
        read();
        // The arrow keys went to a tab that was not drawn, or that is made anew with its page: neither could take the focus. It can now.
        const holds = document.activeElement;
        if (Date.now() - arrowAt < 3_000 && (holds === null || holds === document.body || list.contains(holds))) each.find((el) => valueOf(el) === selected)?.focus({ preventScroll: true });
        const arrows = (event: Event): void => { arrowAt = (event as KeyboardEvent).key.startsWith('Arrow') ? Date.now() : 0; }, mouse = (): void => { arrowAt = 0; };
        list.addEventListener('keydown', arrows, true);
        list.addEventListener('pointerdown', mouse, true);
        const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
        for (const el of [strip, ...each]) sized?.observe(el);
        return () => { list.removeEventListener('keydown', arrows, true); list.removeEventListener('pointerdown', mouse, true); sized?.disconnect(); };
    }, [drawn, selected]);

    // ANOTHER TAB STARTS WITH ITS BAR IN VIEW: the window scrolls some pages with their bar, and the one before may have been left at its end.
    useLayoutEffect(() => { at.current?.closest('[data-workspace-tabs]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [selected]);

    const away = tabs.filter((t) => hidden.includes(t.value));
    const worst = worstState(away.map((t) => t.state));
    const words = `${away.length} more ${away.length === 1 ? 'tab' : 'tabs'}${worst === null ? '' : `. The dot: one of them ${worst === 'broken' ? 'is broken' : stateWords(worst)}`}`;
    const pick = (value: string): void => {
        const list = at.current?.closest('[data-bar-tabs]')?.querySelectorAll<HTMLElement>('[data-workspace-tab]') ?? [];
        [...list].find((el) => el.getAttribute('data-workspace-tab') === value)?.click();
    };
    return (
        <span ref={at} className="flex shrink-0 items-center">
            {away.length === 0 ? null : (
                <Dropdown placement="bottom-end">
                    <Dropdown.Trigger>
                        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="more-tabs" aria-label={words} title={words} className="flex h-6 w-[58px] shrink-0 items-center justify-center gap-1 rounded-md px-1 font-mono text-[11px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]">
                            {worst === null ? null : <span data-hidden-state={worst} className={dot(worst)} />}
                            {`+${away.length}`}
                            <Icon name="chevron-down" size="xs" />
                        </Button>
                    </Dropdown.Trigger>
                    <Dropdown.Items className="max-h-[70vh] min-w-48 max-w-[calc(100vw-16px)] overflow-y-auto">
                        {away.map((t) => (
                            <Dropdown.Item key={t.value} onClick={() => pick(t.value)}>
                                <span data-hidden-tab={t.value} className="flex w-full min-w-0 items-center gap-2 whitespace-nowrap">
                                    <span className="flex w-4 shrink-0 justify-center">{t.state !== undefined ? <span className={dot(t.state)} /> : t.icon === null ? <TynnLogo title={null} /> : t.icon ? <Icon name={t.icon} size="xs" /> : null}</span>
                                    <span className="min-w-0 truncate" title={t.name}>{t.name}</span>
                                    {t.state === undefined ? null : <span className="ml-auto shrink-0 pl-4 text-[11px] text-[var(--fg-4)]">{stateWords(t.state)}</span>}
                                </span>
                            </Dropdown.Item>
                        ))}
                    </Dropdown.Items>
                </Dropdown>
            )}
        </span>
    );
}
