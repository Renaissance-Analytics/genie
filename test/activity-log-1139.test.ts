import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    ACTIVITY_LOG_LIST_MAX_BYTES,
    ACTIVITY_LOG_MAX_AGE_MS,
    ACTIVITY_LOG_MAX_ROWS,
    EMPTY_ACTIVITY_LOG,
    activityCueOf,
    activityLogOf,
    activityPersonOf,
    activitySeeOf,
    logAdd,
    logCuesFor,
    logPrune,
    logSee,
    type ActivityLogState,
} from '../src/core/activity-log.js';
import type { DeckItem } from '../src/core/deck.js';
import type { CueAgent, NewCue } from '../src/core/sound-cues.js';
import type { ToolStatus } from '../src/core/toolchain.js';
import { ACTIVITY_LOG_FILE, ActivityLogStore, ActivityRecorder } from '../src/main/activity-log-host.js';

/*
 * TYNN #1139 (issue #826): THE ACTIVITY HISTORY LIVES ON THE HOST. The Dashboard's Activity tab (Tynn #1134) read the
 * window's own notice store: its rows and what was seen started over whenever the window restarted, and a second window on
 * the same host saw a different list. genie-host keeps the log now — capped, aged, kept across its restarts, with what each
 * person has seen — and captures each event's context when the event happens.
 */

const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const DAY = 86_400_000;
const cue = (id: string, at: number, over: Partial<NewCue> = {}): NewCue => ({ id, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at, ...over });
const rows = (n: number, from = NOW): NewCue[] => Array.from({ length: n }, (_, i) => cue(`c${i}`, from - (n - i) * 1000));
const build = (list: readonly NewCue[], now = NOW): ActivityLogState => list.reduce((s, c) => logAdd(s, c, now), EMPTY_ACTIVITY_LOG);

describe('the log, its rules (core/activity-log.ts)', () => {
    it('keeps the newest first, and at most ACTIVITY_LOG_MAX_ROWS (500): the oldest go', () => {
        expect(ACTIVITY_LOG_MAX_ROWS).toBe(500);
        const s = build(rows(ACTIVITY_LOG_MAX_ROWS + 20));
        expect(s.rows).toHaveLength(ACTIVITY_LOG_MAX_ROWS);
        expect(s.rows[0]!.id).toBe(`c${ACTIVITY_LOG_MAX_ROWS + 19}`);
        expect(s.rows.at(-1)!.id).toBe('c20');
        // CONTROL: under the cap nothing is dropped.
        expect(build(rows(3)).rows.map((r) => r.id)).toEqual(['c2', 'c1', 'c0']);
    });

    it('ages rows out after ACTIVITY_LOG_MAX_AGE_MS (7 days), and what anyone had seen of them with them', () => {
        expect(ACTIVITY_LOG_MAX_AGE_MS).toBe(7 * DAY);
        let s = build([cue('old', NOW - 8 * DAY), cue('week', NOW - 7 * DAY + 60_000), cue('new', NOW - 1000)], NOW - 8 * DAY);
        s = logSee(s, 'owner', { ids: ['old', 'week'] });
        const pruned = logPrune(s, NOW);
        expect(pruned.rows.map((r) => r.id)).toEqual(['new', 'week']);
        expect(pruned.seen.owner).toEqual(['week']);
        // A row added now that is already older than the week is not kept either.
        expect(logAdd(EMPTY_ACTIVITY_LOG, cue('stale', NOW - 9 * DAY), NOW).rows).toEqual([]);
    });

    it('an id it has is not added twice, and keeps the seen it had (a deck item seen again after a restart is one row)', () => {
        let s = build([cue('deck:q_1', NOW - 5000, { kind: 'question', detail: 'Ship it?' })]);
        s = logSee(s, 'owner', { ids: ['deck:q_1'] });
        const again = logAdd(s, cue('deck:q_1', NOW, { kind: 'question', detail: 'Ship it?' }), NOW);
        expect(again.rows).toHaveLength(1);
        expect(logCuesFor(again, 'owner')[0]).toMatchObject({ id: 'deck:q_1', seen: true, at: NOW - 5000 });
    });

    it('what is seen is each PERSON\'s own: the owner clearing a row leaves it new for a guest', () => {
        let s = build([cue('a', NOW - 2000), cue('b', NOW - 1000)]);
        s = logSee(s, 'owner', { ids: ['a'] });
        expect(logCuesFor(s, 'owner').map((c) => [c.id, c.seen])).toEqual([['b', false], ['a', true]]);
        expect(logCuesFor(s, 'guest:pat').map((c) => [c.id, c.seen])).toEqual([['b', false], ['a', false]]);
        expect(activityPersonOf({ isOwner: true, label: 'this window' })).toBe('owner');
        expect(activityPersonOf({ isOwner: true, label: 'a phone' })).toBe('owner');
        expect(activityPersonOf({ isOwner: false, label: 'pat' })).toBe('guest:pat');
    });

    it('clear all, a route and an agent opened see exactly what they name; a guest reaches only its workspace', () => {
        const base = build([
            cue('w1', NOW - 4000, { workspaceId: 'orbitapi', agentId: 'a1' }),
            cue('w2', NOW - 3000, { workspaceId: 'ledger', agentId: 'a2' }),
            cue('m1', NOW - 2000, { workspaceId: null, agentId: null, kind: 'ratelimit', who: null }),
            cue('w3', NOW - 1000, { workspaceId: 'ledger', agentId: null, kind: 'flowdone' }),
        ]);
        const seenIds = (s: ActivityLogState, person = 'owner', scope: string | null = null) => logCuesFor(s, person, scope).filter((c) => c.seen).map((c) => c.id).sort();
        expect(seenIds(logSee(base, 'owner', { all: true }))).toEqual(['m1', 'w1', 'w2', 'w3']);
        expect(seenIds(logSee(base, 'owner', { route: 'genie://workspace/ledger' }))).toEqual(['w2', 'w3']);
        expect(seenIds(logSee(base, 'owner', { route: 'genie://dashboard' }))).toEqual([]);
        expect(seenIds(logSee(base, 'owner', { agentId: 'a1' }))).toEqual(['w1']);
        // A guest of ledger sees ledger's rows only, and its clear all clears only those.
        expect(logCuesFor(base, 'guest:pat', 'ledger').map((c) => c.id)).toEqual(['w3', 'w2']);
        expect(seenIds(logSee(base, 'guest:pat', { all: true }, 'ledger'), 'guest:pat', 'ledger')).toEqual(['w2', 'w3']);
        expect(logSee(base, 'guest:pat', { ids: ['w1'] }, 'ledger')).toBe(base);
        // Nothing new seen: the same state back, so nothing is written or announced.
        const once = logSee(base, 'owner', { ids: ['w1'] });
        expect(logSee(once, 'owner', { ids: ['w1'] })).toBe(once);
    });

    it('a list answer fits a remote frame: over the byte budget the oldest rows are left out, never the newest', () => {
        const big = 'x'.repeat(480);
        const s = build(Array.from({ length: ACTIVITY_LOG_MAX_ROWS }, (_, i) => cue(`b${i}`, NOW - (ACTIVITY_LOG_MAX_ROWS - i) * 1000, { detail: big, context: big })));
        const listed = logCuesFor(s, 'owner');
        expect(Buffer.byteLength(JSON.stringify(listed))).toBeLessThanOrEqual(ACTIVITY_LOG_LIST_MAX_BYTES);
        expect(listed[0]!.id).toBe(`b${ACTIVITY_LOG_MAX_ROWS - 1}`);
        expect(listed.length).toBeLessThan(ACTIVITY_LOG_MAX_ROWS);
        expect(listed.length).toBeGreaterThan(100);
    });

    it('reads its file defensively: a row that is not a cue, an unknown kind or a bad seen list is dropped, never thrown', () => {
        const good = cue('ok', NOW - 1000);
        const read = activityLogOf({ version: 1, rows: [good, { id: 5 }, { ...good, id: 'k', kind: 'nonsense' }, null], seen: { owner: ['ok', 7], guest: 'x' } });
        expect(read.rows).toEqual([good]);
        expect(read.seen).toEqual({ owner: ['ok'] });
        expect(activityLogOf(null)).toEqual(EMPTY_ACTIVITY_LOG);
        expect(activityLogOf('[]')).toEqual(EMPTY_ACTIVITY_LOG);
        expect(activityCueOf({ ...good, detail: 'y'.repeat(5000) })!.detail.length).toBeLessThanOrEqual(500);
        expect(activitySeeOf({ ids: ['a', 'b'] })).toEqual({ ids: ['a', 'b'] });
        expect(activitySeeOf({ all: true })).toEqual({ all: true });
        expect(activitySeeOf({ route: 'genie://workspace/x' })).toEqual({ route: 'genie://workspace/x' });
        expect(activitySeeOf({ agentId: 'a1' })).toEqual({ agentId: 'a1' });
        for (const bad of [null, {}, { ids: 'a' }, { ids: [1] }, { all: 'yes' }, { route: 3 }, { agentId: '' }]) expect(activitySeeOf(bad)).toBeNull();
    });
});

describe('genie-host keeps it across its restarts (main/activity-log-host.ts)', () => {
    let dir: string;
    // Every store a test opened: its writes finish before the folder is removed (a write racing the rm is the test's, not the host's).
    const opened: ActivityLogStore[] = [];
    const openStore = async (...args: Parameters<typeof ActivityLogStore.open>): Promise<ActivityLogStore> => { const store = await ActivityLogStore.open(...args); opened.push(store); return store; };
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1139-')); });
    afterEach(async () => { for (const store of opened.splice(0)) await store.flushed(); await rm(dir, { recursive: true, force: true }); });

    it('THE HOST RESTARTS: a store opened again on the same file has the same rows, and what the person had seen', async () => {
        const file = join(dir, ACTIVITY_LOG_FILE);
        const first = await openStore(file, { now: () => NOW });
        first.add(cue('r1', NOW - 3000, { context: 'Rebased on main; tests green.' }));
        first.add(cue('f1', NOW - 2000, { kind: 'flowdone', agentId: null, who: null, what: 'Nightly suite', context: 'Failed: step "smoke" failed' }));
        first.add(cue('q1', NOW - 1000, { kind: 'question', detail: 'Which rounding?', deckId: 'q_1' }));
        expect(first.see('owner', { ids: ['f1'] })).toBe(true);
        await first.flushed();
        const before = first.cuesFor('owner');
        expect(before.map((c) => [c.id, c.seen])).toEqual([['q1', false], ['f1', true], ['r1', false]]);

        // A new process: nothing carried in memory, only the file.
        const second = await openStore(file, { now: () => NOW + 60_000 });
        expect(second.cuesFor('owner')).toEqual(before);
        expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ version: 1 });
    });

    it('OLD ROWS AGE OUT: a host started a week later drops what is older than the week, and says so on disk', async () => {
        const file = join(dir, ACTIVITY_LOG_FILE);
        const first = await openStore(file, { now: () => NOW });
        first.add(cue('old', NOW - 6 * DAY));
        first.add(cue('new', NOW - 1000));
        await first.flushed();
        const later = await openStore(file, { now: () => NOW + 2 * DAY });
        expect(later.cuesFor('owner').map((c) => c.id)).toEqual(['new']);
        await later.flushed();
        expect((JSON.parse(await readFile(file, 'utf8')) as { rows: { id: string }[] }).rows.map((r) => r.id)).toEqual(['new']);
    });

    it('each change is announced once to everyone listening; a see that changes nothing is not', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE), { now: () => NOW });
        let heard = 0;
        const off = store.onChange(() => { heard += 1; });
        store.add(cue('a', NOW - 1000));
        expect(store.see('owner', { ids: ['a'] })).toBe(true);
        expect(store.see('owner', { ids: ['a'] })).toBe(false);
        expect(heard).toBe(2);
        off();
        store.add(cue('b', NOW));
        expect(heard).toBe(2);
    });

    it('a file that is not JSON is moved aside and the log starts empty; it is never overwritten in place', async () => {
        const file = join(dir, ACTIVITY_LOG_FILE);
        await writeFile(file, '{ not json');
        const lines: string[] = [];
        const store = await openStore(file, { now: () => NOW, log: (l) => lines.push(l) });
        expect(store.cuesFor('owner')).toEqual([]);
        expect(lines.join('\n')).toMatch(/moved aside/);
        store.add(cue('a', NOW));
        await store.flushed();
        const { readdir } = await import('node:fs/promises');
        expect((await readdir(dir)).some((f) => /^activity-log\.json\.corrupt-\d+$/.test(f))).toBe(true);
    });
});

describe('genie-host records each event WHEN IT HAPPENS, with its context then (ActivityRecorder)', () => {
    const settings: Record<string, unknown> = { sound_replied: 'synth', sound_plans: 'synth', sound_flowdone: 'synth' };
    function recorder(agentNow: () => CueAgent | undefined) {
        const added: NewCue[] = [];
        const queued: Array<() => void> = [];
        let n = 0;
        const r = new ActivityRecorder({
            store: { add: (c) => { added.push(c); return true; } },
            settings: () => settings,
            agent: (id) => (id === 'a1' ? agentNow() : undefined),
            now: () => NOW,
            id: () => `id${++n}`,
            later: (run) => { queued.push(run); },
        });
        return { r, added, drain: () => { for (const run of queued.splice(0)) run(); } };
    }

    it('A REPLY\'S CONTEXT IS THE TEXT AT THE TIME OF THE EVENT, not what the agent\'s row says when someone looks', () => {
        let reply = 'Rebased on main; tests green.';
        const { r, added, drain } = recorder(() => ({ id: 'a1', name: 'atlas', workspaceId: 'orbitapi', reply }));
        r.action({ agentId: 'a1', kind: 'replied' });
        drain();
        // The agent answers again; the first row keeps the first answer.
        reply = 'Second answer, later.';
        r.action({ agentId: 'a1', kind: 'replied' });
        drain();
        reply = 'A third, never asked about.';
        expect(added.map((c) => [c.kind, c.who, c.workspaceId, c.context])).toEqual([
            ['replied', 'atlas', 'orbitapi', 'Rebased on main; tests green.'],
            ['replied', 'atlas', 'orbitapi', 'Second answer, later.'],
        ]);
    });

    it('a plan update is read once its row has landed (after the action is said), with its step', () => {
        let plan: CueAgent['plan'] = { step: '2/6', text: 'old step' };
        const { r, added, drain } = recorder(() => ({ id: 'a1', name: 'atlas', workspaceId: 'orbitapi', plan }));
        r.engineCallback({ name: 'action', agentId: 'a1', kind: 'plans' });
        // The session pushes the plan's row right after it says the action: the recorder reads after that.
        plan = { step: '3/6', text: 'Add a retry budget to the webhook worker' };
        drain();
        expect(added).toEqual([expect.objectContaining({ kind: 'plans', step: '3/6', context: 'Add a retry budget to the webhook worker', agentId: 'a1' })]);
    });

    it('the flow\'s result and name, a mail, a thing and a security alert arrive as tool signals and are recorded as said', () => {
        const { r, added, drain } = recorder(() => undefined);
        r.engineCallback({ name: 'toolSignal', signal: { kind: 'thing', thing: { agentId: null, kind: 'flowdone', workspaceId: 'ledger', title: 'Nightly suite', context: 'Failed: step "smoke" failed' } } });
        r.engineCallback({ name: 'toolSignal', signal: { kind: 'issuewatch', sound: 'ghsecurity', alerts: [{ ref: 'acme/app#7', title: 'Uncontrolled data used in path expression', repo: 'acme/app', severity: 'high', url: 'https://github.com/acme/app/security/code-scanning/7', deckId: 'genie:security:acme/app:code-scanning:7' }] } });
        r.engineCallback({ name: 'toolSignal', signal: { kind: 'limit-alert', title: 'Claude: 95% of the weekly window used', body: 'Resets Monday.' } });
        // Not a sound: nothing recorded.
        r.engineCallback({ name: 'toolSignal', signal: { kind: 'accounts-changed' } });
        r.engineCallback({ name: 'toolSignal', signal: { kind: 'glow', terminalId: 't1' } });
        drain();
        expect(added.map((c) => c.kind)).toEqual(['flowdone', 'ghsecurity', 'ratelimit']);
        expect(added[0]).toMatchObject({ workspaceId: 'ledger', what: 'Nightly suite', context: 'Failed: step "smoke" failed' });
        expect(added[1]!.about?.[0]).toMatchObject({ ref: 'acme/app#7', title: 'Uncontrolled data used in path expression' });
        expect(added[2]).toMatchObject({ detail: 'Claude: 95% of the weekly window used', workspaceId: null });
    });

    it('a row set to None is not cued; what waits on the person always is (a security alert with its sound None, Tynn #1118)', () => {
        const { r, added, drain } = recorder(() => ({ id: 'a1', name: 'atlas', workspaceId: 'orbitapi' }));
        r.action({ agentId: 'a1', kind: 'reads' });
        r.action({ agentId: null, kind: 'ghsecurity', alerts: [{ ref: 'acme/app#3', title: 'A token in a fixture', repo: 'acme/app', severity: 'high', url: 'https://github.com/acme/app/security/secret-scanning/3', deckId: 'genie:security:acme/app:secret-scanning:3' }] });
        drain();
        expect(added.map((c) => c.kind)).toEqual(['ghsecurity']);
    });

    it('a question\'s text is captured from the Deck when it appears; the first look after a (host) start alerts nobody', () => {
        const { r, added } = recorder(() => undefined);
        const agents = [{ id: 'a1', name: 'atlas', workspaceId: 'orbitapi', state: 'idle', reason: null }];
        const q = { id: 'q_1', title: 'Which rounding should invoices follow?', agentId: 'a1', agentName: 'atlas', workspaceId: 'orbitapi', source: 'agent' } as unknown as DeckItem;
        r.snapshot({ deckItems: [], agents });
        r.snapshot({ deckItems: [q], agents });
        r.snapshot({ deckItems: [q], agents });
        expect(added).toEqual([expect.objectContaining({ id: 'deck:q_1', kind: 'question', detail: 'Which rounding should invoices follow?', deckId: 'q_1', agentId: 'a1', who: 'atlas' })]);
        // A restarted host's recorder: its first look sees the question already there and records nothing again.
        const again = recorder(() => undefined);
        again.r.snapshot({ deckItems: [q], agents });
        expect(again.added).toEqual([]);
    });

    it('an agent that turned broken, and one that finished, are recorded with what was said then', () => {
        const { r, added } = recorder(() => undefined);
        const row = (over: Record<string, unknown> = {}) => ({ id: 'a1', name: 'atlas', workspaceId: 'orbitapi', state: 'idle', reason: null, handoff: { text: 'first', at: 1 }, ...over });
        r.snapshot({ deckItems: [], agents: [row()] });
        r.snapshot({ deckItems: [], agents: [row({ state: 'broken', reason: 'the provider exited', handoff: { text: 'shipped the fix', at: 2 } })] });
        expect(added.map((c) => [c.kind, c.detail])).toEqual([['broken', 'the provider exited'], ['finished', 'atlas finished: shipped the fix']]);
    });

    it('a tool under its security floor is one row, the same row after a host restart (its id is the alert\'s)', () => {
        const unsafe = { tool: 'git', tone: 'security-update', installed: '2.40.0', advisory: 'git 2.40.0 needs a security update' } as unknown as ToolStatus;
        const one = recorder(() => undefined);
        one.r.toolchain([unsafe]);
        one.r.toolchain([unsafe]);
        const two = recorder(() => undefined);
        two.r.toolchain([unsafe]);
        expect(one.added).toHaveLength(1);
        expect(one.added[0]).toMatchObject({ kind: 'ghsecurity', who: 'Toolchain', detail: 'git 2.40.0 needs a security update', workspaceId: null });
        expect(two.added[0]!.id).toBe(one.added[0]!.id);
    });
});
