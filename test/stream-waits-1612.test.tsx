import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import type { DriverEvents } from '../src/core/session.js';
import { StreamPrep, prepareStream } from '../src/core/stream-prep.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { LedgerRowCache, comingBack, ledgerRow, type TimedEvent } from '../src/core/stream-view.js';
import { openDurableStore, readPromptRows } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { Stream } from '../src/renderer/components/Stream.js';

/**
 * A MESSAGE THAT WAITS IS NOT AN UNSENT DRAFT (Tynn #1612). During a switch of accounts the Stream said "Queued input kept as an
 * unsent draft", twice, for a message that was sent moments later. It says once that the message waits, for what where that is known,
 * and then that it was sent. The words of a draft stand only where the person has to act.
 */
const DRAFT = 'Queued input kept as an unsent draft', WAITS = 'Queued input waits · sent when the agent can take it', SENT = 'Queued input sent';
const SWITCH = 'Queued input waits for the switch to Account 2 · sent then';

const row = (id: string, event: StreamEvent): TimedEvent => ({ id, event, at: 1_000 });
const mine = (id = 'p1'): TimedEvent => row(`m-${id}`, { kind: 'message', speaker: 'you', peerName: null, text: 'hello', pending: { id, content: null } });
type Status = Extract<StreamEvent, { kind: 'prompt_delivery' }>['status'];
let n = 0;
const said = (status: Status, id = 'p1'): TimedEvent => row(`d-${n += 1}`, { kind: 'prompt_delivery', id, status });
const run = (quiet = false): TimedEvent => row(`r-${n += 1}`, { kind: 'run', resumed: true, ...(quiet ? { quiet: true as const } : {}) });
/** What the Stream says of messages, with nothing known of the agent now. */
const words = (rows: readonly TimedEvent[]): string[] => prepareStream(rows).rows.filter((r) => r.event.kind === 'prompt_delivery').map((r) => ledgerRow(r).main);

const drawn = (rows: readonly TimedEvent[], session: Partial<LiveSession> | null): string[] => {
    const html = renderToStaticMarkup(<Stream rows={rows} coming={comingBack(session)} lanes={null} at={null} selectedId={null} onSelect={() => {}} agentName="atlas" />);
    return html.match(/Queued input [^<]*/g) ?? [];
};
const on = (account: LiveSession['account'], more: Partial<LiveSession> = {}): Partial<LiveSession> => ({ running: true, account, ...more });
const TO = { id: 'b', label: 'Account 2' };

describe('the rows of one message', () => {
    it('A SWITCH: the old run and the new one both record that it is kept, and it stands once', () => {
        expect(words([mine(), said('carried'), run(true), said('carried'), said('sent')])).toEqual([WAITS, SENT]);
    });

    it('A RESTART: once the new run has it, it was no draft', () => {
        const kept = [mine(), said('undelivered')];
        expect(words(kept)).toEqual([DRAFT]);
        expect(words([...kept, run(), said('carried')])).toEqual([WAITS]);
        expect(words([...kept, run(), said('carried'), said('sent')])).toEqual([WAITS, SENT]);
    });

    it('CONTROL: one that stays unsent is a draft, also after it waited; and each other word stays', () => {
        expect(words([mine(), said('carried'), said('undelivered')])).toEqual([WAITS, DRAFT]);
        expect(words([said('discarded'), said('withdrawn'), said('unconfirmed'), said('unsettled')])).toEqual(['Queued input discarded', 'Queued input withdrawn by you', 'Queued input sent, not confirmed', 'Queued input sent, and the run ended']);
    });

    it('two messages each have their own row, and one kept again after it was sent has a new one', () => {
        expect(words([mine(), mine('p2'), said('carried'), said('carried', 'p2'), run(true), said('carried'), said('carried', 'p2'), said('sent'), said('sent', 'p2')])).toEqual([WAITS, WAITS, SENT, SENT]);
        expect(words([mine(), said('carried'), said('sent'), said('carried')])).toEqual([WAITS, SENT, WAITS]);
    });

    it('the fold says the same as the whole, at every push and when the newest row is replaced', () => {
        const all = [mine(), said('undelivered'), run(), said('carried'), run(true), said('carried'), said('sent'), mine('p2'), said('carried', 'p2'), said('carried', 'p2')];
        const prep = new StreamPrep();
        for (let i = 1; i <= all.length; i += 1) {
            const now = all.slice(0, i);
            expect(prep.update(now), `${i} rows`).toEqual(prepareStream(now));
            const again = [...now.slice(0, -1), { ...now.at(-1)! }];
            expect(prep.update(again), `${i} rows, the newest replaced`).toEqual(prepareStream(again));
            // The newest row may say something else when it comes again.
            const other = [...now.slice(0, -1), said('withdrawn')];
            expect(prep.update(other), `${i} rows, the newest another one`).toEqual(prepareStream(other));
            expect(prep.update(now)).toEqual(prepareStream(now));
        }
    });
});

describe('what it waits for is said where it is known', () => {
    const kept = [mine(), said('carried')];

    it('THE SWITCH, before it and while the agent starts on the other account', () => {
        expect(drawn(kept, on({ id: 'a', label: 'Account 1', movesTo: TO }))).toEqual([SWITCH]);
        expect(drawn(kept, on({ ...TO, restarting: true }, { running: false }))).toEqual([SWITCH]);
        expect(drawn([...kept, run(true), said('carried')], on({ ...TO, restarting: true }))).toEqual([SWITCH]);
    });

    it('not for a switch that does not hold it: the agent stays, or moves only when it is quiet', () => {
        expect(drawn(kept, on({ id: 'a', label: 'Account 1', movesTo: { ...TO, whenQuiet: true } }))).toEqual([WAITS]);
        expect(drawn(kept, on({ id: 'a', label: 'Account 1', movesTo: TO, stays: { ...TO, why: 'x' } }))).toEqual([WAITS]);
        expect(drawn(kept, on({ id: 'a', label: 'Account 1' }))).toEqual([WAITS]);
        expect(drawn(kept, null)).toEqual([WAITS]);
    });

    it('a message of before that was sent, or waited for another switch, does not say it', () => {
        expect(drawn([...kept, said('sent')], on({ ...TO, restarting: true }))).toEqual([WAITS, SENT]);
    });

    it('KEPT, SENT AND KEPT AGAIN: only the row of the message that waits now names the switch, not the one of before', () => {
        const twice = [...kept, said('sent'), run(), said('carried')], now = on({ id: 'a', label: 'Account 1', movesTo: TO });
        expect(drawn(twice, now)).toEqual([WAITS, SENT, SWITCH]);
        expect(drawn([...twice, run(true), said('carried')], on({ ...TO, restarting: true }))).toEqual([WAITS, SENT, SWITCH]);
        // Another message that waits has a row of its own, and names it too.
        expect(drawn([...twice, mine('p2'), said('carried', 'p2')], now)).toEqual([WAITS, SENT, SWITCH, SWITCH]);
        // The fold says which row it is, as the whole does, also when the newest row came again.
        const prep = new StreamPrep();
        for (let i = 1; i <= twice.length; i += 1) for (const list of [twice.slice(0, i), [...twice.slice(0, i - 1), { ...twice[i - 1]! }]]) expect(prep.update(list).deliveries).toEqual(prepareStream(list).deliveries);
        expect([...prep.update(twice).deliveries]).toEqual([['p1', twice.at(-1)!.id]]);
    });

    it('WHILE IT RESTARTS a message the old run left is on its way to the new one; without a restart it is a draft', () => {
        const left = [mine(), said('undelivered')];
        expect(drawn(left, { running: true, starting: true })).toEqual([WAITS]);
        expect(drawn(left, { running: false })).toEqual([DRAFT]);
        expect(drawn(left, null)).toEqual([DRAFT]);
        // It moves with its next work, which has not come: nothing sends the draft now.
        expect(drawn(left, on({ id: 'a', label: 'Account 1', movesTo: { ...TO, withWork: true } }))).toEqual([DRAFT]);
    });

    it('the row is drawn again when what is known changes, though the ledger did not', () => {
        const cache = new LedgerRowCache(), one = prepareStream(kept).rows[0]!, named = cache.row(one, { waits: 'Account 2' });
        expect(named.main).toBe(SWITCH);
        expect(cache.row(one, { waits: 'Account 2' })).toBe(named);
        expect(cache.row(one, {}).main).toBe(WAITS);
    });
});

const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const acct = (suffix: string, configDir: string): AccountRecord => ({
    id: `account_${suffix.repeat(32)}`, provider: 'claude', label: `Account ${suffix}`, labelEdited: false, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir, method: 'subscription',
});
const A = acct('1', '/genie/accounts/claude/a'), B = acct('2', '/genie/accounts/claude/b');
const weekSpent = (now: number) => ({
    sessionUpdate: 'notice', notice: { level: 'warning', message: 'Rate limit: seven_day window at 100% used' },
    _meta: { 'particle.academy/rate_limit': { status: 'rejected', rateLimitType: 'seven_day', resetsAtMs: now + 8_640_000, windows: { seven_day: { utilization: 1, resetsAtMs: now + 8_640_000 } }, raw: {} } },
});
const endOnLimit = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'rate_limit', reason: 'rate_limit' } };

describe('the rows the host really writes', () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1612-')); });
    afterEach(async () => {
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });
    const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };

    /** An agent held on a spent account, with a message of the person's that waits in its queue. */
    async function held() {
        let active = A;
        const drivers: { prompts: unknown[]; events: DriverEvents }[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = () => ({ events }) => {
            const pid = process.pid + 6_000_000 + drivers.length + 1, d = { prompts: [] as unknown[], events };
            let running = false;
            drivers.push(d);
            return {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); },
                prompt: (content) => { d.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
            };
        };
        const store = openDurableStore(sessionsDir(dir));
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, threadInAccount: () => 'present', store: () => store });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        host.start(record, dir);
        await vi.waitFor(() => expect(drivers).toHaveLength(1));
        host.prompt(record.id, 'work', 'you');
        drivers[0]!.events.onUpdate?.(weekSpent(Date.now()));
        drivers[0]!.events.onTurnEnd?.(endOnLimit);
        await flush();
        host.prompt(record.id, 'still there?', 'you');
        await flush();
        const stream = async (): Promise<string[]> => { await host.settled(); return words((await readPromptRows(store, record.id)).rows.map((r) => ({ id: `h${r.position}`, event: r.event, at: r.at }))); };
        const told = (): string => JSON.stringify(drivers.at(-1)!.prompts);
        const switchTo = (a: AccountRecord) => { active = a; host.accountChanged('claude'); host.accountSwitched('claude', { account: a, headroom: null }); };
        return { host, record, drivers, stream, told, switchTo };
    }

    it('A SWITCH: waits once, then sent', async () => {
        const w = await held();
        expect(await w.stream()).toEqual([]);
        w.switchTo(B);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        await vi.waitFor(() => expect(w.told()).toContain('still there?'));
        await vi.waitFor(async () => expect(await w.stream()).toEqual([WAITS, SENT]));
    });

    it('A RESTART: a draft while nobody starts it, then it waits', async () => {
        const w = await held();
        w.host.stop(w.record.id, { graceful: false });
        await w.host.ended(w.record.id);
        expect(await w.stream()).toEqual([DRAFT]);
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        await w.host.deliverOwed(w.record.id);
        // Still on the spent account: the new run holds it.
        expect(await w.stream()).toEqual([WAITS]);
    });
});
