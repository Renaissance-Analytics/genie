import { describe, expect, it } from 'vitest';
import { cutMoveItem, type MoveRecord } from '../src/core/workspace-move.js';
import type { TreeManifest } from '../src/main/workspace-move-copy.js';
import { WorkspaceMoves, type WorkspaceMovePorts } from '../src/main/workspace-move-host.js';

/**
 * A MOVE THAT WAS CUT OFF IS TAKEN UP AGAIN, OR TOLD (Tynn #1778). The move was known to the running host only. Killed in the
 * middle of a copy, the workspace stayed asleep beside a half copy nobody named; killed right after a rename, Genie looked for
 * it in a folder that was gone. The host now writes down each step before it takes it, and the next host reads that:
 *
 *  - every file is in the new folder (renamed, or copied and checked): the move goes on from there;
 *  - they are not: the workspace runs where it was, and the half copy is named with its size, for the person to decide.
 *
 * Each case is a real cut: a host that stops answering at one step, and another one on the same disk and the same records.
 */
const OLD = '/srv/work/orbit', NEW = '/srv/other/orbit';
type At = 'drain' | 'runtime.stop' | 'copy' | 'verify' | 'rename-before' | 'rename-after' | 'fixups' | 'set-path-after' | 'rebase' | 'resume' | 'trash' | 'remove';
const MANIFEST = { files: 3, dirs: 1, links: 0, bytes: 30, skipped: [], gitMarkers: ['.git'], entries: new Map(), linkTargets: new Map() } as unknown as TreeManifest;

function world(sameDisk: boolean) {
    const w = { path: OLD, asleep: false, running: true, disk: new Map([[OLD, 3]]), records: new Map<string, MoveRecord>(), events: [] as string[], names: OLD, failFixups: false, lacks: null as string | null, partOnly: false };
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
                start: async (id, resume) => { if (dead) return never(); said(`start ${id}${resume ? ' and goes on' : ''}`); w.running = true; return { ok: true }; },
            },
            runtime: {
                stop: () => step('runtime.stop', () => { w.asleep = true; return { processes: ['p1'], terminals: [] }; }),
                resume: (_id, held, where) => step('resume', () => { said(`wake in ${where.to} with ${held.processes.join()}`); w.asleep = false; return []; }),
                rebase: (_id, from, to) => step('rebase', () => { said(`rebase ${from} -> ${to}`); }),
            },
            disk: {
                size: async (p) => { const n = w.disk.get(p); return n === undefined ? null : { bytes: n * 10, files: n, truncated: w.partOnly }; },
                free: async () => 10_000_000_000,
                exists: async (p) => p === '/srv/other' || w.disk.has(p),
                isEmptyDir: async (p) => !w.disk.get(p),
                sameVolume: async () => sameDisk,
                rename: (from, to) => step(cut === 'rename-before' ? 'rename-before' : 'rename' as At, () => { said(`rename ${from} -> ${to}`); w.disk.set(to, w.disk.get(from)!); w.disk.delete(from); }),
                scan: async () => (dead ? never() : MANIFEST),
                copy: async (_from, to) => { if (dead) return never(); said(`copy to ${to}`); w.disk.set(to, 1); await step('copy', () => {}); w.disk.set(to, 3); return MANIFEST; },
                verify: () => step('verify', () => ({ ok: true as const })),
                holds: async (original, copy) => { said(`compare ${original} with ${copy}`); return w.lacks === null ? { ok: true as const } : { ok: false as const, reason: w.lacks }; },
                remove: (p) => step('remove', () => { said(`remove ${p}`); w.disk.delete(p); }),
                trash: (p) => step('trash', () => { said(`trash ${p}`); w.disk.delete(p); return `/srv/work/.trash/genie-1/item`; }),
            },
            fixups: { apply: ({ source, target }) => step('fixups', () => { said(`fix ${source} -> ${target}`); if (w.failFixups) throw new Error('a pointer could not be written'); w.names = target; return { notes: [], undo: [] }; }) },
            records: { list: () => [...w.records.values()], put: (r) => { if (!dead) w.records.set(r.workspaceId, structuredClone(r)); }, drop: (id) => { if (!dead) w.records.delete(id); } },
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
        expect(moves.status('orbit')!.notes.join(' ')).toContain('Genie stopped in the middle of this move and finished it when it started again.');
        expect([w.records.size, moves.cut()]).toEqual([0, []]);
    });

    it.each(['fixups', 'set-path-after', 'rebase', 'resume', 'trash'] as const)('copied and checked, cut at %s: it opens in the new folder, and only then the old one goes to the trash', async (at) => {
        const { w, moves } = await cutAt(at, false);
        expect([w.path, w.asleep, w.running, w.names]).toEqual([NEW, false, true, NEW]);
        expect([...w.disk]).toEqual([[NEW, 3]]);
        expect(w.events.at(-1)).toBe(`trash ${OLD}`);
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
    });

    it('the question stands after another restart, wakes and starts nothing a second time, and goes when the copy was taken away by hand', async () => {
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
        expect(next.moves.status('orbit')?.error).toBe(`Genie stopped in the middle of this move, and finds the workspace neither at ${OLD} nor at ${NEW}. If one is on a disk that is not connected, connect it and start Genie again.`);
        expect([w.records.size, w.events]).toEqual([1, []]);
    });
});

describe('what the person can say to a half copy', () => {
    it('the notice says where the workspace is, what is left and how much, and offers three things', async () => {
        const { moves } = await cutAt('copy', false);
        const item = cutMoveItem(moves.cut()[0]!, 'orbit');
        expect(item).toMatchObject({ id: 'genie:workspace-move:orbit', source: 'genie', notice: 'action', workspaceId: 'orbit', title: 'Workspace move cut off: orbit' });
        expect(item.detail).toBe(`Genie stopped before every file was copied. orbit runs from ${OLD}, as before. An unfinished copy is at ${NEW}: 1 file, 10 B. Move again removes it and starts from the beginning. Genie removes it only when ${OLD} has everything that is in it.`);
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
        expect(cutMoveItem(again.moves.cut()[0]!, 'orbit').detail).toContain(`An unfinished copy is at ${NEW}: at least 1 file, 10 B.`);
    });

    it('Remove takes away that copy and nothing else', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: true });
        expect([w.events, [...w.disk], moves.cut(), w.records.size]).toEqual([[`compare ${OLD} with ${NEW}`, `remove ${NEW}`], [[OLD, 3]], [], 0]);
    });

    it('Leave it there removes nothing and asks no more', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'leave')).toEqual({ ok: true });
        expect([w.events, w.disk.get(NEW), moves.cut(), w.records.size]).toEqual([[], 1, [], 0]);
    });

    it('Move again removes the half copy and moves from the start, to the end', async () => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0;
        expect(await moves.answerCut('orbit', 'again')).toEqual({ ok: true });
        expect((await moves.settled('orbit'))?.phase).toBe('done');
        expect(w.events.slice(0, 3)).toEqual([`compare ${OLD} with ${NEW}`, `remove ${NEW}`, `copy to ${NEW}`]);
        expect([w.path, [...w.disk]]).toEqual([NEW, [[NEW, 3]]]);
    });

    it.each(['remove', 'again'] as const)('the original lacks something that is in the copy: %s removes nothing and moves nothing, and the notice stays and says what', async (answer) => {
        const { w, moves } = await cutAt('copy', false);
        w.events.length = 0; w.lacks = 'Nothing was removed: 1 file is only in the copy: "notes.md".';
        expect(await moves.answerCut('orbit', answer)).toEqual({ ok: false, reason: w.lacks });
        expect([w.events, [...w.disk], w.records.size, w.path]).toEqual([[`compare ${OLD} with ${NEW}`], [[OLD, 3], [NEW, 1]], 1, OLD]);
        const item = cutMoveItem(moves.cut()[0]!, 'orbit');
        expect(item.detail).toContain(w.lacks);
        expect(item.answer).toMatchObject({ kind: 'inline', options: [{ id: 'again' }, { id: 'remove' }, { id: 'leave' }] });
        // Put right by the person: the same press removes it.
        w.lacks = null;
        expect(await moves.answerCut('orbit', 'remove')).toEqual({ ok: true });
        expect([w.disk.has(NEW), moves.cut()]).toEqual([false, []]);
    });

    it.each([['remove', 'Remove the unfinished copy'], ['again', 'Move again']] as const)('while Genie compares and removes, the button that was pressed (%s) says which, alone, and a second press does nothing', async (answer, label) => {
        const { w, moves } = await cutAt('copy', false);
        const seen: { detail: string | null; options: unknown; press: unknown; second: unknown }[] = [];
        const look = async () => { const item = cutMoveItem(moves.cut()[0]!, 'orbit'); seen.push({ detail: item.detail ?? null, options: item.answer.kind === 'inline' ? item.answer.options.map((o) => o.label) : null, press: item.press, second: await moves.answerCut('orbit', 'remove') }); };
        moves.onCut(() => { if (moves.cut().length > 0) void look(); });
        expect(await moves.answerCut('orbit', answer)).toEqual({ ok: true });
        await tick();
        const second = { ok: false, reason: 'Genie is already at work on this copy.' };
        expect(seen).toEqual([
            { detail: `Genie is looking whether ${OLD} has everything that is in the unfinished copy at ${NEW}: 1 file, 10 B.`, options: [label], press: { option: answer, words: 'Comparing it with the original' }, second },
            { detail: `${OLD} has everything. Genie is removing the unfinished copy at ${NEW}: 1 file, 10 B.`, options: [label], press: { option: answer, words: 'Removing the copy' }, second },
        ]);
        expect(w.events.filter((e) => e.startsWith('remove'))).toHaveLength(1);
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
