import { OUTSIDE_MS, REST_MS, UNREAD_MS, overText, type AgentWaitsPorts, type HelperAt, type OverWhy, type Reading, type Wait } from '../../src/core/agent-waits.js';

/** THE RULE AS IT WAS (Tynn #1377): it walks every way through the waits. Kept to hold the new one against it (Tynn #1629). */
const LOOK_MS = 1_000;
const FOR_GOOD: readonly HelperAt[] = ['held', 'signed-out', 'gone', 'asleep'];
const list = (names: readonly string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}`);
type Judged = { readonly is: 'works' | 'asks' } | { readonly is: 'soon'; readonly at: number } | { readonly is: 'over'; readonly why: OverWhy; readonly circle?: readonly string[] };

export class AgentWaitsAsItWas {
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
