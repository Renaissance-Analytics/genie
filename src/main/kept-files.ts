import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, unlinkSync, type Stats } from 'node:fs';
import { lstat, open, readdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { amountWords, DAY_MS, dueFiles, helperOf, kindOf, NEARLY_FULL_BYTES, noticeDue, ruleFrom, unsureVersion, type KeepRule, type KeptAgentRow, type KeptFile, type KeptPlan, type KeptUnsure, type KeptView } from '../core/kept-files.js';
import type { AgentRecord } from '../core/identity.js';
import { organisationSays } from './chat-dates.js';
import { readJson, writeJsonAtomic } from './store.js';

/**
 * THE FILES BESIDE THE AGENTS' CHATS: looked at, and with a limit the oldest removed (Tynn #1526; which ones: core/kept-files.ts).
 *
 *  - NOTHING IS REMOVED UNTIL A PERSON SET A LIMIT, after being told what goes at that moment; and then exactly that goes.
 *  - ONLY OF AN AGENT THAT IS OPEN NOWHERE: no run of its own, no window of a Take Over, no other program that has the chat open
 *    ({@link chatsOpenElsewhere}). Asked again right before each file, in the same step as the removal, so no start comes between.
 *  - Only of a chat on an agent's record; only a helper's chat with its description, or a long result; a plain file with one name, reached
 *    through no link, that is still what was looked at, and whose age, read again, is still past the days kept.
 *  - Never where an organisation says how long chats are kept.
 *  - Never while it cannot be told which chats are open (core/kept-files.ts, KeptUnsure).
 *
 * The files are looked at when the page asks, when an agent has stopped, and with a limit at most once a day after its turn: one agent
 * after the other, off the host's loop, never all on a timer.
 */
const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How much of the end of a helper's chat is read for its last time: a long last line makes it more, up to the most. */
const TAIL = 8 * 1024, TAIL_MOST = 4 * 1024 * 1024;
/** The longest one removal holds the host's loop when an agent has just stopped: the start that may follow waits for it. */
export const AT_STOP_MS = 100;

/** A file as it was looked at. `size` and `ino` say whether it is still the same one. */
interface Found extends KeptFile { readonly path: string; readonly size: number; readonly ino: number; readonly meta: string | null }
interface Look { readonly at: number; readonly files: readonly Found[] }
interface Saved { rule?: unknown; last?: KeptView['last']; putAwayAt?: number }
interface Frozen { readonly chat: string; readonly files: readonly Found[] }

export interface KeptFilesOptions {
    /** Genie's own file for the limit and what was last removed. */
    readonly file: string;
    /** Claude Code's one folder of chats on this machine. */
    readonly store: () => string;
    /** Every folder of settings Claude Code may run with here: the main one and each account's. */
    readonly homes: () => readonly string[];
    /** Every agent there is, those of a hibernated workspace too. */
    readonly agents: () => readonly Pick<AgentRecord, 'id' | 'name' | 'workspaceId' | 'provider' | 'threadId' | 'threadIds'>[];
    readonly workspaceName: (workspaceId: string) => string;
    /** Whether this agent has a run (one that is ending, or left processes, too) or a Take Over's window. */
    readonly isOpen: (agentId: string) => boolean;
    /** The helpers of its last run that were cut off or are still waited for; `null` = that cannot be told, so no helper's chat goes. */
    readonly held: (agentId: string) => Promise<ReadonlySet<string> | null>;
    readonly retention: () => readonly string[];
    /** What the Claude Code on this computer says its version is; `null` = that could not be read. */
    readonly version: () => Promise<string | null>;
    /** The processes of Claude Code that run here; `null` = they could not be listed. Asked only where a folder of settings has no `sessions`. */
    readonly running: () => Promise<ReadonlySet<number> | null>;
    readonly changed: () => void;
    readonly log: (line: string) => void;
    readonly now?: () => number;
    readonly free?: (path: string) => Promise<number | null>;
    /** How many bytes a GB is, for a test with small files. */
    readonly gb?: number;
}

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? 'an error';
const isPlain = (at: Stats): boolean => at.isFile() && at.nlink === 1;

/** The time in the last whole line that has one; `null` when the end is no whole line, or there is none. */
export function lastTime(tail: string, fromStart: boolean): number | null | 'more' {
    const lines = tail.split('\n');
    if (lines.pop() !== '') return null;
    for (let i = lines.length - 1; i >= 0; i -= 1) {
        // The first piece may be the end of a longer line.
        if (i === 0 && !fromStart) return 'more';
        let row: unknown;
        try { row = JSON.parse(lines[i]!); } catch { return null; }
        const at = (row as { timestamp?: unknown } | null)?.timestamp;
        if (typeof at === 'string') { const ms = Date.parse(at); return Number.isFinite(ms) ? ms : null; }
    }
    return null;
}

/** When a helper's chat was last written, from its own words: the file's date is kept fresh for another reason (main/chat-dates.ts). */
function helperTimeNow(path: string, size: number): number | null {
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
        if (fstatSync(fd).size !== size) return null;
        for (let length = TAIL; ; length *= 8) {
            const from = Math.max(0, size - length), bytes = Buffer.alloc(size - from);
            if (readSync(fd, bytes, 0, bytes.length, from) !== bytes.length) return null;
            const at = lastTime(bytes.toString('utf8'), from === 0);
            if (at !== 'more') return at;
            if (length >= TAIL_MOST) return null;
        }
    } finally { closeSync(fd); }
}

async function helperTime(path: string, size: number): Promise<number | null> {
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
        for (let length = TAIL; ; length *= 8) {
            const from = Math.max(0, size - length), bytes = Buffer.alloc(size - from);
            if ((await file.read(bytes, 0, bytes.length, from)).bytesRead !== bytes.length) return null;
            const at = lastTime(bytes.toString('utf8'), from === 0);
            if (at !== 'more') return at;
            if (length >= TAIL_MOST) return null;
        }
    } finally { await file.close(); }
}

/** A long result is written once. Where the disk keeps no such date it is unknown. */
const resultTime = (at: Stats): number | null => (at.birthtimeMs > 0 ? at.birthtimeMs : null);

export interface OpenElsewhere {
    readonly chats: ReadonlySet<string>;
    /** The processes that said so. */
    readonly pids: ReadonlySet<number>;
    /** One of the folders of settings has no folder of these files. */
    readonly missing: boolean;
}

/**
 * WHICH CHATS ANY PROCESS HAS OPEN: Claude Code writes `sessions/<pid>.json` in its folder of settings, with the chat's id, in a terminal and
 * without one (scripts/probes/claude-beside-chat-probe.mjs). One left by a process that is gone says nothing. `null` = one of a process that
 * lives cannot be read, so any chat may be open.
 */
export function chatsOpenElsewhere(homes: readonly string[]): OpenElsewhere | null {
    const chats = new Set<string>(), pids = new Set<number>();
    let missing = false;
    for (const home of homes) {
        const dir = join(home, 'sessions');
        let names: string[];
        try { names = readdirSync(dir); } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(codeOf(error))) return null; missing = true; continue; }
        for (const name of names) {
            const pid = /^(\d+)\.json$/.exec(name)?.[1];
            if (pid === undefined) continue;
            try { process.kill(Number(pid), 0); } catch (error) { if (codeOf(error) !== 'EPERM') continue; }
            try {
                const id = (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { sessionId?: unknown }).sessionId;
                if (typeof id !== 'string') return null;
                chats.add(id.toLowerCase());
                pids.add(Number(pid));
            } catch (error) { if (codeOf(error) !== 'ENOENT') return null; }
        }
    }
    return { chats, pids, missing };
}

/** How long a listing of the processes is believed: it can take a second, and there can be many files. */
const RUNNING_MS = 10_000;

const between = (): Promise<void> => new Promise((done) => { setImmediate(done); });

export class KeptFiles {
    readonly #o: KeptFilesOptions;
    readonly #looks = new Map<string, Look>();
    #rule: KeepRule | null = null;
    #last: KeptView['last'] = null;
    #putAwayAt: number | null = null;
    #free: number | null = null;
    #at: number | null = null;
    #measuring = false;
    #removing = false;
    #problem: string | null = null;
    #plan: KeptPlan | null = null;
    #frozen: readonly Frozen[] = [];
    /** Goes up with each change of the limit: what was going on for the one before ends. */
    #turn = 0;
    /** Goes up with each question asked or put away: only the newest is counted to its end. */
    #asked = 0;
    #saves: Promise<void> = Promise.resolve();
    /** When each agent's turn was last heard: it is asked at every change of an agent, so this is all it costs. */
    readonly #turned = new Map<string, number>();
    #shown: KeptView | null = null;
    #noticeShown = false;
    readonly #onNotice = new Set<() => void>();
    /** What Claude Code last said its version is, and which of its processes ran: asked before anything is counted or removed ({@link #ask}). */
    #version: string | null = null;
    #running: { readonly at: number; readonly pids: ReadonlySet<number> | null } | null = null;
    /** As it was when last asked, for the page; `null` too before that. */
    #unsure: KeptUnsure | null = null;
    #line: Promise<void> = Promise.resolve();

    private constructor(options: KeptFilesOptions) { this.#o = options; }

    static async open(options: KeptFilesOptions): Promise<KeptFiles> {
        const kept = new KeptFiles(options);
        try {
            const saved = await readJson<Saved>(options.file, {});
            kept.#rule = ruleFrom(saved.rule);
            kept.#last = saved.last ?? null;
            kept.#putAwayAt = typeof saved.putAwayAt === 'number' ? saved.putAwayAt : null;
        } catch (error) {
            kept.#problem = 'Genie could not read the limit that was set, so it removes nothing. Set it again.';
            options.log(`kept files: the limit could not be read (${codeOf(error)}): nothing is removed`);
        }
        return kept;
    }

    get rule(): KeepRule | null { return this.#rule; }

    /** Made anew when something here changed, not each time it is asked: the snapshot of a busy host is made often. */
    view(): KeptView { return (this.#shown ??= this.#drawn()); }
    /** Something is different: here, or an agent was started. */
    tell(): void {
        this.#shown = null;
        this.#o.changed();
        const due = this.notice() !== null;
        if (due === this.#noticeShown) return;
        this.#noticeShown = due;
        for (const listener of this.#onNotice) listener();
    }
    /** The one notice came or went: the Deck reads it again at once. */
    onNotice(listener: () => void): () => void { this.#onNotice.add(listener); return () => { this.#onNotice.delete(listener); }; }

    #drawn(): KeptView {
        const rows = this.#rows(), all = rows.flatMap((r) => r.look.files), sum = (kind: KeptFile['kind']): number => all.reduce((n, f) => n + (f.kind === kind ? f.bytes : 0), 0);
        return {
            at: this.#at, measuring: this.#measuring, helpers: sum('helper'), results: sum('result'), files: all.length, agents: rows.map((r) => r.row),
            rule: this.#rule, organisation: organisationSays(this.#o.retention()), unsure: this.#unsure, plan: this.#plan, removing: this.#removing, last: this.#last, problem: this.#problem,
        };
    }

    /** Each chat once, largest first, by the name of the first agent that has it. */
    #rows(): { row: KeptAgentRow; look: Look }[] {
        return [...this.#chats()].flatMap(([chat, agents]) => {
            const look = this.#looks.get(chat), agent = agents[0]!;
            if (look === undefined || look.files.length === 0) return [];
            const due = this.#rule === null ? [] : dueFiles(look.files, this.#rule, this.#now(), undefined, this.#o.gb);
            return [{ look, row: { id: agent.id, name: agent.name, workspace: this.#o.workspaceName(agent.workspaceId), bytes: look.files.reduce((n, f) => n + f.bytes, 0), files: look.files.length, waits: due.reduce((n, f) => n + f.bytes, 0), open: this.#open(agents) } }];
        }).sort((a, b) => b.row.bytes - a.row.bytes || (a.row.name < b.row.name ? -1 : 1));
    }

    #chats(): Map<string, ReturnType<KeptFilesOptions['agents']>> {
        const chats = new Map<string, ReturnType<KeptFilesOptions['agents']>[number][]>();
        for (const agent of this.#o.agents()) {
            const id = agent.provider === 'claude' ? agent.threadId : agent.threadIds?.['claude'];
            if (id && CHAT_ID.test(id)) chats.set(id.toLowerCase(), [...chats.get(id.toLowerCase()) ?? [], agent]);
        }
        return chats;
    }

    #now(): number { return this.#o.now?.() ?? Date.now(); }
    #open(agents: ReturnType<KeptFilesOptions['agents']>): boolean { return agents.some((a) => this.#o.isOpen(a.id)); }

    /** Whether files of this chat may go NOW. Whose it is and what is open is asked anew: a record can have changed since. */
    #mayGo(chat: string): boolean {
        const agents = this.#chats().get(chat);
        if (agents === undefined || this.#open(agents) || organisationSays(this.#o.retention()) !== null) return false;
        const elsewhere = chatsOpenElsewhere(this.#o.homes());
        return this.#cannotTell(elsewhere) === null && elsewhere?.chats.has(chat) === false;
    }

    /** Why it cannot be told NOW which chats are open; `null` = it can. A process that wrote its file in another folder is accounted for. */
    #cannotTell(elsewhere: OpenElsewhere | null): KeptUnsure | null {
        const version = unsureVersion(this.#version);
        if (version !== null) return version;
        if (elsewhere === null) return { why: 'chats' };
        if (!elsewhere.missing) return null;
        const running = this.#running === null || performance.now() - this.#running.at > RUNNING_MS ? null : this.#running.pids;
        return running === null || [...running].some((pid) => !elsewhere.pids.has(pid)) ? { why: 'chats' } : null;
    }

    async #ask(): Promise<void> {
        this.#version = await this.#o.version().catch(() => null);
        await this.#askRunning(true);
        this.#unsure = this.#cannotTell(chatsOpenElsewhere(this.#o.homes()));
    }
    async #askRunning(anew = false): Promise<void> {
        if (chatsOpenElsewhere(this.#o.homes())?.missing !== true) return;
        if (!anew && this.#running !== null && performance.now() - this.#running.at < RUNNING_MS / 2) return;
        const pids = await this.#o.running().catch(() => null);
        this.#running = { at: performance.now(), pids };
    }

    /** One after the other, whoever asks. What it throws is told, and does not stop the next. */
    #inLine<T>(work: () => Promise<T>): Promise<T | undefined> {
        const mine = this.#line.then(work).catch((error: unknown) => { this.#problem = `Genie could not finish this: ${codeOf(error)}.`; this.#o.log(`kept files: ${codeOf(error)}`); this.tell(); return undefined; });
        this.#line = mine.then(() => undefined);
        return mine;
    }
    /** When nothing is being looked at or removed any more. */
    idle(): Promise<void> { return this.#line; }

    /** Every agent's files, for the page. */
    measure(): Promise<void> {
        if (this.#measuring) return this.#line;
        this.#measuring = true;
        this.tell();
        return this.#inLine(() => this.#lookAtAll()).then(() => { this.#measuring = false; this.tell(); });
    }

    async #lookAtAll(): Promise<void> {
        const chats = this.#chats();
        for (const chat of this.#looks.keys()) if (!chats.has(chat)) this.#looks.delete(chat);
        for (const chat of chats.keys()) await this.#look(chat);
        await this.#ask();
        this.#at = this.#now();
    }

    async #look(chat: string): Promise<Look> {
        const before = new Map(this.#looks.get(chat)?.files.map((f) => [f.path, f])), files: Found[] = [];
        const store = this.#o.store();
        const isFolder = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isDirectory() === true;
        // A link among them is no folder of Claude Code's own.
        for (const project of (await readdir(store, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory())) {
            const folder = join(store, project.name, chat);
            if (!await isFolder(folder)) continue;
            for (const part of ['subagents', 'tool-results']) {
                if (!await isFolder(join(folder, part))) continue;
                for (const name of await readdir(join(folder, part)).catch(() => [])) {
                    const rel = `${part}/${name}`, kind = kindOf(rel), path = join(folder, part, name);
                    if (kind === null) continue;
                    const at = await lstat(path).catch(() => null);
                    if (at === null || !isPlain(at)) continue;
                    const metaPath = kind === 'helper' ? path.replace(/\.jsonl$/, '.meta.json') : null, meta = metaPath === null ? null : await lstat(metaPath).catch(() => null);
                    const was = before.get(path), same = was !== undefined && was.size === at.size && was.ino === at.ino;
                    const usedAt = kind === 'result' ? resultTime(at) : same ? was.usedAt : await helperTime(path, at.size).catch(() => null);
                    files.push({ rel, kind, bytes: at.size + (meta !== null && isPlain(meta) ? meta.size : 0), usedAt, path, size: at.size, ino: at.ino, meta: meta !== null && isPlain(meta) ? metaPath : null });
                }
            }
        }
        const look = { at: this.#now(), files };
        this.#looks.set(chat, look);
        return look;
    }

    async #heldOf(chat: string): Promise<ReadonlySet<string> | null> {
        const all = new Set<string>();
        for (const agent of this.#chats().get(chat) ?? []) {
            const held = await this.#o.held(agent.id).catch(() => null);
            if (held === null) return null;
            for (const id of held) all.add(id);
        }
        return all;
    }

    #due(files: readonly Found[], rule: KeepRule, held: ReadonlySet<string> | null): Found[] {
        const ids = held ?? new Set(files.flatMap((f) => helperOf(f.rel) ?? []));
        return dueFiles(files, rule, this.#now(), ids, this.#o.gb) as Found[];
    }

    /**
     * WHAT A LIMIT WOULD REMOVE NOW, counted now. The list is kept: {@link confirm} removes what was counted and nothing that came since.
     */
    plan(wanted: unknown): Promise<void> {
        const rule = ruleFrom(wanted);
        if (rule === null) throw new Error('That is not one of the limits Genie offers.');
        if (organisationSays(this.#o.retention()) !== null) throw new Error('Your organisation decides how long chats are kept, so Genie removes nothing here.');
        this.#plan = null;
        this.#measuring = true;
        const asked = ++this.#asked;
        this.tell();
        return this.#inLine(async () => {
            await this.#lookAtAll();
            if (this.#unsure !== null) return;
            const frozen: Frozen[] = [], later: { name: string; files: readonly Found[] }[] = [];
            for (const [chat, agents] of this.#chats()) {
                const files = this.#looks.get(chat)?.files ?? [];
                if (this.#due(files, rule, new Set()).length === 0) continue;
                const due = this.#due(files, rule, await this.#heldOf(chat));
                if (due.length === 0) continue;
                if (this.#mayGo(chat)) frozen.push({ chat, files: due });
                else later.push({ name: agents[0]!.name, files: due });
            }
            if (asked !== this.#asked) return;
            const gone = frozen.flatMap((f) => f.files), wait = later.flatMap((l) => l.files), bytes = (all: readonly Found[]): number => all.reduce((n, f) => n + f.bytes, 0), times = gone.map((f) => f.usedAt!);
            this.#frozen = frozen;
            this.#plan = {
                id: randomUUID(), rule,
                now: { files: gone.length, bytes: bytes(gone), agents: frozen.length, from: times.length === 0 ? null : times.reduce((a, b) => Math.min(a, b)), to: times.length === 0 ? null : times.reduce((a, b) => Math.max(a, b)) },
                later: { files: wait.length, bytes: bytes(wait), agents: later.sort((a, b) => bytes(b.files) - bytes(a.files)).map((l) => l.name) },
            };
        }).then(() => { this.#measuring = false; this.tell(); });
    }

    /** The question was put away: nothing is set and nothing goes. */
    forget(): void { this.#asked += 1; this.#plan = null; this.#frozen = []; this.tell(); }

    /** The limit is set and what the question named goes. */
    async confirm(planId: string): Promise<void> {
        const plan = this.#plan, frozen = this.#frozen;
        if (plan === null || plan.id !== planId) throw new Error('That count is no longer the one shown. Set the limit again.');
        await this.#save({ rule: plan.rule });
        this.#plan = null;
        this.#frozen = [];
        this.#problem = null;
        const turn = ++this.#turn;
        this.#o.log(`kept files: a limit of ${plan.rule.gb} GB for each agent was set, the last ${plan.rule.days} days are kept`);
        void this.#removal(turn, async (gone) => { for (const { chat, files } of frozen) await this.#remove(chat, files, plan.rule, turn, gone); });
        this.tell();
    }

    async keepEverything(): Promise<void> {
        this.#turn += 1;
        this.#asked += 1;
        this.#plan = null;
        this.#frozen = [];
        await this.#save({ rule: null });
        this.#problem = null;
        this.#o.log('kept files: the limit was turned off');
        this.tell();
    }

    /** Not now on the notice of a disk that is nearly full. */
    async notNow(): Promise<void> { await this.#save({ putAwayAt: this.#now() }); this.tell(); }

    /** Written first, and only then it holds. One after the other, so that none writes over what another has just set. */
    #save(next: { rule?: KeepRule | null; putAwayAt?: number; last?: KeptView['last'] }): Promise<void> {
        const mine = this.#saves.then(async () => {
            const all = { rule: this.#rule, last: this.#last, putAwayAt: this.#putAwayAt, ...next };
            await writeJsonAtomic(this.#o.file, all);
            this.#rule = all.rule;
            this.#last = all.last;
            this.#putAwayAt = all.putAwayAt;
        });
        this.#saves = mine.catch(() => undefined);
        return mine;
    }

    /** One removal from start to end: it is told while it goes, and what it removed is written down. */
    #removal(turn: number, work: (gone: Map<string, Found[]>) => Promise<void>): Promise<void> {
        return this.#inLine(async () => {
            if (turn !== this.#turn || this.#rule === null) return;
            const gone = new Map<string, Found[]>();
            this.#removing = true;
            this.tell();
            try { await this.#ask(); if (this.#unsure === null) await work(gone); } finally { this.#removing = false; await this.#noted(gone); }
        }).then(() => { this.tell(); });
    }

    async #noted(gone: ReadonlyMap<string, readonly Found[]>): Promise<void> {
        const all = [...gone.values()].flat();
        if (all.length === 0) return;
        const last = { at: this.#now(), files: all.length, bytes: all.reduce((n, f) => n + f.bytes, 0), agents: gone.size };
        this.#o.log(`kept files: removed ${amountWords(last)}`);
        await this.#save({ last });
    }

    /** These files of one chat, each with everything asked again. The agent opened meanwhile: the rest stays. */
    async #remove(chat: string, files: readonly Found[], rule: KeepRule, turn: number, gone: Map<string, Found[]>): Promise<void> {
        const held = await this.#heldOf(chat);
        for (const file of files) {
            await this.#askRunning();
            if (turn !== this.#turn || !this.#mayGo(chat)) return;
            if (held === null ? file.kind === 'result' : !held.has(helperOf(file.rel) ?? '')) this.#removeOne(chat, file, rule, gone);
            await between();
        }
    }

    /** ONE FILE, in one step. Whether the agent is open was asked in the same step. */
    #removeOne(chat: string, file: Found, rule: KeepRule, gone: Map<string, Found[]>): void {
        try {
            for (const folder of [join(file.path, '..', '..'), join(file.path, '..')]) if (!lstatSync(folder).isDirectory()) return;
            const at = lstatSync(file.path);
            if (!isPlain(at) || at.size !== file.size || at.ino !== file.ino) return;
            const usedAt = file.kind === 'result' ? resultTime(at) : helperTimeNow(file.path, at.size);
            if (usedAt === null || this.#now() - usedAt < rule.days * DAY_MS) return;
            unlinkSync(file.path);
        } catch (error) {
            // Gone already, or another program has it: it stays, and the next time asks again.
            if (codeOf(error) !== 'ENOENT') this.#o.log(`kept files: one could not be removed: ${codeOf(error)}`);
            return;
        }
        // The description of a helper whose chat is gone says nothing to anybody; left behind it is only small.
        try { if (file.meta !== null && isPlain(lstatSync(file.meta))) unlinkSync(file.meta); } catch { /* it stays */ }
        gone.set(chat, [...gone.get(chat) ?? [], file]);
        const look = this.#looks.get(chat);
        if (look) this.#looks.set(chat, { ...look, files: look.files.filter((f) => f.path !== file.path) });
    }

    /** One chat with the limit: looked at anew, and what is over goes. */
    async #trim(chat: string, turn: number, gone: Map<string, Found[]>): Promise<void> {
        const rule = this.#rule;
        if (rule === null) return;
        await this.#askRunning();
        if (!this.#mayGo(chat)) return;
        await this.#look(chat);
        const due = this.#due(this.#looks.get(chat)!.files, rule, await this.#heldOf(chat));
        await this.#remove(chat, due, rule, turn, gone);
    }

    /** Genie has started and no agent has yet: the agents that are always open have their turn here. Without a limit it does nothing. */
    beforeStarts(): Promise<void> {
        if (this.#rule === null) return Promise.resolve();
        const turn = this.#turn;
        return this.#removal(turn, async (gone) => { for (const chat of this.#chats().keys()) await this.#trim(chat, turn, gone); this.#at ??= this.#now(); });
    }

    /**
     * AN AGENT HAS STOPPED. What is known to be over goes at once, for a moment only: another run may follow in the same breath, and an agent
     * that is always open has no other time. Then it is looked at anew, if it is still closed.
     */
    stopped(agentId: string, held: ReadonlySet<string> | null): void {
        if (this.#rule === null) return;
        const chat = [...this.#chats()].find(([, agents]) => agents.some((a) => a.id === agentId))?.[0], rule = this.#rule, turn = this.#turn;
        if (chat === undefined) return;
        const known = this.#looks.get(chat), until = performance.now() + AT_STOP_MS, gone = new Map<string, Found[]>();
        // Only when it is this agent's alone: what another one waits for is not known in this step.
        if (known !== undefined && this.#chats().get(chat)!.length === 1) for (const file of this.#due(known.files, rule, held)) {
            if (performance.now() > until || !this.#mayGo(chat)) break;
            this.#removeOne(chat, file, rule, gone);
        }
        if (gone.size > 0) void this.#inLine(() => this.#noted(gone)).then(() => { this.tell(); });
        void this.#removal(turn, (more) => this.#trim(chat, turn, more));
    }

    /** After an agent's turn, with a limit, at most once a day: so that its next stop knows what is over. Nothing is removed. */
    turnOver(agentId: string): void {
        if (this.#rule === null || this.#now() - (this.#turned.get(agentId) ?? 0) < DAY_MS) return;
        this.#turned.set(agentId, this.#now());
        const chat = [...this.#chats()].find(([, agents]) => agents.some((a) => a.id === agentId))?.[0];
        if (chat === undefined || this.#now() - (this.#looks.get(chat)?.at ?? 0) < DAY_MS) return;
        void this.#inLine(() => this.#look(chat)).then(() => { this.tell(); });
    }

    /** The room on the disk of the chats: only that is asked, and the files are looked at when it is nearly full and they were not yet. */
    async lookAtDisk(): Promise<void> {
        this.#free = await (this.#o.free ?? freeOn)(this.#o.store());
        if (noticeDue({ free: this.#free, kept: 1, rule: null, left: 0, putAwayAt: this.#putAwayAt, now: this.#now() }) && this.#at === null) await this.measure();
        this.tell();
    }

    /** The one notice, while it is due. */
    notice(): { readonly free: number; readonly kept: number } | null {
        // Asked with every Deck: the sizes only where the disk is short.
        if (this.#free === null || this.#free >= NEARLY_FULL_BYTES) return null;
        const rows = this.#rows(), kept = rows.reduce((n, r) => n + r.row.bytes, 0), left = rows.reduce((n, r) => n + r.row.waits, 0);
        return organisationSays(this.#o.retention()) === null && noticeDue({ free: this.#free, kept, rule: this.#rule, left, putAwayAt: this.#putAwayAt, now: this.#now() }) ? { free: this.#free, kept } : null;
    }
}

const freeOn = async (path: string): Promise<number | null> => { try { const s = await statfs(path); return Number(s.bavail) * Number(s.bsize); } catch { return null; } };
