import { agentShells, type AgentShell } from './agent-shells.js';
import { cutNothing, cutWork, TEXT_KEPT, type CutSubagent, type CutTask, type CutWork } from './cut-work.js';
import type { TimedEvent } from './stream-view.js';

/**
 * A NEW CLAUDE PROCESS STARTS ITS BACKGROUND WORK AGAIN (Tynn #1119). Measured with Claude Code 2.1.358 (2026-12-28): after a resume
 * nothing that ran in the background goes on, and its protocol has no request that starts it. Only the agent can: a SendMessage to a
 * helper's id resumes it, nested helpers and finished ones too, and a command is run again by whoever started it. So Genie ASKS, in a
 * turn of its own before anything else that waits, checks what the provider then reports, asks once more for what is missing, and says
 * in the chat what came back and what did not. It never runs a command itself.
 *
 * Here: the words, the check, and when each is said ({@link BringBack}). What was cut is core/cut-work.ts; the host feeds this
 * (main/session-host.ts).
 */

/** How long what the person sent waits for the asking at most, and how long a helper has to start its own command again. */
export const BRING_BACK_MS = 60_000;
/** The most of a command's text, or of a description, that the agent is told. */
const TEXT_SHOWN = 500;
const CUT = '… [cut]';
/** The agent is asked, and then once more. */
const ASKS = 2;

type CutItem = CutSubagent | CutTask;
const NOTHING: CutWork = { subagents: [], tasks: [], jobs: [] };
const itemsOf = (cut: CutWork): readonly CutItem[] => [...cut.subagents, ...cut.tasks];

/** Whether none of it can be started again: scheduled jobs come back by themselves. */
export const nothingToAsk = (cut: CutWork): boolean => cut.subagents.length === 0 && cut.tasks.length === 0;

/** Both, each item once; `b` is the newer word on one that is in both. */
export function mergeCut(a: CutWork, b: CutWork): CutWork {
    const join = <T extends { readonly id: string | null }>(x: readonly T[], y: readonly T[]): T[] => {
        const out = new Map(x.map((i) => [i.id, i]));
        for (const i of y) out.set(i.id, i);
        return [...out.values()];
    };
    const over = join(a.over ?? [], b.over ?? []);
    return { subagents: join(a.subagents, b.subagents), tasks: join(a.tasks, b.tasks), jobs: join(a.jobs, b.jobs), ...(over.length > 0 ? { over } : {}) };
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
const short = (text: string): string => (text.length > TEXT_SHOWN ? `${text.slice(0, TEXT_SHOWN)}${CUT}` : text);
const taskWords = (t: CutTask): string => [t.description === null ? null : short(t.description), t.command === null ? null : `command: ${short(t.command)}`].filter((x) => x !== null).join(', ') || '(no description)';
const taskLine = (t: CutTask): string => `${taskWords(t)}${t.known === undefined ? '' : ` (${t.known})`}`;

/**
 * What the agent is asked. `why`: what ended the old process. `again`: the second time, for these ids only. `withNext`: it goes ahead
 * of the person's next message, for an agent they had stopped, so it is not a turn of its own. `started`: what the agent itself has started
 * since, which may be one of these in another form.
 */
export function askWords(cut: CutWork, how: { readonly why: string; readonly again?: ReadonlySet<string>; readonly withNext?: boolean; readonly started?: readonly string[] }): string {
    const { again } = how;
    const wanted = (id: string): boolean => again === undefined || again.has(id);
    const own = cut.tasks.filter((t) => t.owner === undefined && wanted(t.id));
    const helpers = [...cut.subagents, ...(cut.over ?? [])].filter((h) => wanted(h.id));
    const out: string[] = again === undefined
        ? [`${how.why} Your conversation is whole, but what you had running in the background ended with the old process.`,
            how.withNext === true ? 'Start it again before you go on:' : 'In this turn do only this, and nothing else. What waits for you comes right after.']
        : ['Genie sees no sign that these were started again. Do only this now, and nothing else:'];
    if (helpers.length > 0) {
        out.push('', 'Helpers (background agents). Resume each one now with SendMessage to its id, also one that another helper had started. It keeps its own transcript. Tell it that it was stopped part-way by a restart, to check what is there before it goes on, and to start its own commands below again if they are still needed:');
        for (const h of helpers) {
            out.push(`- ${h.id}: ${short(oneLine(h.description ?? '(no description)'))}${h.limited === true ? ' (its account had reached its limit; do not wait for the reset, resume it now)' : cut.subagents.includes(h) ? '' : ' (it had finished, but its command below had not)'}`);
            for (const t of cut.tasks) if (t.owner === h.id) out.push(`  - its command: ${taskLine(t)}`);
        }
    }
    const watches = own.filter((t) => t.watch === true), commands = own.filter((t) => t.watch !== true);
    if (watches.length > 0) {
        out.push('', 'Watches. Start each one again with Monitor:');
        for (const t of watches) out.push(`- ${t.id}: ${taskLine(t)}`);
    }
    if (commands.length > 0) {
        out.push('', 'Your background commands. Start each one again in the background, with the same command, unless what it was for is done or still runs somewhere else. Check that first:');
        for (const t of commands) out.push(`- ${t.id}: ${taskLine(t)}`);
    }
    if (own.length > 0 && how.started !== undefined && how.started.length > 0) {
        out.push('', 'Since the restart you started:', ...how.started.map((s) => `- ${short(oneLine(s))}`), '', 'If one of those is one of yours above in another form, do not start it again: end with the line `- id: it runs`, with the id from above.');
    }
    if (cut.tasks.some((t) => t.known !== undefined && (wanted(t.id) || (t.owner !== undefined && wanted(t.owner))))) out.push('', 'Where what was started after the earlier restart is the same command in another form, start only one of the two.');
    if (out.some((l) => l.includes(CUT))) out.push('', `Text that ends in "${CUT}" was too long to repeat here. The whole of it is in the call that started it, earlier in the conversation: use that, never the shortened text.`);
    if (cut.jobs.length > 0 && again === undefined) out.push('', 'Your scheduled jobs come back by themselves. Do not create them again.');
    out.push('', 'For each one you do not start again, end with a line of its own, its id and the reason: `- id: why`.');
    return out.join('\n');
}

/** The line the person has of it in the chat: the words are the agent's. */
export const askedLine = (name: string, again: boolean): string => `Genie asked ${name}${again ? ' once more' : ''} to start its background work again`;

/**
 * What it is told after that turn (Tynn #1537). One whose turn was over, and that only waited for what ran in the background, has nothing
 * else that sets it going: it answered that its wait was pointless now, and stood still with work open.
 */
export const GO_ON =
    'Go on now with the work you had open before the restart, up to its end, without waiting to be asked. ' +
    'Where you waited for something that was not started again, do that step again yourself: look first at what it left. ' +
    'If all that is left runs in the background now, end your turn: you are woken when it is over. ' +
    'A question you have open with the person stays open: do not ask it again, and go on with what does not depend on the answer. ' +
    'If the person has written to you since, that comes first. If you had nothing open, say so in one line.';
/** The line the chat has of it where no line says that the agent goes on. */
export const toldLine = (name: string): string => `Genie told ${name} to go on with its work`;
/** The end of the line in the chat, when it does. */
export const GOES_ON = ' The agent goes on with its work.';

/** The tasks this run reported as started, or as running. A resumed Claude reports what it lost as `stopped`: that is no start. */
function startedIn(rows: readonly TimedEvent[]): Set<string> {
    return new Set(rows.flatMap(({ event: e }) => (e.kind !== 'notice' ? [] : [...(e.task?.event === 'started' ? [e.task.taskId] : []), ...(e.tasks ?? []).map((t) => t.taskId)])));
}

/**
 * THE SAME COMMAND (Tynn #1627): the same words in the same order on the same lines, with quotes and one full stop, comma or semicolon at
 * the very end put aside. A helper copies its command out of a sentence, and once left the full stop away. No word may be missing, added or
 * another. Backticks count, for they run a command of their own, but not one pair around the whole.
 */
const bare = (command: string): string => tidy(tidy(command).replace(/[.,;]$/, '').replace(/^`([^`]*)`$/, '$1').replace(/["']/g, ''));
const tidy = (command: string): string => command.split('\n').map(oneLine).filter((l) => l !== '').join('\n');
const sameCommand = (a: string | null, b: string | null): boolean => a !== null && b !== null && whole(a) && whole(b) && bare(a) === bare(b);
/** Known to its end: neither cut as it was kept with the chat ({@link TEXT_KEPT}), nor shortened in its row (core/tool-row-bound.ts). */
const whole = (command: string): boolean => command.length !== TEXT_KEPT && !command.endsWith('…');

/** As far as both are known they are the same, and at least one is not known to its end: that says neither that it is the same nor that it is not. */
function sameBeginning(a: string | null, b: string | null): boolean {
    if (a === null || b === null || (whole(a) && whole(b))) return false;
    const x = a.replace(/…$/, ''), y = b.replace(/…$/, ''), known = Math.min(x.length, y.length);
    if ((whole(a) && x.length === known && y.length > known) || (whole(b) && y.length === known && x.length > known)) return false;
    return x.slice(0, known) === y.slice(0, known);
}

/**
 * Which of it runs again, or did, by this run's rows: a helper under its own id; a command as a new task of the same owner with the same
 * command. Where only the description of what was cut is known, that decides, and for a helper, which words it anew, the owner is enough.
 * One new command answers for one.
 */
export function backIn(cut: CutWork, rows: readonly TimedEvent[]): Set<string> {
    return broughtBack(cut, rows).back;
}

/** Why one may be started again, and nobody can say. */
const BEGINS = (when: string): string => `a command that begins the same was started after ${when}, and only the beginning is known`;
const DESCRIBED = (when: string): string => `a command with the same description was started after ${when}, and what it runs is not known`;

/** That; of which a command was started that may be it (`maybe`), and why; and by owner the commands started that are none of it. */
function broughtBack(cut: CutWork, rows: readonly TimedEvent[]): { readonly back: Set<string>; readonly maybe: ReadonlyMap<string, { readonly by: AgentShell; readonly why: typeof BEGINS }>; readonly others: ReadonlyMap<string | undefined, readonly AgentShell[]> } {
    const started = startedIn(rows);
    const back = new Set(cut.subagents.filter((s) => started.has(s.id)).map((s) => s.id));
    const shells = agentShells(rows);
    const free = new Set([...shells.running, ...shells.ended].filter((s) => started.has(s.key) && s.kind !== 'subagent' && !s.ambient && s.foreground !== true));
    const same = (a: string | null, b: string | null): boolean => a !== null && b !== null && oneLine(a) === oneLine(b);
    const rules: readonly ((t: CutTask, s: { readonly command: string | null; readonly description: string | null }) => boolean)[] = [
        (t, s) => same(t.command, s.command) && sameCommand(t.command, s.command),
        (t, s) => sameCommand(t.command, s.command),
        (t, s) => t.command === null && same(t.description, s.description),
        (t) => t.owner !== undefined && t.command === null,
    ];
    for (const rule of rules) for (const t of cut.tasks) {
        if (back.has(t.id)) continue;
        const found = [...free].find((s) => s.owner === t.owner && rule(t, s));
        if (found) { free.delete(found); back.add(t.id); }
    }
    const maybe = new Map<string, { by: AgentShell; why: typeof BEGINS }>();
    // One that was put in the background later has no command text here.
    const mayBe: readonly [typeof BEGINS, (t: CutTask, s: AgentShell) => boolean][] = [
        [BEGINS, (t, s) => sameBeginning(t.command, s.command)],
        [DESCRIBED, (t, s) => s.command === null && same(t.description, s.description)],
    ];
    for (const [why, rule] of mayBe) for (const t of cut.tasks) {
        if (back.has(t.id) || maybe.has(t.id)) continue;
        const by = [...free].find((s) => s.owner === t.owner && rule(t, s));
        if (by) { free.delete(by); maybe.set(t.id, { by, why }); }
    }
    const others = new Map<string | undefined, AgentShell[]>();
    for (const s of free) others.set(s.owner, [...others.get(s.owner) ?? [], s]);
    return { back, maybe, others };
}

const textOf = (s: AgentShell): string => s.command ?? s.description ?? s.key;
/** The first three by name, and how many more. */
const named = (all: readonly AgentShell[]): string => `${all.slice(0, 3).map((s) => clip(textOf(s))).join('; ')}${all.length > 3 ? ` and ${all.length - 3} more` : ''}`;

/**
 * WHAT THE NEXT PROCESS IS STILL TO BE ASKED FOR, by this run's rows. One that may run again already, in a task that is cut with this run,
 * is not asked for beside it: that would run it twice. Where that task is over, or another was started, it stays, with what is known.
 */
export function leftOpen(cut: CutWork, rows: readonly TimedEvent[]): CutWork {
    const { back, maybe, others } = broughtBack(cut, rows), runs = new Set(cutWork(rows, 0).tasks.map((t) => t.id));
    return {
        ...cut,
        subagents: cut.subagents.filter((s) => !back.has(s.id)),
        tasks: cut.tasks.filter((t) => !back.has(t.id) && !runs.has(maybe.get(t.id)?.by.key ?? '')).map((t) => {
            const may = maybe.get(t.id), other = others.get(t.owner);
            const known = may ? `${may.why('an earlier restart')}; it is over` : other ? `after an earlier restart ${t.owner === undefined ? 'you' : 'this helper'} started another command: ${named(other)}` : t.known;
            return known === undefined ? t : { ...t, known };
        }),
    };
}

/** Why the agent did not start one again, in its own words: its lines `- id: why`. */
export function reasonsIn(ids: readonly string[], rows: readonly TimedEvent[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const { event: e } of rows) {
        if (e.kind !== 'message' || e.speaker !== 'agent') continue;
        for (const line of e.text.split('\n')) {
            const m = /^[\s`]*[-*]\s+[`*"]*([0-9A-Za-z_-]+)[`*"]*\s*:\s*(\S.*?)[\s`]*$/.exec(line);
            if (m && ids.includes(m[1]!)) out.set(m[1]!, oneLine(m[2]!).replace(/[.]$/, '').slice(0, 200));
        }
    }
    return out;
}

/** Its answer to what it was asked about one it started in another form. */
const RUNS = /^(?:it |this |is |already |still )*(?:runs|running)\b/i;

const clip = (text: string): string => { const line = oneLine(text); return line.length > 80 ? `${line.slice(0, 79)}…` : line; };
const nameOf = (i: CutItem): string => clip(i.description ?? ('command' in i ? i.command : null) ?? i.id);
const many = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * The one line in the agent's chat: how many came back, and each one that did not, by name, with the reason. `unclear`: what is known of one
 * that may have been started in another form; it is called neither started nor lost.
 */
export function reportWords(cut: CutWork, back: ReadonlySet<string>, why: (item: CutItem) => string, unclear: ReadonlyMap<string, string> = new Map()): string {
    const list = (all: readonly CutItem[], reason: (i: CutItem) => string): string => all.map((i) => `${nameOf(i)} (${reason(i)})`).join('; ');
    const open = itemsOf(cut).filter((i) => !back.has(i.id)), lost = open.filter((i) => !unclear.has(i.id)), asked = open.filter((i) => unclear.has(i.id));
    const missing = list(lost, why), known = list(asked, (i) => unclear.get(i.id)!);
    if (back.size === 0 && asked.length === 0) return `Nothing that ran in the background before the restart was started again: ${missing}.`;
    const count = (all: readonly CutItem[], one: string): string[] => {
        const n = all.filter((i) => back.has(i.id)).length;
        // Nothing is counted where nothing is known.
        return all.length === 0 || (n === 0 && all.every((i) => unclear.has(i.id))) ? [] : [n === all.length ? many(n, one) : `${n} of ${many(all.length, one)}`];
    };
    const counts = [...count(cut.subagents, 'helper'), ...count(cut.tasks, 'background command')].join(', ');
    return [counts === '' ? '' : `Started again after the restart: ${counts}.`, missing === '' ? '' : `Not started again: ${missing}.`, known === '' ? '' : `Not clear: ${known}.`].filter((x) => x !== '').join(' ');
}

/** What a new conversation leaves behind, for its chat; `null` = nothing. */
export function lostWords(cut: CutWork): string | null {
    if (cutNothing(cut)) return null;
    return `This is a new conversation, so what ran in the background before it is not started again: ${[...itemsOf(cut).map(nameOf), ...cut.jobs.map((j) => `scheduled job (${j.cron}) ${oneLine(j.prompt).slice(0, 80)}`)].join('; ')}.`;
}

export interface BringBackPorts {
    /** The run can take a turn now, and nothing else holds its work. */
    ready(): boolean;
    /** Opens a turn with these words, ahead of what waits; throws when the provider did not take them. */
    ask(words: string, again: boolean): void;
    /** What waited goes now. `failed`: the turn failed, and what waited was put aside as not delivered. */
    release(failed: boolean): void;
    /** What waited goes now, into the turn that is running. */
    releaseIntoTurn(): void;
    say(words: string): void;
    /** Whether it goes on with its work by itself now: `no` when the next move is the person's; `told`: something told it already; `untold`: `goOn` has to. */
    goesOn(): 'no' | 'told' | 'untold';
    /** It is told to, before what waited goes. `false`: it could not be, and that is said. */
    goOn(): boolean;
    /** The agent has had its turn for it, or goes on without one: what stood back for it does so no longer. */
    letGo(): void;
    /** Kept with the chat: what is still open, or `null` once it is over. */
    keep(open: CutWork | null): void;
    /** This run's rows. */
    rows(): readonly TimedEvent[];
    turnsEnded(): number;
    lastEnd(): 'replied' | 'stopped' | 'failed' | 'held' | 'signed-out' | null;
    /** Something of the agent's was in the turn that ended last. */
    lastBegun(): boolean;
    inTurn(): boolean;
    later(ms: number, fire: () => void): () => void;
}

/**
 * ONE RUN'S BRINGING BACK, step by step: it waits until the run can take a turn, asks, looks when that turn is over, asks once more, and
 * then lets go of what waited. A helper's own command is started by the helper, a moment later: only the line in the chat waits for it.
 */
export class BringBack {
    readonly #ports: BringBackPorts;
    readonly #why: string;
    readonly #cut: CutWork;
    /** `failed`: said, but still the next process's to ask for. */
    #phase: 'waiting' | 'asked' | 'settling' | 'parked' | 'failed' | 'over' = 'waiting';
    #holds = true;
    #asking = false;
    #asks = 0;
    #endedAtAsk = 0;
    /** The ids asked for this time: the second time, only what was missing. */
    #again: ReadonlySet<string> | undefined;
    #cancel: (() => void) | null = null;
    #lastEnd: ReturnType<BringBackPorts['lastEnd']> = null;
    #goesOn = false;
    /** How many turns had ended when the asking failed: it is told to go on after the next one that works. */
    #failedAt: number | null = null;
    /** Cut by a limit, or an overload, after which the provider is sent the same words again. */
    #cutOff = false;

    constructor(cut: CutWork, why: string, ports: BringBackPorts) {
        this.#cut = cut;
        this.#why = why;
        this.#ports = ports;
        ports.keep(cut);
    }

    /** What anybody else sends waits. */
    get holds(): boolean {
        return this.#holds && !this.#asking;
    }

    /** What is not back and has no reason: the next process's to ask for, when this one ends first. */
    stillOpen(): CutWork {
        if (this.#phase === 'over') return NOTHING;
        const rows = this.#ports.rows();
        const left = leftOpen(this.#cut, rows), said = this.#reasons(rows);
        return { ...left, subagents: left.subagents.filter((s) => !said.has(s.id)), tasks: left.tasks.filter((t) => !said.has(t.id)) };
    }

    /** The run ended: nothing of this goes on. */
    end(): void {
        this.#stopTimer();
        this.#phase = 'over';
        this.#holds = false;
        this.#failedAt = null;
    }

    /** Something of the run changed. */
    step(): void {
        if (this.#asking) return;
        if (this.#failedAt !== null) this.#worksAgain(this.#failedAt);
        // The same words went again: that turn is the answer to them.
        if (this.#phase === 'waiting' && this.#cutOff && this.#ports.inTurn()) this.#asked();
        if (this.#phase === 'waiting' && this.#ports.ready()) this.#ask();
        // Signed out, and the same process works again: nothing here asks any more. The next process does.
        else if (this.#phase === 'parked' && this.#ports.lastEnd() === 'replied') this.#ports.letGo();
        else if (this.#phase === 'asked' && !this.#ports.inTurn() && this.#ports.turnsEnded() > this.#endedAtAsk) this.#turnOver();
    }

    /** One of its background tasks started or ended. */
    taskChanged(): void {
        if (this.#phase === 'settling') this.#settle(false);
    }

    #ask(): void {
        this.#endedAtAsk = this.#ports.turnsEnded();
        this.#asking = true;
        let taken = true;
        try { this.#ports.ask(askWords(this.#cut, { why: this.#why, ...(this.#again === undefined ? {} : { again: this.#again, started: (broughtBack(this.#cut, this.#ports.rows()).others.get(undefined) ?? []).map(textOf) }) }), this.#again !== undefined); }
        catch { taken = false; }
        this.#asking = false;
        if (!taken) {
            // The provider took nothing: what waits is not held for it.
            this.#lastEnd = 'failed';
            this.#finish(false);
            return;
        }
        this.#asked();
        // It can have ended while it was handed over.
        this.step();
    }

    #asked(): void {
        this.#phase = 'asked';
        this.#cutOff = false;
        this.#asks += 1;
        this.#cancel ??= this.#ports.later(BRING_BACK_MS, () => { this.#cancel = null; this.#late(); });
    }

    /** The asking failed, and a turn ended after it. */
    #worksAgain(failedAt: number): void {
        if (this.#ports.inTurn() || this.#ports.turnsEnded() <= failedAt) return;
        const end = this.#ports.lastEnd();
        if (end !== 'stopped' && (end !== 'replied' || !this.#ports.lastBegun())) return;
        this.#failedAt = null;
        if (end === 'replied') this.#sendOn();
    }

    /** It goes on: it was told to, or is now. The line in the chat says only what comes of this. */
    #sendOn(): boolean {
        const goes = this.#ports.goesOn();
        return goes === 'told' || (goes === 'untold' && this.#ports.goOn());
    }

    /** A minute: whatever the turn does, what waited goes. */
    #late(): void {
        if (!this.#holds) return;
        if (this.#phase !== 'asked') { this.#finish(false); return; }
        this.#holds = false;
        this.#ports.releaseIntoTurn();
    }

    #turnOver(): void {
        this.#lastEnd = this.#ports.lastEnd();
        // Nothing in it: one the process took by itself as it came up (AgentSession.startReported), not the answer, which is still to come.
        if (this.#lastEnd === 'replied' && !this.#ports.lastBegun()) { this.#endedAtAsk = this.#ports.turnsEnded(); return; }
        // The limit: nothing reaches the agent until it resets, and then it is asked again. That time is not counted.
        if (this.#lastEnd === 'held') { this.#stopTimer(); this.#asks -= 1; this.#endedAtAsk = this.#ports.turnsEnded(); this.#cutOff = true; this.#phase = 'waiting'; return; }
        // Signed out: the sign-in starts a new process, which is asked for all that is still open.
        if (this.#lastEnd === 'signed-out') { this.#stopTimer(); this.#phase = 'parked'; this.#holds = false; this.#ports.release(false); return; }
        if (this.#lastEnd === 'replied' && this.#holds && this.#asks < ASKS) {
            const missing = this.#missing();
            if (missing.size > 0) { this.#again = missing; this.#phase = 'waiting'; this.step(); return; }
        }
        this.#finish(this.#lastEnd === 'failed');
    }

    /**
     * What the agent itself was to start, and did not, with no reason: helpers, also a finished one whose command was cut, and its own
     * commands. Not one that it may have started: asked for again, it would run twice. Of one that it may have started in other words it is
     * asked with what it did start ({@link askWords}).
     */
    #missing(): Set<string> {
        const { subagents, tasks } = this.stillOpen(), rows = this.#ports.rows();
        const started = startedIn(rows), { maybe } = broughtBack(this.#cut, rows);
        const over = (this.#cut.over ?? []).filter((h) => !started.has(h.id) && tasks.some((t) => t.owner === h.id));
        return new Set([...subagents, ...over, ...tasks.filter((t) => t.owner === undefined && !maybe.has(t.id))].map((i) => i.id));
    }

    #finish(failed: boolean): void {
        this.#stopTimer();
        const held = this.#holds;
        this.#holds = false;
        this.#phase = 'settling';
        if (this.#lastEnd === 'failed') this.#failedAt = this.#ports.turnsEnded();
        // Told first, then the line: it says that the agent goes on only when it does. Both before what waited begins a turn.
        try {
            this.#goesOn = this.#lastEnd === 'replied' && this.#sendOn();
            this.#settle(false);
        }
        // Whatever became of the line, what waited goes.
        finally {
            if (held) this.#ports.release(failed);
        }
        if (this.#phase === 'settling') this.#cancel = this.#ports.later(BRING_BACK_MS, () => { this.#cancel = null; this.#settle(true); });
    }

    /** The line in the chat, once every helper that runs again has started its own command or is over, or has had its time. */
    #settle(now: boolean): void {
        if (this.#phase !== 'settling') return;
        const rows = this.#ports.rows();
        const { back, maybe, others } = broughtBack(this.#cut, rows), said = this.#reasons(rows), started = startedIn(rows);
        const runs = new Set(agentShells(rows).running.map((s) => s.key));
        const waits = this.#cut.tasks.some((t) => t.owner !== undefined && !back.has(t.id) && !maybe.has(t.id) && !said.has(t.id) && started.has(t.owner) && runs.has(t.owner));
        if (waits && !now) return;
        this.#stopTimer();
        const failed = this.#lastEnd === 'failed';
        this.#phase = failed ? 'failed' : 'over';
        const unsaid = this.#lastEnd === 'stopped' ? 'the turn was stopped' : failed ? 'the turn failed' : 'the agent did not say why';
        const helpers = new Set(this.#cut.subagents.map((s) => s.id));
        const unclear = new Map<string, string>();
        for (const t of this.#cut.tasks) {
            const other = others.get(t.owner), may = maybe.get(t.id), reason = said.get(t.id);
            if (back.has(t.id)) continue;
            // Its word that it runs is no reason why it was not started. Any other is.
            if (reason !== undefined) { if (other && RUNS.test(reason)) unclear.set(t.id, `the agent says that it runs, and it started after the restart: ${named(other)}`); }
            else if (may) unclear.set(t.id, may.why('the restart'));
            // Of two with the same command one came back, and nothing says which.
            else if (this.#cut.tasks.some((o) => o !== t && back.has(o.id) && o.owner === t.owner && sameCommand(o.command, t.command))) unclear.set(t.id, 'one of those with this command was started again');
            else if (other) unclear.set(t.id, `${t.owner === undefined ? 'the agent' : 'its helper'} started another command after the restart: ${named(other)}`);
        }
        this.#ports.letGo();
        this.#ports.say(reportWords(this.#cut, back, (i) => said.get(i.id)
            ?? (i.owner === undefined || helpers.has(i.id) ? unsaid
                : !started.has(i.owner) ? 'its helper did not come back' : runs.has(i.owner) ? 'its helper has not started it yet' : 'its helper finished without it'), unclear) + (this.#goesOn ? GOES_ON : ''));
        if (!failed) this.#ports.keep(null);
    }

    #reasons(rows: readonly TimedEvent[]): Map<string, string> {
        return reasonsIn(itemsOf(this.#cut).map((i) => i.id), rows);
    }

    #stopTimer(): void {
        this.#cancel?.();
        this.#cancel = null;
    }
}
