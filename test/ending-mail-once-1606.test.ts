import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentId } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import { HeldMail, toInbox } from '../src/main/compliance-mail.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { complianceTools } from '../src/main/mcp-tools-compliance.js';
import { closeMail, rmHome } from './helpers/mail.js';
import { reviews, TODAY, type Reviews, type ReviewsOver } from './support/reviews.js';

/*
 * TYNN #1606: HOW IT ENDED IS TOLD ONCE, AND IT IS TRUE, WHEREVER GENIE STOPS. The mail went out first and the note that it is owed
 * was put away after it. Stopped in between, the next start said the opposite of what the agent had read: "there is no report of it".
 *
 * Here Genie is stopped before and after each write it makes and each mail it sends, one place after the other, and the next one starts
 * on what is on the disk. The inbox is the real one. What is stopped does nothing any more: it waits for ever.
 *
 * How many places there are is not the same each time: that a run began is written while the run goes on, and on a slow disk that write
 * ends only after the run has. So a place is not a number that goes from one run to the next, which could skip one, but what happens
 * there and how often it happened before: the third time that the notes were written.
 */
const disk = vi.hoisted(() => ({ watched: false, stopAt: null as string | null, places: [] as string[], stopped: null as string | null, writing: 0, slow: 0 }));
/** A place where Genie can be stopped. */
const place = vi.hoisted(() => async (what: string): Promise<void> => {
    if (!disk.watched) return;
    const name = `${what}, time ${disk.places.filter((p) => p.startsWith(`${what}, `)).length + 1}`;
    if (disk.stopped !== null || name === disk.stopAt) { disk.stopped ??= name; await new Promise<never>(() => undefined); }
    disk.places.push(name);
});
vi.mock('../src/main/store.js', async (original) => {
    const real = await original<typeof import('../src/main/store.js')>();
    return { ...real, writeJsonAtomic: async (...args: Parameters<typeof real.writeJsonAtomic>) => {
        const name = basename(args[0]);
        await place(`before ${name}`);
        disk.writing += 1;
        // Begun before it is watched, and still under way when it is.
        if (disk.slow > 0 && !disk.watched && name === 'compliance-runs.json') await new Promise((r) => { setTimeout(r, disk.slow); });
        try { await real.writeJsonAtomic(...args); } finally { disk.writing -= 1; }
        await place(`after ${name}`);
    } };
});

const GAP = ['builtin:repo-gap-review', 6, '{"controls":[]}'] as const, APPLY = ['builtin:which-obligations-apply', 1, '{"found":[]}'] as const, WREN = { id: 'agent-wren', name: 'wren' };
const PUBLIC: ReviewsOver['files'] = { gitIgnored: async () => 'not-ignored', tracked: async () => false, seen: async () => ({ visibility: 'public', repo: 'r' }) };
let dir: string, up: Reviews[];
const home = () => join(dir, 'home');
const notes = () => join(home(), 'compliance-waiting.json');
const report = () => join(dir, 'shop', '.ai', 'compliance', 'reports', `${TODAY}-repo-gap-review.md`);
const answered = () => join(dir, 'answered');
const profile = () => join(dir, 'shop', '.ai', 'compliance', 'profile.json');
const until = async (what: string, so: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 1000; i += 1) { if (await so()) return; await new Promise((r) => { setTimeout(r, 5); }); }
    throw new Error(`never: ${what}`);
};
const fresh = async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1606-')); Object.assign(disk, { watched: false, stopAt: null, places: [], stopped: null, slow: 0 }); };
const clear = async () => { disk.watched = false; for (const g of up.splice(0)) g.engine.stop(); await rmHome(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); };
beforeEach(async () => { up = []; await fresh(); });
afterEach(clear);

/** A start of Genie on what is there, wired as genie-host wires it. The one before it is gone. */
async function genie(over: ReviewsOver = {}) {
    Object.assign(disk, { watched: false, slow: 0 });
    closeMail(home());
    const inbox = await InboxStore.open(home(), () => new Date().toISOString(), () => null, { say: () => undefined });
    const post = toInbox(inbox, () => true);
    const g = await reviews(dir, { ...over, send: async (...mail) => { await place('before the mail'); await post(...mail); await place('after the mail'); } });
    up.push(g);
    return { ...g, inbox, told: () => inbox.all().filter((m) => m.to === WREN.id).map((m) => m.text) };
}
type Genie = Awaited<ReturnType<typeof genie>>;
/** A run that an agent asked for, with every step answered but the last. */
async function underWay(g: Genie, [flow, steps, says]: typeof GAP | typeof APPLY = GAP): Promise<void> {
    const before = g.prompts.length;
    expect(await g.engine.builtins!.start('shop', flow, WREN, 'agent')).toMatchObject({ ok: true });
    for (let i = 1; i <= steps; i += 1) {
        await until(`step ${i}`, () => g.prompts.length === before + i);
        if (i < steps) lastStep(g, says);
    }
}
/** The step that is asked now is answered. */
function lastStep(g: Genie, says: string = GAP[2]): void { g.reply('wren', says); }
/** An agent's answer that waits for a person. */
async function waiting(g: Genie): Promise<void> {
    const [tool] = complianceTools({ resolveCaller: () => ({ agentId: WREN.id as AgentId, agentName: WREN.name, workspaceId: 'shop', workspacePath: join(dir, 'shop') }), compliance: g.host });
    const { text } = await tool!.handler({ action: 'answer', answers: { 'Q-CARD-DATA': 'no' } } as never, { server: 'genie', tool: 'compliance', headers: { 'genie-session': 'wren' } });
    expect(JSON.parse(text)).toMatchObject({ saved: false });
    expect(g.held.items()).toHaveLength(1);
}
/** Nothing more happens: it is stopped, or done, and no write is under way. */
const still = async () => {
    let n = -1;
    await until('it to be still', async () => { const now = disk.places.length; if (now === n && disk.writing === 0) return true; n = now; await new Promise((r) => { setTimeout(r, 60); }); return false; });
};

const CASES = [
    {
        what: 'a run', over: {} as ReviewsOver, ready: (g: Genie) => underWay(g), go: (g: Genie) => { lastStep(g); },
        there: report, saved: /and its report is saved: .*repo-gap-review\.md/, unsure: /Genie stopped while what it found was being saved/, cut: /interrupted: the run of .*no report of it/,
    },
    {
        // What it found goes to the person's answers and not into a report.
        what: 'a run that hands in answers', ready: (g: Genie) => underWay(g, APPLY), go: (g: Genie) => { lastStep(g, APPLY[2]); },
        over: { answers: {
            refusal: async () => null,
            save: async () => { await place('before the answers'); await writeFile(answered(), 'yes'); await place('after the answers'); return { end: { kind: 'answers', found: 1, asked: 1 }, told: 'One answer is saved.' }; },
        } } as ReviewsOver,
        there: answered, saved: /ended: the run of .*One answer is saved/, unsure: /Genie stopped while what it found was being saved/, cut: /interrupted: the run of .*no report of it/,
    },
    {
        what: 'a write that waited', over: { files: PUBLIC } as ReviewsOver, ready: waiting, go: (g: Genie) => { void g.door.answer(g.held.items()[0]!.id, 'write').catch(() => undefined); },
        there: profile, saved: /saved now, after it waited for a person/, unsure: /Genie stopped while it was being saved/, cut: /lost: your answers to Q-CARD-DATA.*It was not saved/,
    },
];

describe.each(CASES)('$what that ends', ({ over, ready, go, there, saved, unsure, cut }) => {
    /** It ends, and Genie is stopped at this place, or not at all when it does not come. `slow`: how long the write that it began takes, in ms. */
    async function ends(stopAt: string | null, slow = 0): Promise<Genie> {
        const g = await genie(over);
        disk.slow = slow;
        await ready(g);
        Object.assign(disk, { watched: true, stopAt, places: [], stopped: null });
        go(g);
        await until('it to be stopped, or the note to be put away', () => disk.stopped !== null || readFileSync(notes(), 'utf8').trim() === '{}');
        await still();
        return g;
    }

    it('CONTROL: not stopped, it is told once, that it is saved, and no note is left', async () => {
        const g = await ends(null);
        expect(g.told()).toEqual([expect.stringMatching(saved)]);
        expect(existsSync(there())).toBe(true);
        expect(disk.places).toEqual(expect.arrayContaining(['before the mail, time 1', 'after the mail, time 1', expect.stringMatching(/^after compliance-waiting[.]json/)]));
        const next = await genie();
        await next.mail.tellLost();
        expect(next.told()).toHaveLength(1);
    });

    it.each([['at once', 0], ['late', 150]])('stopped at any place on the way, that it began being written %s: the agent is told once in all, and nothing that is not so', async (_when, slow) => {
        const heard: string[] = [], stopped = new Set<string>(), tries = new Map<string, number>();
        await ends(null, slow);
        const seen = new Set(disk.places), isLate = (name: string): boolean => name.includes('compliance-runs.json');
        /** The next one it was not stopped at yet. One that did not come this time is tried again. */
        const next = (): string | undefined => [...seen].find((name) => !stopped.has(name) && (tries.get(name) ?? 0) < 5);
        for (let at = next(); at !== undefined; at = next()) {
            await clear();
            await fresh();
            await ends(at, slow);
            for (const name of disk.places) seen.add(name);
            tries.set(at, (tries.get(at) ?? 0) + 1);
            if (disk.stopped !== at) continue;
            stopped.add(at);
            // From the mail on, how it ended is known: then it is not left open.
            const known = [...disk.places, at].includes('before the mail, time 1');
            const isThere = existsSync(there()), second = await genie();
            await second.mail.tellLost();
            const once = second.told(), third = await genie();
            await third.mail.tellLost();
            const so = (text: string): boolean => (!known && unsure.test(text)) || (isThere ? saved : cut).test(text);
            const right = once.length === 1 && so(once[0]!) && third.told().length === 1;
            heard.push(`stopped ${at}, ${isThere ? 'saved' : 'not saved'}: ${right ? 'right' : JSON.stringify([once, third.told().length])}`);
        }
        expect(heard.filter((line) => !line.endsWith(': right'))).toEqual([]);
        // It was stopped at every place that was ever seen; only the write that a run began, which is no part of its ending, may not come again.
        expect([...seen].filter((name) => !stopped.has(name) && !isLate(name))).toEqual([]);
        expect([...stopped]).toEqual(expect.arrayContaining(['before the mail, time 1', 'after the mail, time 1']));
        expect(stopped.size).toBeGreaterThan(5);
    }, 120_000);
});

describe('a run', () => {
    it('that really was cut off is still said to be cut off, once', async () => {
        await underWay(await genie());
        await (await genie()).mail.tellLost();
        await (await genie()).mail.tellLost();
        expect((await genie()).told()).toEqual([expect.stringMatching(/interrupted: the run of .*did not finish and there is no report of it.*run it again/)]);
    });

    it.each([['its report', GAP, /its report is saved/], ['its answers', APPLY, /One answer is saved/]] as const)('that has %s saved when Genie quits: it is told that they are, and the next start says nothing else', async (_what, flow, saved) => {
        let quit = (): void => undefined;
        const g = await genie({ answers: { refusal: async () => null, save: async () => { quit(); return { end: { kind: 'answers', found: 1, asked: 1 }, told: 'One answer is saved.' }; } } });
        const write = g.host.writeReport.bind(g.host);
        g.host.writeReport = async (...given) => { quit(); return write(...given); };
        await underWay(g, flow);
        let quits = 0;
        quit = () => { quits += 1; g.engine.stop(); };
        lastStep(g, flow[2]);
        await until('Genie to quit while it is saved', () => quits === 1);
        await until('the run to be over', () => g.engine.builtins!.inFlightCount() === 0);
        // In the line of the mails, behind the one about its end.
        await g.mail.isAbout(null, null);
        const next = await genie();
        await next.mail.tellLost();
        expect(next.told()).toEqual([expect.stringMatching(saved)]);
    });

    it('and another right after it: two mails, each with its own key', async () => {
        const g = await genie();
        for (const n of [1, 2]) {
            await underWay(g);
            lastStep(g);
            await until(`mail ${n}`, () => g.told().length === n);
        }
        expect(g.told()).toEqual([expect.stringMatching(/report is saved/), expect.stringMatching(/report is saved/)]);
        expect(new Set(g.inbox.all().map((m) => m.key)).size).toBe(2);
    });
});

describe('the notes on the disk', () => {
    const start = async () => {
        closeMail(home());
        const inbox = await InboxStore.open(home(), () => new Date().toISOString(), () => null, { say: () => undefined });
        await new HeldMail({ file: notes(), send: toInbox(inbox, () => true) }).tellLost();
        return inbox;
    };
    beforeEach(async () => { up.push(await reviews(dir)); });

    it('as beta.70 wrote them are read: one that is owed, one with its text', async () => {
        writeFileSync(notes(), JSON.stringify({
            n1: { agentId: 'agent-a', what: 'the run of "Repo gap review"', about: 'run', text: null },
            n2: { agentId: 'agent-b', what: 'your answers to Q-CARD-DATA', about: 'write', text: 'Genie: saved now, after it waited for a person: your answers to Q-CARD-DATA.' },
        }));
        const inbox = await start();
        expect(inbox.all().map((m) => [m.to, m.text])).toEqual([
            ['agent-a', expect.stringMatching(/interrupted: the run of "Repo gap review"/)],
            ['agent-b', expect.stringMatching(/saved now/)],
        ]);
        expect(JSON.parse(readFileSync(notes(), 'utf8'))).toEqual({});
    });

    it('a mail that the person deleted meanwhile does not come again', async () => {
        const note = JSON.stringify({ n1: { agentId: 'agent-a', what: 'the run of "Repo gap review"', about: 'run', text: 'Genie: ended: it is saved.' } });
        writeFileSync(notes(), note);
        const inbox = await start();
        expect(inbox.all()).toHaveLength(1);
        await inbox.deleteThread(HUMAN, 'agent-a' as AgentId);
        // Stopped before the note was put away.
        writeFileSync(notes(), note);
        expect((await start()).all()).toEqual([]);
    });
});
