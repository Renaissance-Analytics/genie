// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertToasts } from '../src/renderer/components/AlertToasts.js';
import { useAlertToasts, type AlertShown } from '../src/renderer/use-alerts.js';

/**
 * A NOTICE A PERSON HAS TO ACT ON STAYS (Tynn #1285): what came of a workspace that was being added may come an hour after its dialog
 * was closed. It is this window's own to say, so no Deck item keeps it: it stays until its close button is pressed.
 */
let root: Root, box: HTMLElement, front = true, show: (said: AlertShown) => void = () => {};
function Window() {
    const { alertToasts, dismissAlert, showAlert } = useAlertToasts(null, []);
    show = showAlert;
    return <AlertToasts toasts={alertToasts} onDismiss={dismissAlert} />;
}
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; front = true;
    vi.useFakeTimers(); vi.spyOn(document, 'hasFocus').mockImplementation(() => front);
    box = document.createElement('div'); document.body.append(box); root = createRoot(box);
    await act(async () => { root.render(<Window />); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const say = (title: string, stays = false) => act(async () => { show({ title, body: 'why', ...(stays ? { stays: true as const } : {}) }); });
const minutes = (n: number) => act(async () => { vi.advanceTimersByTime(n * 60_000); });
const titles = () => [...box.querySelectorAll('[data-alert-toast]')].map((t) => t.querySelector('p')!.textContent);

describe('a notice that stays', () => {
    it('is there after a minute, and an hour, and gone with its close button', async () => {
        await say('It was not added', true); await minutes(1); expect(titles()).toEqual(['It was not added']);
        await minutes(60); expect(titles()).toEqual(['It was not added']);
        await act(async () => { box.querySelector<HTMLButtonElement>('[data-alert-toast-dismiss]')!.click(); });
        expect(titles()).toEqual([]);
    });
    it('CONTROL: any other is gone after a minute', async () => {
        await say('It finished'); expect(titles()).toEqual(['It finished']); await minutes(1); expect(titles()).toEqual([]);
    });
    it('is not pushed out by the many that pass', async () => {
        await say('It was not added', true); for (let i = 0; i < 12; i += 1) await say(`passes ${i}`);
        await minutes(1); expect(titles()).toEqual(['It was not added']);
    });
    it('with Genie behind another app, the system says it once, and it is in the window as well', async () => {
        const told: string[] = [];
        vi.stubGlobal('Notification', class { static permission = 'granted'; constructor(title: string) { told.push(title); } close(): void {} });
        front = false; await say('It was not added', true); await say('It finished');
        expect([told, titles()]).toEqual([['It was not added', 'It finished'], ['It was not added']]);
    });
});
