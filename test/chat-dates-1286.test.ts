import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { AgentChats } from '../src/main/agent-chats.js';
import { CHAT_DATE_LOOK_MS, CHAT_DATE_OLD_MS, ChatDates, claudeRetentionFiles } from '../src/main/chat-dates.js';
import { HostRegistry } from '../src/main/host-registry.js';

/**
 * AN AGENT LEFT ALONE STILL HAS ITS CHAT (Tynn #1286). Claude Code deletes chats whose file is older than its period, in every session's
 * background, whoever started it. Genie keeps the date of its agents' chats fresh; it never makes, writes or keeps one. What the
 * clean-up goes by is measured with the real one (scripts/probes/claude-cleanup-probe.mjs); `cleanUp` here does the same.
 */
const HOUR = 3_600_000, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-28T12:00:00Z');
const CHAT = '7d1c2b3a-4e5f-4a6b-8c7d-12860000aaaa', PARKED = '7d1c2b3a-4e5f-4a6b-8c7d-12860000bbbb', PERSONS = '7d1c2b3a-4e5f-4a6b-8c7d-12860000cccc';
const LINK = process.platform === 'win32' ? 'junction' as const : 'dir' as const;
let dir: string, store: string, now: number;
beforeEach(() => { dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-1286-'))); store = join(dir, '.claude', 'projects'); mkdirSync(store, { recursive: true }); now = NOW; });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const dated = (path: string, at: number) => { utimesSync(path, new Date(at), new Date(at)); };
const put = (path: string, text: string, age: number) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); dated(path, now - age); return path; };
const age = (path: string) => Math.round((now - statSync(path).mtimeMs) / 1000) * 1000;
/** A chat and what Claude Code keeps beside it, all of that age. */
function chat(id: string, old: number, project = '-orbit') {
    const at = join(store, project);
    const files = [put(join(at, `${id}.jsonl`), `${id} said this`, old), put(join(at, id, 'subagents', 'agent-one.jsonl'), 'a subagent', old), put(join(at, id, 'tool-results', 'long.txt'), 'a long result', old)];
    for (const folder of [join(at, id, 'subagents'), join(at, id, 'tool-results'), join(at, id)]) dated(folder, now - old);
    return { files, folder: join(at, id), all: [...files, join(at, id, 'subagents'), join(at, id, 'tool-results'), join(at, id)] };
}
const agent = (over: Partial<AgentRecord> = {}): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas' }), threadId: CHAT, ...over });
function dates(agents: () => readonly AgentRecord[] = () => [agent()], retention: readonly string[] = []) {
    const said: string[] = [];
    return { said, it: new ChatDates({ store: () => store, agents, retention: () => retention, log: (line) => { said.push(line); }, now: () => now }) };
}
const everything = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [join(at, e.name), ...everything(join(at, e.name))] : [join(at, e.name)])).sort();
/** Claude Code's own: every chat, and every file beside one, whose date is older than the period. */
function cleanUp(period: number): void {
    for (const path of everything(store)) if (existsSync(path) && !statSync(path).isDirectory() && now - statSync(path).mtimeMs > period) unlinkSync(path);
}

describe('the date of an agent\'s chat is kept fresh', () => {
    it.each([1, 2, 30])('a period of %i days: after three of them alone, cleaned up before every look, the agent has its whole chat', async (days) => {
        const mine = chat(CHAT, 0), persons = chat(PERSONS, 0);
        const d = dates();
        await d.it.look();
        for (const end = NOW + 3 * days * DAY; now < end;) { now += CHAT_DATE_LOOK_MS; cleanUp(days * DAY); await d.it.look(); }
        expect(mine.files.map((f) => existsSync(f))).toEqual([true, true, true]);
        // CONTROL: the person's own chat went, as it does without Genie.
        expect(persons.files.map((f) => existsSync(f))).toEqual([false, false, false]);
    }, 60_000);

    it('the chat, the files beside it and their folders get the date of now; not a word of them changes, and nothing is made', async () => {
        const mine = chat(CHAT, 20 * DAY), before = everything(store), words = mine.files.map((f) => readFileSync(f, 'utf8'));
        await dates().it.look();
        expect(mine.all.map(age)).toEqual(mine.all.map(() => 0));
        expect(mine.files.map((f) => readFileSync(f, 'utf8'))).toEqual(words);
        expect(everything(store)).toEqual(before);
    });

    it('nobody else\'s file: another chat in the same folder, its files, the memory folder and the chat\'s own project folder keep their dates', async () => {
        const mine = chat(CHAT, 20 * DAY), other = chat(PERSONS, 20 * DAY), memory = put(join(store, '-orbit', 'memory', 'MEMORY.md'), 'notes', 20 * DAY);
        const near = put(join(store, '-orbit', `${CHAT}.orphaned-1.jsonl`), 'set aside', 20 * DAY);
        dated(join(store, '-orbit'), now - 20 * DAY);
        await dates().it.look();
        expect(age(mine.files[0]!)).toBe(0);
        expect([...other.all, memory, near, join(store, '-orbit')].map(age)).toEqual([...other.all, memory, near, join(store, '-orbit')].map(() => 20 * DAY));
    });

    it('one written not long ago is left as it is: a session at work on it is not in its way', async () => {
        const mine = chat(CHAT, CHAT_DATE_OLD_MS - HOUR);
        await dates().it.look();
        expect(mine.all.map(age)).toEqual(mine.all.map(() => CHAT_DATE_OLD_MS - HOUR));
        now += 2 * HOUR;
        await dates().it.look();
        expect(mine.all.map(age)).toEqual(mine.all.map(() => 0));
    });

    it('the Claude chat an agent left when it went to Codex is kept too; its Codex one is not looked for here', async () => {
        const parked = chat(PARKED, 20 * DAY), codexs = chat(CHAT, 20 * DAY);
        await dates(() => [agent({ provider: 'codex', threadId: CHAT, threadIds: { claude: PARKED } })]).it.look();
        expect(age(parked.files[0]!)).toBe(0);
        expect(age(codexs.files[0]!)).toBe(20 * DAY);
    });

    it('a deleted agent\'s chat, and one dropped for a new conversation, get no fresh date', async () => {
        const dropped = chat(CHAT, 20 * DAY);
        let agents = [agent({ threadId: null })];
        const d = dates(() => agents);
        await d.it.look();
        agents = [];
        await d.it.look();
        expect(age(dropped.files[0]!)).toBe(20 * DAY);
        // CONTROL: the same one, looking, while an agent has it.
        agents = [agent()];
        await d.it.look();
        expect(age(dropped.files[0]!)).toBe(0);
    });

    it('a chat that was deleted stays deleted, and an id that is no chat\'s is not looked for', async () => {
        chat(PERSONS, 20 * DAY);
        const before = everything(store), d = dates(() => [agent(), agent({ threadId: join('..', 'projects', '-orbit', PERSONS) })]);
        await d.it.look();
        await d.it.before(CHAT);
        expect(everything(store)).toEqual(before);
        expect(age(join(store, '-orbit', `${PERSONS}.jsonl`))).toBe(20 * DAY);
        expect(d.said).toEqual([]);
    });

    it('a link is never followed: not a project folder, not a folder beside the chat', async () => {
        const mine = chat(CHAT, 20 * DAY), outside = put(join(dir, 'outside', 'theirs.txt'), 'theirs', 20 * DAY), far = put(join(dir, 'far', `${CHAT}.jsonl`), 'theirs', 20 * DAY);
        symlinkSync(join(dir, 'outside'), join(mine.folder, 'linked'), LINK);
        symlinkSync(join(dir, 'far'), join(store, '-linked'), LINK);
        dated(join(dir, 'outside'), now - 20 * DAY);
        const d = dates();
        await d.it.look();
        await d.it.before(CHAT);
        expect(age(mine.files[0]!)).toBe(0);
        expect([outside, far, join(dir, 'outside')].map(age)).toEqual([20 * DAY, 20 * DAY, 20 * DAY]);
    });

    it('a workspace moved leaves its chat under two project folders: both are kept', async () => {
        const one = chat(CHAT, 20 * DAY, '-orbit'), two = chat(CHAT, 20 * DAY, '-moved-orbit');
        await dates().it.look();
        expect([one.files[0]!, two.files[0]!].map(age)).toEqual([0, 0]);
    });

    it('looks one at a time: a second one waits for the first, and a store that is not there is no error', async () => {
        const mine = chat(CHAT, 20 * DAY);
        let asked = 0;
        const d = dates(() => { asked += 1; return [agent()]; });
        await Promise.all([d.it.look(), d.it.look()]);
        expect([asked, age(mine.files[0]!)]).toEqual([1, 0]);
        rmSync(store, { recursive: true });
        await expect(d.it.look()).resolves.toBeUndefined();
        expect(d.said).toEqual([]);
    });
});

describe('an organisation\'s rule on how long chats are kept is left to do its work', () => {
    const rule = '{"cleanupPeriodDays": 14}';
    const homes = () => [join(dir, '.claude'), join(dir, 'account')];
    it.each([
        ['the managed settings of this computer', () => join(dir, 'managed', 'managed-settings.json')],
        ['a part of them in a file of its own', () => join(dir, 'managed', 'managed-settings.d', '20-retention.json')],
        ['what claude.ai sent to the main account', () => join(dir, '.claude', 'remote-settings.json')],
        ['what claude.ai sent to another account', () => join(dir, 'account', 'remote-settings.json')],
    ])('%s: no date is changed, at a look or before a resume, and it is logged once', async (_what, file) => {
        const mine = chat(CHAT, 20 * DAY);
        put(file(), rule, 0);
        const files = claudeRetentionFiles(homes(), join(dir, 'managed'));
        const d = dates(undefined, files);
        await d.it.look(); await d.it.look(); await d.it.before(CHAT);
        expect(mine.all.map(age)).toEqual(mine.all.map(() => 20 * DAY));
        expect(d.said).toEqual(['chats: this computer\'s organisation says how long chats are kept, so Genie leaves the dates of its agents\' chats as they are']);
        // CONTROL: the same settings without that rule.
        writeFileSync(file(), '{"permissions": {}}');
        await d.it.look();
        expect(age(mine.files[0]!)).toBe(0);
    });

    it('settings that are there and cannot be read may hold one: nothing is changed', async () => {
        const mine = chat(CHAT, 20 * DAY);
        mkdirSync(join(dir, 'managed', 'managed-settings.json'), { recursive: true });
        await dates(undefined, claudeRetentionFiles(homes(), join(dir, 'managed'))).it.look();
        expect(age(mine.files[0]!)).toBe(20 * DAY);
    });

    it('the person\'s own period is no such rule: their agents keep their chats', async () => {
        const mine = chat(CHAT, 20 * DAY);
        put(join(dir, '.claude', 'settings.json'), rule, 0);
        await dates(undefined, claudeRetentionFiles(homes(), join(dir, 'managed'))).it.look();
        expect(age(mine.files[0]!)).toBe(0);
        expect(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8')).toBe(rule);
    });
});

describe('right before a resume', () => {
    it('the chat has its fresh date when the start goes on, and what is beside it follows', async () => {
        const mine = chat(CHAT, 40 * DAY);
        const following = dates(() => []).it.before(CHAT);
        // At once, with nothing waited for: the CLI starts next.
        expect(age(mine.files[0]!)).toBe(0);
        await following;
        expect(mine.all.map(age)).toEqual(mine.all.map(() => 0));
    });

    it('it is asked for a Claude chat after it was brought where the CLI looks, and for no other provider\'s', () => {
        const from = join(dir, 'aside'), asked: string[] = [];
        put(join(from, '-orbit', `${CHAT}.jsonl`), 'left there', 40 * DAY);
        const chats = new AgentChats({
            places: () => ({ store, others: [from] }), join: () => {}, log: () => {},
            fresh: (id) => { asked.push(`${id} ${existsSync(join(store, '-orbit', `${id}.jsonl`))}`); },
        });
        chats.ready({ provider: 'claude', threadId: CHAT }, {} as AccountRecord, false);
        chats.ready({ provider: 'codex', threadId: PARKED }, {} as AccountRecord, false);
        chats.ready({ provider: 'claude', threadId: null }, {} as AccountRecord, false);
        expect(asked).toEqual([`${CHAT} true`]);
    });
});

describe('the host', () => {
    it('knows every agent there is, those of a hibernated workspace too: they are the ones left alone longest', async () => {
        const awake = agent(), asleep = agent({ workspaceId: 'resting', threadId: PARKED });
        const registry = new HostRegistry({ readWorkspaces: async () => [{ id: 'ws', path: '/orbit' }, { id: 'resting', path: '/rest', asleep: true }] as never, readAgents: async () => [awake, asleep] });
        await registry.refresh();
        expect(registry.everyAgent().map((a) => a.id)).toEqual([awake.id, asleep.id]);
        expect(registry.listAgents().map((a) => a.id)).toEqual([awake.id]);
    });

    it('looks when it starts and then again and again, and gives every start and Take Over the look before a resume', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8').replace(/\r\n/g, '\n');
        expect(host).toContain('agents: () => hostRegistry.everyAgent(),');
        expect(host).toContain('fresh: (id) => { void chatDates.before(id); },');
        expect(host).toMatch(/await hostRegistry\.refresh\(\);\n[^\n]*\n {4}void chatDates\.look\(\);\n {4}setInterval\(\(\) => \{ void chatDates\.look\(\); \}, CHAT_DATE_LOOK_MS\)\.unref\(\);/);
    });
});
