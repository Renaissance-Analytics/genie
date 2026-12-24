// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsView } from '../src/core/accounts-view.js';
import { actOnConnectLink } from '../src/core/connect-link.js';
import { AccountsChip } from '../src/renderer/components/AccountsChip.js';
import { ConnectDialog } from '../src/renderer/components/ConnectMenu.js';
import { TitleBar, type TitleBarProps } from '../src/renderer/components/TitleBar.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A SHARE LINK THAT OPENED TAKES ITS DIALOG WITH IT, AND NO TOOLTIP LIES OVER AN OPEN MENU (Tynn #1305).
 *
 * "Open a share link" stayed over the main window after the link's machine had its own window. And the title bar's machine
 * menu opens under the mouse, where its button's own tooltip covered its first line until the mouse moved.
 */
registerAppIcons();
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
    host.remove();
    document.body.innerHTML = '';
});
const q = (sel: string) => document.querySelector(sel) as HTMLElement | null;
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe('the share link dialog', () => {
    const LINK = 'genie://workstation/open?id=ws_1&name=studio';
    type Answer = { ok: boolean; note: string; opened?: 'window' | 'browser' };
    function dialog(openLink: (text: string) => Promise<Answer>) {
        const onClose = vi.fn();
        let opened: (() => void) | null = null;
        const watch = vi.fn((listener: () => void) => { opened = listener; return () => { opened = null; }; });
        act(() => { root.render(<ConnectDialog mode="link" onClose={onClose} workstations={null} onOpenSurface={() => {}} onSwitch={() => {}} openLink={openLink} onWindowOpened={watch} />); });
        return { onClose, windowOpens: () => act(() => { opened?.(); }) };
    }
    const field = () => q('[data-share-link-input]') as HTMLInputElement;
    async function paste(text: string): Promise<void> {
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
            field().dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => { q('[data-action="open-share-link"]')!.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        await settle();
    }

    it('closes once the machine has its window', async () => {
        const { onClose } = dialog(async () => ({ ok: true, note: 'Opening studio in its own window', opened: 'window' }));
        await paste(LINK);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('stays with the reason and what was typed when the link did not open', async () => {
        const { onClose } = dialog(async () => ({ ok: false, note: 'That is not a share link.' }));
        await paste('genie://something-else');
        expect(onClose).not.toHaveBeenCalled();
        expect(document.body.textContent).toContain('That is not a share link.');
        expect(field().value).toBe('genie://something-else');
    });

    it('an invite opened in the browser: it says what to do there, and closes when the machine’s window opens', async () => {
        const { onClose, windowOpens } = dialog(async () => ({ ok: true, note: 'Opened the invite in your browser', opened: 'browser' }));
        await paste('https://tynn.ai/invites/accept/tok');
        expect(onClose).not.toHaveBeenCalled();
        expect(document.body.textContent).toContain('Opened the invite in your browser');
        windowOpens();
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('a window that opens while another link is being typed does not take that away', async () => {
        const { onClose, windowOpens } = dialog(async () => ({ ok: true, note: 'x', opened: 'window' }));
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'half a li');
            field().dispatchEvent(new Event('input', { bubbles: true }));
        });
        windowOpens();
        expect(onClose).not.toHaveBeenCalled();
        expect(field().value).toBe('half a li');
    });

    it('a dialog closed by hand before the answer closes nothing after it', async () => {
        let answer: (a: Answer) => void = () => {};
        const { onClose } = dialog(() => new Promise<Answer>((r) => { answer = r; }));
        await paste(LINK);
        act(() => { root.render(<p>closed</p>); });
        answer({ ok: true, note: 'x', opened: 'window' });
        await settle();
        expect(onClose).not.toHaveBeenCalled();
    });

    it('what opened is said: the window, the browser, or that there is no window', async () => {
        const link = { ok: true as const, link: { kind: 'workstation' as const, workstationId: 'ws_1', name: 'studio' } };
        const deps = (there: boolean) => ({ openExternal: async () => true, openWorkstation: () => there });
        expect(await actOnConnectLink(link, deps(true))).toMatchObject({ ok: true, opened: 'window' });
        const none = await actOnConnectLink(link, deps(false));
        expect(none.ok).toBe(false);
        expect(none.note).toContain('studio');
        expect(await actOnConnectLink({ ok: true, link: { kind: 'invite', url: 'https://tynn.ai/invites/accept/tok' } }, deps(true))).toMatchObject({ ok: true, opened: 'browser' });
    });

    it('wired: main says whether the window is there and tells every window, and the dialog hears it', () => {
        const read = (p: string) => readFileSync(`src/${p}`, 'utf8').replace(/\r\n/g, '\n');
        const main = read('main/main.ts');
        const body = main.slice(main.indexOf('function openRemoteWindow('), main.indexOf('function closeRelayWindowsOfOtherAccounts('));
        expect(body.match(/return remoteWindowThere\(\);/g)).toHaveLength(2);
        expect(body.match(/return false;/g)).toHaveLength(2);
        expect(main).toContain("broadcast('genie:remote-window-opened')");
        expect(main).toContain('openWorkstation: (id, name) => openRemoteWindow(`relay:${id}`, name ?? null),');
        expect(read('main/preload.ts')).toContain("ipcRenderer.on('genie:remote-window-opened', handler)");
        expect(read('renderer/App.tsx')).toMatch(/onWindowOpened=\{[^\n]*tynnNetwork\?\.onWindowOpened\}/);
    });
});

describe('a title bar button that opens a menu', () => {
    function Bar({ inboxOpen = false }: { inboxOpen?: boolean }) {
        const props = {
            route: 'genie://dashboard',
            workstation: { name: 'studio', healthy: true },
            onNavigate: () => {},
            onOpenPalette: () => {},
            platform: 'generic',
            update: null,
            inbox: { unread: 2, open: inboxOpen, onToggle: () => { act(() => { root.render(<Bar inboxOpen={!inboxOpen} />); }); } },
            gapps: { apps: [] },
            connect: { workstations: { ok: true, workstations: [] }, onOpenWorkstation: () => {}, onRefresh: () => {} },
        } as unknown as TitleBarProps;
        return <TitleBar {...props} />;
    }
    const hover = (el: HTMLElement) => act(() => {
        el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(1_000);
    });
    /** The bubbles a person sees. */
    const bubbles = () => [...document.querySelectorAll('[data-react-fancy-tooltip]')].filter((b) => !b.classList.contains('hidden')).map((b) => b.textContent);

    it.each([
        ['the machine menu', '[data-system-icon="Connect"]', 'Connect'],
        ['the AgentInbox', '[data-system-icon="AgentInbox"]', 'AgentInbox'],
        ['the GApp Store', '[data-feature="GApps"]', 'GApps'],
    ])('%s: its tooltip is there under the mouse, and gone while it is open', (_name, sel, words) => {
        act(() => { root.render(<Bar />); });
        hover(q(sel)!);
        // CONTROL: closed, the bubble is seen.
        expect(bubbles()).toHaveLength(1);
        expect(bubbles()[0]).toContain(words);
        act(() => { q(sel)!.click(); });
        act(() => { vi.advanceTimersByTime(2_000); });
        expect(bubbles()).toEqual([]);
        act(() => { q(sel)!.click(); });
        act(() => { vi.advanceTimersByTime(2_000); });
        expect(bubbles(), 'closed again, the bubble is back').toHaveLength(1);
    });

    it('pressed before its tooltip came: none comes over the open menu', () => {
        act(() => { root.render(<Bar />); });
        const button = q('[data-system-icon="Connect"]')!;
        act(() => { button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body })); });
        act(() => { button.click(); });
        act(() => { vi.advanceTimersByTime(2_000); });
        expect(q('[data-connect-menu]')).not.toBeNull();
        expect(bubbles()).toEqual([]);
    });

    it('CONTROL: a button that opens no menu keeps its tooltip after a press', () => {
        act(() => { root.render(<Bar />); });
        const search = q('[data-palette]')!;
        hover(search);
        act(() => { search.click(); });
        expect(bubbles()).toHaveLength(1);
    });

    it('an account’s own hover words are not over its open menu either', () => {
        const id = `account_${'a'.repeat(32)}`;
        const [view] = accountsView([{ id, provider: 'claude', label: 'Work Max', identity: { email: 'work@example.invalid', plan: 'max' } }], [], { claude: id });
        act(() => { root.render(<AccountsChip view={view!} offer={null} now={0} />); });
        const chip = q('[data-account-chip]')!;
        const titles = () => [chip, ...chip.querySelectorAll('[title]')].filter((e) => e.hasAttribute('title')).length;
        // CONTROL: closed, the provider's name and the whole address are one hover away.
        expect(titles()).toBe(2);
        act(() => { chip.click(); });
        expect(chip.getAttribute('aria-expanded')).toBe('true');
        expect(titles()).toBe(0);
        expect(chip.querySelector('[data-provider-logo]')?.getAttribute('aria-label')).toBe('Claude Code');
    });
});
