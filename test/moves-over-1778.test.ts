import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostSummaryOf, readHostSummary } from '../src/core/host-summary.js';
import { MovesOver } from '../src/core/moves-over.js';
import { cutMoveItem, moveToldItem, type MoveRecord, type MoveTold } from '../src/core/workspace-move.js';
import { installScreen } from '../src/core/install-screen.js';
import { answerDeck } from '../src/main/deck-answer.js';
import { MoveRecords } from '../src/main/workspace-move-records.js';

/** What stands around a move that may be cut off (Tynn #1778): the update that waits for it, its file, and its notice's answer. */
const settled = async (p: Promise<unknown>) => { let done = false; void p.then(() => { done = true; }); await new Promise((r) => setTimeout(r, 0)); return done; };

describe('an update waits for a move', () => {
    it('until the last one has ended, and names those it waits for', async () => {
        let moving = ['orbit', 'harbor'], said = 0;
        const over = new MovesOver(() => moving);
        expect(over.now(), 'no update waits yet').toEqual([]);
        const waits = over.wait(() => { said += 1; });
        expect([await settled(waits), over.now(), said]).toEqual([false, ['orbit', 'harbor'], 1]);
        moving = ['harbor']; over.changed();
        expect([await settled(waits), over.now(), said]).toEqual([false, ['harbor'], 2]);
        moving = []; over.changed();
        expect([await settled(waits), over.now()]).toEqual([true, []]);
    });

    it('not at all when nothing moves', async () => { expect(await settled(new MovesOver(() => []).wait())).toBe(true); });

    it.each([['while it waits', false], ['before it has begun to wait', true]])('"Proceed now" ends the wait, pressed %s', async (_when, early) => {
        const over = new MovesOver(() => ['orbit']);
        if (early) over.force();
        const waits = over.wait();
        if (!early) { expect(await settled(waits)).toBe(false); over.force(); }
        expect(await settled(waits)).toBe(true);
    });

    it('says whether the update goes on: not when it was called off while it waited, so nobody is held or stopped for it', async () => {
        let moving = ['orbit'];
        const over = new MovesOver(() => moving);
        const calledOff = over.wait(); over.release();
        expect(await calledOff).toBe(false);
        const forced = over.wait(); over.force();
        expect(await forced).toBe(true);
        over.release();
        const ended = over.wait(); moving = []; over.changed();
        expect([await ended, await over.wait()]).toEqual([true, true]);
    });

    it('the move can be cancelled from where it is waited for: then the update goes on, and that is offered only while the move can still be cancelled', async () => {
        let moving = ['orbit'], can = true, said = 0; const asked: string[] = [];
        const over = new MovesOver(() => moving, { possible: () => can, now: () => { asked.push('cancel'); } });
        expect([over.canCancel(), over.cancel()], 'no update waits').toEqual([false, false]);
        const waits = over.wait(() => { said += 1; });
        expect(over.canCancel()).toBe(true);
        over.changed();
        expect(said, 'nothing new').toBe(1);
        expect([over.cancel(), asked, await settled(waits)]).toEqual([true, ['cancel'], false]);
        // Everything goes back to where it was: that takes a moment, and is not "too late to cancel".
        can = false; over.changed();
        expect([over.canCancel(), said, over.cancel(), asked]).toEqual(['asked', 2, false, ['cancel']]);
        moving = []; over.changed();
        expect(await waits).toBe(true);
        over.release(); moving = ['orbit'];
        void over.wait();
        expect(over.canCancel(), 'a later wait, past the point').toBe(false);
    });

    it('no move begins from then on, and one may again when the update came to nothing; its "Proceed now" does not count for the next', async () => {
        const over = new MovesOver(() => ['orbit']);
        expect(over.refusal()).toBeNull();
        const first = over.wait(); over.force(); await first;
        expect(over.refusal()).toMatch(/update/);
        over.release();
        expect(over.refusal()).toBeNull();
        expect(await settled(over.wait())).toBe(false);
    });
});

it.each([['upgrade', 'Upgrade now'], ['quit', 'Quit now']] as const)('the window that waits (%s) says what it waits for, that it has no limit, and what both ways out do, never "120 seconds"', (reason, now) => {
    const at = (more: object) => installScreen({ phase: 'installing', version: '2.0.0', installing: { step: 'waiting', agents: 1, left: 0, reason, waiting: [], moving: ['orbit'], deadline: 0, ...more } }, true);
    const waits = 'Waiting until orbit is in its new folder. This has no time limit: a big workspace can take a while.', cuts = `“${now}” cuts the move off and stops your agents without waiting for a safe point. Genie takes the move up again when it starts.`;
    expect(at({ movesCancel: true })).toMatchObject({ forceLabel: now, cancelLabel: 'Cancel the move', detail: `${waits} “Cancel the move” leaves orbit where it was. ${cuts}` });
    expect(at({ movesCancel: 'asked' })).toMatchObject({ forceLabel: now, cancelLabel: 'Cancel the move', cancelling: true, detail: `${waits} The move is being cancelled: orbit goes back to where it was. ${cuts}` });
    expect(at({ movesCancel: false })?.detail).toBe(`${waits} The move can no longer be cancelled. ${cuts}`);
    // An older host takes that press for "now", so it is not offered.
    expect([at({})?.detail, at({})?.cancelLabel, at({ movesCancel: false })?.cancelLabel]).toEqual([`${waits} ${cuts}`, undefined, undefined]);
});

it('the summary says which workspaces move; a host that does not know the word says none', () => {
    const base = hostSummaryOf([], [], [], undefined, { processes: [], services: [], routes: [], moves: ['orbit'] });
    expect(readHostSummary(JSON.parse(JSON.stringify(base))).moves).toEqual(['orbit']);
    const { moves: _gone, ...older } = base;
    expect(readHostSummary(older).moves).toEqual([]);
    expect(readHostSummary({ ...base, moves: 'orbit' }).moves).toEqual([]);
});

describe('the records on disk', () => {
    let dir = '';
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-moves-')); });
    afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
    const record = (workspaceId: string): MoveRecord => ({ workspaceId, source: `/srv/work/${workspaceId}`, target: `/srv/other/${workspaceId}`, destination: '/srv/other', method: 'copy', step: 'copying', total: { files: 3, bytes: 30 }, startedAt: 5, agents: [{ id: 'a1', name: 'atlas', resume: true }], held: { processes: ['p1'], terminals: [] } });

    it('another host reads what this one put, one per workspace, and no file is left when the last is gone', () => {
        const file = join(dir, 'moves.json'), first = new MoveRecords(file);
        first.put(record('orbit')); first.put(record('harbor')); first.put({ ...record('orbit'), step: 'fixing' });
        const next = new MoveRecords(file);
        expect([...next.list()].sort((a, b) => a.workspaceId.localeCompare(b.workspaceId))).toEqual([record('harbor'), { ...record('orbit'), step: 'fixing' }]);
        next.drop('orbit'); next.drop('harbor'); next.drop('harbor');
        expect([existsSync(file), new MoveRecords(file).list()]).toEqual([false, []]);
    });

    it('how a move ended is kept beside them until it is read, also when no move is left', () => {
        const file = join(dir, 'moves.json'), told: MoveTold = { workspaceId: 'orbit', at: 7, what: 'moved', path: '/srv/other/orbit', cutOff: true, trashedTo: '/srv/work/.trash/genie-1/item', notes: ['atlas did not start again: gone.'] };
        const first = new MoveRecords(file); first.put(record('orbit')); first.tell(told); first.drop('orbit');
        const next = new MoveRecords(file);
        expect([next.list(), next.told()]).toEqual([[], [told]]);
        next.read('orbit'); next.read('orbit');
        expect([existsSync(file), new MoveRecords(file).told()]).toEqual([false, []]);
    });

    it('a file that is damaged, or holds something else, stops no start: what can be read is read, the rest is said', () => {
        const file = join(dir, 'moves.json'), said: string[] = [];
        writeFileSync(file, '{"half');
        expect(new MoveRecords(file, (l) => said.push(l)).list()).toEqual([]);
        expect(said).toHaveLength(1);
        writeFileSync(file, JSON.stringify([record('orbit'), { workspaceId: 'harbor' }, null, 7]));
        expect(new MoveRecords(file).list()).toEqual([record('orbit')]);
    });
});

describe('the notice’s answer', () => {
    const of = (what: 'copy-left' | 'waits' | 'missing') => cutMoveItem({ workspaceId: 'orbit', what, source: '/srv/work/orbit', target: '/srv/other/orbit', left: { files: 1, bytes: 10 }, missing: ['/srv/other/orbit'], at: 5 }, 'Orbit');
    const press = (optionId: string, more: object, item = of(optionId === 'go' ? 'waits' : optionId === 'look' ? 'missing' : 'copy-left')) => answerDeck({ kind: 'deck.answer', item, optionId }, { deckItems: () => [item], ...more } as never);
    it('goes to the move it is about, with the answer that was pressed; a refusal is said, and so is a host that cannot move', async () => {
        const asked: string[] = [];
        const ports = (ok: boolean) => ({ cutMoves: { answerCut: async (id: string, answer: string) => { asked.push(`${id} ${answer}`); return ok ? { ok: true } : { ok: false, reason: 'It is in use.' }; } } });
        for (const answer of ['again', 'remove', 'leave', 'go', 'look']) await press(answer, ports(true));
        expect(asked).toEqual(['orbit again', 'orbit remove', 'orbit leave', 'orbit go', 'orbit look']);
        await expect(press('remove', ports(false))).rejects.toThrow('It is in use.');
        await expect(press('remove', {})).rejects.toThrow(/cannot move/);
        await expect(press('something else', ports(true))).rejects.toThrow();
    });
    it('each of them is shown while its workspace sleeps: a move that waits keeps it asleep', () => {
        for (const what of ['copy-left', 'waits', 'missing'] as const) expect(of(what).whileAsleep).toBe(true);
        expect(moveToldItem({ workspaceId: 'orbit', at: 1, what: 'stayed', path: '/srv/work/orbit', cutOff: true, notes: [] }, 'Orbit').whileAsleep).toBe(true);
    });
    it('how a move ended is put away by its own button', async () => {
        const ended = moveToldItem({ workspaceId: 'orbit', at: 1, what: 'stayed', path: '/srv/work/orbit', cutOff: true, notes: [] }, 'Orbit'), read: string[] = [];
        const put = (there: boolean) => answerDeck({ kind: 'deck.answer', item: ended, optionId: 'dismiss' }, { deckItems: () => [ended], cutMoves: { dismissTold: (id: string) => { read.push(id); return there; } } } as never);
        await put(true);
        expect(read).toEqual(['orbit']);
        await expect(put(false)).rejects.toThrow();
    });
});

it('genie-host waits for the moves before the agents, counts them against its idle exit, and takes up what was cut off after its agents are back', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8').replace(/\s+/g, ' ');
    // Nothing is held while only a move is waited for, and nothing at all when the update is called off then.
    expect(host).toMatch(/movesOver\.wait\([^;]*; \}\)\.then\(\(goesOn\) => \{ if \(!goesOn\) return \{ interrupted: \[\], forced: false, timedOut: false \}; updateHold\.begin\(reason\); holdWaiting\(\); return agentShutdown\.begin\(reason, progress\); \}\)/);
    expect(host).toContain('refusal: () => movesOver.refusal()');
    // From the waiting screen and from the launcher's window; an older host knows no such word and would go on at once.
    expect(host).toContain("force: (how) => { if (how === 'cancel-moves') return movesOver.cancel(); movesOver.force(); return agentShutdown.force(); }");
    expect(host).toContain('safeMode: safeNow, records: new MoveRecords');
    expect(host).toMatch(/setInterval\(\(\) => \{ void workspaceMoves\.lookAgain\(\); \}, [0-9_]+\)\.unref\(\)/);
    expect(host).toMatch(/\.\.\.cutMoves\(\), \.\.\.movesTold\(\)/);
    expect(host.match(/own\.inbox\.startIsOver\(\); void workspaceMoves\.takeUp\(\);/g)).toHaveLength(2);
    expect(host).toContain('workspaceMoves.onRunning(() => { movesOver.changed(); pokeSummary(); });');
});
