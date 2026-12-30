// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { Dashboard } from '../src/renderer/components/Dashboard.js';
import { setDashboardFilter } from '../src/renderer/dashboard-filter.js';

/** WHICH AGENTS THE DASHBOARD SHOWS IS REMEMBERED, AND ONE CHOICE FOR ALL THAT SHOW THEM (Tynn #733; the sidebar's list went with Tynn #1594). */
const row = (id: string, state: AgentRow['state']): AgentRow => ({
    id, name: id, provider: 'claude', workspaceId: 'tynn', fidelity: 'declared', state, duration: null, ask: null, reason: null, fixes: [], step: null,
    target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null,
});
const AGENTS = [row('a_idle', 'idle'), row('a_sleep', 'sleeping'), row('a_stop', 'stopped')];
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; window.localStorage.clear(); });
const one = (id: string) => <div id={id}><Dashboard rows={AGENTS} workspaces={[{ id: 'tynn', path: '/w/tynn' }]} onOpenAgent={() => {}} onAddAgent={() => {}} /></div>;
const listed = (id: string) => [...host.querySelectorAll<HTMLElement>(`#${id} [data-dashboard-list] [data-agent]`)].map((e) => e.dataset['agent']).sort();

describe('the Sleeping / Stopped filter', () => {
    it('hides both until asked, and is read again as it was left', () => {
        act(() => root.render(one('first')));
        expect(listed('first')).toEqual(['a_idle']);
        act(() => host.querySelector<HTMLElement>('[data-dashboard-filter="sleeping"]')!.click());
        expect(listed('first')).toEqual(['a_idle', 'a_sleep']);
        act(() => root.unmount());
        root = createRoot(host);
        act(() => root.render(one('again')));
        expect(listed('again')).toEqual(['a_idle', 'a_sleep']);
    });

    it('a change reaches every one that is shown at once, also from elsewhere (the Command Window) and from another window', () => {
        act(() => root.render(<>{one('first')}{one('second')}</>));
        act(() => host.querySelector<HTMLElement>('#first [data-dashboard-filter="stopped"]')!.click());
        expect(listed('second')).toEqual(['a_idle', 'a_stop']);
        act(() => setDashboardFilter('stopped', false));
        expect([listed('first'), listed('second')]).toEqual([['a_idle'], ['a_idle']]);
        window.localStorage.setItem('genie.dashboard.show.sleeping', '1');
        act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'genie.dashboard.show.sleeping' })); });
        expect([listed('first'), listed('second')]).toEqual([['a_idle', 'a_sleep'], ['a_idle', 'a_sleep']]);
    });
});
