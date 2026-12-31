// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { devicesLostDeckItem, devicesUnreadDeckItem } from '../src/core/paired-devices-notice.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { RemoteAccess } from '../src/renderer/components/FeatureSurfaces.js';
import { NoticeToastStack } from '../src/renderer/components/NoticeToasts.js';
import type { FeatureAction, RemoteSection } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/** WHAT THE PERSON SEES OF A LIST OF PAIRED DEVICES THAT IS DAMAGED OR CANNOT BE READ (Tynn #1733): one notice, and the page itself. */
registerAppIcons();
const AT = Date.UTC(2026, 11, 31, 12), WHY = 'could not be read because another program is using it';
const lost = devicesLostDeckItem({ at: new Date(AT).toISOString(), kept: 'remote-devices.json.corrupt-1' }, 'workshop');
const unread = devicesUnreadDeckItem({ why: WHY, since: AT }, 'workshop');
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const at = document.createElement('div');
    document.body.appendChild(at);
    root = createRoot(at);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const draw = (node: ReactNode): void => { act(() => root.render(node)); };

describe('the notices', () => {
    const labels = (item: DeckItem) => (item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : []);
    const toast = (item: DeckItem): string => {
        draw(<NoticeToastStack view={{ shown: [item], more: 0, total: 1, expanded: false, timed: [] }} row={{ answering: null, onAnswer: () => undefined, onOpenItem: () => undefined, now: AT } as never} onExpand={() => undefined} />);
        return document.querySelector(`[data-notice-toast="${item.id}"]`)!.textContent ?? '';
    };

    it('damaged: it says to pair again and where, and stays until it is dismissed', () => {
        expect([lost.notice, lost.priority, lost.at, labels(lost)]).toEqual(['action', 'high', AT, ['Dismiss']]);
        for (const words of ['Pair your phones again', 'was damaged', 'Settings > Remote access', 'The old list is kept.']) expect(toast(lost)).toContain(words);
    });

    it('not readable: it says why, that nothing is lost, and offers Try again', () => {
        expect(labels(unread)).toEqual(['Try again']);
        for (const words of [WHY, 'Until that is put right, no paired device can connect.', 'nothing in it is changed']) expect(toast(unread)).toContain(words);
        expect(toast(unread)).not.toContain('Pair your phones again');
    });

    it('names no file', () => { for (const item of [lost, unread]) expect(JSON.stringify(item)).not.toMatch(/json|corrupt|runtime/i); });

    it('their buttons do it, and say when it did not work', async () => {
        expect([resolveDeckAnswer(lost, 'dismiss'), resolveDeckAnswer(unread, 'again')]).toEqual([{ kind: 'dismiss-devices-lost' }, { kind: 'read-devices' }]);
        const calls: string[] = [];
        let there = false;
        const ports = { deckItems: () => [lost, unread], pairedDevices: { dismissLost: async () => { calls.push('dismiss'); return true; }, readAgain: async () => { calls.push('again'); if (!there) throw new Error('still not'); } } } as unknown as DeckAnswerPorts;
        const press = (item: DeckItem, optionId: string) => answerDeck({ kind: 'deck.answer', item: { id: item.id }, optionId } as never, ports);
        await press(lost, 'dismiss');
        await expect(press(unread, 'again')).rejects.toThrow('still not');
        there = true;
        await press(unread, 'again');
        expect(calls).toEqual(['dismiss', 'again', 'again']);
    });
});

describe('Settings > Remote access', () => {
    const remote = { host: 'workshop', url: 'wss://workshop:7421/genie', unavailable: null, locked: false, pin: null, devices: [], connections: [], enabled: true, firewall: false, pairRequests: [] } as unknown as RemoteSection;
    const asked: FeatureAction[] = [];
    const page = (section: RemoteSection): string => {
        draw(<RemoteAccess remote={section} workspaces={[]} onAction={((action: FeatureAction) => { asked.push(action); return Promise.resolve({ ok: true }); }) as never} now={AT} />);
        return document.body.textContent ?? '';
    };

    it('while the list cannot be read it says so, offers Try again and no pairing', () => {
        const text = page({ ...remote, devicesUnread: WHY });
        expect(text).toContain(`The list of devices paired with workshop ${WHY}.`);
        expect(text).not.toContain('No device has paired');
        expect(document.querySelector('[data-action="pair-device"]')).toBeNull();
        act(() => { document.querySelector<HTMLElement>('[data-action="read-devices"]')!.click(); });
        expect(asked).toEqual([{ kind: 'remote.readDevices' }]);
    });

    it('otherwise the page is as it was', () => {
        expect(page(remote)).toContain('No device has paired with workshop.');
        expect(document.querySelector('[data-action="pair-device"]')).not.toBeNull();
        expect(document.querySelector('[data-action="read-devices"]')).toBeNull();
    });
});
