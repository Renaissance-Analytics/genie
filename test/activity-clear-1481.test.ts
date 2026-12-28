import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activityTabCounts, activityView } from '../src/core/activity.js';
import { ACTIVITY_LOG_MAX_AGE_MS, ACTIVITY_LOG_MAX_ROWS, EMPTY_ACTIVITY_LOG, activityClearOf, activityLogOf, logAdd, logClear, logCuesFor, logDeck, logOver, logPrune, logSee, type ActivityLogState } from '../src/core/activity-log.js';
import { latestUnseen, workspaceLog, type NewCue } from '../src/core/sound-cues.js';
import { ACTIVITY_LOG_FILE, ActivityLogStore } from '../src/main/activity-log-host.js';

/*
 * TYNN #1481: "CLEAR ALL" EMPTIES THE LIST. It marked every row seen and left them all there. What a person cleared is kept
 * for that person by genie-host: off their list in every window and after a restart, nobody else's list touched, and what
 * happens next is there. This file is the log's rules and the store; the window is activity-clear-window-1481.test.tsx.
 */

/** The write of the log's file, as this test has it go: held, or refused as a disk refuses it. */
const disk = vi.hoisted(() => ({ hold: null as Promise<void> | null, refuse: null as string | null, writes: 0 }));
vi.mock('../src/main/store.js', async (original) => {
    const real = await original<typeof import('../src/main/store.js')>();
    return {
        ...real,
        writeJsonAtomic: async (file: string, value: unknown, options?: { mode?: number }) => {
            disk.writes += 1;
            if (disk.hold) await disk.hold;
            if (disk.refuse) throw Object.assign(new Error(`${disk.refuse}: write '${file}'`), { code: disk.refuse, syscall: 'write' });
            await real.writeJsonAtomic(file, value, options);
        },
    };
});

const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const cue = (id: string, ago: number, over: Partial<NewCue> = {}): NewCue => ({ id, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: NOW - ago, ...over });
const build = (list: readonly NewCue[]): ActivityLogState => list.reduce((s, c) => logAdd(s, c, NOW), EMPTY_ACTIVITY_LOG);
const ALL = { kind: 'all', workspace: 'all' } as const;
/** The ids on the person's Activity list, in its order. */
const listed = (cues: ReturnType<typeof logCuesFor>, filter: Parameters<typeof activityView>[1] = ALL) => activityView(cues, filter, { now: NOW }).items.flatMap((i) => (i.type === 'event' ? i.ids : []));

describe('a clear takes rows off one person\'s list (core/activity-log.ts, core/activity.ts)', () => {
    const base = build([cue('a', 4000), cue('b', 3000, { kind: 'flowdone', agentId: null, who: null }), cue('c', 2000, { kind: 'plans' })]);

    it('the rows named are gone from the list, seen or not before; the others stay', () => {
        const s = logClear(logSee(base, 'owner', { ids: ['a'] }), 'owner', ['a', 'b']);
        expect(listed(logCuesFor(s, 'owner'))).toEqual(['c']);
        expect(listed(logCuesFor(logClear(base, 'owner', ['a', 'b', 'c']), 'owner'))).toEqual([]);
        // CONTROL: before the clear all three are on it, and seeing them takes none off.
        expect(listed(logCuesFor(base, 'owner'))).toEqual(['c', 'b', 'a']);
        expect(listed(logCuesFor(logSee(base, 'owner', { all: true }), 'owner'))).toEqual(['c', 'b', 'a']);
    });

    it('another person\'s list has them all, and unseen', () => {
        const s = logClear(base, 'owner', ['a', 'b', 'c']);
        expect(listed(logCuesFor(s, 'guest:pat'))).toEqual(['c', 'b', 'a']);
        expect(logCuesFor(s, 'guest:pat').every((c) => !c.seen && c.cleared === undefined)).toBe(true);
    });

    it('a guest clears only what it reaches', () => {
        expect(logClear(base, 'guest:pat', ['a'], 'ledger')).toBe(base);
    });

    it('what happens next is listed, also when it would have joined a cleared row; the same event heard again is not', () => {
        const s = logClear(base, 'owner', ['a', 'b', 'c']);
        const later = logAdd(s, cue('c2', 1000, { kind: 'plans' }), NOW);
        expect(listed(logCuesFor(later, 'owner'))).toEqual(['c2']);
        expect(activityView(logCuesFor(later, 'owner'), ALL, { now: NOW }).items).toMatchObject([{ count: 1, ids: ['c2'] }]);
        expect(listed(logCuesFor(logAdd(s, cue('c', 0, { kind: 'plans' }), NOW), 'owner'))).toEqual([]);
        // CONTROL: uncleared, the two are one row of two.
        expect(activityView(logCuesFor(logAdd(base, cue('c2', 1000, { kind: 'plans' }), NOW), 'owner'), ALL, { now: NOW }).items[0]).toMatchObject({ count: 2 });
    });

    it('it is kept through everything else the log does: a see, an item that leaves the Deck, something over, rows aging out', () => {
        let s = logClear(build([cue('q', 3000, { kind: 'question', deckId: 'q_1' }), cue('a', 2000)]), 'owner', ['q']);
        s = logSee(s, 'owner', { all: true });
        s = logDeck(s, new Set(), () => true);
        s = logOver(s, (r) => r.id === 'a');
        expect(s.cleared).toEqual({ owner: ['q'] });
        const old = logAdd(EMPTY_ACTIVITY_LOG, cue('old', 0, { at: NOW - ACTIVITY_LOG_MAX_AGE_MS + 1000 }), NOW);
        const both = logClear(logAdd(old, cue('new', 0), NOW), 'owner', ['old', 'new']);
        expect(logPrune(both, NOW + 2000).cleared).toEqual({ owner: ['new'] });
    });

    it('it is in the file and read back strictly; a file from before it clears nothing', () => {
        const s = logClear(base, 'owner', ['a']);
        expect(activityLogOf(JSON.parse(JSON.stringify(s)))).toEqual(s);
        expect(activityLogOf({ version: 1, rows: base.rows, seen: {}, cleared: { owner: ['a', 7, 'gone'], x: 'a' } }).cleared).toEqual({ owner: ['a'] });
        expect(activityLogOf({ version: 1, rows: base.rows, seen: {} }).cleared).toEqual({});
        // A Genie from before this change reads no `cleared`: there the row is at least seen.
        expect(s.seen).toEqual({ owner: ['a'] });
    });

    it('names rows by id only: never "all", so nothing that happens meanwhile is gone unread', () => {
        expect(activityClearOf({ ids: ['a', 'b'] })).toEqual(['a', 'b']);
        for (const bad of [null, {}, { all: true }, { ids: [] }, { ids: [1] }, { ids: 'a' }, { route: 'genie://dashboard' }, { agentId: 'a1' }]) expect(activityClearOf(bad)).toBeNull();
    });

    it('a clear of a log too long for one answer does not bring up older rows', () => {
        const big = 'x'.repeat(480);
        const s = build(Array.from({ length: ACTIVITY_LOG_MAX_ROWS }, (_, i) => cue(`b${i}`, (ACTIVITY_LOG_MAX_ROWS - i) * 1000, { detail: big, context: big })));
        const shown = listed(logCuesFor(s, 'owner'));
        expect(shown.length).toBeLessThan(ACTIVITY_LOG_MAX_ROWS);
        expect(listed(logCuesFor(logClear(s, 'owner', shown), 'owner'))).toEqual([]);
    });
});

describe('who else reads the log', () => {
    const base = build([cue('a', 3000), cue('q', 2000, { kind: 'question', deckId: 'q_1', detail: 'Ship it?' })]);
    const waiting = new Map([['q_1', { id: 'q_1' }]]) as unknown as Parameters<typeof activityTabCounts>[1];

    it('the sidebar\'s icon goes as a seen row\'s does; the workspace\'s own dashboard still has its events', () => {
        const s = logCuesFor(logClear(base, 'owner', ['a', 'q']), 'owner');
        expect(latestUnseen(s, { workspaceId: 'orbitapi' })).toBeNull();
        expect(workspaceLog(s, 'orbitapi').map((c) => [c.id, c.seen])).toEqual([['q', true], ['a', true]]);
        // CONTROL: before the clear the newest has its icon.
        expect(latestUnseen(logCuesFor(base, 'owner'), { workspaceId: 'orbitapi' })?.id).toBe('q');
    });

    it('the tab\'s own counts are of what is on the list', () => {
        expect(activityTabCounts(logCuesFor(base, 'owner'), waiting)).toEqual({ fresh: 2, needs: 1 });
        expect(activityTabCounts(logCuesFor(logClear(base, 'owner', ['q']), 'owner'), waiting)).toEqual({ fresh: 1, needs: 0 });
    });

    it('a security alert\'s row, which needs the person even when seen, is off the list and its count with it', () => {
        const alert = { ref: 'acme/app#7', title: 'A leaked token', url: 'https://github.com/acme/app/security/1', deckId: 'genie:security:7', repo: 'acme/app', severity: 'high' };
        const s = build([cue('s', 1000, { kind: 'ghsecurity', agentId: null, workspaceId: null, who: null, about: [alert] })]);
        const open: Parameters<typeof activityTabCounts>[1] = new Map([[alert.deckId, { id: alert.deckId } as never]]);
        expect(activityTabCounts(logCuesFor(logSee(s, 'owner', { all: true }), 'owner'), open).needs).toBe(1);
        expect(activityTabCounts(logCuesFor(logClear(s, 'owner', ['s']), 'owner'), open).needs).toBe(0);
    });

    it('the workspace filtered to stays in the filter once its rows are cleared: it never names another', () => {
        const s = logCuesFor(logClear(build([cue('a', 2000), cue('l', 1000, { workspaceId: 'ledger' })]), 'owner', ['l']), 'owner');
        const names = { agents: {}, workspaces: { orbitapi: 'orbit-api', ledger: 'ledger-core' } };
        expect(activityView(s, { kind: 'all', workspace: 'ledger' }, { now: NOW, names }).workspaces).toEqual([{ id: 'orbitapi', name: 'orbit-api', count: 1 }, { id: 'ledger', name: 'ledger-core', count: 0 }]);
        expect(activityView(s, ALL, { now: NOW, names }).workspaces.map((w) => w.id)).toEqual(['orbitapi']);
    });
});

describe('genie-host keeps it (main/activity-log-host.ts)', () => {
    let dir: string;
    const opened: ActivityLogStore[] = [];
    const lines: string[] = [];
    const open = async (): Promise<ActivityLogStore> => { const s = await ActivityLogStore.open(join(dir, ACTIVITY_LOG_FILE), { now: () => NOW, log: (l) => lines.push(l) }); opened.push(s); return s; };
    const three = async () => { const s = await open(); s.add(cue('a', 3000)); s.add(cue('b', 2000, { kind: 'plans' })); s.add(cue('c', 1000, { kind: 'edits' })); await s.flushed(); return s; };
    const onDisk = async () => JSON.parse(await readFile(join(dir, ACTIVITY_LOG_FILE), 'utf8')) as ActivityLogState;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1481-')); disk.hold = null; disk.refuse = null; disk.writes = 0; lines.length = 0; });
    afterEach(async () => { disk.hold = null; disk.refuse = null; for (const s of opened.splice(0)) await s.flushed(); await rm(dir, { recursive: true, force: true }); });

    it('THE HOST RESTARTS: what was cleared stays cleared, and what was not is there', async () => {
        const first = await three();
        expect(await first.clear('owner', ['a', 'c'])).toEqual({ ok: true });
        // On disk by the time it is answered: a host killed right after keeps it.
        expect((await onDisk()).cleared).toEqual({ owner: ['c', 'a'] });
        const second = await open();
        expect(listed(second.cuesFor('owner'))).toEqual(['b']);
        expect(listed(second.cuesFor('guest:pat'))).toEqual(['c', 'b', 'a']);
        second.add(cue('d', 0));
        expect(listed(second.cuesFor('owner'))).toEqual(['d', 'b']);
    });

    it('is said once to every window; a clear of what is cleared already writes and says nothing', async () => {
        const store = await three();
        let heard = 0;
        store.onChange(() => { heard += 1; });
        await store.clear('owner', ['a']);
        expect(heard).toBe(1);
        const writes = disk.writes;
        expect(await store.clear('owner', ['a'])).toEqual({ ok: true });
        expect([heard, disk.writes]).toEqual([1, writes]);
    });

    it('A DISK THAT REFUSES THE WRITE: nothing is cleared, it says why in words, and the next try works', async () => {
        const store = await three();
        let heard = 0;
        store.onChange(() => { heard += 1; });
        disk.refuse = 'ENOSPC';
        expect(await store.clear('owner', ['a', 'b', 'c'])).toEqual({ ok: false, reason: 'Nothing was cleared: Genie\'s activity file could not be written because the disk is full.' });
        expect(listed(store.cuesFor('owner'))).toEqual(['c', 'b', 'a']);
        expect(store.cuesFor('owner').some((c) => c.seen)).toBe(false);
        expect(heard).toBe(0);
        // The person is told no path; the log has the system's own words.
        expect(lines.join('\n')).toContain('ENOSPC');
        disk.refuse = null;
        expect(await store.clear('owner', ['a', 'b', 'c'])).toEqual({ ok: true });
        expect(listed(store.cuesFor('owner'))).toEqual([]);
    });

    it('an event during the write is kept and listed, here and on disk', async () => {
        const store = await three();
        let release!: () => void;
        disk.hold = new Promise<void>((r) => { release = r; });
        const before = disk.writes;
        const clearing = store.clear('owner', ['a', 'b', 'c']);
        await vi.waitFor(() => expect(disk.writes).toBe(before + 1));
        // Not gone before it is kept.
        expect(listed(store.cuesFor('owner'))).toEqual(['c', 'b', 'a']);
        store.add(cue('d', 0));
        disk.hold = null; release();
        expect(await clearing).toEqual({ ok: true });
        await store.flushed();
        expect(listed(store.cuesFor('owner'))).toEqual(['d']);
        const file = await onDisk();
        expect([file.rows.map((r) => r.id), file.cleared]).toEqual([['d', 'c', 'b', 'a'], { owner: ['c', 'b', 'a'] }]);
    });

    it('two clears at once are both kept', async () => {
        const store = await three();
        expect(await Promise.all([store.clear('owner', ['a']), store.clear('owner', ['b']), store.clear('guest:pat', ['c'])])).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
        const again = await open();
        expect(listed(again.cuesFor('owner'))).toEqual(['c']);
        expect(listed(again.cuesFor('guest:pat'))).toEqual(['b', 'a']);
    });

    it('a file from before this change opens with its rows and what was seen', async () => {
        await writeFile(join(dir, ACTIVITY_LOG_FILE), JSON.stringify({ version: 1, rows: [cue('a', 1000)], seen: { owner: ['a'] }, left: [] }));
        const store = await open();
        expect(store.cuesFor('owner').map((c) => [c.id, c.seen, c.cleared])).toEqual([['a', true, undefined]]);
        expect(await store.clear('owner', ['a'])).toEqual({ ok: true });
        expect(listed(store.cuesFor('owner'))).toEqual([]);
    });
});
