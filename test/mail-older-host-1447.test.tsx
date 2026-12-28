// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GenieMailItem } from '../src/core/genie-mail-inbox.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * A WINDOW NEWER THAN ITS WORKSTATION (Tynn #1447) asks for the mail alone. A Genie up to 2.0.0-beta.69.1 does not know that: it answers
 * with its whole snapshot, and a list that says neither whose it is nor how much each workspace has. The window lists it all the same.
 */
registerAppIcons();
const item = (id: string): GenieMailItem => ({ id, from: 'app@example.test', fromName: 'Storefront', to: ['b@example.test'], subject: `subject ${id}`, snippet: '', at: 0, unread: true, attachments: 0, inboxes: [], workspaces: ['storefront'] });
const quiet = <T extends object>(): T => new Proxy({}, {
    get: (_, name) => typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
}) as T;
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, box: HTMLElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); window.location.hash = ''; });

it.each([
    ['a Genie of before, with everything it has', { ...EMPTY_FEATURES, seq: 2 }],
    ['CONTROL: a Genie of now, with the mail alone', { seq: 2 }],
])('answered by %s, the list is shown', async (_who, rest) => {
    const asked: FeatureAction[] = [];
    const whole: FeatureData = { ...EMPTY_FEATURES, seq: 1, mail: { unread: 2, available: true, changed: 1 } };
    const bridge = {
        snapshot: () => new Promise<GenieSnapshot>(() => {}), subscribe: (heard: (s: GenieSnapshot) => void) => { heard({ ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_1', path: '/w', name: 'storefront' }] as never }); return () => {}; },
        agentDetail: () => new Promise(() => {}), subscribeAgent: () => () => {}, workspaces: quiet(), agents: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, takeOver: () => new Promise(() => {}),
        features: { ...NO_FEATURES, snapshot: async () => whole, act: async (action: FeatureAction) => {
            asked.push(action);
            return { ...rest, mail: { unread: 2, available: true, changed: 1, ...(action.kind === 'mail.list' ? { list: { items: [item('m1'), item('m2')], total: 2 } } : {}) } } as FeatureData;
        } },
    } as unknown as GenieBridge;
    window.location.hash = '#genie://mail';
    await act(async () => { root.render(<App bridge={bridge} />); });
    await act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => { setTimeout(r, 20); }); });
    expect(asked.filter((a) => a.kind === 'mail.list')).toContainEqual({ kind: 'mail.list', show: null, alone: true });
    expect([...box.querySelectorAll('[data-mail-item]')].map((r) => r.getAttribute('data-mail-item'))).toEqual(['m1', 'm2']);
    expect(box.querySelector('[data-mail-total]')?.textContent).toContain('Genie Mail');
    expect(box.querySelector('[data-mail-problem], [data-mail-loading]')).toBeNull();
});
