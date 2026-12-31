// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_HEIGHT, EMPTY_TOASTS, toastReducer, toastView } from '../src/core/approval-toasts.js';
import type { DeckItem } from '../src/core/deck.js';
import type { DeployPlanView } from '../src/core/deploy-view.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';

/*
 * APPROVE IS NEVER PRESSED WITH NOT ONE STEP IN VIEW (Tynn #874; seen in a picture of a window of 1000 x 800 with three plans above). The part of
 * the notice that scrolls is never lower than its title and one whole step, and the notice is as high as that takes; then the stack scrolls. The
 * layout is stated here; that it holds is measured in the app.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const step = (name: string) => ({ icon: 'plus', does: 'Make database', name, detail: 'PostgreSQL 18', price: 'No cost', short: 'No cost', destroys: false, also: [] });
const plan: DeployPlanView = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [step('orders'), step('users')], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', keys: null, manage: null, type: [] };
const item = { id: 'deploy_i-1', source: 'agent-question', agentId: null, agentName: 'atlas', workspaceId: 'ws-1', title: 'atlas wants to change web', blocking: false, priority: 'high', at: 0, forwardedFrom: null, noNote: true, answer: { kind: 'inline', options: [] }, lines: [], deploy: plan } as unknown as DeckItem;

let mount: HTMLDivElement, root: Root, foot: number, resized: (() => void)[];
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    foot = 144; resized = [];
    vi.stubGlobal('ResizeObserver', class { constructor(say: () => void) { resized.push(say); } observe() {} unobserve() {} disconnect() {} });
    // The card begins at 500; its scrolled part at 540, 64 high; each step is 70 high, the first from 610.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const up = this.parentElement?.parentElement?.scrollTop ?? 0;
        const [top, bottom] = this.hasAttribute('data-approval-toast') ? [500, 616 + foot] : this.hasAttribute('data-deploy-scrolls') ? [540, 604] : this.hasAttribute('data-deploy-answer') ? [616, 616 + foot]
            : this.hasAttribute('data-deploy-step') ? (this.previousElementSibling === null ? [610 - up, 680 - up] : [680 - up, 750 - up]) : [0, 0];
        return { top, bottom, left: 0, right: 0, x: 0, y: top, width: 0, height: bottom - top, toJSON: () => ({}) } as DOMRect;
    });
    mount = document.createElement('div'); document.body.appendChild(mount);
    root = createRoot(mount);
});
afterEach(() => { act(() => root.unmount()); mount.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const part = () => mount.querySelector<HTMLElement>('[data-deploy-scrolls]')!;
const least = () => [part().style.minHeight, mount.querySelector<HTMLElement>('[data-approval-toast]')!.style.getPropertyValue('--card-least')];
const open = () => act(async () => { root.render(<ApprovalToastStack view={toastView(toastReducer(EMPTY_TOASTS, { kind: 'items', items: [item], dnd: false }), [item])} onAnswer={() => {}} onExpand={() => {}} />); });
const change = () => act(async () => { for (const say of resized) say(); await new Promise((r) => setTimeout(r, 60)); });

describe('a plan in a notice', () => {
    it('what scrolls is at least its title and one whole step, and the card has room for that beside its answers', async () => {
        await open();
        // 540 to 680; and 40 above it, 12 between, 144 below.
        expect(least()).toEqual(['140px', '336px']);
    });

    it('the same where it was scrolled down, and new when what is below it grows', async () => {
        await open();
        part().scrollTop = 30;
        foot = 200;
        await change();
        expect(least()).toEqual(['140px', '392px']);
    });

    it('a card may be as high as that, also where the column is lower', () => {
        expect(CARD_HEIGHT).toBe('max-h-[max(calc(var(--toast-room,100vh)-var(--toast-lines,0px)),var(--card-least,0px))]');
    });
});
