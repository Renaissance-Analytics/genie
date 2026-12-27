import type { PlanStepRecord, StepWait } from './identity.js';

/**
 * AN AGENT THAT WAITS FOR ANOTHER ONE IS LEFT ALONE (Tynn #1377; the owner, 2026-12-27: "Agents that are driving other agents
 * will idle while the other agents finish their work and the plan nudge keeps nudging them too fast").
 *
 * WHOM IT WAITS FOR comes from the stored mail, so it holds across a restart: the last mail between the two is its own, and it
 * opened the exchange. An answer is not work given: the one who reports back does not wait for its driver. But the driver may
 * not be the one that opened it; so whoever did not waits as well, only while the other one is in the turn that mail started,
 * and hears nothing when it ends. What its plan says (`waits_for`) counts too, and is the only way to name what is no agent.
 *
 * WHEN THE WAIT ENDS WITHOUT AN ANSWER it is told ONCE for each mail, with whom and why. A turn that ends is not the end of the
 * other's work: it must be at rest for {@link REST_MS}. One that failed, is held, signed out, stopped by the person or gone is
 * told at once. One that goes on after that is waited for again, in silence.
 */

/** So long without a turn, a background task, unread mail or a nudge to come: the other one is really at rest. */
export const REST_MS = 2 * 60_000;
/** Mail that nobody took for so long will not be taken by itself. */
export const UNREAD_MS = 10 * 60_000;
/** Something Genie cannot see (a test run, an agent on another computer), with no time given. */
export const OUTSIDE_MS = 30 * 60_000;
/** Never looked at again sooner than this. */
const LOOK_MS = 1_000;
/** A silence of this length ends an exchange: whoever writes next opens a new one. */
const EXCHANGE_MS = 12 * 60 * 60_000;
/** Mail older than this is waited for no more. */
const MAIL_MS = 24 * 60 * 60_000;

/** What the waits read of a stored message (main/inbox-store.ts). */
export interface WaitMail {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly sentAt: string;
    readonly readAt: string | null;
    readonly waitTold?: true | undefined;
    readonly automaticReply?: { readonly inReplyTo: string } | undefined;
    readonly outbound?: { readonly state: string } | undefined;
}

export interface Wait {
    /** The agent it waits for, here; `null` = something Genie cannot see. */
    readonly on: string | null;
    /** What it is, for `on: null`: the agent's own words, or an agent on another computer. */
    readonly what: string | null;
    readonly mail: string | null;
    readonly since: number;
    readonly until: number | null;
    /** The other one has the mail. */
    readonly read: boolean;
    readonly told: boolean;
    /** It may as well have been an answer: a wait until the turn that mail started is over, and nothing to tell. */
    readonly onlyWhileItWorks: boolean;
}

interface Pair { readonly other: string; opener: string; last: WaitMail; at: number; heard: number; away: boolean; readonly paused: Set<string> }
export type MailPairs = ReadonlyMap<string, ReadonlyMap<string, Pair>>;

/** Every pair's mail as it stands, from the newest two days. `isAgent`: an address that is an agent's, here or on another computer. */
export function mailPairs(messages: readonly WaitMail[], isAgent: (id: string) => boolean, now: number): MailPairs {
    const all = new Map<string, Map<string, Pair>>();
    let from = messages.length;
    while (from > 0 && Date.parse(messages[from - 1]!.sentAt) > now - 2 * MAIL_MS) from -= 1;
    const put = (me: string, other: string, m: WaitMail, at: number): void => {
        const mine = all.get(me) ?? new Map<string, Pair>();
        all.set(me, mine);
        const pair = mine.get(other);
        // Genie's own word that the other is paused: it has been told of this mail.
        if (m.automaticReply) { if (m.to === me) pair?.paused.add(m.automaticReply.inReplyTo); return; }
        const heard = m.from === other ? at : pair?.heard ?? 0;
        if (!pair) { mine.set(other, { other, opener: m.from, last: m, at, heard, away: m.outbound !== undefined, paused: new Set() }); return; }
        if (at - pair.at > EXCHANGE_MS) pair.opener = m.from;
        Object.assign(pair, { last: m, at, heard, away: pair.away || m.outbound !== undefined });
    };
    for (const m of messages.slice(from)) {
        if (m.from === m.to || !isAgent(m.from) || !isAgent(m.to) || m.outbound?.state === 'refused') continue;
        const at = Date.parse(m.sentAt);
        put(m.from, m.to, m, at);
        put(m.to, m.from, m, at);
    }
    return all;
}

/** The step it is on, or the next one when none is. */
export const currentStep = (steps: readonly PlanStepRecord[]): PlanStepRecord | null => steps.find((s) => s.status === 'in_progress') ?? steps.find((s) => s.status !== 'completed') ?? null;

const time = (iso: string | undefined): number | null => { const at = iso === undefined ? Number.NaN : Date.parse(iso); return Number.isNaN(at) ? null : at; };

/** What `me` waits for now: from its mail, and from the step of its plan it is on. `saidOf`: a plan's wait that was told, with no mail to mark. */
export function waitsOf(me: string, pairs: MailPairs, steps: readonly PlanStepRecord[], now: number, name: (id: string) => string, saidOf: (key: string) => boolean = () => false): Wait[] {
    const mine = pairs.get(me), out: Wait[] = [];
    const byMail = (p: Pair, onlyWhileItWorks: boolean): Wait => ({ onlyWhileItWorks, on: p.away ? null : p.other, what: p.away ? name(p.other) : null, mail: p.last.id, since: p.at, until: null, read: p.last.readAt !== null, told: p.last.waitTold === true || p.paused.has(p.last.id) });
    for (const p of mine?.values() ?? []) if (p.last.from === me && now - p.at < MAIL_MS && !(p.away && p.opener !== me)) out.push(byMail(p, p.opener !== me));
    const said: StepWait | undefined = currentStep(steps)?.waits;
    if (!said) return out;
    const since = time(said.since) ?? now;
    if (said.agent === undefined) {
        out.push({ on: null, what: said.what ?? 'something', mail: null, since, until: time(said.until), read: true, told: false, onlyWhileItWorks: false });
    } else {
        const p = mine?.get(said.agent), at = out.findIndex((w) => w.on === said.agent);
        // Said in so many words: it is no answer.
        if (p && p.last.from === me && !p.away) out.splice(at < 0 ? out.length : at, 1, byMail(p, false));
        // Heard from since the plan said so: that wait is over.
        else if ((p?.heard ?? 0) < since) out.push({ on: said.agent, what: null, mail: null, since, until: null, read: true, told: saidOf(planKey(me, said.agent, since)), onlyWhileItWorks: false });
    }
    return out;
}
export const planKey = (me: string, on: string, since: number): string => `${me} ${on} ${since}`;

export type OverWhy = 'rest' | 'failed' | 'held' | 'signed-out' | 'stopped' | 'gone' | 'asleep' | 'unread' | 'circle';
/** How the other one stands, as the host sees it by itself. */
export type HelperAt = 'works' | 'asks' | 'rests' | Exclude<OverWhy, 'rest' | 'unread' | 'circle'>;
const FOR_GOOD: readonly HelperAt[] = ['held', 'signed-out', 'gone', 'asleep'];

const list = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);
const WHY: Record<OverWhy, (b: string) => string> = {
    rest: (b) => `${b} has stopped working and has not answered you.`,
    failed: (b) => `${b} has not answered you: its last turn failed.`,
    held: (b) => `${b} has not answered you: it is held at its account's limit.`,
    'signed-out': (b) => `${b} has not answered you: it is signed out of its provider.`,
    stopped: (b) => `${b} has not answered you: the person stopped it.`,
    gone: (b) => `${b} will not answer you: it is no longer on this computer.`,
    asleep: (b) => `${b} will not answer you now: its workspace is asleep.`,
    unread: (b) => `${b} has not taken your message.`,
    circle: (b) => `${b} and you are waiting for each other.`,
};
/** What the waiting agent is told: who, why, and what it can do. */
export function overText(ended: readonly { readonly name: string; readonly why: OverWhy; readonly circle?: readonly string[] | undefined }[]): string {
    const lines = ended.map((e) => WHY[e.why](e.why === 'circle' ? (e.circle ?? [e.name]).join(', ') : e.name));
    const there = ended.filter((e) => e.why !== 'gone').map((e) => e.name);
    return `${lines.join(' ')} You can ${there.length > 0 ? `write to ${list(there)}, ` : ''}go on alone, or ask the person with ForceTheQuestion.`;
}

/** `none` = nothing keeps it. `quiet` = it waits; look again at `again`. `tell` = a wait ended without an answer. */
export type Reading =
    | { readonly state: 'none'; /** What it waited for outside, longer than expected. */ readonly outside: string | null }
    | { readonly state: 'quiet'; readonly again: number; readonly words: string }
    | { readonly state: 'tell'; readonly ended: readonly { readonly wait: Wait; readonly why: OverWhy; readonly circle?: readonly string[] | undefined }[] };

export interface AgentWaitsPorts {
    readonly now: () => number;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    /** The agents that could be told now: automated, with an open plan, their turn ended and nothing else in the way. */
    readonly waiters: () => readonly string[];
    readonly waits: (id: string) => readonly Wait[];
    readonly helper: (id: string) => HelperAt;
    /** In a turn, or its background work runs: nothing that is only to come. */
    readonly busy: (id: string) => boolean;
    readonly name: (id: string) => string;
    /** `false` = it could not be given to it, and is tried at the next look. */
    readonly tell: (id: string, text: string) => boolean;
    readonly markTold: (id: string, wait: Wait) => void;
    /** Its wait ended with nothing to tell: its plan is weighed as after a turn. */
    readonly resume: (id: string) => void;
    /** What its page says changed. */
    readonly changed?: ((id: string) => void) | undefined;
}

type Judged = { readonly is: 'works' | 'asks' } | { readonly is: 'soon'; readonly at: number } | { readonly is: 'over'; readonly why: OverWhy; readonly circle?: readonly string[] };

export class AgentWaits {
    readonly #ports: AgentWaitsPorts;
    /** Since when each one that somebody waits for is at rest, as each of those sees it: in a circle they do not see the same. */
    readonly #rest = new Map<string, { readonly on: string; readonly since: number }>();
    readonly #kept = new Set<string>();
    /** The mails whose turn is over, of those waited for only that long. */
    readonly #over = new Set<string>();
    #words = new Map<string, string>();
    #timer: (() => void) | null = null;

    constructor(ports: AgentWaitsPorts) { this.#ports = ports; }

    /** Its plan was left alone because it waits: it is weighed again once it does not. */
    keep(id: string): void { this.#kept.add(id); this.#at(this.#ports.now()); }

    /** What its page says while it waits. */
    words(id: string): string | null { return this.#words.get(id) ?? null; }

    read(id: string, waiters: readonly string[] = this.#ports.waiters()): Reading {
        const now = this.#ports.now(), ended: Array<{ wait: Wait; why: OverWhy; circle?: readonly string[] | undefined }> = [], on: string[] = [];
        let again = Infinity, outside: string | null = null;
        for (const wait of this.#ports.waits(id)) {
            if (wait.on === null) {
                const until = wait.until ?? wait.since + OUTSIDE_MS;
                if (until > now) { again = Math.min(again, until); on.push(wait.what!); } else outside = wait.what;
                continue;
            }
            const name = this.#ports.name(wait.on);
            if (wait.onlyWhileItWorks) { if (this.#inItsTurn(wait)) { on.push(name); again = Math.min(again, now + REST_MS); } continue; }
            const j = this.#judge(wait, [id], waiters);
            // Told of it before: only its work keeps this one waiting.
            if (wait.told) { if (j.is === 'works' || j.is === 'asks') { on.push(name); again = Math.min(again, now + REST_MS); } continue; }
            if (j.is === 'over') { ended.push({ wait, why: j.why, circle: j.circle?.filter((c) => c !== id).map((c) => this.#ports.name(c)) }); continue; }
            again = Math.min(again, j.is === 'soon' ? j.at : now + REST_MS);
            on.push(j.is === 'asks' ? `${name}, which waits for you` : name);
        }
        if (ended.length > 0) return { state: 'tell', ended };
        return on.length > 0 ? { state: 'quiet', again, words: `Waiting for ${list(on)}` } : { state: 'none', outside };
    }

    #inItsTurn(wait: Wait): boolean {
        if (this.#over.has(wait.mail!)) return false;
        if (wait.read ? this.#ports.busy(wait.on!) : wait.since + UNREAD_MS > this.#ports.now()) return true;
        this.#over.add(wait.mail!);
        return false;
    }

    #judge(wait: Wait, path: readonly string[], waiters: readonly string[]): Judged {
        const b = wait.on!, at = this.#ports.helper(b), now = this.#ports.now();
        const seen = `${path[0]!} ${b}`;
        if (at !== 'rests') this.#rest.delete(seen);
        if (at === 'works' || at === 'asks') return { is: at };
        if (FOR_GOOD.includes(at)) return { is: 'over', why: at as OverWhy };
        // Its mail is on its way to it, and starts it.
        if (!wait.read) return wait.since + UNREAD_MS > now ? { is: 'soon', at: wait.since + UNREAD_MS } : { is: 'over', why: 'unread' };
        if (at !== 'rests') return { is: 'over', why: at as OverWhy };
        // It waits itself: it works as long as that goes on, and when that ends it hears of it first. Its rest begins after that.
        const goesOn = (): Judged => { this.#rest.delete(seen); return { is: 'works' }; };
        let circle: readonly string[] | null = null;
        for (const w of this.#ports.waits(b)) {
            if (w.on === null) { if ((w.until ?? w.since + OUTSIDE_MS) > now) return goesOn(); continue; }
            if (w.onlyWhileItWorks) { if (this.#inItsTurn(w)) return goesOn(); continue; }
            const back = path.indexOf(w.on);
            if (back >= 0) { if (!w.told) circle = [...path.slice(back), b]; continue; }
            const further = this.#judge(w, [...path, b], waiters);
            if (further.is === 'works' || further.is === 'asks') return goesOn();
            if (!w.told && waiters.includes(b)) { if (further.is !== 'over' || further.why !== 'circle') return goesOn(); circle = further.circle ?? null; }
        }
        const since = this.#rest.get(seen)?.since ?? now;
        this.#rest.set(seen, { on: b, since });
        const over = since + REST_MS <= now;
        if (circle !== null && circle.includes(path[0]!)) {
            // Nobody in it works. The one that waits longest hears of it, and goes on for all of them.
            const first = [...circle].map((id) => ({ id, since: Math.min(...this.#ports.waits(id).filter((w) => w.on !== null && circle!.includes(w.on) && !w.told).map((w) => w.since)) }))
                .sort((x, y) => x.since - y.since || (x.id < y.id ? -1 : 1))[0]!.id;
            if (first !== path[0] && waiters.includes(first)) return { is: 'works' };
            if (over) return { is: 'over', why: 'circle', circle };
        }
        return over ? { is: 'over', why: 'rest' } : { is: 'soon', at: since + REST_MS };
    }

    /** Look at everybody who waits: after a change, and when a time has come. */
    check(): void {
        this.#timer?.();
        this.#timer = null;
        for (const [seen, { on }] of [...this.#rest]) if (this.#ports.helper(on) !== 'rests') this.#rest.delete(seen);
        const waiters = this.#ports.waiters(), words = new Map<string, string>();
        let next = Infinity;
        for (const id of [...this.#kept]) if (!waiters.includes(id)) this.#kept.delete(id);
        for (const id of waiters) {
            const r = this.read(id, waiters);
            if (r.state === 'quiet') { this.#kept.add(id); words.set(id, r.words); next = Math.min(next, r.again); continue; }
            if (r.state === 'none') { if (this.#kept.delete(id)) this.#ports.resume(id); continue; }
            if (!this.#ports.tell(id, overText(r.ended.map((e) => ({ name: this.#ports.name(e.wait.on!), why: e.why, circle: e.circle }))))) { this.#kept.add(id); next = Math.min(next, this.#ports.now() + REST_MS); continue; }
            for (const e of r.ended) this.#ports.markTold(id, e.wait);
            this.#kept.delete(id);
        }
        const before = this.#words;
        this.#words = words;
        for (const id of new Set([...before.keys(), ...words.keys()])) if (before.get(id) !== words.get(id)) this.#ports.changed?.(id);
        if (next !== Infinity) this.#at(next);
    }

    #at(when: number): void {
        this.#timer?.();
        this.#timer = this.#ports.schedule(Math.max(LOOK_MS, when - this.#ports.now()), () => { this.#timer = null; this.check(); });
    }

    stop(): void { this.#timer?.(); this.#timer = null; }
}
