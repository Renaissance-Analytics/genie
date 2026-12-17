// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateChip } from '../src/core/update-chip.js';
import { whatsNewFor } from '../src/core/whats-new.js';
import { TitleBar, type TitleBarProps } from '../src/renderer/components/TitleBar.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * "GENIE" AND THE BUILD NUMBER IN THE TITLE BAR OPEN WHAT'S NEW (Tynn #1075; the owner asked for it two versions before).
 *
 * The mark was one button (logo, "Genie", "v<build>") that went to the Dashboard. Now the logo still goes to the Dashboard,
 * and "Genie v<build>" is its own Fancy button that opens What's New: the latest update's details, the same window Help →
 * What's new opens (Tynn #762). It must look clickable (a pointer and a hover) and sit outside the bar's drag region.
 */
registerAppIcons();
const NO_DRAG = '[-webkit-app-region:no-drag]';

let host: HTMLDivElement;
let root: Root;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = '';
});

interface Calls { whatsNew: number; navigate: string[] }
function draw(extra: Partial<TitleBarProps> = {}): Calls {
    const calls: Calls = { whatsNew: 0, navigate: [] };
    const props: TitleBarProps = {
        route: 'genie://dashboard',
        workstation: { name: 'alphar', healthy: true },
        onNavigate: (r) => { calls.navigate.push(r); },
        onOpenPalette: () => {},
        platform: 'generic',
        version: '2.0.0-beta.67',
        onOpenWhatsNew: () => { calls.whatsNew++; },
        ...extra,
    };
    act(() => root.render(<TitleBar {...props} />));
    return calls;
}
const whatsNewButton = () => host.querySelector<HTMLButtonElement>('[data-action="whats-new"]');
/** Whether the element or an ancestor inside the bar is out of the drag region. */
const inNoDrag = (el: Element | null): boolean => {
    for (let e = el; e && !e.hasAttribute('data-title-bar'); e = e.parentElement) if (e.className.toString().includes(NO_DRAG)) return true;
    return false;
};

describe('the title text opens What\'s New', () => {
    it('"Genie" and the build number are one real Fancy button, and a click opens What\'s New — not the Dashboard', () => {
        const calls = draw();
        const b = whatsNewButton();
        expect(b, 'a [data-action="whats-new"] button').not.toBeNull();
        expect(b!.tagName).toBe('BUTTON');
        expect(b!.hasAttribute('data-react-fancy-button')).toBe(true);
        expect(b!.textContent).toContain('Genie');
        expect(b!.textContent).toContain('v2.0.0-beta.67');
        expect(b!.getAttribute('aria-label')).toMatch(/What[’']s new/);
        act(() => b!.click());
        expect(calls.whatsNew).toBe(1);
        expect(calls.navigate).toEqual([]);
    });

    it('it looks clickable: a pointer, a hover, and out of the drag region (else the OS takes the click)', () => {
        draw();
        const b = whatsNewButton()!;
        expect(b.className).toContain('cursor-pointer');
        expect(b.className).toMatch(/hover:/);
        expect(inNoDrag(b)).toBe(true);
    });

    it('CONTROL: the logo still goes to the Dashboard, and does not open What\'s New', () => {
        const calls = draw();
        const logo = host.querySelector<HTMLButtonElement>('button[data-nav="genie://dashboard"]');
        expect(logo).not.toBeNull();
        // Two buttons, side by side: a button inside a button is not a thing a browser keeps.
        expect(logo!.contains(whatsNewButton())).toBe(false);
        act(() => logo!.click());
        expect(calls.navigate).toEqual(['genie://dashboard']);
        expect(calls.whatsNew).toBe(0);
    });

    it('with an update to act on, the build number gives way to the chip, and "Genie" still opens What\'s New', () => {
        const calls = draw({ update: updateChip({ phase: 'available', version: '2.0.0-beta.68', percent: null } as never), onOpenUpdate: () => {} });
        const b = whatsNewButton()!;
        expect(b.textContent).toContain('Genie');
        expect(b.textContent).not.toContain('v2.0.0-beta.67');
        act(() => b.click());
        expect(calls.whatsNew).toBe(1);
    });

    it('CONTROL: a workspace-share window has no What\'s New button (it shows no workstation controls)', () => {
        draw({ scopedHome: 'genie://workspace/orbit' });
        expect(whatsNewButton()).toBeNull();
    });
});

describe('what it shows when asked: the latest update\'s details', () => {
    const notes = {
        '2.0.0-beta.66': '## What\'s new\n\n- older\n',
        '2.0.0-beta.67': '## What\'s new\n\n- the launcher\n',
        '2.0.0-beta.69': '## What\'s new\n\n- not out yet\n',
    };
    it('the running build\'s own notes when it has them', () => {
        expect(whatsNewFor('2.0.0-beta.67', '2.0.0-beta.67', notes, true)?.notes).toBe('- the launcher');
    });
    it('a build with no notes of its own shows the newest notes at or below it — never nothing, never a newer build\'s', () => {
        expect(whatsNewFor('2.0.0-beta.68', '2.0.0-beta.67', notes, true)).toEqual({ version: '2.0.0-beta.67', notes: '- the launcher' });
    });
    it('CONTROL: not asked for, a build with no notes still shows nothing on its own', () => {
        expect(whatsNewFor('2.0.0-beta.68', '2.0.0-beta.67', notes, false)).toBeNull();
    });
});
