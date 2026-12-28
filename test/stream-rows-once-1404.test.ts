import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentDetailReceiver, heldRows, rowsPatch, type HeldRows } from '../src/core/agent-push-wire.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriverFactory } from '../src/core/session.js';
import { prepareStream, StreamPrep } from '../src/core/stream-prep.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { openAgentThread, openDurableStore, RUN_FIELD } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * EACH ROW ONCE IN THE STREAM (Tynn #1404). When an agent starts again (a move to another account), what was shown stands in while its
 * history is read: the earlier run's rows get other ids, and the new run's begin at 0 again. The first row is the same and the list is no
 * shorter, so the fold took it for one that had only grown: it kept the earlier ids, and the new run's rows came under the same ones. The
 * page draws rows by their id, and showed some of them again and again.
 */
const note = (id: string, message: string): TimedEvent => ({ id, event: { kind: 'notice', level: 'info', message }, at: 1 });
const turn = (id: string, n: number): TimedEvent => ({ id, event: { kind: 'turn', n, by: 'you' }, at: 1 } as TimedEvent);
const twice = (rows: readonly TimedEvent[]): string[] => rows.map((r) => r.id).filter((id, i, all) => all.indexOf(id) !== i);

/** The way from the host to the page: only what changed is sent (agent-push.ts), and the page puts it together. */
function wire() {
    const receiver = new AgentDetailReceiver<object, TimedEvent>();
    let held: HeldRows<TimedEvent> | null = null, seq = 0;
    /** `anew`: the page opens the agent again, so the host sends all of it, whatever the page holds. */
    return (rows: readonly TimedEvent[], anew = false): readonly TimedEvent[] => {
        if (anew) held = null;
        const patch = rowsPatch(held, rows);
        seq += 1;
        held = heldRows(seq, rows);
        const got = receiver.apply({ seq, detail: {}, rows: patch });
        if (!got) throw new Error('the page did not hold what the patch was for');
        return got.rows;
    };
}

describe('the fold of a list whose earlier rows changed', () => {
    const shown = [note('a:h1', 'from the history'), note('a:0', 'one'), note('a:1', 'two'), note('a:2', 'three')];
    const renamed = [shown[0]!, ...shown.slice(1).map((r) => ({ ...r, id: `${r.id}~before-run-2` }))];

    it('takes the new ids, and has each row once', () => {
        const prep = new StreamPrep();
        prep.update(shown);
        for (const rows of [renamed, [...renamed, note('a:0', 'four')], [...renamed, note('a:0', 'four'), note('a:1', 'five')]]) {
            const got = prep.update(rows).rows;
            expect(twice(got)).toEqual([]);
            expect(got).toEqual(prepareStream(rows).rows);
        }
    });

    it('the same when the new run already has rows as the change is read', () => {
        const prep = new StreamPrep(), rows = [...renamed, note('a:0', 'four'), note('a:1', 'five')];
        prep.update(shown);
        expect(prep.update(rows).rows).toEqual(prepareStream(rows).rows);
    });

    it('one row in the middle, with the first and the newest as they were: told by the way it came', () => {
        const prep = new StreamPrep(), send = wire();
        const rows = [note('a:run', 'begins'), turn('a:0', 6), note('a:1', 'work'), note('a:2', 'more')];
        prep.update(send(rows));
        const numbered = [rows[0]!, turn('a:0', 1), ...rows.slice(2)];
        expect(prep.update(send(numbered)).rows).toEqual(prepareStream(numbered).rows);
    });

    it('also when the page skipped the list it changed in', () => {
        const prep = new StreamPrep(), send = wire();
        const rows = [note('a:run', 'begins'), turn('a:0', 6), note('a:1', 'work'), note('a:2', 'more')];
        prep.update(send(rows));
        const later = [rows[0]!, turn('a:0', 1), ...rows.slice(2), note('a:3', 'last')];
        send(later.slice(0, 4));
        expect(prep.update(send(later)).rows).toEqual(prepareStream(later).rows);
    });
});

describe('a page that opens the agent anew while it held a list', () => {
    const rows = [note('a:run', 'begins'), turn('a:0', 6), note('a:1', 'work'), note('a:2', 'more')];

    it('gets the whole list, reads it again, and has the same rows', () => {
        const prep = new StreamPrep(), send = wire();
        const before = [...prep.update(send(rows)).rows];
        const again = prep.update(send(rows, true)).rows;
        expect(again).toEqual(before);
        expect(again.filter((r, i) => r === before[i]), 'it was read again').toEqual([]);
        // And it goes on from there as any other.
        const grown = [...rows, note('a:3', 'last')], kept = [...again];
        const next = prep.update(send(grown)).rows;
        expect(next).toEqual(prepareStream(grown).rows);
        expect(kept.every((r, i) => next[i] === r)).toBe(true);
    });

    it('and takes what changed in it meanwhile, with the first row and the newest as they were', () => {
        const prep = new StreamPrep(), send = wire();
        prep.update(send(rows));
        const now = [rows[0]!, turn('a:0', 1), ...rows.slice(2)];
        expect(prep.update(send(now, true)).rows).toEqual(prepareStream(now).rows);
    });
});

describe('a list that only grew', () => {
    it('is not folded again: the rows already there are the same objects, by a new row, a growing one, and pushes the page skipped', () => {
        const prep = new StreamPrep(), send = wire();
        let rows: TimedEvent[] = Array.from({ length: 5_000 }, (_, i) => note(`a:${i}`, `row ${i}`));
        const first = [...prep.update(send(rows)).rows];
        const kept = () => { const now = prep.update(send(rows)).rows; return first.slice(0, 4_999).filter((r, i) => now[i] !== r).length; };
        for (let i = 0; i < 50; i += 1) {
            rows = [...rows, note(`a:${rows.length}`, 'new')];
            expect(kept()).toBe(0);
            rows = [...rows.slice(0, -1), { ...rows.at(-1)! }];
            if (i % 3 === 0) { send(rows); rows = [...rows, note(`a:${rows.length}`, 'skipped')]; }
            expect(kept()).toBe(0);
        }
        expect(prep.update(send(rows)).rows).toEqual(prepareStream(rows).rows);
        // CONTROL: this does see a list folded again.
        rows = rows.map((r) => ({ ...r }));
        expect(kept()).toBe(4_999);
    });
});

describe('an agent that starts again', () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1404-')); });
    afterEach(async () => { for (const h of hosts) h.stopAll(); await Promise.all(hosts.splice(0).map((h) => h.settled())); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    it('its Stream has each row once from the first moment, and the same rows as the ledger, before its history is read and after', async () => {
        let events: DriverEvents = {};
        const driverFor: DriverFor = () => ((o: { events: DriverEvents }) => {
            events = o.events;
            return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } };
        }) as unknown as SessionDriverFactory;
        const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' });
        await openAgentThread(openDurableStore(sessionsDir(dir)), record.id).record([
            { kind: 'message', speaker: 'you', peerName: null, text: 'a question', [RUN_FIELD]: 'run-old' },
            { kind: 'message', speaker: 'agent', peerName: null, text: 'an answer', [RUN_FIELD]: 'run-old' },
        ] as never);
        const says = (message: string): void => { events.onUpdate?.({ sessionUpdate: 'notice', notice: { level: 'info', message } }); };
        const prep = new StreamPrep(), send = wire();
        const stream = (when: string): readonly TimedEvent[] => {
            const ledger = host.ledgerFor(record.id), got = prep.update(send(ledger)).rows;
            expect(twice(ledger), `CONTROL ${when}: the ledger itself has each row once`).toEqual([]);
            expect(twice(got), when).toEqual([]);
            expect(got, when).toEqual(prepareStream(ledger).rows);
            return got;
        };
        const words = (rows: readonly TimedEvent[]) => rows.flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));

        // As an account move starts it: quietly, with no row that says a run begins.
        host.start(record, dir, { quiet: true });
        stream('the first run');
        await vi.waitFor(() => { expect(host.ledgerFor(record.id).some((r) => r.event.kind === 'message')).toBe(true); });
        for (const n of ['one', 'two', 'three']) { says(n); stream(n); }
        host.stop(record.id);
        await host.settled();
        host.start(record, dir, { quiet: true });
        const between = stream('the second run, its history not read');
        expect(words(between).slice(0, 3)).toEqual(['one', 'two', 'three']);
        expect(between.some((r) => r.id.includes('~before-run-')), 'CONTROL: the earlier rows stand in under other ids').toBe(true);
        for (const n of ['four', 'five']) { says(n); expect(words(stream(n)).filter((w) => w === n)).toHaveLength(1); }
        await vi.waitFor(() => { expect(host.ledgerFor(record.id).some((r) => r.id.includes('~before-run-'))).toBe(false); });
        expect(words(stream('its history read'))).toEqual(['one', 'two', 'three', 'four', 'five']);
    });
});
