// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserQuestion, BrowserSnapshot } from '../src/main/genie-browser-window.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';

/*
 * THE QUESTION ABOUT UNSAVED TEXT, DRAWN BY THE BROWSER WINDOW (Tynn #1078). The desktop's own box came up behind the
 * window on Hyprland, where nobody could see it. Drawn here it cannot. Escape, Enter and a click beside it keep the pages.
 */

const snapshot = (question: BrowserQuestion | null): BrowserSnapshot => ({ notice: null, tabs: [], active: null, presetId: 'fit', presets: [], sites: [], question });
const nothing = () => {};

describe('the question in the browser window', () => {
    let root: Root;
    let box: HTMLElement;
    const answered = vi.fn<(id: number, close: boolean) => void>();
    const show = async (question: BrowserQuestion | null) => {
        await act(async () => { root.render(<GenieBrowserChrome snapshot={snapshot(question)} refusal={null} onNavigate={nothing} onOpen={nothing} onActivate={nothing} onClose={nothing} onNewTab={nothing} onBack={nothing} onForward={nothing} onReload={nothing} onPreset={nothing} onMachine={nothing} onSitesMenu={async () => null} onAnswer={answered} />); });
        // The effects run as `act` ends; the keyboard moves just after them.
        await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    };
    const question = () => document.querySelector<HTMLElement>('[data-browser-question]');
    const button = (which: 'close' | 'keep') => document.querySelector<HTMLButtonElement>(`[data-browser-answer="${which}"]`)!;
    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        answered.mockClear();
        box = document.body.appendChild(document.createElement('div'));
        root = createRoot(box);
    });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.unstubAllGlobals(); });

    it('names the machine and its pages, with “Keep them open” ready for Enter', async () => {
        await show({ id: 4, name: 'studio', pages: ['Payroll', 'Editor'] });
        const said = document.body.textContent ?? '';
        expect(said).toContain('Close these 2 pages of studio?');
        expect(said).toContain('What you typed in these pages is not saved');
        expect(said).toMatch(/Payroll\s*Editor/);
        expect([button('close').textContent, button('keep').textContent]).toEqual(['Close them', 'Keep them open']);
        expect(document.activeElement).toBe(button('keep'));
    });

    it('each button gives its answer, by the question’s number', async () => {
        await show({ id: 4, name: 'studio', pages: ['Payroll'] });
        await act(async () => { button('close').click(); });
        await act(async () => { button('keep').click(); });
        expect(answered.mock.calls).toEqual([[4, true], [4, false]]);
    });

    it('Escape keeps them', async () => {
        await show({ id: 5, name: 'studio', pages: ['Payroll'] });
        await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
        expect(answered.mock.calls).toEqual([[5, false]]);
    });

    it('the next question has the keyboard on “Keep” too; none, none drawn', async () => {
        await show({ id: 6, name: 'studio', pages: ['Payroll'] });
        button('close').focus();
        await show({ id: 7, name: 'attic', pages: ['Tracker'] });
        expect(document.activeElement).toBe(button('keep'));
        await show(null);
        expect(question()).toBeNull();
    });
});
