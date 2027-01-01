import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openedYours, openYours, pressOfFeature } from '../src/core/feature-press.js';
import type { AtWork } from '../src/core/at-work.js';
import { runBrowserLink, type BrowserLinkClient } from '../src/main/browser-process-link.js';
import { BrowserService, type BrowserEvent } from '../src/main/browser-service.js';
import { GenieBrowserSet } from '../src/main/genie-browser-set.js';
import type { BrowserSnapshot } from '../src/main/genie-browser-window.js';
import { WORK_SHOWN_AFTER_MS } from '../src/main/features-host.js';
import { CALLER_A, deferred, workspaceCallerFixture } from './helpers/features-host-workspace-caller.js';

/**
 * A SITE BEING OPENED IN THE PERSON'S OWN BROWSER IS ONE PIECE OF WORK (Tynn #1285), wherever its button is: the site's row in Hosting,
 * its panel, each window of the Genie browser. That one is a process of its own, which hears from the host what the others asked.
 */
const SITES = [{ id: 'site_moic', host: 'moic.gen' }, { id: 'site_docs', host: 'Docs.gen' }];
const settled = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => { vi.useRealTimers(); });

describe('which work it is', () => {
    it('the panel’s and the browser’s press is the row’s, for a site the host lists', () => {
        const row = pressOfFeature({ kind: 'hosting.openInYourBrowser', siteId: 'site_docs' });
        expect(pressOfFeature(openYours(SITES, 'docs.gen'))).toEqual(row);
        expect(openYours(SITES, 'MOIC.gen')).toEqual({ kind: 'hosting.openInYourBrowser', siteId: 'site_moic' });
    });
    it('one it does not list is asked for by its name, and refused by the host in its own words', () => {
        expect(openYours(SITES, 'gone.gen')).toEqual({ kind: 'hosting.openInYourBrowser', host: 'gone.gen' });
    });
    it('and back: the sites that a list of work names, asked for by id or by name', () => {
        const by = (action: Parameters<typeof pressOfFeature>[0]): AtWork => pressOfFeature(action);
        expect(openedYours(SITES, [by({ kind: 'hosting.openInYourBrowser', siteId: 'site_docs' })])).toEqual(['docs.gen']);
        expect(openedYours(SITES, [by({ kind: 'hosting.openInYourBrowser', host: 'moic.gen' })])).toEqual(['moic.gen']);
        expect(openedYours(SITES, [by({ kind: 'hosting.restartSite', siteId: 'site_moic' })])).toEqual([]);
        expect(openedYours(SITES, [])).toEqual([]);
    });
});

describe('the host’s list, passed on', () => {
    it('is told when it changes, beginning and end', async () => {
        const f = await workspaceCallerFixture(), told: (readonly AtWork[])[] = [];
        try {
            (f.service.ports as { atWorkChanged?: (list: readonly AtWork[]) => void }).atWorkChanged = (list) => { told.push(list); };
            const gate = deferred(), work = pressOfFeature(openYours(SITES, 'moic.gen')), done = f.service.during(work, () => gate.promise);
            await new Promise((r) => setTimeout(r, WORK_SHOWN_AFTER_MS + 50));
            expect([told.at(-1), (await f.snapshot(CALLER_A)).atWork]).toEqual([[work], [work]]);
            gate.resolve(); await done;
            expect(told.at(-1)).toEqual([]);
        } finally { await f.settle(); await f.close(); }
    });
});

describe('the browser service', () => {
    const service = () => { const s = new BrowserService(), events: BrowserEvent[] = []; s.onEvent((e) => { events.push(e); }); return { s, events, told: () => events.filter((e) => e.kind === 'opening') }; };
    it('answers the browser that asks what is being opened, and tells it each change once', async () => {
        const { s, told } = service();
        s.opening(['moic.gen']);
        await s.call('register', [], 'browser');
        expect(told()).toEqual([]);
        expect(await s.call('opening', [], 'browser')).toEqual(['moic.gen']);
        s.opening(['moic.gen']); s.opening([]);
        expect(told()).toEqual([{ kind: 'opening', hosts: [] }]);
    });
    it('a browser that never asked is told nothing: one from before this takes what it does not know for a page to open', async () => {
        const { s, told } = service();
        await s.call('register', [], 'older');
        s.opening(['moic.gen']);
        expect(told()).toEqual([]);
        // Nor the one after a browser that did: gone meanwhile, or put in its place.
        await s.call('opening', [], 'older'); s.dropped('older');
        s.opening(['docs.gen']);
        await s.call('register', [], 'next'); await s.call('opening', [], 'next'); await s.call('register', [], 'last');
        s.opening([]);
        expect(told()).toEqual([]);
    });
    it('and only the linked browser may ask', async () => {
        const { s } = service();
        await s.call('register', [], 'browser');
        await expect(s.call('opening', [], 'window')).rejects.toThrow(/only the linked browser/);
    });
});

describe('the browser’s link', () => {
    function link(opening: () => Promise<unknown>) {
        let hear: (e: BrowserEvent) => void = () => {}, lost = () => {};
        const heard: (readonly string[])[] = [], open = vi.fn(), log = vi.fn();
        const client: BrowserLinkClient = {
            browserCall: async (method) => (method === 'register' ? { facts: null, doorUp: true } : method === 'opening' ? opening() : null),
            onBrowserEvent: (l) => { hear = l; return () => {}; }, close: () => {},
        };
        const clients = [client];
        const run = runBrowserLink({ connect: async (onLost) => { lost = onLost; return clients.shift() ?? null; }, sleep: () => new Promise(() => {}), facts() {}, door() {}, open, quit() {}, log, opening: (hosts) => { heard.push(hosts); } });
        return { run, heard, open, says: (e: BrowserEvent) => { hear(e); }, lose: () => { lost(); } };
    }
    it('asks what is being opened when it is linked, hears each change, and forgets it all when the link drops', async () => {
        const l = link(async () => ['moic.gen']);
        await l.run.linked; await settled();
        expect(l.heard).toEqual([['moic.gen']]);
        l.says({ kind: 'opening', hosts: [] }); l.says({ kind: 'opening', hosts: ['docs.gen'] });
        l.lose();
        expect(l.heard).toEqual([['moic.gen'], [], ['docs.gen'], []]);
        expect(l.open).not.toHaveBeenCalled();
        l.run.stop();
    });
    it('an older host does not know the question: the browser goes on without', async () => {
        const l = link(async () => { throw new Error('the browser service has no opening'); });
        await l.run.linked; await settled();
        expect(l.heard).toEqual([]);
        l.run.stop();
    });
    it('what comes meanwhile is newer than the answer', async () => {
        const gate = deferred<string[]>(), l = link(() => gate.promise);
        await l.run.linked;
        l.says({ kind: 'opening', hosts: [] }); gate.resolve(['moic.gen']); await settled();
        expect(l.heard.at(-1)).toEqual([]);
        l.run.stop();
    });
});

describe('the windows of the browser', () => {
    function windows() {
        const pushed = new Map<string, BrowserSnapshot>();
        const set = new GenieBrowserSet({
            enabledHosts: () => ['moic.gen', 'docs.gen'], endSession: () => {},
            makeWindow: (key) => ({
                createView: () => ({ load() {}, back() {}, forward() {}, reload() {}, setBounds() {}, setVisible() {}, typedText: async () => false, destroy() {} }),
                openExternal: () => {}, push: (snapshot) => { pushed.set(key, snapshot); }, bringUp: () => {}, takeKeyboard: () => {}, close: () => {},
            }),
        });
        set.open('moic.gen', 'user-gesture'); set.openSingle('ws:t:0', 'https://moic.gen/');
        const all = () => [...pushed.values()].map((s) => [...(s.openingYours ?? [])]);
        return { set, all };
    }
    it('one asks, and each of them says so until it is over, answered or refused', async () => {
        const { set, all } = windows(), gate = deferred<string>();
        expect(all()).toEqual([[], []]);
        const done = set.openYours('moic.gen', () => gate.promise).then((v) => v, (e: Error) => e.message);
        expect(all()).toEqual([['moic.gen'], ['moic.gen']]);
        gate.reject(new Error('not allowed'));
        expect([await done, all()]).toEqual(['not allowed', [[], []]]);
    });
    it('what the host says is said with it, once each; and a window made meanwhile has it too', async () => {
        const { set, all } = windows(), gate = deferred();
        const done = set.openYours('moic.gen', () => gate.promise);
        set.openingYours(['moic.gen', 'docs.gen']);
        set.open(null, 'user-gesture', undefined, undefined, true);
        expect(all()).toEqual([['moic.gen', 'docs.gen'], ['moic.gen', 'docs.gen'], ['moic.gen', 'docs.gen']]);
        set.openingYours([]);
        expect(all()[0]).toEqual(['moic.gen']);
        gate.resolve(); await done;
        expect(all()[0]).toEqual([]);
    });
    it('one that is never answered does not hold its button for good', () => {
        vi.useFakeTimers();
        const { set, all } = windows();
        void set.openYours('moic.gen', () => new Promise(() => {}));
        vi.advanceTimersByTime(10 * 60_000);
        expect(all()[0]).toEqual([]);
    });
});

describe('the wiring (read from source)', () => {
    const code = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\/\/|\*|\/\*).*$/, '')).join('\n');
    const host = code('main/genie-host.ts'), app = code('main/main.ts');
    it('the host lists what the Genie browser asks as the row’s own work, and tells the browser what the others ask', () => {
        expect(host).toMatch(/pressOfFeature\(openYours\(hostingStack\.sites\.list\(\), host\)\)/);
        expect(host).toMatch(/atWorkChanged: \(list\) => \{ browserService\.opening\(openedYours\(hostingStack\?\.sites\.list\(\) \?\? \[\], list\)\); \}/);
    });
    it('the browser’s process passes it on to its windows', () => {
        expect(code('main/browser-process.ts')).toMatch(/opening: \(hosts\) => \{[^}]*windows\?\.openingYours\(hosts\)/);
        expect(code('main/genie-browser-electron.ts')).toMatch(/set\.openYours\(host, \(\) => options\.openInYourBrowser!\(host\)\)/);
    });
    it('a panel with no host is refused, not answered', () => {
        expect(app).toMatch(/livePanels = sitePanels\(\{[^\n]*browserCall: \(method, args\) => \(agentEngineLink\?\.live === true \? agentEngineLink\.client\.browserCall\(method, args\) : Promise\.reject\(new Error\('Genie’s host is not connected'\)\)\)/);
    });
    it('the panel passes on what the host answers, and shows the site’s own work', () => {
        const workspace = code('renderer/components/Workspace.tsx');
        expect(workspace).toMatch(/onOpenInWindow: \(host: string\) => popOutOf\([^\n]*sitePanels\.popOut\(/);
        expect(workspace).toMatch(/onPopBack: \(key: string\) => popBackInto\([^\n]*sitePanels\.popBack\(key\)/);
        expect(code('renderer/Shell.tsx')).toMatch(/yoursOf=\{\(host\) => pressOfFeature\(openYours\(features\.hosting\?\.sites \?\? \[\], host\)\)\}/);
        expect(code('renderer/App.tsx')).toMatch(/act\(\{ \.\.\.openYours\(features\.hosting\?\.sites \?\? \[\], host\), \.\.\.\(page !== undefined \? \{ page \} : \{\}\) \}\)/);
    });
});
