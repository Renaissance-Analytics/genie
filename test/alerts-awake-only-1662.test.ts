import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { activityView, MACHINE_NAME } from '../src/core/activity.js';
import { EMPTY_ACTIVITY_LOG, logAdd, logCuesFor } from '../src/core/activity-log.js';
import { needsYouCount, type DeckItem } from '../src/core/deck.js';
import { isNoticeToast } from '../src/core/genie-notices.js';
import { issueWatchSoundSignal, readIssueWatchSignal } from '../src/core/issue-watch-signal.js';
import { SECURITY_HAND_WAIT_MS, SECURITY_NOBODY_MS, SECURITY_OVERDUE_MS, SecurityNoticeBook, securityAlertOf, securityDeckId, type SecurityNoticeFile } from '../src/core/security-notices.js';
import type { NewCue } from '../src/core/sound-cues.js';
import { ActivityRecorder } from '../src/main/activity-log-host.js';
import type { SocketLike } from '../src/main/issue-watch-client.js';
import type { IssueWatchDeliveryPorts } from '../src/main/issue-watch-delivery.js';
import { IssueWatchService, type HostTynn } from '../src/main/issue-watch-host.js';
import { SECURITY_RECHECK_MS, SECURITY_TICK_MS, SecurityAlertsHost } from '../src/main/security-alerts-host.js';

/**
 * GITHUB'S NEWS, SECURITY ALERTS FIRST, IS SAID ONLY FOR A WORKSPACE THAT IS AWAKE HERE (Tynn #1662). Tynn sends IssueWatch for every project of the
 * person. The rig is genie-host's: Tynn's pushes, the delivery, the kept alerts and GitHub, with two projects, one workspace each.
 * Fixture repo and names only.
 */
const T0 = 1_800_000_000_000, HOUR = 3_600_000;
const SHOP = 'proj_shop', BLOG = 'proj_blog', NOWHERE = 'proj_nowhere';
type Agent = ReturnType<IssueWatchDeliveryPorts['agents']>[number];
const agent = (id: string, workspaceId: string, mode: Agent['mode'] = 'automated'): Agent => ({ id, name: id, workspaceId, createdAt: '2026-10-01T00:00:00Z', mode, issueWatch: { delivery: 'push', kinds: ['security.new', 'issue.new'] } });
const alert = (n: number, kind = 'dependabot') => ({ kind, key: `acme/app:${kind}:${n}`, number: n, title: `Unsafe parser ${n}`, url: `https://github.com/acme/app/security/${kind}/${n}`, updatedAt: '2027-01-15T08:00:00Z', owner: 'acme', repo: 'app', severity: 'high' });
const id = (n: number, kind = 'dependabot') => securityDeckId({ key: `acme/app:${kind}:${n}` });
const path = (n: number) => `/repos/acme/app/dependabot/alerts/${n}`;
/** An alert as an earlier Genie kept it: it says no project. */
const kept = (n: number, at = T0, kind = 'dependabot') => ({ ...alert(n, kind), ref: `acme/app#${n}`, repo: 'acme/app', at, handled: null, github: { state: 'open', reason: null } });

interface Opts { awake?: string[]; agents?: Agent[]; first?: Record<string, unknown[]>; disk?: { file: unknown } }
async function rig(opts: Opts = {}) {
    const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0)); };
    const entry = (projectId: string, items: unknown[]) => ({ workspaceId: projectId, projectId, counts: {}, items, feedbackItems: [], tracking: {} });
    const answers = (at: string): unknown => {
        if (at === '/api/v1/broadcasting-config') return { key: 'k', cluster: 'us2' };
        if (at.endsWith('/broadcasting-auth')) return { auth: 'k:s' };
        if (at.endsWith('/repositories')) return { entitled: true, repositories: [] };
        return { workspaces: Object.entries(opts.first ?? { [SHOP]: [], [BLOG]: [], [NOWHERE]: [] }).map(([p, items]) => entry(p, items)) };
    };
    const tynn: HostTynn = { userId: () => '42', request: async (at) => ({ ok: true, status: 200, json: async () => answers(at) }) as Awaited<ReturnType<HostTynn['request']>> };
    const heardBy: ((e: { data?: unknown }) => void)[] = [];
    const socket: SocketLike = { send: () => {}, close: () => {}, addEventListener: (type, l) => { if (type === 'message') heardBy.push(l); } };
    const emit = async (frame: unknown) => { for (const l of heardBy) l({ data: JSON.stringify(frame) }); await settle(); };
    const clock = { now: T0 }, disk = opts.disk ?? { file: null }, awake = new Set(opts.awake ?? [SHOP]);
    const github: Record<string, unknown> = {}, reads: string[] = [], timers: { run: () => void; ms: number }[] = [];
    const workspaces: Record<string, string> = { [SHOP]: 'shop', [BLOG]: 'blog' };
    const book = new SecurityNoticeBook({ load: () => disk.file, save: (f) => { disk.file = JSON.parse(JSON.stringify(f)); }, now: () => clock.now });
    const alerts = new SecurityAlertsHost({
        book, projectOf: () => null, awake: () => new Set(awake), every: (run, ms) => { timers.push({ run, ms }); return () => {}; },
        read: async (at) => { reads.push(at); if (!(at in github)) throw new Error('not read'); return github[at]; },
    });
    const service = new IssueWatchService({
        tynn: () => tynn, socket: () => socket, schedule: () => () => {}, projectFor: () => null, security: alerts, now: () => clock.now,
        // As genie-host gives them: a hibernated workspace and its agents are on neither list.
        delivery: {
            agents: () => (opts.agents ?? []).filter((a) => [...awake].some((p) => workspaces[p] === a.workspaceId)),
            workspaceFor: (p) => (awake.has(p) && workspaces[p] ? { id: workspaces[p], name: workspaces[p] } : null),
        },
    });
    const sounds: string[] = [], places: unknown[][] = [];
    service.onEvent((e) => { if (e.kind === 'sound') places.push([e.sound, e.workspaceId]); });
    service.onEvent((e) => { if (e.kind === 'sound') sounds.push(`${e.sound}${e.alerts ? ` ${e.alerts.map((a) => a.ref).join(' ')}` : ''}`); });
    service.start();
    await settle();
    await emit({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: '1.2' }) });
    await emit({ event: 'pusher_internal:subscription_succeeded', channel: 'private-App.Models.User.42', data: '{}' });
    return {
        book, alerts, service, clock, disk, github, reads, sounds, places, settle,
        push: (projectId: string, items: unknown[]) => emit({ event: 'issuewatch.delta', channel: 'private-App.Models.User.42', data: JSON.stringify(entry(projectId, items)) }),
        failedCi: (projectId: string) => emit({ event: 'issuewatch.activity', channel: 'private-App.Models.User.42', data: JSON.stringify({ projectId, events: [{ kind: 'ci', state: 'failure', repo: 'acme/app', number: 8, title: 'Build', url: 'https://github.com/acme/app/actions/runs/1' }] }) }),
        sleep: (p: string) => { awake.delete(p); alerts.look(); },
        wake: async (p: string) => { awake.add(p); alerts.look(); await settle(); },
        run: (ms: number) => { timers.find((t) => t.ms === ms)!.run(); return settle(); },
        /** The agents given something now, and what each was told; each has it after. */
        given: () => { const due = service.delivery.due({ run: () => 1 }); for (const d of due) service.delivery.settled(d.agentId, true); return due.map((d) => d.agentId); },
    };
}
type Rig = Awaited<ReturnType<typeof rig>>;
const toasts = (r: Rig): DeckItem[] => r.book.items().filter((i) => isNoticeToast(i, new Set()));
const why = (r: Rig): (string | undefined)[] => toasts(r).map((i) => i.why?.split('\n')[0]);
const nothing = (r: Rig, when: string): void => {
    expect(r.book.items(), `${when}: listed`).toEqual([]);
    expect(needsYouCount(r.book.items()), `${when}: counted`).toBe(0);
};
const NOBODY = 'No agent here was asked to fix it.', DAY_OLD = 'Still open on GitHub.', LEAKED = 'A secret was leaked. Revoke it where it was issued.';

describe('an alert of a project with no awake workspace here', () => {
    it.each([['asleep', BLOG], ['with no workspace here', NOWHERE]])('%s: nothing listed, asked, heard, told or read, however long', async (_what, project) => {
        const r = await rig({ agents: [agent('atlas', 'shop'), agent('wren', 'blog')] });
        r.alerts.start();
        await r.push(project, [alert(1), alert(3, 'secret-scanning')]);
        nothing(r, 'as it arrives');
        r.clock.now = T0 + SECURITY_NOBODY_MS; await r.run(SECURITY_TICK_MS); nothing(r, 'a minute on');
        r.clock.now = T0 + 2 * SECURITY_OVERDUE_MS; await r.run(SECURITY_TICK_MS); nothing(r, 'two days on');
        await r.run(SECURITY_RECHECK_MS);
        expect(r.sounds).toEqual([]);
        expect(r.given()).toEqual([]);
        expect(r.reads).toEqual([]);
        // CONTROL: the same alert in the awake one is all of that.
        await r.push(SHOP, [alert(7)]);
        expect(r.sounds).toEqual(['ghsecurity acme/app#7']);
        expect(r.reads).toEqual([path(7)]);
        expect(r.given()).toEqual(['atlas']);
        expect(r.book.items().map((i) => i.id)).toEqual([id(7)]);
        r.service.stop();
    });

    it.each([['asleep', BLOG], ['with no workspace here', NOWHERE]])('%s: its new issue, its PR and its failed CI are not heard and wake no agent; woken, they stand in its list', async (_what, project) => {
        const r = await rig({ agents: [agent('atlas', 'shop'), agent('wren', 'blog')] });
        const issue = { ...alert(9), kind: 'issue', key: 'acme/app:issue:9' }, pr = { ...alert(8), kind: 'pr', key: 'acme/app:pr:8' };
        await r.push(project, [issue, pr]);
        await r.failedCi(project);
        expect(r.sounds).toEqual([]);
        expect(r.given()).toEqual([]);
        if (project === BLOG) await r.wake(BLOG);
        expect([r.sounds, r.given()]).toEqual([[], []]);
        const held = r.service.dump().projects[project];
        expect(held?.entry?.items.map((i) => i.number)).toEqual([9, 8]);
        expect(held?.recent.map((e) => e.kind).sort()).toEqual(['ci.failed', 'issue.new', 'pr.new']);
        // CONTROL: in the awake one each is heard, and its agent is told of what it chose.
        await r.push(SHOP, [issue, pr]);
        await r.failedCi(SHOP);
        expect([...r.sounds].sort()).toEqual(['ghci', 'ghissue', 'ghpr']);
        expect(r.given()).toEqual(['atlas']);
        r.service.stop();
    });

    it('nothing is marked handled or closed by it: it is kept, open, for its workspace', async () => {
        const r = await rig();
        await r.push(BLOG, [alert(1)]);
        expect((r.disk.file as SecurityNoticeFile).alerts).toMatchObject([{ key: 'acme/app:dependabot:1', handled: null, github: null, away: true, projects: [BLOG] }]);
        r.service.stop();
    });
});

describe('its workspace wakes', () => {
    it('its agents get it first; the person is asked only when none takes it', async () => {
        const agents = [agent('wren', 'blog')];
        const r = await rig({ agents });
        await r.push(BLOG, [alert(1)]);
        r.clock.now = T0 + 5 * SECURITY_OVERDUE_MS;
        await r.wake(BLOG);
        expect(toasts(r)).toEqual([]);
        expect(r.book.items()[0]?.handled).toBe('Waiting for wren (still open on GitHub)');
        expect(r.given()).toEqual(['wren']);
        expect(r.book.items()[0]?.handled).toBe('wren has it (still open on GitHub)');
        // Read from GitHub as it is back: it may have been closed while it was away.
        expect(r.reads).toEqual([path(1)]);
        r.clock.now += SECURITY_OVERDUE_MS - 1; expect(toasts(r)).toEqual([]);
        r.clock.now += 1; expect(why(r)).toEqual([DAY_OLD]);
        r.service.stop();
    });

    it('with no agent to take it, the person is asked a minute after it woke, not before', async () => {
        const r = await rig({ agents: [agent('wren', 'blog', 'manual')] });
        await r.push(BLOG, [alert(1)]);
        r.clock.now = T0 + 5 * SECURITY_OVERDUE_MS;
        await r.wake(BLOG);
        r.clock.now += SECURITY_NOBODY_MS - 1; expect(toasts(r)).toEqual([]);
        r.clock.now += 1; expect(why(r)).toEqual([NOBODY]);
        r.service.stop();
    });

    it('closed on GitHub while it slept, it is not raised', async () => {
        const r = await rig();
        await r.push(BLOG, [alert(3, 'secret-scanning')]);
        r.github['/repos/acme/app/secret-scanning/alerts/3'] = { state: 'resolved' };
        await r.push(BLOG, []);
        await r.wake(BLOG);
        expect(toasts(r)).toEqual([]);
        r.service.stop();
    });
});

describe('a workspace is put to sleep and woken while Genie runs', () => {
    it('its notices go and come back, and one an agent has is still that agent’s', async () => {
        const r = await rig({ agents: [agent('atlas', 'shop')] });
        await r.push(SHOP, [alert(1), alert(3, 'secret-scanning')]);
        r.given();
        expect(why(r)).toEqual([LEAKED]);
        let told = 0; r.book.onChange(() => { told += 1; });
        r.sleep(SHOP);
        nothing(r, 'asleep');
        expect(told).toBeGreaterThan(0);
        expect((r.disk.file as SecurityNoticeFile).alerts.map((a) => a.away)).toEqual([true, true]);
        const before = r.reads.length;
        await r.wake(SHOP);
        // Read from GitHub again: they may have been closed meanwhile.
        expect(r.reads.slice(before)).toEqual([path(1), '/repos/acme/app/secret-scanning/alerts/3']);
        expect(why(r)).toEqual([LEAKED]);
        expect(r.book.items().find((i) => i.id === id(1))?.handled).toBe('atlas has it (still open on GitHub)');
        expect(r.given()).toEqual([]);
        r.service.stop();
    });

    it('one that waited for an agent as it fell asleep is told once after it wakes', async () => {
        const r = await rig({ agents: [agent('atlas', 'shop')] });
        await r.push(SHOP, [alert(1)]);
        r.sleep(SHOP);
        expect(r.given()).toEqual([]);
        await r.wake(SHOP);
        expect(r.given()).toEqual(['atlas']);
        expect(r.given()).toEqual([]);
        r.service.stop();
    });

    it('looking again with nothing changed changes nothing, and its day goes on', async () => {
        const r = await rig({ agents: [agent('atlas', 'shop')] });
        r.alerts.start();
        await r.push(SHOP, [alert(1)]);
        r.given();
        r.clock.now = T0 + 23 * HOUR; await r.run(SECURITY_TICK_MS);
        r.clock.now = T0 + SECURITY_OVERDUE_MS; await r.run(SECURITY_TICK_MS);
        expect(why(r)).toEqual([DAY_OLD]);
        r.service.stop();
    });
});

describe('its day is the time its workspace is awake (Tynn #1693)', () => {
    /** Awake for hours 0-10, 13-20 and from 23 on: at hour 30 it has been awake for 24. */
    const twoSleeps = async (r: Rig) => {
        for (const [down, up] of [[10, 13], [20, 23]] as const) {
            r.clock.now = T0 + down * HOUR; r.sleep(SHOP); await r.run(SECURITY_TICK_MS); nothing(r, `asleep at hour ${down}`);
            r.clock.now = T0 + up * HOUR; await r.wake(SHOP);
            expect(toasts(r), `awake again at hour ${up}`).toEqual([]);
        }
    };
    const book1 = (clock: { now: number }) => {
        const book = new SecurityNoticeBook({ now: () => clock.now });
        book.here(new Set([SHOP]));
        book.add([of1()]);
        return book;
    };
    const of1 = () => securityAlertOf({ ...alert(1), repo: 'acme/app' } as Parameters<typeof securityAlertOf>[0], T0, SHOP);
    const hand = (book: SecurityNoticeBook, stage: 'queued' | 'has') => book.hand({ keys: ['acme/app:dependabot:1'], agent: { id: 'atlas', name: 'atlas' }, stage });
    const reasons = (book: SecurityNoticeBook) => book.items().filter((i) => isNoticeToast(i, new Set())).map((i) => i.why?.split('\n')[0]);

    it('an agent has it, its workspace sleeps and wakes twice within 30 hours: the person is asked when it was awake for a day', async () => {
        const r = await rig({ agents: [agent('atlas', 'shop')] });
        r.alerts.start();
        await r.push(SHOP, [alert(1)]);
        expect(r.given()).toEqual(['atlas']);
        await twoSleeps(r);
        r.clock.now = T0 + 30 * HOUR - 1; await r.run(SECURITY_TICK_MS); expect(toasts(r)).toEqual([]);
        r.clock.now = T0 + 30 * HOUR; await r.run(SECURITY_TICK_MS); expect(why(r)).toEqual([DAY_OLD]);
        expect(needsYouCount(r.book.items())).toBe(1);
        // Asked once its day is over, it is asked again as soon as the workspace is awake again.
        r.clock.now = T0 + 31 * HOUR; r.sleep(SHOP); nothing(r, 'asleep once more');
        r.clock.now = T0 + 90 * HOUR; await r.wake(SHOP); expect(why(r)).toEqual([DAY_OLD]);
        r.service.stop();
    });

    it('a restart of Genie, asleep or awake, changes nothing of that', () => {
        const disk: { file: unknown } = { file: null }, clock = { now: T0 };
        const start = (awake: string[]) => { const b = new SecurityNoticeBook({ load: () => disk.file, save: (f) => { disk.file = JSON.parse(JSON.stringify(f)); }, now: () => clock.now }); b.here(new Set(awake)); return b; };
        let book = start([SHOP]);
        book.add([of1()]); hand(book, 'has');
        clock.now = T0 + 10 * HOUR; book.here(new Set());
        clock.now = T0 + 15 * HOUR; book = start([]);
        clock.now = T0 + 20 * HOUR; book.here(new Set([SHOP]));
        clock.now = T0 + 30 * HOUR; book = start([SHOP]);
        clock.now = T0 + 34 * HOUR - 1; expect(reasons(book)).toEqual([]);
        clock.now = T0 + 34 * HOUR; expect(reasons(book)).toEqual([DAY_OLD]);
    });

    it('opened again on GitHub while it slept, its day is a new one, from when it wakes', () => {
        const clock = { now: T0 }, book = book1(clock);
        clock.now = T0 + 20 * HOUR; book.githubSays(id(1), { state: 'closed', reason: 'fixed' }); book.here(new Set());
        clock.now = T0 + 22 * HOUR; book.githubSays(id(1), { state: 'open', reason: null });
        clock.now = T0 + 30 * HOUR; book.here(new Set([SHOP])); hand(book, 'has');
        clock.now = T0 + 54 * HOUR - 1; expect(reasons(book)).toEqual([]);
        clock.now = T0 + 54 * HOUR; expect(reasons(book)).toEqual([DAY_OLD]);
    });

    it('one that waits for an agent waits for an hour awake: the night is not counted', () => {
        const clock = { now: T0 }, book = book1(clock);
        hand(book, 'queued');
        clock.now = T0 + HOUR / 2; book.here(new Set());
        clock.now = T0 + 12 * HOUR; book.here(new Set([SHOP])); expect(reasons(book)).toEqual([]);
        clock.now = T0 + 12.5 * HOUR - 1; expect(reasons(book)).toEqual([]);
        clock.now = T0 + 12.5 * HOUR; expect(reasons(book)).toEqual(['atlas could not be given it yet.']);
    });

    it('a clock set back while it sleeps takes nothing from the time it was awake', () => {
        const clock = { now: T0 }, book = book1(clock);
        hand(book, 'has');
        clock.now = T0 + 5 * HOUR; book.here(new Set());
        clock.now = T0 + 2 * HOUR; book.here(new Set([SHOP]));
        clock.now = T0 + SECURITY_OVERDUE_MS - 1; expect(reasons(book)).toEqual([]);
        clock.now = T0 + SECURITY_OVERDUE_MS; expect(reasons(book)).toEqual([DAY_OLD]);
        // Nor from the hour of an agent it waits for.
        const other = { now: T0 }, waits = book1(other);
        hand(waits, 'queued');
        other.now = T0 + HOUR / 2; waits.here(new Set());
        other.now = T0 + HOUR / 4; waits.here(new Set([SHOP]));
        other.now = T0 + HOUR - 1; expect(reasons(waits)).toEqual([]);
        other.now = T0 + HOUR; expect(reasons(waits)).toEqual(['atlas could not be given it yet.']);
    });

    it('one an earlier Genie kept has no such count: its day begins when its sleeping workspace first wakes', () => {
        const clock = { now: T0 }, book = new SecurityNoticeBook({ load: () => ({ alerts: [{ ...kept(1, T0 - 3 * SECURITY_OVERDUE_MS), hands: [{ id: 'atlas', name: 'atlas', stage: 'has', at: T0 }] }], dismissed: [] }), now: () => clock.now });
        book.here(new Set());
        book.listed(['acme/app:dependabot:1'], SHOP);
        clock.now = T0 + 5 * HOUR; book.here(new Set([SHOP])); expect(reasons(book)).toEqual([]);
        clock.now = T0 + 29 * HOUR - 1; expect(reasons(book)).toEqual([]);
        clock.now = T0 + 29 * HOUR; expect(reasons(book)).toEqual([DAY_OLD]);
    });
});

describe('Activity names the workspace a GitHub event is about (Tynn #1693)', () => {
    it('every GitHub sound says the workspace of its project here, and none when there is none', async () => {
        const r = await rig({ awake: [SHOP, BLOG, NOWHERE], agents: [] });
        await r.push(SHOP, [alert(7)]);
        await r.push(BLOG, [{ ...alert(9), kind: 'issue', key: 'acme/app:issue:9' }]);
        await r.failedCi(NOWHERE);
        expect(r.places).toEqual([['ghsecurity', 'shop'], ['ghissue', 'blog'], ['ghci', undefined]]);
        r.service.stop();
    });

    const event = (workspaceId?: string) => issueWatchSoundSignal('ghsecurity', [securityAlertOf({ ...alert(7), repo: 'acme/app' } as Parameters<typeof securityAlertOf>[0], T0, SHOP)], workspaceId);
    const recorded = (signal: unknown): NewCue => {
        const added: NewCue[] = [];
        const recorder = new ActivityRecorder({ store: { add: (c) => { added.push(c); return true; } }, settings: () => ({}), agent: () => undefined, now: () => T0, id: () => 'id1', later: (run) => { run(); } });
        recorder.engineCallback({ name: 'toolSignal', signal });
        expect(added).toHaveLength(1);
        return added[0]!;
    };
    const row = (cue: NewCue) => activityView([{ ...cue, seen: false }], { kind: 'all', workspace: 'all' }, { now: T0, names: { agents: {}, workspaces: { shop: 'Storefront' } } }).items.find((i) => i.type === 'event');

    it('its row is GitHub’s, under the workspace’s name, and the workspace’s filter has it', () => {
        const cue = recorded(event('shop'));
        expect(row(cue)).toMatchObject({ subject: 'GitHub', workspaceId: 'shop', workspace: 'Storefront' });
        expect(cue.about?.[0]?.ref).toBe('acme/app#7');
        expect(activityView([{ ...cue, seen: false }], { kind: 'all', workspace: 'shop' }, { now: T0 }).total).toBe(1);
        // CONTROL: of no workspace here, it is the machine's, as before.
        expect(row(recorded(event()))).toMatchObject({ subject: 'GitHub', workspaceId: null, workspace: MACHINE_NAME });
    });

    it('a workspace that does not read is none', () => {
        for (const workspaceId of ['', 7, null, {}]) {
            expect(readIssueWatchSignal({ ...event(), workspaceId })?.workspaceId).toBeNull();
            expect(recorded({ ...event(), workspaceId }).workspaceId).toBeNull();
        }
    });

    it('a guest of that workspace gets none of GitHub’s rows, as before; the owner has them', () => {
        const state = logAdd(logAdd(EMPTY_ACTIVITY_LOG, recorded(event('shop')), T0), { id: 'reply', kind: 'replied', workspaceId: 'shop', agentId: 'atlas', who: 'atlas', detail: 'Replied', at: T0 }, T0);
        expect(logCuesFor(state, 'owner').map((c) => c.kind).sort()).toEqual(['ghsecurity', 'replied']);
        expect(logCuesFor(state, 'guest:pat', 'shop').map((c) => c.kind)).toEqual(['replied']);
    });

    it('the window knows the names of sleeping workspaces too: a row stays when its workspace falls asleep', () => {
        const app = readFileSync(join('src', 'renderer', 'App.tsx'), 'utf8');
        expect(app).toContain('workspaces: Object.fromEntries([...(snapshot.hibernatedWorkspaces ?? []), ...(snapshot.workspaces ?? [])].map(');
    });
});

describe('a repository in two projects, one awake and one asleep', () => {
    it.each([['the awake one hears it first', [SHOP, BLOG]], ['the sleeping one hears it first', [BLOG, SHOP]]])('%s: it is raised for the awake one, once', async (_what, order) => {
        const r = await rig({ agents: [agent('atlas', 'shop')] });
        for (const p of order) await r.push(p, [alert(1)]);
        expect(r.sounds).toEqual(['ghsecurity acme/app#1']);
        expect(r.given()).toEqual(['atlas']);
        expect(r.book.items()).toHaveLength(1);
        // The awake one falls asleep too: now it is nobody's here. The other wakes: it is back.
        r.sleep(SHOP); nothing(r, 'both asleep');
        await r.wake(BLOG); expect(r.book.items()).toHaveLength(1);
        r.service.stop();
    });
});

describe('what an earlier Genie kept', () => {
    const old = (over: Partial<Record<'alerts' | 'dismissed', unknown[]>> = {}) => ({ file: { alerts: [kept(1, T0 - 3 * SECURITY_OVERDUE_MS), kept(2, T0 - 3 * SECURITY_OVERDUE_MS), kept(3, T0, 'secret-scanning')], dismissed: [], ...over } as unknown });

    it('at the first start, those of sleeping and absent workspaces are gone from the first moment, and the awake one’s stays with its day', async () => {
        const disk = old();
        const book = new SecurityNoticeBook({ load: () => disk.file, now: () => T0 });
        book.here(new Set([SHOP]));
        expect(book.items(), 'before Tynn has answered').toEqual([]);

        const r = await rig({ disk, first: { [SHOP]: [alert(1)], [BLOG]: [alert(2)], [NOWHERE]: [alert(3, 'secret-scanning')] } });
        expect(why(r)).toEqual([DAY_OLD]);
        expect(r.book.items().map((i) => i.id)).toEqual([id(1)]);
        r.clock.now = T0 + 2 * SECURITY_OVERDUE_MS;
        expect(r.book.items().map((i) => i.id)).toEqual([id(1)]);
        r.service.stop();
    });

    it('while Tynn says nothing of one, it is shown after a minute: an alert is never lost', async () => {
        const r = await rig({ disk: old(), first: { [BLOG]: [alert(1), alert(2)] } });
        nothing(r, 'at the start');
        r.clock.now = T0 + 60_000;
        expect(why(r)).toEqual([LEAKED]);
        r.service.stop();
    });

    it('what the person dismissed stays dismissed, asleep, woken and after a restart', async () => {
        const disk = old({ dismissed: [id(9)] });
        const r = await rig({ disk, first: { [SHOP]: [], [BLOG]: [] } });
        await r.push(BLOG, [alert(9), alert(5)]);
        await r.wake(BLOG);
        expect(r.book.items().map((i) => i.id)).toEqual([id(5)]);
        expect(r.book.dismiss(id(5))).toBe(true);
        r.sleep(BLOG); await r.wake(BLOG);
        r.service.stop();
        const again = await rig({ disk, awake: [SHOP, BLOG], first: { [SHOP]: [], [BLOG]: [alert(9), alert(5)] } });
        expect(again.book.items()).toEqual([]);
        again.service.stop();
    });

    it('a restart changes nothing: what was away is away at once, what was here is here at once, with the same day', async () => {
        const disk: { file: unknown } = { file: null };
        const r = await rig({ disk });
        await r.push(SHOP, [alert(1)]);
        await r.push(BLOG, [alert(2)]);
        r.service.stop();
        const book = new SecurityNoticeBook({ load: () => disk.file, now: () => T0 + SECURITY_OVERDUE_MS });
        book.here(new Set([SHOP]));
        expect(book.items().map((i) => i.id)).toEqual([id(1)]);
        expect(book.items()[0]?.why?.split('\n')[0]).toBe(DAY_OLD);
    });
});

describe('the parts it is made of', () => {
    it('an agent that could not be given one is waited for from when it woke', () => {
        expect(SECURITY_HAND_WAIT_MS).toBeLessThan(SECURITY_OVERDUE_MS);
        const clock = { now: T0 }, book = new SecurityNoticeBook({ now: () => clock.now });
        book.here(new Set([SHOP]));
        expect(book.add([securityAlertOf({ ...alert(1), repo: 'acme/app' } as Parameters<typeof securityAlertOf>[0], T0, BLOG)])).toBe(false);
        expect(book.here(new Set([SHOP, BLOG]))).toEqual(['acme/app:dependabot:1']);
        expect(book.here(new Set([SHOP, BLOG]))).toEqual([]);
    });

    it('one told again for a second project, whose workspace is awake, is raised', () => {
        const of = (project: string) => [securityAlertOf({ ...alert(1), repo: 'acme/app' } as Parameters<typeof securityAlertOf>[0], T0, project)];
        const book = new SecurityNoticeBook({ now: () => T0 });
        book.here(new Set([SHOP]));
        expect([book.add(of(BLOG)), book.items().length]).toEqual([false, 0]);
        expect([book.add(of(SHOP)), book.items().length]).toEqual([true, 1]);
        expect([book.add(of(SHOP)), book.items().length]).toEqual([false, 1]);
    });

    it('genie-host says which workspaces are awake, and says it again when the registry changes', () => {
        const host = readFileSync(join('src', 'main', 'genie-host.ts'), 'utf8').replaceAll('\r', '');
        const from = host.indexOf('new SecurityAlertsHost({'), made = host.slice(from, host.indexOf('new IssueWatchService({', from));
        expect(made).toMatch(/awake: awakeProjects\(\{ workspaces: \(\) => hostRegistry\.listWorkspaces\(\)/);
        expect(made).toMatch(/event\.store !== 'registry'[\s\S]*securityAlerts\.look\(\)/);
    });
});
