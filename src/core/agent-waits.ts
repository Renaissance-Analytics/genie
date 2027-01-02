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
/**
 * A LOOK THAT NEEDS MORE STEPS THAN THIS IS DECIDED BY THE SECOND RULE (Tynn #1629). The first one follows every way through the waits: the
 * right thing among a few, and without end when many agents all wrote to each other. Six that all wait for each other need 1,950.
 */
export const MOST_STEPS = 20_000;
/** The first rule decides again once a look needs no more than this: not at every small change around the border. */
export const FEW_STEPS = 5_000;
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

export type OverWhy = 'rest' | 'failed' | 'provider-stopped' | 'provider-waits' | 'held' | 'signed-out' | 'stopped' | 'gone' | 'asleep' | 'unread' | 'circle';
/** How the other one stands, as the host sees it by itself. */
export type HelperAt = 'works' | 'asks' | 'rests' | Exclude<OverWhy, 'rest' | 'unread' | 'circle'>;
const FOR_GOOD: readonly HelperAt[] = ['held', 'signed-out', 'gone', 'asleep'];

const list = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);
export const WHY_OVER_WORDS: Record<OverWhy, (b: string) => string> = {
    rest: (b) => `${b} has stopped working and has not answered you.`,
    failed: (b) => `${b} has not answered you: its last turn failed.`,
    'provider-stopped': (b) => `${b} has not answered you: its turn was stopped by its provider. It goes on with the next message it gets, without what was stopped.`,
    'provider-waits': (b) => `${b} has not answered you: it was stopped by its provider twice in a row, and waits for the person.`,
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
    const lines = ended.map((e) => WHY_OVER_WORDS[e.why](e.why === 'circle' ? (e.circle ?? [e.name]).join(', ') : e.name));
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
    /** Which rule decides from now on; counts only. */
    readonly log?: ((line: string) => void) | undefined;
    /** Where one rule gives way to the other (a test: the second one for every case); absent = {@link MOST_STEPS} and {@link FEW_STEPS}. */
    readonly steps?: { readonly most: number; readonly few: number } | undefined;
}

/** The parts of a graph in which each reaches each other, those that lead nowhere further first (Tarjan). */
function parts<T>(ids: readonly T[], next: (id: T) => readonly T[]): T[][] {
    const at = new Map<T, number>(), low = new Map<T, number>(), open: T[] = [], isOpen = new Set<T>(), out: T[][] = [];
    const visit = (id: T): void => {
        at.set(id, at.size); low.set(id, at.get(id)!); open.push(id); isOpen.add(id);
        for (const o of next(id)) {
            if (!at.has(o)) { visit(o); low.set(id, Math.min(low.get(id)!, low.get(o)!)); } else if (isOpen.has(o)) low.set(id, Math.min(low.get(id)!, at.get(o)!));
        }
        if (low.get(id) !== at.get(id)) return;
        const part = open.splice(open.indexOf(id));
        for (const o of part) isOpen.delete(o);
        out.push(part);
    };
    for (const id of ids) if (!at.has(id)) visit(id);
    return out;
}

/** `me` and those on a way from `b` back to it. */
function around(b: Node, below: readonly Node[], me: string): Set<string> {
    const on = new Set(below.filter((n) => n.circle));
    for (let more = on.size > 0; more;) { more = false; for (const n of below) if (!on.has(n) && n.on.some((o) => on.has(o))) { on.add(n); more = true; } }
    return new Set([me, ...(on.has(b) ? [...on].map((n) => n.id) : [])]);
}

/** One way from `n` back to the one that asks, by the waits nobody was told of. */
function way(n: Node, seen: Set<Node>): string[] | null {
    seen.add(n);
    if (n.tells) for (const o of [...n.untold].reverse()) {
        const further = !o.circle || seen.has(o) ? null : way(o, seen);
        if (further !== null) return [n.id, ...further];
    }
    return n.back ? [n.id] : null;
}

type Judged = { readonly is: 'works' | 'asks' } | { readonly is: 'soon'; readonly at: number } | { readonly is: 'over'; readonly why: OverWhy; readonly circle?: readonly string[] };

/** One look: what each agent waits for and how it stands, read once, however many wait for it (Tynn #1629). */
interface Look { readonly waiters: ReadonlySet<string>; readonly waits: Map<string, readonly Wait[]>; readonly helper: Map<string, HelperAt> }

/** An agent at rest that somebody waits for, in one look, as the one that asks sees it. */
interface Node {
    readonly id: string;
    /** Its rest, as the one that asks sees it. */
    readonly seen: string;
    /** It can be told that a wait of its own is over. */
    readonly tells: boolean;
    /** The wait of its own goes on, or it hears that it ended whatever way leads here. */
    busy: boolean;
    /** Those at rest that it waits for and that have its mail; not the one that asks. */
    readonly on: Node[];
    /** The same without those it was told of. */
    readonly untold: Node[];
    /** Those at rest that have not taken its mail. */
    readonly unread: Node[];
    /** It waits for the one that asks, and was not told. */
    back: boolean;
    /** What was found from one that is waited for, `at` it: they are found anew from each. */
    at: Node | null;
    by: Node | null;
    /** Those that wait for it, of the ones found with it. */
    ups: Node[];
    works: boolean;
    circle: boolean;
}

export class AgentWaits {
    readonly #ports: AgentWaitsPorts;
    /** Since when each one that somebody waits for is at rest, as each of those sees it: in a circle they do not see the same. */
    readonly #rest = new Map<string, { readonly on: string; readonly since: number }>();
    readonly #kept = new Set<string>();
    /** The mails whose turn is over, of those waited for only that long. */
    readonly #over = new Set<string>();
    #words = new Map<string, string>();
    #timer: (() => void) | null = null;
    /** The second rule decides. */
    #second = false;
    /** Since when each has waited only for agents that wait or rest themselves. */
    readonly #stuck = new Map<string, number>();

    constructor(ports: AgentWaitsPorts) { this.#ports = ports; }

    /** Its plan was left alone because it waits: it is weighed again once it does not. */
    keep(id: string): void { this.#kept.add(id); this.#at(this.#ports.now()); }

    /** What its page says while it waits. */
    words(id: string): string | null { return this.#words.get(id) ?? null; }

    read(id: string): Reading {
        const look = this.#look();
        if (!this.#second) this.#choose([id], look);
        return this.#read(id, look);
    }

    /** Which rule decides this look, before anything in it is judged: one for all its answers. */
    #choose(ids: readonly string[], look: Look): void {
        const { most: many, few } = this.#ports.steps ?? { most: MOST_STEPS, few: FEW_STEPS }, most = this.#second ? few : many, steps = this.#steps(ids, look, most);
        if (steps > most === this.#second) return;
        this.#second = !this.#second;
        const waits = [...look.waits.values()].reduce((n, w) => n + w.length, 0);
        this.#ports.log?.(`waits decided by the ${this.#second ? 'second' : 'first'} rule: agents=${look.waits.size} waits=${waits} steps${this.#second ? '>' : '='}${this.#second ? most : steps}`);
    }

    /** How many waits the first rule judges at most, whatever it finds; counted no further than one over `most`. */
    #steps(ids: readonly string[], look: Look, most: number): number {
        const path = new Set<string>(), further = new Map<string, readonly { readonly on: string; readonly goes: boolean }[]>();
        const of = (id: string): readonly { readonly on: string; readonly goes: boolean }[] => {
            let f = further.get(id);
            if (f === undefined) further.set(id, f = this.#waits(id, look).flatMap((w) => (w.on === null || w.onlyWhileItWorks ? [] : [{ on: w.on, goes: w.read && this.#helper(w.on, look) === 'rests' }])));
            return f;
        };
        let n = 0;
        const go = (id: string): void => {
            path.add(id);
            for (const w of of(id)) {
                if (path.has(w.on)) continue;
                n += 1;
                if (n > most) break;
                if (w.goes) go(w.on);
            }
            path.delete(id);
        };
        for (const id of ids) if (n <= most) go(id);
        return n;
    }

    #look(): Look { return { waiters: new Set(this.#ports.waiters()), waits: new Map(), helper: new Map() }; }
    #waits(id: string, look: Look): readonly Wait[] {
        let w = look.waits.get(id);
        if (w === undefined) look.waits.set(id, w = this.#ports.waits(id));
        return w;
    }
    #helper(id: string, look: Look): HelperAt {
        let h = look.helper.get(id);
        if (h === undefined) look.helper.set(id, h = this.#ports.helper(id));
        return h;
    }

    #read(id: string, look: Look): Reading {
        const now = this.#ports.now(), ended: Array<{ wait: Wait; why: OverWhy; circle?: readonly string[] | undefined }> = [], on: string[] = [];
        let again = Infinity, outside: string | null = null, nodes: ReadonlyMap<string, Node> | null = null;
        for (const wait of this.#waits(id, look)) {
            if (wait.on === null) {
                const until = wait.until ?? wait.since + OUTSIDE_MS;
                if (until > now) { again = Math.min(again, until); on.push(wait.what!); } else outside = wait.what;
                continue;
            }
            const name = this.#ports.name(wait.on);
            if (wait.onlyWhileItWorks) { if (this.#inItsTurn(wait)) { on.push(name); again = Math.min(again, now + REST_MS); } continue; }
            const j = this.#second ? this.#judge(wait, id, look, () => (nodes ??= this.#nodes(id, look))) : this.#follow(wait, [id], look);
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
        if (this.#stillInItsTurn(wait)) return true;
        this.#over.add(wait.mail!);
        return false;
    }

    /** The same, and nothing is kept of it: whoever only looks on must not end a wait that the rule has not come to. */
    #stillInItsTurn(wait: Wait): boolean {
        return !this.#over.has(wait.mail!) && (wait.read ? this.#ports.busy(wait.on!) : wait.since + UNREAD_MS > this.#ports.now());
    }

    /** The first rule: every way through the waits. */
    #follow(wait: Wait, path: readonly string[], look: Look): Judged {
        const b = wait.on!, at = this.#helper(b, look), now = this.#ports.now();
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
        for (const w of this.#waits(b, look)) {
            if (w.on === null) { if ((w.until ?? w.since + OUTSIDE_MS) > now) return goesOn(); continue; }
            if (w.onlyWhileItWorks) { if (this.#inItsTurn(w)) return goesOn(); continue; }
            const back = path.indexOf(w.on);
            if (back >= 0) { if (!w.told) circle = [...path.slice(back), b]; continue; }
            const further = this.#follow(w, [...path, b], look);
            if (further.is === 'works' || further.is === 'asks') return goesOn();
            if (!w.told && look.waiters.has(b)) { if (further.is !== 'over' || further.why !== 'circle') return goesOn(); circle = further.circle ?? null; }
        }
        const since = this.#rest.get(seen)?.since ?? now;
        this.#rest.set(seen, { on: b, since });
        const over = since + REST_MS <= now;
        if (circle !== null && circle.includes(path[0]!)) {
            // Nobody in it works. The one that waits longest hears of it, and goes on for all of them.
            const first = this.#first(new Set(circle), look);
            if (first !== path[0] && look.waiters.has(first)) return { is: 'works' };
            if (over) return { is: 'over', why: 'circle', circle };
        }
        return over ? { is: 'over', why: 'rest' } : { is: 'soon', at: since + REST_MS };
    }

    /** Who of those that wait for each other waits longest. */
    #first(circle: ReadonlySet<string>, look: Look): string {
        return [...circle].map((id) => ({ id, since: Math.min(...this.#waits(id, look).filter((w) => w.on !== null && circle.has(w.on) && !w.told).map((w) => w.since)) }))
            .sort((x, y) => x.since - y.since || (x.id < y.id ? -1 : 1))[0]!.id;
    }

    /** The second rule: the same questions, each agent looked at once for each that asks. */
    #judge(wait: Wait, me: string, look: Look, nodes: () => ReadonlyMap<string, Node>): Judged {
        const b = wait.on!, at = this.#helper(b, look), now = this.#ports.now(), seen = `${me} ${b}`;
        if (at !== 'rests') this.#rest.delete(seen);
        if (at === 'works' || at === 'asks') return { is: at };
        if (FOR_GOOD.includes(at)) return { is: 'over', why: at as OverWhy };
        // Its mail is on its way to it, and starts it.
        if (!wait.read) return wait.since + UNREAD_MS > now ? { is: 'soon', at: wait.since + UNREAD_MS } : { is: 'over', why: 'unread' };
        if (at !== 'rests') return { is: 'over', why: at as OverWhy };
        // It waits itself: it works as long as that goes on, and when that ends it hears of it first. Its rest begins after that.
        const node = nodes().get(b)!, below = this.#below(node);
        if (node.works) return { is: 'works' };
        // Nobody in a circle works. The one that waits longest hears of it, and goes on for all of them.
        const circle = around(node, below, me);
        if (circle.size > 1) {
            const first = this.#first(circle, look);
            if (first !== me && look.waiters.has(first)) return { is: 'works' };
        }
        const since = this.#rest.get(seen)!.since;
        if (since + REST_MS > now) return { is: 'soon', at: since + REST_MS };
        return node.circle ? { is: 'over', why: 'circle', circle: [me, ...way(node, new Set()) ?? [b]] } : { is: 'over', why: 'rest' };
    }

    /** Everybody at rest whom `me` waits for, itself or through others. Each is read once, however many ways lead to it. */
    #nodes(me: string, look: Look): ReadonlyMap<string, Node> {
        const now = this.#ports.now(), all = new Map<string, Node>();
        const nodeOf = (id: string): Node => {
            let n = all.get(id);
            if (n === undefined) all.set(id, n = { id, seen: `${me} ${id}`, tells: look.waiters.has(id), busy: false, on: [], untold: [], unread: [], back: false, at: null, by: null, ups: [], works: false, circle: false });
            return n;
        };
        for (const w of this.#waits(me, look)) if (w.on !== null && !w.onlyWhileItWorks && w.read && this.#helper(w.on, look) === 'rests') nodeOf(w.on);
        // A map goes on over what is added to it meanwhile.
        for (const node of all.values()) for (const w of this.#waits(node.id, look)) {
            if (w.on === null) { if ((w.until ?? w.since + OUTSIDE_MS) > now) node.busy = true; continue; }
            if (w.onlyWhileItWorks) { if (this.#inItsTurn(w)) node.busy = true; continue; }
            if (w.on === node.id) continue;
            if (w.on === me) { if (!w.told) node.back = true; continue; }
            const at = this.#helper(w.on, look);
            if (at !== 'rests') { if (at === 'works' || at === 'asks' || (!w.told && node.tells)) node.busy = true; continue; }
            if (w.read) { node.on.push(nodeOf(w.on)); if (!w.told) node.untold.push(nodeOf(w.on)); } else if (!w.told && node.tells) node.unread.push(nodeOf(w.on));
        }
        return all;
    }

    /**
     * Which of `b` and those it waits for work all the same: the wait of its own goes on, or it hears before `me` that it ended. One that
     * every way from `b` leads through is asked already when its turn comes: a wait for it says nothing new.
     */
    #below(b: Node): readonly Node[] {
        const now = this.#ports.now(), below = [b];
        b.at = b; b.by = null; b.ups = [];
        for (const n of below) {
            n.works = n.busy; n.circle = false;
            for (const o of n.on) {
                if (o.at !== b) { o.at = b; o.by = n; o.ups = []; below.push(o); }
                o.ups.push(n);
            }
        }
        /** A way from `b` to `n` that does not lead through `o`. */
        const around = (n: Node, o: Node): boolean => {
            let up: Node | null = n;
            while (up !== null && up !== o) up = up.by;
            if (up === null) return true;
            if (o === b) return false;
            const seen = new Set([o, b]);
            for (const x of seen) if (x !== o) for (const y of x.on) { if (y === n) return true; seen.add(y); }
            return false;
        };
        const spread = (from: Node[]): void => { for (const n of from) for (const up of n.ups) if (!up.works) { up.works = true; from.push(up); } };
        const over = (n: Node): boolean => { const r = this.#rest.get(n.seen); return r !== undefined && r.since + REST_MS <= now; };
        spread(below.filter((n) => n.works));
        // Its mail lies there unread, or the other one has not rested long enough: it hears of that first.
        if (!b.works) for (const n of below) if (!n.works && (n.unread.some((o) => around(n, o)) || (n.tells && n.untold.some((o) => !over(o) && around(n, o))))) { n.works = true; spread([n]); if (b.works) break; }
        // Of the others, one that can be told hears first, unless all it waits for ends at `me`. From the ends inwards.
        if (!b.works) {
            const further = new Map<Node, Node[]>();
            for (const n of below) further.set(n, n.tells ? n.untold.filter((o) => around(n, o)) : []);
            for (const part of parts(below.filter((n) => !n.works), (n) => further.get(n)!.filter((o) => !o.works))) {
                const out = part.flatMap((n) => further.get(n)!.filter((o) => !part.includes(o))), back = part.some((n) => n.back);
                if (part.length === 1 && out.length === 0) { part[0]!.circle = back; continue; }
                if ((back || out.length > 0) && out.every((o) => o.circle && !o.works)) { for (const n of part) n.circle = true; continue; }
                for (const n of part) n.works = true;
                spread([...part]);
            }
        }
        for (const n of below) if (n.works) this.#rest.delete(n.seen); else if (!this.#rest.has(n.seen)) this.#rest.set(n.seen, { on: n.id, since: now });
        return below;
    }

    /**
     * NOBODY LEFT WHO COULD GO ON (Tynn #1629). By either rule each in a tangle may be quiet because another one hears first, and that one because of a
     * third, for good. Whoever has waited only for such as wait or rest themselves, for as long as the rests of all of them take one after
     * the other, is let go: of those the one that waits longest, one at a look.
     */
    #wayOut(quiet: readonly string[], look: Look): { readonly id: string; readonly hears: Reading } | null {
        const now = this.#ports.now(), all = new Set(quiet), on = new Map<string, string[]>(), ups = new Map<string, string[]>(), live = new Set<string>();
        // A set goes on over what is added to it meanwhile.
        for (const id of all) {
            const mine: string[] = [];
            on.set(id, mine);
            for (const w of this.#waits(id, look)) {
                if (w.on === null) { if ((w.until ?? w.since + OUTSIDE_MS) > now) live.add(id); continue; }
                if (w.onlyWhileItWorks) { if (this.#stillInItsTurn(w)) live.add(id); continue; }
                const at = this.#helper(w.on, look);
                // Mail on its way starts one that failed or was stopped, too.
                if (at === 'works' || at === 'asks' || (!FOR_GOOD.includes(at) && !w.read && w.since + UNREAD_MS > now)) { live.add(id); continue; }
                if (at !== 'rests' || !w.read) continue;
                mine.push(w.on); all.add(w.on);
                const up = ups.get(w.on); if (up) up.push(id); else ups.set(w.on, [id]);
            }
        }
        for (const id of live) for (const up of ups.get(id) ?? []) live.add(up);
        const stuck = quiet.filter((id) => !live.has(id) && this.#helper(id, look) === 'rests');
        for (const id of [...this.#stuck.keys()]) if (!stuck.includes(id)) this.#stuck.delete(id);
        /** Everybody it waits for, itself or through others; itself only if they wait for it. */
        const reach = (id: string): Set<string> => { const r = new Set(on.get(id)); for (const x of r) for (const y of on.get(x)!) r.add(y); return r; };
        const untold = (id: string): Wait[] => this.#waits(id, look).filter((w) => w.on !== null && !w.onlyWhileItWorks && !w.told);
        const over = stuck.filter((id) => {
            const since = this.#stuck.get(id) ?? now;
            this.#stuck.set(id, since);
            return since + reach(id).size * REST_MS <= now;
        }).map((id) => ({ id, since: Math.min(...untold(id).map((w) => w.since)) })).sort((x, y) => (x.since === y.since ? 0 : x.since - y.since) || (x.id < y.id ? -1 : 1));
        if (over.length === 0) return null;
        const id = over[0]!.id, waits = untold(id);
        // One that cannot be told now is tried at the next look; one that was told works, and is no longer among them.
        if (waits.length === 0) { this.#stuck.delete(id); return { id, hears: { state: 'none', outside: null } }; }
        return { id, hears: { state: 'tell', ended: waits.map((wait) => (on.has(wait.on!) && (reach(wait.on!).has(id)) ? { wait, why: 'circle' as const, circle: [this.#ports.name(wait.on!)] } : { wait, why: 'rest' as const })) } };
    }

    /** Look at everybody who waits: after a change, and when a time has come. */
    check(): void {
        this.#timer?.();
        this.#timer = null;
        const look = this.#look(), words = new Map<string, string>();
        this.#choose([...look.waiters], look);
        for (const [seen, { on }] of [...this.#rest]) if (this.#helper(on, look) !== 'rests') this.#rest.delete(seen);
        let next = Infinity;
        for (const id of [...this.#kept]) if (!look.waiters.has(id)) this.#kept.delete(id);
        // One that was given something stands otherwise from then on.
        const given = (id: string): void => { look.waits.delete(id); look.helper.delete(id); };
        const hears = (id: string, r: Reading): void => {
            if (r.state === 'quiet') { this.#kept.add(id); words.set(id, r.words); next = Math.min(next, r.again); return; }
            if (r.state === 'none') { if (this.#kept.delete(id)) { this.#ports.resume(id); given(id); } return; }
            if (!this.#ports.tell(id, overText(r.ended.map((e) => ({ name: this.#ports.name(e.wait.on!), why: e.why, circle: e.circle }))))) { this.#kept.add(id); next = Math.min(next, this.#ports.now() + REST_MS); return; }
            for (const e of r.ended) this.#ports.markTold(id, e.wait);
            given(id);
            this.#kept.delete(id);
        };
        for (const id of look.waiters) hears(id, this.#read(id, look));
        const out = this.#wayOut([...words.keys()], look);
        if (out !== null) { words.delete(out.id); hears(out.id, out.hears); }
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
