import { appendFileSync, closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY_MS, FIRST_RULE } from '../src/core/kept-files.js';
import type { AgentId } from '../src/core/identity.js';
import { chatsOpenElsewhere, KeptFiles, lastTime, type KeptFilesOptions } from '../src/main/kept-files.js';

/** THE FILES BESIDE THE AGENTS' CHATS, on a real disk (Tynn #1526). A GB is 1,000 bytes here, and it is a month later than the files were made. */
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', STRANGER = '99999999-9999-4999-8999-999999999999';
const NOW = Date.now() + 30 * DAY_MS;
let root: string, store: string, home: string, file: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'kept-files-')); home = join(root, 'claude'); store = join(home, 'projects'); file = join(root, 'kept-files.json'); mkdirSync(store, { recursive: true }); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

const folder = (chat: string) => join(store, 'orbit', chat);
const line = (days: number) => `${JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - days * DAY_MS).toISOString() })}\n`;
/** A helper's chat of exactly this many bytes, last used so many days ago, with its description. */
function helper(chat: string, id: string, bytes: number, days: number): string {
    const dir = join(folder(chat), 'subagents'), path = join(dir, `agent-${id}.jsonl`), last = line(days);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, `${JSON.stringify({ t: 'x'.repeat(Math.max(0, bytes - last.length - 9)) })}\n${last}`);
    writeFileSync(path.replace('.jsonl', '.meta.json'), '');
    expect(readFileSync(path).length).toBe(bytes);
    return path;
}
function result(chat: string, name: string, bytes: number): string {
    const dir = join(folder(chat), 'tool-results');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), 'y'.repeat(bytes));
    return join(dir, name);
}
const agent = (id: string, chat: string): ReturnType<KeptFilesOptions['agents']>[number] => ({ id: id as AgentId, name: id, workspaceId: 'orbit', provider: 'claude', threadId: chat });

async function kept(over: Partial<KeptFilesOptions> = {}) {
    const openAgents = new Set<string>(), held = new Map<string, Set<string> | null>(), log: string[] = [];
    const k = await KeptFiles.open({ file, store: () => store, homes: () => [home], agents: () => [agent('atlas', A), agent('nova', B)], workspaceName: (id) => (id === 'orbit' ? 'Orbit' : 'none'), version: async () => '2.1.310 (Claude Code)', running: async () => new Set(), isOpen: (id) => openAgents.has(id), held: async (id) => (held.has(id) ? held.get(id)! : new Set()), retention: () => [], changed: () => {}, log: (l) => { log.push(l); }, now: () => NOW, gb: 1_000, ...over });
    return { k, openAgents, held, log, on: async (rule: unknown = FIRST_RULE) => { await k.plan(rule); await k.confirm(k.view().plan!.id); await k.idle(); } };
}

describe('as delivered', () => {
    it('NOTHING IS REMOVED, whatever happens, and the page has the sizes', async () => {
        const old = helper(A, 'a1', 9_000, 25), text = result(A, 'b1.txt', 500), { k } = await kept();
        await k.beforeStarts(); k.stopped('atlas', new Set()); k.turnOver('atlas'); await k.idle();
        await k.measure();
        expect([existsSync(old), existsSync(text)]).toEqual([true, true]);
        expect(k.view()).toMatchObject({ rule: null, helpers: 9_000, results: 500, files: 2, last: null, agents: [{ name: 'atlas', workspace: 'Orbit', bytes: 9_500, files: 2, waits: 0, open: false }] });
    });
    it('a limit that cannot be read removes nothing, and the page says so', async () => {
        writeFileSync(file, '{"rule":{"gb":2,"da');
        const old = helper(A, 'a1', 9_000, 25), { k } = await kept();
        await k.beforeStarts(); k.stopped('atlas', new Set()); await k.idle();
        expect([existsSync(old), k.view().rule]).toEqual([true, null]);
        expect(k.view().problem).toContain('could not read the limit');
    });
});

describe('turning the limit on', () => {
    it('SAYS WHAT GOES NOW, REMOVES NOTHING UNTIL IT IS CONFIRMED, and then removes that', async () => {
        const paths = [helper(A, 'a1', 1_000, 25), helper(A, 'a2', 1_000, 20), helper(A, 'a3', 1_000, 1)], { k } = await kept();
        await k.plan(FIRST_RULE);
        expect(k.view().plan).toMatchObject({ now: { files: 1, bytes: 1_000, agents: 1, from: NOW - 25 * DAY_MS, to: NOW - 25 * DAY_MS }, later: { files: 0 } });
        expect([k.view().rule, ...paths.map((p) => existsSync(p))]).toEqual([null, true, true, true]);
        await k.confirm(k.view().plan!.id); await k.idle();
        expect(paths.map((p) => existsSync(p))).toEqual([false, true, true]);
        expect(existsSync(paths[0]!.replace('.jsonl', '.meta.json'))).toBe(false);
        expect(k.view()).toMatchObject({ rule: FIRST_RULE, plan: null, last: { at: NOW, files: 1, bytes: 1_000, agents: 1 }, helpers: 2_000 });
        // It is still set, and still known, after a start of Genie.
        expect((await kept()).k.view()).toMatchObject({ rule: FIRST_RULE, last: { files: 1 } });
    });
    it('A FILE THAT CAME SINCE THE COUNT IS NOT REMOVED IN THAT PASS, though it is older', async () => {
        const counted = helper(A, 'a1', 3_000, 25), { k } = await kept();
        await k.plan(FIRST_RULE);
        const since = helper(A, 'a2', 3_000, 28);
        await k.confirm(k.view().plan!.id); await k.idle();
        expect([existsSync(counted), existsSync(since)]).toEqual([false, true]);
    });
    it('put away, nothing is set; an answer to a count that is no longer shown is refused', async () => {
        const old = helper(A, 'a1', 9_000, 25), { k } = await kept();
        await k.plan(FIRST_RULE);
        const id = k.view().plan!.id;
        k.forget();
        await expect(k.confirm(id)).rejects.toThrow('no longer the one shown');
        await k.plan(FIRST_RULE);
        await expect(k.confirm(id)).rejects.toThrow('no longer the one shown');
        expect([existsSync(old), k.view().rule]).toEqual([true, null]);
        expect(() => k.plan({ gb: 3, days: 0 })).toThrow('not one of the limits');
    });
    it('Keep everything ends it', async () => {
        const { k, on } = await kept();
        await on();
        await k.keepEverything();
        const old = helper(A, 'a1', 9_000, 25);
        k.stopped('atlas', new Set()); await k.beforeStarts(); await k.idle();
        expect([existsSync(old), k.view().rule, (await kept()).k.view().rule]).toEqual([true, null, null]);
    });
});

describe('only of an agent that is open nowhere', () => {
    it('AN OPEN ONE LOSES NOTHING: it is named for later, and its turn comes when it has stopped', async () => {
        const mine = helper(A, 'a1', 9_000, 25), other = helper(B, 'b1', 9_000, 25), { k, openAgents } = await kept();
        openAgents.add('atlas');
        await k.plan(FIRST_RULE);
        expect(k.view().plan).toMatchObject({ now: { files: 1, agents: 1 }, later: { files: 1, bytes: 9_000, agents: ['atlas'] } });
        await k.confirm(k.view().plan!.id); await k.idle();
        expect([existsSync(mine), existsSync(other)]).toEqual([true, false]);
        expect(k.view().agents).toMatchObject([{ name: 'atlas', waits: 9_000, open: true }]);
        openAgents.delete('atlas');
        k.stopped('atlas', new Set());
        // In the same step: a new run may follow at once.
        expect(existsSync(mine)).toBe(false);
        await k.idle();
        expect(k.view().last).toMatchObject({ files: 1, bytes: 9_000 });
    });
    it('OPENED WHILE FILES GO, the rest stays', async () => {
        const paths = Array.from({ length: 6 }, (_, i) => helper(A, `a${i}`, 2_000, 20 + i)), opened = new Set<string>();
        const { k } = await kept({ isOpen: (id) => { if (paths.filter((p) => existsSync(p)).length === 4) opened.add(id); return opened.has(id); } });
        await k.plan(FIRST_RULE); await k.confirm(k.view().plan!.id); await k.idle();
        expect(paths.filter((p) => existsSync(p)).length).toBe(4);
        expect(k.view().last).toMatchObject({ files: 2 });
    });
    it('a chat that ANOTHER PROGRAM has open is open; one left behind by a process that is gone is not', async () => {
        const old = helper(A, 'a1', 9_000, 25), sessions = join(home, 'sessions'), { k, on } = await kept();
        mkdirSync(sessions);
        writeFileSync(join(sessions, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: A }));
        await on();
        expect(existsSync(old)).toBe(true);
        rmSync(join(sessions, `${process.pid}.json`));
        writeFileSync(join(sessions, '99999999.json'), JSON.stringify({ pid: 99999999, sessionId: A }));
        k.stopped('atlas', new Set()); await k.idle();
        expect(existsSync(old)).toBe(false);
    });
    it('one of a process that lives and cannot be read may be any chat\'s', () => {
        const sessions = join(home, 'sessions');
        mkdirSync(sessions);
        expect(chatsOpenElsewhere([home, join(root, 'none')])).toEqual({ chats: new Set(), pids: new Set(), missing: true });
        expect(chatsOpenElsewhere([home])?.missing).toBe(false);
        writeFileSync(join(sessions, `${process.pid}.json`), '{"sess');
        expect(chatsOpenElsewhere([home])).toBeNull();
    });
    it('a chat that two agents have is closed when both are', async () => {
        const old = helper(A, 'a1', 9_000, 25), { k, openAgents, on } = await kept({ agents: () => [agent('atlas', A), agent('twin', A)] });
        openAgents.add('twin');
        await on();
        k.stopped('atlas', new Set()); await k.idle();
        expect(existsSync(old)).toBe(true);
        openAgents.clear(); k.stopped('twin', new Set()); await k.idle();
        expect(existsSync(old)).toBe(false);
    });
});

describe('while it cannot be told which chats are open', () => {
    /** With a limit already set, then what `over` says: nothing goes at a start, at a stop or by a new limit, and the page says why. */
    async function keepsAll(over: Partial<KeptFilesOptions>, unsure: unknown) {
        await (await kept()).on();
        const old = helper(A, 'a1', 9_000, 25), { k } = await kept(over);
        await k.beforeStarts(); k.stopped('atlas', new Set()); await k.idle();
        expect([existsSync(old), k.view().rule, k.view().unsure]).toEqual([true, FIRST_RULE, unsure]);
        await k.plan({ gb: 1, days: 7 });
        expect([existsSync(old), k.view().plan, k.view().unsure]).toEqual([true, null, unsure]);
        return { old, k };
    }
    it('CONTROL: from the oldest version that says it, the same file goes', async () => {
        await (await kept()).on();
        const old = helper(A, 'a1', 9_000, 25), { k } = await kept();
        await k.beforeStarts(); await k.idle();
        expect([existsSync(old), k.view().unsure]).toEqual([false, null]);
    });
    it('AN OLDER CLAUDE CODE: nothing goes', async () => { await keepsAll({ version: async () => '2.1.309 (Claude Code)' }, { why: 'old', version: '2.1.309' }); });
    const UNREAD: [string, KeptFilesOptions['version']][] = [['not there', () => Promise.resolve(null)], ['no version in it', () => Promise.resolve('Claude Code')], ['it failed', () => Promise.reject(new Error('no answer'))]];
    it.each(UNREAD)('A VERSION THAT CANNOT BE READ (%s): nothing goes', async (_name, version) => { await keepsAll({ version }, { why: 'version' }); });
    it('ONE RUNS AND THE FOLDER OF THOSE FILES IS MISSING: nothing goes, until it is there or none runs', async () => {
        let runs: ReadonlySet<number> | null = new Set([process.pid]);
        const { old, k } = await keepsAll({ running: async () => runs }, { why: 'chats' });
        runs = null;
        await k.measure();
        expect(k.view().unsure).toEqual({ why: 'chats' });
        runs = new Set();
        k.stopped('atlas', new Set()); await k.idle();
        expect([existsSync(old), k.view().unsure]).toEqual([false, null]);
    });
    it('one that said it in the folder of another account is accounted for', async () => {
        await (await kept()).on();
        const other = join(root, 'account'), old = helper(A, 'a1', 9_000, 25);
        mkdirSync(join(other, 'sessions'), { recursive: true });
        writeFileSync(join(other, 'sessions', `${process.pid}.json`), JSON.stringify({ sessionId: STRANGER }));
        const { k } = await kept({ homes: () => [home, other], running: async () => new Set([process.pid]) });
        await k.beforeStarts(); await k.idle();
        expect([existsSync(old), k.view().unsure]).toEqual([false, null]);
    });
    it('a file of a process that lives cannot be read: nothing goes', async () => {
        mkdirSync(join(home, 'sessions'));
        writeFileSync(join(home, 'sessions', `${process.pid}.json`), '{"sess');
        const old = helper(A, 'a1', 9_000, 25), { k } = await kept();
        await k.plan(FIRST_RULE);
        expect([existsSync(old), k.view().plan, k.view().unsure]).toEqual([true, null, { why: 'chats' }]);
    });
});

describe('what never goes', () => {
    it('the agent\'s own chat, a stranger\'s, and every other file in the folder', async () => {
        const chat = join(store, 'orbit', `${A}.jsonl`), { on } = await kept();
        helper(A, 'a1', 9_000, 25); const stranger = helper(STRANGER, 's1', 9_000, 25);
        writeFileSync(chat, line(60).repeat(200));
        const others = ['notes.txt', 'subagents/model-calls/calls.jsonl.record', 'subagents/agent-a9.meta.json', 'subagents/deep/agent-a7.jsonl', 'tool-results/deep/b.txt'].map((f) => join(folder(A), f));
        for (const path of others) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, line(60)); }
        await on();
        expect(readdirSync(join(folder(A), 'subagents')).sort()).toEqual(['agent-a9.meta.json', 'deep', 'model-calls']);
        expect([chat, stranger, ...others].map((p) => existsSync(p))).toEqual(Array(7).fill(true));
        expect(readFileSync(chat, 'utf8')).toBe(line(60).repeat(200));
    });
    it('A HELPER THAT IS CUT OFF OR WAITED FOR, and none at all when that cannot be told; a long result goes all the same', async () => {
        const cut = helper(A, 'cut', 9_000, 25), done = helper(A, 'done', 9_000, 24), text = result(A, 'b1.txt', 9_000), { k, held, on } = await kept();
        held.set('atlas', null);
        await on();
        expect([cut, done, text].map((p) => existsSync(p))).toEqual([true, true, false]);
        held.set('atlas', new Set(['cut']));
        k.stopped('atlas', new Set(['cut'])); await k.idle();
        expect([existsSync(cut), existsSync(done)]).toEqual([true, false]);
    });
    it('WHAT WAS USED AGAIN SINCE IT WAS COUNTED, though its file has a wrong date', async () => {
        const again = helper(A, 'a1', 3_000, 25), changed = helper(A, 'a2', 3_000, 24), same = helper(A, 'a3', 3_000, 23), { k } = await kept();
        await k.plan(FIRST_RULE);
        appendFileSync(again, line(0));
        // Another one in its place, of the same size.
        rmSync(changed); const put = helper(A, 'a2', 3_000, 2);
        // The same file, as long as it was: only its last time says it.
        const text = readFileSync(same, 'utf8'), fd = openSync(same, 'r+');
        writeSync(fd, line(1), text.length - line(1).length); closeSync(fd);
        expect(readFileSync(same).length).toBe(3_000);
        await k.confirm(k.view().plan!.id); await k.idle();
        expect([existsSync(again), existsSync(put), existsSync(same)]).toEqual([true, true, true]);
    });
    it('a helper whose age cannot be read: no time, a half last line, an empty file', async () => {
        const { on } = await kept(), dir = join(folder(A), 'subagents');
        mkdirSync(dir, { recursive: true });
        const paths = [['none', `${JSON.stringify({ t: 'x'.repeat(5_000) })}\n`], ['half', `${line(25).repeat(80)}{"timestamp":"20`], ['empty', '']].map(([id, text]) => { const p = join(dir, `agent-${id}.jsonl`); writeFileSync(p, text!); return p; });
        await on();
        expect(paths.map((p) => existsSync(p))).toEqual([true, true, true]);
    });
    it('ANYTHING THROUGH A LINK, and a file that has a second name', async () => {
        const { on } = await kept(), away = join(root, 'away');
        const real = helper(A, 'a1', 9_000, 25), twin = join(root, 'twin.jsonl');
        linkSync(real, twin);
        mkdirSync(join(away, 'subagents'), { recursive: true });
        const outside = join(away, 'subagents', 'agent-o1.jsonl');
        writeFileSync(outside, line(25).repeat(200));
        symlinkSync(away, folder(B), 'junction');
        await on();
        expect([real, twin, outside].map((p) => existsSync(p))).toEqual([true, true, true]);
    });
    it('a folder that became a link since the count', async () => {
        const { k } = await kept(), away = join(root, 'away');
        helper(A, 'a1', 9_000, 25);
        await k.plan(FIRST_RULE);
        renameSync(join(folder(A), 'subagents'), away);
        symlinkSync(away, join(folder(A), 'subagents'), 'junction');
        await k.confirm(k.view().plan!.id); await k.idle();
        expect(existsSync(join(away, 'agent-a1.jsonl'))).toBe(true);
    });
    it('ANYTHING WHERE AN ORGANISATION SAYS HOW LONG, or may say it', async () => {
        const rule = join(root, 'managed-settings.json'), old = helper(A, 'a1', 9_000, 25), { k, on } = await kept({ retention: () => [rule] });
        await on({ gb: 20, days: 7 });
        await k.plan(FIRST_RULE);
        writeFileSync(rule, JSON.stringify({ cleanupPeriodDays: 90 }));
        await k.confirm(k.view().plan!.id); await k.idle();
        k.stopped('atlas', new Set()); await k.idle();
        expect([existsSync(old), k.view().organisation]).toEqual([true, 'says']);
        expect(() => k.plan(FIRST_RULE)).toThrow('Your organisation decides');
        rmSync(rule); mkdirSync(rule); k.tell();
        expect(k.view().organisation).toBe('unread');
    });
});

describe('by itself afterwards', () => {
    it('before the agents start, for one that is always open; and no more than it takes', async () => {
        const { on } = await kept();
        await on();
        const old = helper(A, 'a1', 1_500, 25), newer = helper(A, 'a2', 1_500, 20), later = await kept();
        await later.k.beforeStarts();
        expect([existsSync(old), existsSync(newer)]).toEqual([false, true]);
        expect(later.log.filter((l) => l.includes('removed'))).toEqual(['kept files: removed 1 file, 1.5 KB, of 1 agent']);
    });
    it('after a turn an agent is looked at once a day, and nothing goes', async () => {
        let now = NOW;
        const { k, openAgents, on } = await kept({ now: () => now });
        await on();
        openAgents.add('atlas');
        const old = helper(A, 'a1', 9_000, 25);
        k.turnOver('atlas'); await k.idle();
        expect(k.view().helpers).toBe(0);
        now += DAY_MS;
        k.turnOver('atlas'); await k.idle();
        expect([k.view().helpers, existsSync(old)]).toEqual([9_000, true]);
    });
    it('the notice of a nearly full disk: with its sizes, put away for a day, and gone when nothing is left to remove', async () => {
        let now = NOW, free = 1_000;
        helper(A, 'a1', 9_000, 25);
        const { k, on } = await kept({ now: () => now, free: async () => free });
        let told = 0;
        k.onNotice(() => { told += 1; });
        expect(k.notice()).toBeNull();
        await k.lookAtDisk();
        await k.lookAtDisk();
        // Said once that it came, and once that it was put away: the Deck is read again for each.
        expect(told).toBe(1);
        expect(k.notice()).toEqual({ free: 1_000, kept: 9_000 });
        await k.notNow();
        expect([k.notice(), told]).toEqual([null, 2]);
        now += DAY_MS;
        expect(k.notice()).not.toBeNull();
        await on();
        expect([k.view().files, k.notice()]).toEqual([0, null]);
        free = 50 * 1024 ** 3; await k.keepEverything(); helper(A, 'a2', 9_000, 25); await k.measure(); await k.lookAtDisk();
        expect(k.notice()).toBeNull();
    });
});

describe('the last time in a helper\'s chat', () => {
    it('is that of the last whole line that has one', () => {
        const at = Date.parse('2027-01-01T00:00:00Z'), row = JSON.stringify({ timestamp: '2027-01-01T00:00:00Z' });
        expect(lastTime(`${row}\n{"a":1}\n`, true)).toBe(at);
        expect(lastTime(`${row}\n{"a":1}`, true)).toBeNull();
        expect(lastTime(`nd of a line"}\n{"a":1}\n`, false)).toBe('more');
        expect(lastTime(`nd of a line"}\n${row}\n`, false)).toBe(at);
        expect(lastTime('{"timestamp":"soon"}\n', true)).toBeNull();
        expect(lastTime('', true)).toBeNull();
    });
    it('is found behind a last line of a megabyte', async () => {
        const path = helper(A, 'a1', 500, 25), { k, on } = await kept();
        writeFileSync(path, `${line(3)}${JSON.stringify({ timestamp: new Date(NOW - 25 * DAY_MS).toISOString(), t: 'x'.repeat(1_000_000) })}\n`);
        await k.measure(); await on();
        expect(existsSync(path)).toBe(false);
    });
});
