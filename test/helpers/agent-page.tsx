import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';

/** An agent's page as it is drawn, and its ⋯ menu opened by a press (happy-dom). `menu`: '' where it has none. `press`: an item pressed then. */
export function pageWithMenu(page: ReactElement, press?: string): { readonly html: string; readonly menu: string; readonly items: readonly string[]; readonly head: Element | null } {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(page));
    const html = host.innerHTML, more = host.querySelector<HTMLButtonElement>('[data-action="agent-more"]');
    if (more) act(() => { more.click(); });
    const menu = document.querySelector('[role="menu"]');
    const seen = { html, menu: menu?.innerHTML ?? '', items: [...(menu?.querySelectorAll('[data-menu-item]') ?? [])].map((el) => el.getAttribute('data-menu-item')!), head: menu?.querySelector('[data-menu-head]')?.cloneNode(true) as Element | undefined ?? null };
    if (press !== undefined) act(() => { menu!.querySelector(`[data-menu-item="${press}"]`)!.closest<HTMLElement>('[role="menuitem"], button')!.click(); });
    act(() => root.unmount());
    host.remove();
    return seen;
}
