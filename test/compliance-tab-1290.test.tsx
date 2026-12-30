// @vitest-environment happy-dom
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addressOf, routeOfAddress, type AddressContext } from '../src/core/address.js';
import { complianceLink } from '../src/core/compliance-view.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { railSurfacesFor, type Surface } from '../src/core/rail-view.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { parseTabs, serializeTabs, tabStrip } from '../src/core/workspace-tabs.js';
import { App } from '../src/renderer/App.js';
import { EMPTY_SNAPSHOT, NO_FEATURES, NO_FILES, NO_TERMINALS, NO_UPDATES, SERVABLE, type AgentDetail, type GenieBridge, type GenieSnapshot } from '../src/renderer/bridge.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { KeptPlace, KeptTabs } from '../src/renderer/kept-tabs.js';

/*
 * TYNN #1290: COMPLIANCE IS A TAB OF EVERY WORKSPACE (the owner, 2026-12-23: "the compliance page is not a page in the sidebar,
 * it's a tab in every workspace"). Here: where the tab stands in the strip, that every link there is leads to the right
 * workspace's tab, in the real App, and that a tab that is kept keeps what was typed. What the tab draws, and that it keeps the
 * person's place, is test/compliance-page-518.test.tsx.
 */
registerAppIcons();

describe('the tab in the strip', () => {
    /** What a person saved before there was such a tab. */
    const SAVED = '{"tabs":[{"id":"tab-2","name":"Zebra","layout":"columns-2","cells":[null,{"kind":"files","ref":null}]},{"id":"tab-1","name":"Ops","layout":"single","cells":[null]}]}';

    it('a person who arranged their tabs finds each where it was: it is added after them, and what is saved is not touched', () => {
        const state = parseTabs(SAVED);
        const strip = tabStrip(state, [{ id: 'a1', name: 'atlas' }], { tynn: true, github: true, storage: true });
        expect(strip.map((t) => (t.kind === 'designed' || t.kind === 'agent' ? t.name : t.kind)))
            .toEqual(['dashboard', 'files', 'artboard', 'atlas', 'Zebra', 'Ops', 'tynn', 'github', 'storage', 'deployment', 'compliance', 'add', 'settings']);
        expect(serializeTabs(state)).toBe(SAVED);
    });

    it('is no page of its own: nothing serves it, and no rail row can be drawn for it', () => {
        expect(SERVABLE).not.toContain('compliance');
        const every: readonly Surface[] = [...SERVABLE, 'compliance'];
        expect(railSurfacesFor(every)).toEqual(railSurfacesFor(SERVABLE));
    });

    it('the source has no second way to it: one command, and the reading of old links', () => {
        const files = (at: string): string[] => readdirSync(at).flatMap((n) => { const p = join(at, n); return statSync(p).isDirectory() ? files(p) : /[.]tsx?$/.test(n) ? [p] : []; });
        const src = files('src').map((p) => [relative('src', p).split(/[/\\]/).join('/'), readFileSync(p, 'utf8')] as const);
        const naming = (what: RegExp) => src.filter(([, text]) => what.test(text)).map(([name]) => name).sort();
        expect(naming(/navigate\('genie:\/\/compliance'\)/i)).toEqual(['renderer/App.tsx']);
        expect(naming(/ComplianceSurface|onPickWorkspace/)).toEqual([]);
        // The phone's own button, inside the workspace chosen there.
        expect(naming(/data-action="open-compliance"/)).toEqual(['renderer/components/MobileShell.tsx']);
    }, 30_000);
});

const TAB = { surface: 'workspace', workspaceId: 'shop', view: 'compliance', panel: null };
const ctx: AddressContext = {
    workstation: 'alphar',
    workspaces: [{ id: 'shop', name: 'Shop', path: '/w/shop' }, { id: 'rules', name: 'Compliance', path: '/w/rules' }],
    agents: [{ id: 'a1', name: 'compliance', workspaceId: 'shop' }],
};

describe('its links', () => {
    it('an old link that names a workspace is that workspace\'s tab, with the chat it carried', () => {
        expect(parseRoute('genie://compliance?workspace=shop')).toMatchObject(TAB);
        expect(formatRoute(parseRoute('genie://compliance?workspace=shop&chat=a1&pin=right'))).toBe('genie://workspace/shop?view=compliance&chat=a1&pin=right');
        expect(formatRoute(parseRoute('genie://workspace/shop?view=compliance'))).toBe('genie://workspace/shop?view=compliance');
    });

    it('the window\'s address names the tab, and the address the page had still leads to it', () => {
        expect(addressOf('genie://workspace/shop?view=compliance', ctx)).toBe('genie://alphar/shop/compliance');
        expect(addressOf('genie://compliance?workspace=shop', ctx)).toBe('genie://alphar/shop/compliance');
        for (const address of ['genie://alphar/shop/compliance', 'genie://alphar/compliance?workspace=shop']) expect(routeOfAddress(address, ctx), address).toBe('genie://workspace/shop?view=compliance');
        for (const route of ['genie://compliance', addressOf('genie://compliance', ctx)]) expect(parseRoute(routeOfAddress(route, ctx)!), route).toMatchObject({ surface: 'compliance' });
    });

    it('an agent or a workspace that is called so keeps an address of its own', () => {
        const agent = addressOf('genie://agent/a1?tab=stream', ctx);
        expect(parseRoute(routeOfAddress(agent, ctx)!)).toMatchObject({ surface: 'agent', agentId: 'a1' });
        const workspace = addressOf('genie://workspace/rules', ctx);
        expect(parseRoute(routeOfAddress(workspace, ctx)!)).toMatchObject({ surface: 'workspace', workspaceId: 'rules', view: 'home' });
    });

    it('one that names no workspace: the one last visited, else the first; a hibernated one is none of them', () => {
        const list = [{ id: 'sleepy', asleep: true }, { id: 'shop' }, { id: 'other' }];
        const tab = (id: string) => `genie://workspace/${id}?view=compliance`;
        expect(complianceLink('genie://compliance', 'other', list)).toBe(tab('other'));
        expect(complianceLink('genie://compliance', null, list)).toBe(tab('shop'));
        expect(complianceLink('genie://compliance', 'sleepy', list)).toBe(tab('shop'));
        expect(complianceLink('genie://compliance?chat=a1', 'other', list)).toBe(`${tab('other')}&chat=a1`);
        // No workspace at all: the Dashboard, which offers to add one. Not read yet: it waits.
        expect(parseRoute(complianceLink('genie://compliance', null, []))).toMatchObject({ surface: 'dashboard' });
        expect(complianceLink('genie://compliance', null, null)).toBe('genie://compliance');
        // CONTROL: any other page is left as it is.
        for (const route of ['genie://dashboard', 'genie://workspace/shop', 'genie://compliance?workspace=shop']) expect(complianceLink(route, 'other', list)).toBe(route);
    });
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root, page: HTMLDivElement;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; page = document.createElement('div'); document.body.appendChild(page); root = createRoot(page); });
afterEach(() => { act(() => root.unmount()); page.remove(); window.location.hash = ''; });

describe('in the App', () => {
    const OS = `agent_${'0'.repeat(32)}`;
    const quiet = <T extends object>(over: object = {}): T => new Proxy(over, {
        get: (had, name) => name in had ? (had as Record<PropertyKey, unknown>)[name] : typeof name === 'symbol' || name === 'then' ? undefined : /^(on[A-Z]|subscribe)/.test(name) ? () => () => {} : () => new Promise(() => {}),
    }) as T;
    const genie = { id: OS, name: 'genie', provider: 'claude', workspaceId: '__genie__', fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null } as unknown as AgentRow;
    const named = (...ids: string[]) => ids.map((id) => ({ id, path: `/w/${id}`, name: id })) as never;
    const estate = (workspaces = named('ws_shop', 'ws_other')): GenieSnapshot => ({ ...EMPTY_SNAPSHOT, workstation: { name: 'desk', healthy: true }, workspaces, agents: [], osAgent: genie });
    const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); };
    const go = async (address: string) => { window.location.hash = `#${address}`; await act(async () => { window.dispatchEvent(new Event('hashchange')); }); await settle(); };
    const hash = () => window.location.hash.slice(1);
    const selected = () => page.querySelector('[data-workspace-tab][aria-selected="true"]')?.getAttribute('data-workspace-tab') ?? null;

    async function open(address: string) {
        let list!: (s: GenieSnapshot) => void;
        const first = new Promise<GenieSnapshot>((ok) => { list = ok; });
        const bridge = {
            snapshot: () => first, subscribe: () => () => {}, agentDetail: () => new Promise<AgentDetail>(() => {}), subscribeAgent: () => () => {},
            workspaces: quiet(), agents: quiet(), compliance: quiet(), files: NO_FILES, terminals: NO_TERMINALS, updates: NO_UPDATES, features: NO_FEATURES,
        } as unknown as GenieBridge;
        window.location.hash = `#${address}`;
        await act(async () => { root.render(<App bridge={bridge} />); });
        await settle();
        return { listed: async (s = estate()) => { await act(async () => { list(s); }); await settle(); await go(hash()); } };
    }

    it('a link with no workspace waits for the workspaces, then is the first one\'s tab, address and all', async () => {
        const w = await open('genie://compliance');
        expect(hash()).toBe('genie://compliance');
        await w.listed();
        expect(hash()).toBe('genie://desk/ws-shop/compliance');
        expect(selected()).toBe('compliance');
    });

    it('it is the tab of the workspace the person is in, or was in last, whatever they opened since', async () => {
        const w = await open('genie://workspace/ws_other');
        await w.listed();
        for (const between of ['genie://workspace/ws_other?view=settings', 'genie://dashboard', `genie://agent/${OS}?tab=stream`, 'genie://workspace/ws_gone']) {
            await go('genie://workspace/ws_other');
            await go(between);
            await go('genie://compliance');
            await go(hash());
            expect(hash(), between).toBe('genie://desk/ws-other/compliance');
            expect(selected(), between).toBe('compliance');
        }
    });

    it('the command opens it there too', async () => {
        const w = await open('genie://workspace/ws_other');
        await w.listed();
        await go('genie://settings');
        await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })); });
        const command = [...document.querySelectorAll<HTMLElement>('[data-command-item="action:go-compliance"]')].at(0);
        expect(command?.textContent).toBe('Open Compliance');
        await act(async () => { command!.click(); });
        await go(hash());
        expect(hash()).toBe('genie://desk/ws-other/compliance');
    });

    it('with no workspace it is the Dashboard', async () => {
        const w = await open('genie://compliance');
        await w.listed(estate(named()));
        expect(parseRoute(routeOfAddress(hash(), { workstation: 'desk', workspaces: [], agents: [] })!)).toMatchObject({ surface: 'dashboard' });
    });
});

describe('a tab that is kept', () => {
    const drew: string[] = [];
    const draw = (id: string | null, others: readonly string[] = ['shop', 'other']) => act(async () => {
        root.render(<KeptTabs keep={(one) => others.includes(one)} draw={(one) => { drew.push(one); return <input aria-label={one} defaultValue="" />; }}>{id === null ? <p>elsewhere</p> : <KeptPlace key={id} id={id} />}</KeptTabs>);
    });
    const field = (id: string) => page.querySelector<HTMLInputElement>(`input[aria-label="${id}"]`);

    it('has what was typed in it where the person left it, for each workspace', async () => {
        await draw('shop');
        field('shop')!.value = 'half a sent';
        await draw(null);
        expect(page.querySelector('input')).toBeNull();
        // Out of sight it is not drawn again with every change of the window.
        drew.length = 0;
        await draw(null);
        await draw(null);
        expect(drew).toEqual([]);
        await draw('other');
        expect(field('other')!.value).toBe('');
        expect(field('shop')).toBeNull();
        field('other')!.value = 'theirs';
        await draw('shop');
        expect(field('shop')!.value).toBe('half a sent');
        expect(field('other')).toBeNull();
        await draw('other');
        expect(field('other')!.value).toBe('theirs');
        // One that is gone starts again.
        await draw('shop', ['shop']);
        await draw('other');
        expect(field('other')!.value).toBe('');
    });
});
