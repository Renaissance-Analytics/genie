import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cutMoveItem, moveToldItem, type MoveRecord, type MoveTold } from '../src/core/workspace-move.js';
import type { TreeManifest } from '../src/main/workspace-move-copy.js';
import { fixGitPaths } from '../src/main/workspace-move-fixups.js';
import { WorkspaceMoves, type WorkspaceMovePorts } from '../src/main/workspace-move-host.js';

/**
 * A MOVE THAT WAS CUT OFF IS TAKEN UP AGAIN, OR TOLD (Tynn #1778). The move was known to the running host only. Killed in the
 * middle of a copy, the workspace stayed asleep beside a half copy nobody named; killed right after a rename, Genie looked for
 * it in a folder that was gone. The host now writes down each step before it takes it, and the next host reads that:
 *
 *  - every file is in the new folder (renamed, or copied and checked): the move goes on from there;
 *  - they are not: the workspace runs where it was, and the half copy is named with its size, for the person to decide;
 *  - a disk is not there, or Genie is in safe mode: nothing is done and nothing forgotten, and a notice says so.
 *
 * Each case is a real cut: a host that stops answering at one step, and another one on the same disk and the same records.
 */
const OLD = '/srv/work/orbit', NEW = '/srv/other/orbit';
type At = 'drain' | 'runtime.stop' | 'copy' | 'verify' | 'rename-before' | 'rename-after' | 'fixups' | 'set-path-after' | 'rebase' | 'resume' | 'trash' | 'remove';
const MANIFEST = { files: 3, dirs: 1, links: 0, bytes: 30, skipped: [], gitMarkers: ['.git'], entries: new Map(), linkTargets: new Map() } as unknown as TreeManifest;

function world(sameDisk: boolean) {
    const w = { path: OLD, asleep: false, running: true, disk: new Map([[OLD, 3]]), records: new Map<string, MoveRecord>(), events: [] as string[], names: OLD, failFixups: false, failRebase: false, failStart: false, differs: null as string | null, partOnly: false, away: [] as string[], mark: '1:ext4:900' as string, safe: false, told: new Map<string, MoveTold>(), lockedRecord: false, failTrash: false, noRoom: false, slowSize: null as Promise<void> | null, closing: null as string | null };
    /** A host on it, that dies at `cut`: from then on it answers nothing and does nothing. */
    const host = (cut: At | null = null) => {
        let dead = false;
        const never = () => new Promise<never>(() => {});
        const said = (e: string) => { w.events.push(e); };
        /** Dead: nothing. At the cut: dies, before or after `does` as it is named. */
        const step = async <T>(at: At, does: () => T): Promise<T> => {
            if (dead) return never();
            if (cut === at) { dead = true; return never(); }
            const out = does();
            if (cut === `${at}-after`) { dead = true; return never(); }
            return out;
        };
        const ports: WorkspaceMovePorts = {
            registry: {
                workspace: (id) => (id === 'orbit' ? { id, path: w.path, asleep: w.asleep } : null),
                list: () => [{ id: 'orbit', path: w.path }],
                setWorkspacePath: (_id, to) => step('set-path' as At, () => { said(`setPath ${to}`); w.path = to; return true; }),
            },
            agents: {
                list: () => [{ id: 'a1', name: 'atlas', running: w.running, inTurn: w.running }],
                waitForSafe: (ids) => step('drain', () => ({ interrupted: [...ids] })),
                stop: async () => { w.running = false; return { ok: true }; },
                start: async (id, resume) => { if (dead) return never(); if (w.failStart) return { ok: false, reason: 'its CLI is missing' }; said(`start ${id}${resume ? ' and goes on' : ''}`); w.running = true; return { ok: true }; },
            },
            runtime: {
                stop: () => step('runtime.stop', () => { w.asleep = true; return { processes: ['p1'], terminals: [] }; }),
                resume: (_id, held, where) => step('resume', () => { said(`wake in ${where.to} with ${held.processes.join()}`); w.asleep = false; return []; }),
                rebase: (_id, from, to) => step('rebase', () => { if (w.failRebase) throw new Error('its book is locked'); said(`rebase ${from} -> ${to}`); }),
            },
            disk: {
                size: async (p) => { if (w.slowSize) await w.slowSize; const n = w.disk.get(p); return n === undefined ? null : { bytes: n * 10, files: n, truncated: w.partOnly }; },
                free: async () => (w.noRoom ? 5 : 10_000_000_000),
                exists: async (p) => p === '/srv/other' || w.disk.has(p),
                isEmptyDir: async (p) => !w.disk.get(p),
                see: async (p) => (w.away.some((a) => p.startsWith(a)) ? 'unseen' : !w.disk.has(p) ? 'gone' : w.disk.get(p) === 0 ? 'empty' : 'files'),
                mark: async (folder) => (folder === '/srv/other' ? w.mark : '7:ext4:100'),
                sameVolume: async () => sameDisk,
                rename: (from, to) => step(cut === 'rename-before' ? 'rename-before' : 'rename' as At, () => { said(`rename ${from} -> ${to}`); w.disk.set(to, w.disk.get(from)!); w.disk.delete(from); }),
                scan: async () => (dead ? never() : MANIFEST),
                copy: async (_from, to) => { if (dead) return never(); said(`copy to ${to}`); w.disk.set(to, 1); await step('copy', () => {}); w.disk.set(to, 3); return MANIFEST; },
                verify: () => step('verify', () => ({ ok: true as const })),
                same: async (original, copy, { since }) => { if (dead) return never(); said(`compare ${original} with ${copy}${since === null ? '' : ', newer ones of the copy are fine'}`); return w.differs === null ? { ok: true as const } : { ok: false as const, reason: w.differs }; },
                remove: (p) => step('remove', () => { said(`remove ${p}`); w.disk.delete(p); }),
                trash: (p) => step('trash', () => { if (w.failTrash) throw new Error('EBUSY'); said(`trash ${p}`); w.disk.delete(p); return `/srv/work/.trash/genie-1/item`; }),
            },
            fixups: { apply: ({ source, target }) => step('fixups', () => { said(`fix ${source} -> ${target}`); if (w.failFixups) throw new Error('a pointer could not be written'); w.names = target; return { notes: [], undo: [] }; }) },
            records: { list: () => [...w.records.values()], put: (r) => { if (!dead) w.records.set(r.workspaceId, structuredClone(r)); }, drop: (id) => { if (dead) return; if (w.lockedRecord) throw new Error('EBUSY'); w.records.delete(id); },
                told: () => [...w.told.values()], tell: (t) => { if (!dead) w.told.set(t.workspaceId, structuredClone(t)); }, read: (id) => { w.told.delete(id); } },
            refusal: () => w.closing,
            safeMode: () => w.safe,
            caseInsensitive: false,
        };
        return { moves: new WorkspaceMoves(ports), dead: () => dead };
    };
    return { w, host };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
/** The move begun and cut at `at`; then another host, which looks at what is there. */
async function cutAt(at: At, sameDisk: boolean, before: (w: ReturnType<typeof world>['w']) => void = () => {}) {
    const { w, host } = world(sameDisk);
    before(w);
    const first = host(at);
    expect(await first.moves.start('orbit', '/srv/other')).toEqual({ ok: true });
    for (let i = 0; i < 50 && !first.dead(); i += 1) await tick();
    expect(first.dead(), `CONTROL: it was cut at ${at}`).toBe(true);
    // What a sudden end does to what ran.
    w.running = false;
    w.events.length = 0;
    const next = host();
    await next.moves.takeUp();
    return { w, moves: next.moves, host };
}

describe('every file is in the new folder: the move goes on', () => {
    it.each(['rename-after', 'fixups', 'set-path-after', 'rebase', 'resume'] as const)('renamed, cut at %s: it opens in the new folder, awake, with its agent and its process', async (at) => {
        const { w, moves } = await cutAt(at, true);
        expect([w.path, w.asleep, w.running, w.names]).toEqual([NEW, false, true, NEW]);
        expect([...w.disk]).toEqual([[NEW, 3]]);
        expect(w.events).toContain(`wake in ${NEW} with p1`);
        expect(w.events).toContain('start a1 and goes on');
        expect(w.events.filter((e) => /^(rename|remove|copy|trash)/.test(e))).toEqual([]);
        expect(moves.status('orbit')).toMatchObject({ phase: 'done', target: NEW });
        expect([w.records.size, moves.cut()]).toEqual([0, []]);
        // Nobody followed it: it is told until it is read.
        const item = moveToldItem(moves.told()[0]!, 'orbit');
        expect([item.title, item.why]).toEqual(['Workspace move finished: orbit', `orbit is at ${NEW} now. Genie stopped in the middle of this move and finished it when it started again.`]);
    });

    it.each(['fixups', 'set-path-after', 'rebase', 'resume', 'trash'] as const)('copied and checked, cut at %s: it opens in the new folder, and only then the old one goes to the trash', async (at) => {
        const { w, moves } = await cutAt(at, false);
        expect([w.path, w.asleep, w.running, w.names]).toEqual([NEW, false, true, NEW]);
        expect([...w.disk]).toEqual([[NEW, 3]]);
        expect(w.events.at(-1)).toBe(`trash ${OLD}`);
        // Before the switch the two must be the same; after it the new one may have gone on. Never to the trash unseen.
        const before = at === 'fixups';
        expect(w.events.filter((e) => e.startsWith('compare'))).toEqual([`compare ${OLD} with ${NEW}${before ? '' : ', newer ones of the copy are fine'}`]);
        expect(w.events.findIndex((e) => e.startsWith('compare'))).toBeLessThan(w.events.findIndex((e) => e.startsWith(before ? 'setPath' : 'trash')));
        expect(w.events.filter((e) => /^(remove|copy)/.test(e))).toEqual([]);
        expect([moves.status('orbit')?.phase, w.records.size, moves.cut()]).toEqual(['done', 0, []]);
    });
});

describe('they are not: it runs where it was, and what is left is told', () => {
    it.each(['copy', 'verify'] as const)('cut at %s: the workspace is awake in its old folder, nothing is removed, and the half copy is named with its size', async (at) => {
        const { w, moves } = await cutAt(at, false);
        expect([w.path, w.asleep, w.running]).toEqual([OLD, false, true]);
        expect(w.events).toEqual([`wake in ${OLD} with p1`, 'start a1 and goes on']);
        expect(w.disk.get(OLD)).toBe(3);
        const files = at === 'copy' ? 1 : 3;
        expect(moves.cut()).toEqual([expect.objectContaining({ workspaceId: 'orbit', source: OLD, target: NEW, left: { files, bytes: files * 10 } })]);
        expect(moves.status('orbit')).toMatchObject({ phase: 'failed', error: `Genie stopped in the middle of this move. The workspace stays at ${OLD}.` });
    });

    it.each(['drain', 'runtime.stop', 'rename-before'] as const)('cut at %s: nothing was moved yet, so it is awake where it was and nothing is left to ask about', async (at) => {
        const { w, moves } = await cutAt(at, true);
        expect([w.path, w.asleep, w.running]).toEqual([OLD, false, true]);
        expect([...w.disk]).toEqual([[OLD, 3]]);
        expect([moves.cut(), w.records.size]).toEqual([[], 0]);
        expect(moveToldItem(moves.told()[0]!, 'orbit')).toMatchObject({ title: 'Workspace not moved: orbit', why: `orbit is at ${OLD}, as before. Genie stopped in the middle of this move.` });
    });

    it('the question stands after another restart, wakes and starts nothing a second time, and goes when the copy was taken away by hand, from a disk that is there', async () => {
        const { w, host } = await cutAt('copy', false);
        w.events.length = 0;
        const again = host();
        await again.moves.takeUp();
        expect(again.moves.cut()).toHaveLength(1);
        expect(w.events).toEqual([]);
        w.disk.delete(NEW);
        const third = host();
        await third.moves.takeUp();
        expect([third.moves.cut(), w.records.size]).toEqual([[], 0]);
    });

    it('cut while it was putting everything back: what named the new folder names the old one again', async () => {
        const { w } = await cutAt('remove', false, (x) => { x.failFixups = true; });
        expect([w.path, w.asleep, w.running]).toEqual([OLD, false, true]);
        expect(w.events[0]).toBe(`fix ${NEW} -> ${OLD}`);
    });

    it('the person has pointed the workspace at some other folder since: that is their word, and nothing is touched', async () => {
        const { w, host } = world(true);
        w.records.set('orbit', { workspaceId: 'orbit', source: OLD, target: NEW, destination: '/srv/other', method: 'rename', step: 'fixing', agents: [], held: { processes: [] }, startedAt: 1, total: null });
        w.disk = new Map([[NEW, 3]]);
        w.path = '/srv/by-hand/orbit';
        const next = host();
        await next.moves.takeUp();
        expect([w.path, w.records.size, w.events, next.moves.status('orbit')]).toEqual(['/srv/by-hand/orbit', 0, [], null]);
    });

    it('neither folder is there (its disk is not plugged in): it says so, touches nothing, and looks again at the next start', async () => {
        const { w, host } = world(true);
        w.records.set('orbit', { workspaceId: 'orbit', source: OLD, target: NEW, destination: '/srv/other', method: 'rename', step: 'fixing', agents: [], held: { processes: [] }, startedAt: 1, total: null });
        w.disk.clear();
        const next = host();
        await next.moves.takeUp();
        expect(cutMoveItem(next.moves.cut()[0]!, 'orbit')).toMatchObject({ title: 'Workspace move waits for a disk: orbit', why: `Genie cannot find orbit: neither ${OLD} nor ${NEW} is there. If a disk is not connected, connect it: Genie goes on by itself then, or when you press Look again.` });
        expect([w.records.size, w.events]).toEqual([1, []]);
    });
});

describe('what the person can say to a half copy', () => {
    it('the notice says where the workspace is, what is left and how much, and offers three things', async () => {
        const { moves } = await cutAt('copy', false);
        const item = cutMoveItem(moves.cut()[0]!, 'orbit');
        expect(item).toMatchObject({ id: 'genie:workspace-move:orbit', source: 'genie', notice: 'action', workspaceId: 'orbit', title: 'Workspace move cut off: orbit' });
        // Read without opening the notice: where it is and how much.
        expect(item.why).toBe(`orbit runs from ${OLD}, as before. An unfinished copy is at ${NEW}: 1 file, 10 B.`);
        expect(item.detail).toBe(`${item.why} Genie stopped before every file was copied. "Remove the unfinished copy" puts it in the .trash folder beside it. "Move again" does the same and starts from the beginning.`);
        expect(item.answer).toEqual({ kind: 'inline', options: [
            { id: 'again', label: 'Move again', tone: 'neutral' },
            { id: 'remove', label: 'Remove the unfinished copy', tone: 'neutral' },
            { id: 'leave', label: 'Leave it there', tone: 'neutral' },
        ] });
    });

    it('a copy too large to be counted in time: the notice says at least how much, not less than there is as if it were all', async () => {
        const { w, host } = await cutAt('copy', false);
        w.partOnly = true;
        const again = host();
        await again.moves.takeUp();
        expect(cutMoveItem(again.moves.cut()[0]!, 'orbit').why).toContain(`An unfinished copy is at ${NEW}: at least 1 file, 10 B.`);
    });

    it('Remove puts that copy in the trash beside it and nothing else, and says where it is and how big', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: true });
        expect([w.events, [...w.disk], moves.cut(), w.records.size]).toEqual([[`trash ${NEW}`], [[OLD, 3]], [], 0]);
        expect(moveToldItem(moves.told()[0]!, 'orbit')).toMatchObject({ title: 'Unfinished copy in the trash: orbit', why: 'The unfinished copy is at /srv/work/.trash/genie-1/item: 1 file, 10 B. Nothing was deleted. Delete it there when you want the space back.' });
    });

    it('Leave it there removes nothing and asks no more', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'leave')).toEqual({ ok: true });
        expect([w.events, w.disk.get(NEW), moves.cut(), w.records.size]).toEqual([[], 1, [], 0]);
    });

    it('Move again puts the half copy in the trash and moves from the start, to the end', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'again')).toEqual({ ok: true });
        expect((await moves.settled('orbit'))?.phase).toBe('done');
        expect(w.events.slice(0, 3)).toEqual([`trash ${NEW}`, `copy to ${NEW}`, `fix ${OLD} -> ${NEW}`]);
        expect([w.path, [...w.disk]]).toEqual([NEW, [[NEW, 3]]]);
    });

    it('Move again asks first whether a move may begin: refused, the copy and its notice stay, and it says why', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0; w.noRoom = true;
        expect(await moves.answerCut('orbit', 'again')).toEqual({ ok: false, reason: 'This workspace needs 256.0 MB and /srv/other has 5 B free. The unfinished copy takes 10 B of that disk, also in the trash.' });
        expect([w.events, w.disk.get(NEW), w.records.size]).toEqual([[], 1, 1]);
        expect(cutMoveItem(moves.cut()[0]!, 'orbit')).toMatchObject({ why: expect.stringContaining('has 5 B free'), answer: { options: [{ id: 'again' }, { id: 'remove' }, { id: 'leave' }] } });
    });

    it('it cannot be put in the trash: the notice stays and says why', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.failTrash = true;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: false, reason: `The unfinished copy at ${NEW} could not be put in the trash: EBUSY.` });
        expect([w.disk.get(NEW), w.records.size, moves.told()]).toEqual([1, 1, []]);
        expect(cutMoveItem(moves.cut()[0]!, 'orbit').why).toContain('EBUSY');
    });

    it('its record cannot be taken away: the press is done and the notice goes; the next start finds no copy and asks nothing', async () => {
        const { w, moves, host } = await cutAt('copy', false);
        w.lockedRecord = true;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: true });
        expect([moves.cut(), w.records.size]).toEqual([[], 1]);
        const still = host(); await still.moves.takeUp();
        expect(still.moves.cut()).toEqual([]);
        w.lockedRecord = false;
        const next = host(); await next.moves.takeUp();
        expect([next.moves.cut(), w.records.size]).toEqual([[], 0]);
    });

    it.each([['remove', 'Remove the unfinished copy'], ['again', 'Move again']] as const)('while Genie is at it, the button that was pressed (%s) says so, alone, and a second press does nothing', async (answer, label) => {
        const { w, moves } = await cutAt('copy', false);
        const seen: { options: unknown; press: unknown; second: unknown }[] = [];
        const look = async () => { const item = cutMoveItem(moves.cut()[0]!, 'orbit'); seen.push({ options: item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : null, press: item.press, second: await moves.answerCut('orbit', 'remove') }); };
        moves.onCut(() => { if (moves.cut().length > 0) void look(); });
        expect(await moves.answerCut('orbit', answer)).toEqual({ ok: true });
        await tick();
        expect(seen).toEqual([{ options: [label], press: { option: answer, words: 'Moving the copy to the trash' }, second: { ok: false, reason: 'Genie is already at work on this copy.' } }]);
        expect(w.events.filter((e) => e === `trash ${NEW}`)).toHaveLength(1);
    });

    it('until then no other move of it begins, and the dialog says why', async () => {
        const { moves } = await cutAt('copy', false);
        const why = `An earlier move of this workspace was cut off and left an unfinished copy at ${NEW}. Its notice asks what to do with it; answer that first.`;
        expect(await moves.start('orbit', '/srv/other')).toEqual({ ok: false, reason: why });
        await moves.answerCut('orbit', 'remove');
        expect(await moves.preview('orbit', '/srv/other')).toMatchObject({ ok: true, problem: null });
    });

    it('the workspace runs from that folder by now (located there by hand): it is not removed, and it says why', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.path = NEW;
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: false, reason: `A workspace runs from ${NEW} now, so it was not removed.` });
        expect([w.events, w.disk.get(NEW)]).toEqual([[], 1]);
    });
});

type W = ReturnType<typeof world>['w'];
/** A record as a host that is gone left it, and the next host. */
async function found(record: Partial<MoveRecord>, before: (w: ReturnType<typeof world>['w']) => void, sameDisk = false) {
    const { w, host } = world(sameDisk);
    w.running = false; w.asleep = true; w.disk = new Map([[OLD, 3], [NEW, 3]]);
    w.records.set('orbit', { workspaceId: 'orbit', source: OLD, target: NEW, destination: '/srv/other', method: 'copy', step: 'fixing', agents: [{ id: 'a1', name: 'atlas', resume: true }], held: { processes: ['p1'] }, startedAt: 1, quietAt: 2, marks: { source: '7:ext4:100', destination: '1:ext4:900' }, total: null, ...record });
    before(w);
    const next = host();
    await next.moves.takeUp();
    return { w, host, moves: next.moves, item: () => cutMoveItem(next.moves.cut()[0]!, 'orbit') };
}
const DIFFERS = '1 file is not the same in both ("notes.md").';

describe('every file was there, and the two are not the same any more', () => {
    it.each(['fixing', 'switched'] as const)('before the switch (written: %s): no switch, nothing in the trash, and the notice says what differs', async (step) => {
        const { w, item } = await found({ step }, (x) => { x.differs = DIFFERS; });
        expect([w.path, w.asleep, w.running, [...w.disk]]).toEqual([OLD, false, true, [[OLD, 3], [NEW, 3]]]);
        expect(w.events.filter((e) => /^(trash|remove|setPath)/.test(e))).toEqual([]);
        // A worktree outside the workspace may name the copy by now: it names the original again, before anything runs there.
        expect(w.events.filter((e) => /^(fix|wake)/.test(e))).toEqual([`fix ${NEW} -> ${OLD}`, `wake in ${OLD} with p1`]);
        expect(item().why).toBe(`${DIFFERS} So Genie did not switch to the new folder. orbit runs from ${OLD}, as before. The copy is at ${NEW}: 3 files, 30 B.`);
    });
    it('it was woken in its old folder since: agents work there, so it stays there', async () => {
        const { w, item } = await found({}, (x) => { x.asleep = false; x.running = true; });
        expect([w.path, w.events]).toEqual([OLD, [`fix ${NEW} -> ${OLD}`]]);
        expect(item().why).toMatch(/^It was woken in its old folder before the move was finished[.]/);
    });
    it('after the switch: it runs from the new folder, and the old one stays where it is, which is said', async () => {
        const { w, moves } = await found({ step: 'switched' }, (x) => { x.path = NEW; x.differs = DIFFERS; });
        expect([w.path, w.asleep, w.running, [...w.disk]]).toEqual([NEW, false, true, [[OLD, 3], [NEW, 3]]]);
        expect(moveToldItem(moves.told()[0]!, 'orbit').why).toContain(`The old folder is still at ${OLD}: ${DIFFERS}`);
    });
    it('while it compares, the move can be cancelled: it runs where it was, and the copy is asked about', async () => {
        const { w, host } = await found({ step: 'cut' }, () => {});
        w.records.set('orbit', { ...w.records.get('orbit')!, step: 'fixing' }); w.asleep = true;
        const next = host();
        let pressed: unknown = null;
        next.moves.onChange((s) => { if (s.phase === 'verifying' && pressed === null) { pressed = s.cancellable; w.differs = 'aborted'; void next.moves.cancel('orbit'); } });
        await next.moves.takeUp();
        expect([pressed, w.path, w.asleep, w.names]).toEqual([true, OLD, false, OLD]);
        expect(w.events.filter((e) => e.startsWith('fix'))).toEqual([`fix ${NEW} -> ${OLD}`]);
        expect(cutMoveItem(next.moves.cut()[0]!, 'orbit').why).toMatch(/^You cancelled this move[.]/);
    });
});

describe('what names the unused copy is turned back (a worktree an agent made outside the workspace)', () => {
    it.each([['gone', (x: W) => { x.disk.delete(NEW); }], ['not to be seen', (x: W) => { x.away = ['/srv/other']; }]] as const)('the new folder is %s', async (_what, before) => {
        const { w } = await found({ step: 'fixing' }, before);
        expect([w.path, w.asleep, w.events[0]]).toEqual([OLD, false, `fix ${NEW} -> ${OLD}`]);
    });
    it('CONTROL: cut before any of it was changed, nothing is turned back', async () => {
        const { w } = await found({ step: 'copying' }, () => {});
        expect(w.events.filter((e) => e.startsWith('fix'))).toEqual([]);
    });
    it('on a disk: its .git file names the original again, and not the copy that can go to the trash', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-cut-1778-'));
        try {
            const original = join(dir, 'orbit'), copy = join(dir, 'other', 'orbit'), outside = join(dir, 'outside');
            await mkdir(join(original, '.git', 'worktrees', 'feat'), { recursive: true }); await mkdir(outside);
            await writeFile(join(original, '.git', 'worktrees', 'feat', 'gitdir'), `${join(outside, '.git')}\n`);
            await writeFile(join(outside, '.git'), `gitdir: ${join(copy, '.git', 'worktrees', 'feat')}\n`);
            await fixGitPaths({ target: original, from: copy, to: original, gitMarkers: ['.git'] });
            const names = (await readFile(join(outside, '.git'), 'utf8')).replace('gitdir:', '').trim();
            expect(join(names)).toBe(join(original, '.git', 'worktrees', 'feat'));
        } finally { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); }
    });
});

describe('a rename, and something wrote a file into the old folder before Genie started again', () => {
    it.each(['fixing', 'switched'] as const)('written: %s. It goes on in the new folder, and the files in the old one are said, not touched', async (step) => {
        const { w, moves } = await found({ method: 'rename', step }, (x) => { x.disk.set(OLD, 1); }, true);
        expect([w.path, w.asleep, w.running, w.names, [...w.disk]]).toEqual([NEW, false, true, NEW, [[OLD, 1], [NEW, 3]]]);
        expect(w.events.filter((e) => /^(trash|remove|rename)/.test(e))).toEqual([]);
        expect([moves.cut(), w.records.size]).toEqual([[], 0]);
        expect(moveToldItem(moves.told()[0]!, 'orbit').why).toContain(`There are files at ${OLD} again`);
    });
    it.each([['while the folder was renamed', { step: 'renaming' }, true], ['while it was put back', { step: 'back' }, true], ['and it was woken there since', { step: 'fixing' }, false]] as const)('%s: both folders are named, neither is taken for the workspace, and the move is kept', async (_what, record, asleep) => {
        const { w, moves, item, host } = await found({ method: 'rename', ...record }, (x) => { x.disk.set(OLD, 1); x.asleep = asleep; }, true);
        expect([w.path, w.asleep, w.events, [...w.disk], w.records.get('orbit')?.step]).toEqual([OLD, asleep, [], [[OLD, 1], [NEW, 3]], record.step]);
        expect(moves.told()).toEqual([]);
        expect(item()).toMatchObject({ title: 'Workspace move not finished: orbit', answer: { options: [{ id: 'look', label: 'Look again' }, { id: 'leave', label: 'Forget this move' }] } });
        for (const folder of [OLD, NEW]) expect(item().why).toContain(folder);
        // The next start says it again. With the stray files out of the way, "Look again" finishes the move.
        const next = host(); await next.moves.takeUp();
        expect([next.moves.cut()[0]?.what, w.events]).toEqual(['both', []]);
        w.disk.delete(OLD);
        expect(await next.moves.answerCut('orbit', 'look')).toEqual({ ok: true });
        await next.moves.settled('orbit'); await tick();
        expect([w.path, w.asleep, next.moves.cut(), w.records.size]).toEqual([NEW, false, [], 0]);
    });
    it.each(['gone', 'away'] as const)('and the new folder is %s: it does not open in the old one, and the notice names the new one', async (how) => {
        const { w, item } = await found({ method: 'rename', step: 'fixing' }, (x) => { x.disk.set(OLD, 1); if (how === 'gone') x.disk.delete(NEW); else x.away = ['/srv/other']; }, true);
        expect([w.path, w.asleep, w.events, w.records.size]).toEqual([OLD, true, [], 1]);
        expect(item()).toMatchObject({ title: 'Workspace move waits for a disk: orbit', why: expect.stringContaining(`Genie cannot find ${NEW}.`) });
    });
});

describe('once Genie names the new folder, no way back removes it', () => {
    it.each([['the paths cannot be fixed again', 'failFixups'], ['its own records cannot be carried', 'failRebase']] as const)('taken up, and %s: it runs from there, and what failed is said', async (_what, fails) => {
        for (const method of ['copy', 'rename'] as const) {
            const { w, moves } = await found({ step: 'switched', method }, (x) => { x.path = NEW; x[fails] = true; if (method === 'rename') x.disk.delete(OLD); });
            expect([w.path, w.asleep, w.running, w.disk.get(NEW)], method).toEqual([NEW, false, true, 3]);
            expect(w.events.filter((e) => /^(remove|rename)/.test(e))).toEqual([]);
            expect(moveToldItem(moves.told()[0]!, 'orbit').why).toContain(fails === 'failFixups' ? 'a pointer could not be written' : 'its book is locked');
        }
    });
    it('in a first run too: Genie names the new folder, its own records fail, and it goes on', async () => {
        const { w, host } = world(false); w.failRebase = true;
        const { moves } = host();
        expect((await moves.run('orbit', '/srv/other')).phase).toBe('done');
        expect([w.path, w.disk.get(NEW), moves.told()[0]?.notes.join(' ')]).toEqual([NEW, 3, expect.stringContaining('its book is locked')]);
    });
    it('the paths cannot be fixed before the switch: the copy that was whole is left and asked about, never removed', async () => {
        const { w, item } = await found({}, (x) => { x.failFixups = true; });
        expect([w.path, w.asleep, w.disk.get(NEW), w.events.filter((e) => e.startsWith('remove'))]).toEqual([OLD, false, 3, []]);
        expect(item().why).toMatch(/^Fixing paths failed: a pointer could not be written[.]/);
    });
});

describe('a disk that is not there', () => {
    const MISSING = (path: string) => `Genie cannot find ${path}. If its disk is not connected, connect it: Genie goes on by itself then, or when you press Look again.`;
    it('the unfinished copy is on it: the workspace runs, the record stays, and the notice says which; back again, the question is asked', async () => {
        const { w, moves, item, host } = await found({ step: 'copying' }, (x) => { x.away = ['/srv/other']; });
        expect([w.path, w.asleep, w.running, w.records.get('orbit')?.step]).toEqual([OLD, false, true, 'cut']);
        expect(item()).toMatchObject({ title: 'Workspace move waits for a disk: orbit', why: `${MISSING(NEW)} orbit runs from ${OLD} meanwhile.`, answer: { options: [{ id: 'look', label: 'Look again' }, { id: 'leave', label: 'Forget this move' }] } });
        await moves.lookAgain();
        expect(moves.cut()[0]?.what).toBe('missing');
        // Not at the next start either.
        const next = host(); await next.moves.takeUp();
        expect([next.moves.cut()[0]?.what, w.records.size]).toEqual(['missing', 1]);
        w.away = []; w.events.length = 0;
        await moves.lookAgain();
        expect([moves.cut()[0]?.what, w.events]).toEqual(['copy-left', []]);
    });
    it('on Linux the folder a disk is mounted on is there without it: another disk answers, so nothing is forgotten', async () => {
        const { w, item } = await found({ step: 'cut' }, (x) => { x.disk.delete(NEW); x.mark = '9:ext4:100'; });
        expect([w.records.size, item().title]).toEqual([1, 'Workspace move waits for a disk: orbit']);
    });
    it.each([['names the new folder', NEW, 'switched', ['/srv/other'], NEW], ['names the old folder, which is away', OLD, 'fixing', ['/srv/work'], OLD]] as const)('Genie %s: nothing is switched or woken, and it goes on by itself when the disk is back', async (_what, path, step, away, missing) => {
        const { w, moves, item } = await found({ step }, (x) => { x.path = path; x.away = [...away]; });
        expect([w.path, w.asleep, w.events, w.records.get('orbit')?.step]).toEqual([path, true, [], step]);
        expect(item().why).toBe(MISSING(missing));
        w.away = [];
        await moves.lookAgain(); await moves.settled('orbit'); await tick();
        expect([w.path, w.asleep, w.running, moves.cut(), w.records.size]).toEqual([NEW, false, true, [], 0]);
    });
    it('"Look again" does the same, and "Forget this move" asks no more', async () => {
        const one = await found({ step: 'fixing' }, (x) => { x.away = ['/srv/work']; });
        one.w.away = [];
        expect(await one.moves.answerCut('orbit', 'look')).toEqual({ ok: true });
        await one.moves.settled('orbit'); await tick();
        expect([one.w.path, one.moves.cut()]).toEqual([NEW, []]);
        const two = await found({ step: 'fixing' }, (x) => { x.away = ['/srv/work']; });
        // The copy is whole there, and nothing else names it once this is forgotten.
        expect(two.item().detail).toContain(`"Forget this move" changes no file: what was copied to ${NEW} stays there.`);
        expect(await two.moves.answerCut('orbit', 'leave')).toEqual({ ok: true });
        expect([two.moves.cut(), two.w.records.size, two.w.events]).toEqual([[], 0, []]);
    });
});

describe('in safe mode nothing goes on by itself', () => {
    it.each(['copying', 'fixing', 'switched'] as const)('written: %s. Nothing is woken, started, switched or put away; the notice offers it', async (step) => {
        const { w, moves, item } = await found({ step }, (x) => { x.safe = true; if (step === 'switched') x.path = NEW; });
        expect([w.events, w.asleep, w.running, w.records.get('orbit')?.step]).toEqual([[], true, false, step]);
        expect(item()).toMatchObject({ title: 'Workspace move not finished: orbit', why: `Genie stopped while it moved orbit from ${OLD} to ${NEW}. It is in safe mode, so it does not go on by itself, and orbit sleeps until then.`, answer: { options: [{ id: 'go', label: 'Go on with it' }] } });
        await moves.lookAgain();
        expect(w.events).toEqual([]);
        expect(await moves.answerCut('orbit', 'go')).toEqual({ ok: true });
        await moves.settled('orbit'); await tick();
        expect([w.path, w.asleep, w.running]).toEqual([step === 'copying' ? OLD : NEW, false, true]);
        expect(moves.cut().map((c) => c.what)).toEqual(step === 'copying' ? ['copy-left'] : []);
    });
    it('a copy that is asked about already is asked about there too', async () => {
        const { moves, w } = await found({ step: 'cut' }, (x) => { x.safe = true; });
        expect([moves.cut()[0]?.what, w.events]).toEqual(['copy-left', []]);
    });
});

describe('what it ended with stays until it is read', () => {
    it('also over another start, and goes when it is put away', async () => {
        const { w, moves, host } = await found({}, () => {});
        expect(moves.told()).toHaveLength(1);
        const next = host(); await next.moves.takeUp();
        expect(next.moves.told()).toHaveLength(1);
        expect([next.moves.dismissTold('orbit'), next.moves.told(), w.told.size, next.moves.dismissTold('orbit')]).toEqual([true, [], 0, false]);
    });
    it('an agent that did not start again is named, after a move nobody cut too', async () => {
        const { w, moves } = await found({}, (x) => { x.failStart = true; });
        expect(moveToldItem(moves.told()[0]!, 'orbit').why).toContain('atlas did not start again: its CLI is missing. Start it from its lane.');
        expect(w.path).toBe(NEW);
        const plain = world(false); plain.w.failStart = true;
        const first = plain.host().moves;
        expect((await first.run('orbit', '/srv/other')).phase).toBe('done');
        expect(moveToldItem(first.told()[0]!, 'orbit')).toMatchObject({ title: 'Workspace moved, but not all of it runs: orbit', answer: { options: [{ id: 'dismiss', label: 'Dismiss' }] } });
    });
    it('beside an unfinished copy it is in that notice', async () => {
        const { item } = await found({ step: 'copying' }, (x) => { x.failStart = true; });
        expect(item().why).toContain('atlas did not start again: its CLI is missing. Start it from its lane.');
    });
    it('ended a second time before the workspace was awake: the next start wakes it, and only then asks', async () => {
        const { w, host } = world(false);
        w.running = false; w.asleep = true; w.disk = new Map([[OLD, 3], [NEW, 1]]);
        w.records.set('orbit', { workspaceId: 'orbit', source: OLD, target: NEW, destination: '/srv/other', method: 'copy', step: 'copying', agents: [{ id: 'a1', name: 'atlas', resume: true }], held: { processes: ['p1'] }, startedAt: 1, total: null });
        const second = host('resume'); void second.moves.takeUp();
        for (let i = 0; i < 50 && !second.dead(); i += 1) await tick();
        expect([second.dead(), w.records.get('orbit')?.step]).toEqual([true, 'copying']);
        const third = host(); await third.moves.takeUp();
        expect([w.asleep, w.running, w.records.get('orbit')?.step, third.moves.cut()[0]?.what]).toEqual([false, true, 'cut', 'copy-left']);
    });
    it('cut before anything was copied, and somebody put files in that folder: they are not called an unfinished copy', async () => {
        const { moves, w } = await found({ step: 'stopping' }, () => {});
        expect([moves.cut(), w.disk.get(NEW), moves.told()[0]?.what]).toEqual([[], 3, 'stayed']);
    });
    it('counting what a copy holds is no move: nobody waits for it, and the notice is there at once', async () => {
        let counted = () => {};
        const { w, host } = await cutAt('copy', false);
        w.slowSize = new Promise((r) => { counted = r; });
        const next = host(), up = next.moves.takeUp();
        await tick(); await tick();
        expect([next.moves.running(), next.moves.cut()[0]?.what, cutMoveItem(next.moves.cut()[0]!, 'orbit').why]).toEqual([[], 'copy-left', `orbit runs from ${OLD}, as before. An unfinished copy is at ${NEW}.`]);
        w.slowSize = null; counted(); await up;
        expect(next.moves.cut()[0]?.left).toEqual({ files: 1, bytes: 10 });
    });
});

describe('what a quit and an update can do', () => {
    it('they know whether the moves they wait for can still be cancelled', async () => {
        const { host } = world(false), { moves } = host(), seen: Record<string, boolean> = {};
        moves.onChange((s) => { seen[s.phase] = moves.cancellable(); });
        await moves.run('orbit', '/srv/other');
        expect(seen).toMatchObject({ copying: true, verifying: true, switching: false, restarting: false });
        expect(moves.cancellable()).toBe(false);
    });
    it('while an update waits, nothing that was cut off is begun again', async () => {
        const { w, moves } = await found({ step: 'fixing' }, (x) => { x.away = ['/srv/work']; });
        w.away = []; w.closing = 'Genie is about to restart.';
        await moves.lookAgain();
        expect([w.events, moves.cut()[0]?.what]).toEqual([[], 'missing']);
        expect(await moves.answerCut('orbit', 'look')).toEqual({ ok: false, reason: 'Genie is about to restart.' });
        expect(w.events).toEqual([]);
    });
    it('something breaks that nobody thought of: the record stays, and the notice offers to try again', async () => {
        const { w, host } = world(false);
        w.asleep = true; w.running = false; w.disk = new Map([[OLD, 3], [NEW, 3]]);
        w.records.set('orbit', { workspaceId: 'orbit', source: OLD, target: NEW, destination: '/srv/other', method: 'copy', step: 'fixing', agents: [], held: { processes: [] }, startedAt: 1, total: null });
        const next = host(); let broken = true;
        next.moves.onChange(() => {});
        w.events.push = ((...e: string[]) => { if (broken && e[0]?.startsWith('compare')) throw new Error('the disk said no'); return Array.prototype.push.apply(w.events, e); }) as never;
        await next.moves.takeUp();
        expect([w.records.size, cutMoveItem(next.moves.cut()[0]!, 'orbit')]).toEqual([1, expect.objectContaining({ title: 'Workspace move not finished: orbit', why: `Genie could not go on with this move: the disk said no. orbit was on its way from ${OLD} to ${NEW}.` })]);
        broken = false;
        await next.moves.answerCut('orbit', 'go'); await next.moves.settled('orbit'); await tick();
        expect([w.path, next.moves.cut()]).toEqual([NEW, []]);
    });
});

describe('CONTROL: a move nobody cuts', () => {
    it.each([true, false])('leaves no record behind (the same disk: %s)', async (sameDisk) => {
        const { w, host } = world(sameDisk);
        const { moves } = host();
        expect((await moves.run('orbit', '/srv/other')).phase).toBe('done');
        expect([w.records.size, moves.cut()]).toEqual([0, []]);
        await moves.takeUp();
        expect(w.path).toBe(NEW);
    });

    it('a failed or cancelled one leaves none either', async () => {
        const { w, host } = world(false);
        w.failFixups = true;
        expect((await host().moves.run('orbit', '/srv/other')).phase).toBe('failed');
        expect([w.records.size, w.path, w.asleep]).toEqual([0, OLD, false]);
    });
});
