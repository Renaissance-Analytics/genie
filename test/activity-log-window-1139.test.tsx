// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActivitySee } from '../src/core/activity-log.js';
import type { SoundCue, SoundCues } from '../src/core/sound-cues.js';
import type { ActivityLogBridge } from '../src/renderer/bridge.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { useActivityLog, type ActivityLogView } from '../src/renderer/use-activity-log.js';

/*
 * TYNN #1139: THE WINDOW RENDERS THE HOST'S LOG, AND POSTS WHAT WAS SEEN OR CLEARED TO THE HOST. It keeps no list of its
 * own: what it draws is what the host last answered, a clear changes nothing until the host says the log changed, and a
 * change made in another window (or after the host restarted) is drawn when the host says so.
 */

const NOW = Date.now();
const row = (id: string, seen: boolean, over: Partial<SoundCue> = {}): SoundCue => ({ id, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: NOW - 60_000, seen, ...over });

/** A host's log as the bridge reaches it: what `list` answers is the host's; `changed()` is the host saying so. */
function fakeHost(initial: SoundCues) {
    let log: SoundCues = initial;
    const listeners = new Set<() => void>();
    const sees: ActivitySee[] = [];
    const clears: (readonly string[])[] = [];
    const bridge: ActivityLogBridge = {
        list: vi.fn(async () => log),
        see: vi.fn(async (what: ActivitySee) => { sees.push(what); return true; }),
        clear: async (ids) => { clears.push(ids); return { ok: true }; },
        subscribe: (onChange) => { listeners.add(onChange); onChange(); return () => { listeners.delete(onChange); }; },
    };
    return {
        bridge, sees, clears,
        set: (next: SoundCues) => { log = next; },
        changed: async () => { await act(async () => { for (const l of [...listeners]) l(); await Promise.resolve(); }); },
        listening: () => listeners.size,
    };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

let view: ActivityLogView | null = null;
function Probe({ log }: { log: ActivityLogBridge | undefined }) {
    view = useActivityLog(log);
    return <SoundCuesContext.Provider value={{ cues: view.cues, osAgentId: null, onSee: (ids) => view!.see({ ids }), onClear: view.clear }}><ActivityTab /></SoundCuesContext.Provider>;
}
async function draw(log: ActivityLogBridge | undefined) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root!.render(<Probe log={log} />); await Promise.resolve(); await Promise.resolve(); });
}
const drawn = () => [...host!.querySelectorAll('[data-activity-row]')].map((r) => [r.getAttribute('data-cue-id') ?? r.querySelector('[data-cue-open]')?.getAttribute('data-cue-open'), r.getAttribute('data-cue-seen')]);

describe('the window renders the host\'s log', () => {
    it('draws exactly the rows the host answered, with the host\'s seen state', async () => {
        // Two of a kind on one agent back to back are one row of the tab (its grouping, Tynn #771): these two are of two kinds.
        const h = fakeHost([row('r2', false, { at: NOW - 1000 }), row('r1', true, { at: NOW - 2000, kind: 'finished', detail: 'Finished' })]);
        await draw(h.bridge);
        expect(view!.cues.map((c) => [c.id, c.seen])).toEqual([['r2', false], ['r1', true]]);
        expect(host!.querySelectorAll('[data-activity-row]')).toHaveLength(2);
        expect(host!.querySelector('[data-activity-row][data-cue-seen="false"]')).not.toBeNull();
    });

    it('a Clear is POSTED to the host and changes nothing here until the host has it in its log', async () => {
        const h = fakeHost([row('r1', false)]);
        await draw(h.bridge);
        await act(async () => { (host!.querySelector('[data-activity-clear]') as HTMLButtonElement | null)?.click(); await Promise.resolve(); });
        expect(h.clears).toEqual([['r1']]);
        // No second source of truth: the window still draws what the host last said.
        expect(view!.cues.map((c) => c.cleared)).toEqual([undefined]);
        h.set([row('r1', true, { cleared: true })]);
        await h.changed();
        expect(view!.cues.map((c) => c.cleared)).toEqual([true]);
    });

    it('a see of everything is posted as one', async () => {
        const h = fakeHost([row('r2', false, { at: NOW - 1000 }), row('r1', false, { at: NOW - 2000, kind: 'flowdone' })]);
        await draw(h.bridge);
        act(() => { view!.see({ all: true }); });
        expect(h.sees).toEqual([{ all: true }]);
    });

    it('a change made in ANOTHER window (or a restarted host) is drawn when the host says so', async () => {
        const h = fakeHost([row('r1', false)]);
        await draw(h.bridge);
        h.set([row('r3', false, { at: NOW - 500 }), row('r1', true)]);
        await h.changed();
        expect(view!.cues.map((c) => [c.id, c.seen])).toEqual([['r3', false], ['r1', true]]);
    });

    it('a slow answer that arrives after a newer one is not drawn over it', async () => {
        const h = fakeHost([row('r1', false)]);
        let release!: (v: SoundCues) => void;
        (h.bridge.list as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise<SoundCues>((r) => { release = r; }));
        await draw(h.bridge);
        h.set([row('r1', true)]);
        await h.changed();
        expect(view!.cues.map((c) => c.seen)).toEqual([true]);
        await act(async () => { release([row('stale', false)]); await Promise.resolve(); });
        expect(view!.cues.map((c) => c.id)).toEqual(['r1']);
    });

    it('with no host to ask it draws no history and claims none; unmounted, it stops listening', async () => {
        await draw(undefined);
        expect(view!.cues).toEqual([]);
        act(() => root?.unmount()); root = null;
        const h = fakeHost([]);
        await draw(h.bridge);
        expect(h.listening()).toBe(1);
        act(() => root?.unmount()); root = null;
        expect(h.listening()).toBe(0);
        void drawn;
    });
});

describe('the wiring: App keeps no cue list of its own', () => {
    const app = readFileSync('src/renderer/App.tsx', 'utf8').split(/\r?\n/).filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
    it('App reads the host\'s log and adds nothing to it: no addCue, no cueOfAction, no cueOfAlert, no local cue state', () => {
        expect(app).toMatch(/useActivityLog\(resolvedBridge\?\.activityLog\)/);
        expect(app).not.toMatch(/\baddCue\(|\bcueOfAction\(|\bcueOfAlert\(|useState<SoundCues>|setSoundCues/);
    });
    it('every seen goes to the host: a route arrived at, an agent opened, a row cleared, all cleared', () => {
        expect(app).toMatch(/activityLog\.see\(\{ route \}\)/);
        expect(app).toMatch(/activityLog\.see\(\{ agentId: id \}\)/);
        expect(app).toMatch(/onSee: \(ids: readonly string\[\]\) => activityLog\.see\(\{ ids \}\)/);
        expect(app).toMatch(/onClear: activityLog\.clear,/);
    });
    it('the test VMs\' probe doors hand their events to genie-host\'s recorder, as a real event reaches it', () => {
        expect(app).toMatch(/activityLog\?\.probe\?\.\(\{ action \}\)/);
        // The alerts' own door moved with them (Tynn #866), and App still hands it the host's log.
        expect(app).toMatch(/useAlerts\([^;]*resolvedBridge\?\.activityLog[,)]/);
        expect(readFileSync('src/renderer/use-alerts.ts', 'utf8')).toMatch(/activityLog\?\.probe\?\.\(\{ alert \}\)/);
    });
});
