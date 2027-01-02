import { readFileSync } from 'node:fs';
import type { DeckItem } from '../core/deck.js';
import { OWNERS_ACT } from '../core/remote-protocol.js';
import type { AskedHostApi } from './remote-host.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import { readKeptApproves, readTynnApprovals, TYNN_APPROVAL_DECK_PREFIX, TYNN_APPROVE, TYNN_DECLINE, TYNN_DISMISS, TYNN_NOTICE_DECK_PREFIX, TYNN_RETRY, tynnApprovalItem, tynnListReach, type KeptApprove, type TynnApproval } from '../core/tynn-approvals.js';

/**
 * WHAT AGENTS ASKED TYNN FOR, DECIDED IN GENIE'S DECK (Tynn #1184). The host asks Tynn, on the person's sign-in, what waits
 * on them in the projects open here; each is a Deck item with its toast. The person's Approve or Decline is sent to Tynn,
 * and an approved agent is made here (with Tynn's words, the ones the person read) and started; its key is minted by its
 * first start, as every Genie agent's is.
 *
 * NO AGENT DECIDES ONE. The sign-in this uses could decide by itself, so what may call `answer` is the whole defence:
 *  - `answer` has ONE caller, `answerDeck` (deck-answer.ts), which runs for a Deck answer sent by a window of this machine or
 *    the owner's own phone or window elsewhere (remote-host.ts refuses it from a guest, a read-only link and another
 *    workstation's host; features-host.ts gives this port to the owner's callers only). No MCP tool, flow or app reaches it.
 *  - It is NOT a request of the approval queue: that queue answers some asks by itself (an autonomous agent, a permission
 *    switch), and ends every one as a deny when Genie quits. None of that may become a decision in Tynn.
 *  - Nothing here decides on a timer, at a quit, or when an item leaves. `tick` reads, and asks again only what the person
 *    already approved and that is known to be decided: such a request is answered as it stands, and nothing changes. One that
 *    a FULL list lacks is not known to be (Tynn lists only the oldest 50; Tynn #1203), and asking again would decide it.
 *
 * AN APPROVE IS CARRIED TO ITS END (Tynn #1196). Tynn may have taken it and its answer been lost (a timeout, an error, a
 * quit): the request then leaves Tynn's list, approved, and its agent was never started. So the person's Approve is on disk
 * BEFORE it is sent, and stays until its agent runs, the request is known to have made none, or the person puts it away or
 * declines it. Its agent seen running is that end whoever started it (Tynn #1203), so one the person starts and later stops
 * stays stopped. While Tynn still lists the request nothing is known to be decided: it waits for the person, as before. A
 * decline is never kept, and takes an earlier Approve out first, so a lost one starts nothing.
 */

const POLL_MS = 30_000;
/** Tynn answers what it refuses with a 404: not asked again every half minute, but from 2 min, doubling to an hour. */
const REFUSED_FIRST_MS = 2 * 60_000;
const REFUSED_CAP_MS = 60 * 60_000;
const PATH = '/api/v1/me/approvals';
/** Signed in on disk but not confirmed by Tynn yet: a start takes a moment, so this long before that is said. */
const UNCONFIRMED_AFTER_MS = 60_000;
/** A kept Approve no one could finish in this long (its project is not open here, say) is let go. */
const KEEP_DAYS = 30;
const KEEP_MS = KEEP_DAYS * 24 * 3_600_000;

type Answer = { ok: boolean; status: number; json(): Promise<unknown> };
/** `held`: it waits for its CLI to be checked or updated and starts by itself after (core/start-refused.ts); not running yet. */
type Done = { ok: true; held?: true } | { ok: false; reason: string };
interface Decided { readonly status: string; readonly error: string | null; readonly agent: { readonly name: string; readonly purpose: string } | null }
/** Tynn's answer, or that there is none to go by. `status`: what it answered instead, null when it could not be reached. */
type Reply = { decided: Decided } | { decided: null; status: number | null; why: string };
/** This request, as it was read, is not this person's to answer: asking again gets the same. */
const refused = (status: number | null): boolean => status === 404 || status === 409 || status === 422;

/** An approved agent, made by this host's own Add agent. Only the owner can approve one (see above), so it is their act. */
export const madeHere = (host: () => Pick<AskedHostApi, 'invoke'> | null, providerOf: (workspaceId: string) => string): TynnApprovalPorts['create'] => async (workspaceId, agent) => {
    const api = host();
    if (!api) return { ok: false, reason: 'Genie’s agents are still starting' };
    return await api.invoke('addAgent', [workspaceId, { ...agent, provider: providerOf(workspaceId) }], OWNERS_ACT) as { ok: true; id: string } | { ok: false; reason: string };
};

export interface TynnApprovalPorts {
    readonly tynn: {
        signedIn(): boolean;
        /** Which sign-in it is (never the secret): a new one starts over. */
        credentialId(): string | null;
        /** The Tynn user this Genie is paired to, also before Tynn has confirmed it this launch. */
        person(): string | null;
        request(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Answer>;
    };
    /** The open workspace of a Tynn project, or null: a request for a project that is not open here is not shown here. */
    workspaceOf(projectId: string): string | null;
    agentNamed(workspaceId: string, name: string): { readonly id: string } | null;
    /** Add agent, and Start: the person's own (project.json, AGENT.md, the registry; the session). */
    create(workspaceId: string, agent: { name: string; purpose: string }): Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
    start(agentId: string): Promise<Done>;
    /** Whether that agent runs right now, whoever started it. */
    running(agentId: string): boolean;
    /** The Approves not finished yet, on disk ({@link KeptApprove}). `save` ends when they are written. */
    readonly kept: { load(): unknown; save(rows: readonly KeptApprove[]): Promise<void> };
    /** Safe mode: nothing starts by itself. The person's own Try again does. */
    held(): boolean;
    log(line: string): void;
    now?(): number;
}

/** `workspaceId`: its project's open workspace, read once a poll. `n`, `why`: answers that did not reach Tynn. */
interface Waiting { readonly approval: TynnApproval; readonly workspaceId: string; readonly n: number; readonly why: string | null }
/**
 * An approved agent that could not be made or started here, an Approve Tynn could not confirm, or a decision that made
 * nothing: said until the person acts. `approve`: the kept Approve it is about. `asks`: Genie goes on asking Tynn by itself.
 */
interface Left { readonly id: string; readonly workspaceId: string; readonly at: number; readonly title: string; readonly why: string; readonly agent: { name: string; purpose: string } | null; readonly approve: string | null; readonly asks: boolean }

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sentence = (said: string): string => `${said.replace(/\.$/, '')}.`;

export class TynnApprovals {
    #waiting: Waiting[] = [];
    #left: Left[] = [];
    /** Decided here: a list Tynn answered a moment earlier does not bring one back. */
    readonly #decided = new Set<string>();
    readonly #answering = new Set<string>();
    readonly #listeners = new Set<() => void>();
    #credential: string | null = null;
    #refusals = 0;
    #notBefore = 0;
    #ticking = false;
    #said = '[]';
    /** Whether this sign-in's list was read: an outage after that changes nothing, a refusal or another sign-in does. */
    #read = false;
    /** Whether the last list showed all that waits: only then is a request it lacks known to wait no more. */
    #whole = false;
    #kept: readonly KeptApprove[];
    /** Since when Tynn has not confirmed the sign-in on disk; null = it has. */
    #unsureSince: number | null = null;
    #saidCount = 0;

    constructor(private readonly ports: TynnApprovalPorts) {
        const rows = this.#load();
        this.#kept = rows.filter((k) => this.#now() - k.at < KEEP_MS);
        if (this.#kept.length === rows.length) return;
        for (const k of rows) if (!this.#kept.includes(k)) ports.log(`tynn approvals: the Approve of ${k.name} (request ${k.id}) was not finished in ${KEEP_DAYS} days and is let go`);
        // Written, so it is said once and not at every start.
        ports.kept.save(this.#kept).catch((error: unknown) => ports.log(`tynn approvals: ${words(error)}`));
    }

    /** The Approves on disk. What cannot be read is said, and left as it is: an agent approved before may then not start. */
    #load(): KeptApprove[] {
        try {
            const raw = this.ports.kept.load();
            if (!Array.isArray(raw)) throw new Error('it is not a list');
            const rows = readKeptApproves(raw);
            if (rows.length < raw.length) this.ports.log(`tynn approvals: ${raw.length - rows.length} kept Approve(s) with a piece missing left out`);
            return rows;
        } catch (error) {
            this.ports.log(`tynn approvals: the kept Approves could not be read, so an agent approved before may not start: ${words(error)}`);
            return [];
        }
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    items(): DeckItem[] {
        const waiting = this.#waiting.map(({ approval, workspaceId, why, n }) =>
            tynnApprovalItem(approval, { workspaceId, agentId: approval.by === null ? null : this.ports.agentNamed(workspaceId, approval.by)?.id ?? null, exists: this.ports.agentNamed(workspaceId, approval.name) !== null }, why, n));
        // `noNote`: Try again and Dismiss send nothing on, so nobody would read one (Tynn #1203).
        return [...waiting, ...this.#left.map((l): DeckItem => ({
            id: l.id, source: 'agent-question', agentId: null, agentName: 'Tynn', workspaceId: l.workspaceId, title: l.title, why: l.why, noNote: true, blocking: false, priority: 'high', at: l.at,
            answer: { kind: 'inline', options: [...(l.agent || l.approve ? [{ id: TYNN_RETRY, label: 'Try again', tone: 'ok' as const }] : []), { id: TYNN_DISMISS, label: 'Dismiss', tone: 'neutral' }] },
            forwardedFrom: null,
        }))];
    }

    /**
     * Whether this item, not being in `items`, is known not to wait (activity-log-host.ts): Tynn answered this sign-in with its
     * list. From a full list that is known only of what was answered here, and of the notices made here.
     */
    isRead(deckId = ''): boolean {
        return this.#read && (this.#whole || deckId.startsWith(TYNN_NOTICE_DECK_PREFIX) || this.#decided.has(deckId.slice(TYNN_APPROVAL_DECK_PREFIX.length)));
    }

    /**
     * AN APPROVED AGENT SEEN RUNNING IS THE END OF ITS APPROVE, whoever started it (Tynn #1203): its notice and its kept Approve
     * go, so a later start of Genie does not start again what the person has stopped since. Not an Approve Tynn has not
     * confirmed (an agent of that name may have run here before), nor one whose start is on its way from here. `name`: only that
     * agent changed; a session tells of itself many times a second.
     */
    async seen(name?: string): Promise<void> {
        const known = [...this.#left.map((l) => l.agent?.name), ...this.#kept.map((k) => k.name)];
        if (known.length === 0 || (name !== undefined && !known.includes(name))) return;
        const runs = (workspaceId: string | null, agentName: string): boolean => {
            const agent = workspaceId === null ? null : this.ports.agentNamed(workspaceId, agentName);
            return agent !== null && this.ports.running(agent.id);
        };
        const over = new Set(this.#kept.filter((k) => k.approved && !this.#answering.has(k.id) && runs(this.ports.workspaceOf(k.projectId), k.name)).map((k) => k.id));
        this.#left = this.#left.filter((l) => !(l.approve !== null && over.has(l.approve)) && !(l.agent && runs(l.workspaceId, l.agent.name)));
        this.#changed();
        if (over.size === 0) return;
        try { await this.#keep(this.#kept.filter((k) => !over.has(k.id))); }
        catch (error) { this.ports.log(`tynn approvals: ${words(error)}`); }
    }

    /** Reads what waits, and finishes what the person approved. Decides nothing. */
    async tick(): Promise<void> {
        if (this.#ticking) return;
        this.#ticking = true;
        let finish: readonly KeptApprove[] = [];
        try {
            await this.seen();
            const credential = this.ports.tynn.signedIn() ? this.ports.tynn.credentialId() : null;
            if (credential !== this.#credential) { this.#credential = credential; this.#read = false; this.#whole = false; this.#waiting = []; this.#left = []; this.#refusals = 0; this.#notBefore = 0; }
            if (credential !== null) this.#unsureSince = null;
            else if (this.#now() - (this.#unsureSince ??= this.#now()) >= UNCONFIRMED_AFTER_MS) this.#unanswered('Genie is not connected to Tynn right now.');
            if (credential === null || this.#now() < this.#notBefore) return;
            const response = await this.ports.tynn.request(PATH, { method: 'GET' });
            if (credential !== this.#credential) return;
            if (!response.ok) {
                this.#unanswered(`Tynn answered ${response.status}.`, response.status >= 400 && response.status < 500);
                // An outage takes nothing away: what waited still waits. A refusal does: it is not this sign-in's to decide.
                if (response.status < 400 || response.status >= 500) return;
                this.#waiting = [];
                this.#read = false;
                this.#notBefore = this.#now() + Math.min(REFUSED_CAP_MS, REFUSED_FIRST_MS * 2 ** this.#refusals);
                this.#refusals += 1;
                return;
            }
            const body = await response.json();
            const listed = readTynnApprovals(body);
            const { listed: waits, whole } = tynnListReach(body);
            this.#refusals = 0;
            this.#read = true;
            this.#whole = whole;
            const before = new Map(this.#waiting.map((w) => [w.approval.id, w]));
            // Not on a whole list any more = decided on tynn.ai, by someone else, or expired: it leaves. A full one may have left it out: it stays.
            const unseen = whole ? [] : this.#waiting.filter((w) => !waits.has(w.approval.id) && this.ports.workspaceOf(w.approval.projectId) !== null);
            this.#waiting = [...listed.flatMap((approval): Waiting[] => {
                const workspaceId = this.ports.workspaceOf(approval.projectId);
                if (workspaceId === null || this.#decided.has(approval.id)) return [];
                const known = before.get(approval.id);
                // Approved before a restart and still waiting: Tynn never took it, and only the person's press decides.
                const why = known ? known.why : this.#mine().some((k) => k.id === approval.id) ? 'Your approval did not reach Tynn. Answer again.' : null;
                return [{ approval, workspaceId, n: known?.n ?? 0, why }];
            }), ...unseen];
            this.#left = this.#left.filter((l) => !(l.asks && l.approve !== null && waits.has(l.approve)));
            // Known to be decided: Tynn said so before, or its whole list lacks it. Any other that is not listed is only said.
            const settled = (k: KeptApprove): boolean => k.approved === true || (whole && !waits.has(k.id));
            if (!whole) this.#unanswered("Tynn's list does not show every waiting request, and this one is not on it.", false, (k) => !settled(k) && !waits.has(k.id));
            if (!this.ports.held()) finish = this.#mine().filter((k) => settled(k) && !waits.has(k.id) && !this.#left.some((l) => l.approve === k.id && !l.asks));
        } catch (error) {
            this.ports.log(`tynn approvals: not read: ${words(error)}`);
            this.#unanswered(sentence(`Genie could not reach Tynn: ${words(error)}`));
        } finally {
            this.#ticking = false;
            this.#changed();
        }
        await Promise.all(finish.map((kept) => this.#confirm(kept)));
    }

    /** Whether `itemId` is a request still to be decided (the note of an answer goes to the agent that asked). */
    isWaiting(itemId: string): boolean { return this.#find(itemId) !== undefined; }

    /** THE PERSON'S ANSWER, from their Deck (deck-answer.ts, the only caller). A refusal is thrown in words. */
    async answer(itemId: string, optionId: string, note: string): Promise<void> {
        const left = this.#left.find((l) => l.id === itemId);
        if (left) {
            const kept = this.#kept.find((k) => k.id === left.approve);
            if (optionId === TYNN_RETRY && kept && this.#answering.has(kept.id)) throw new Error('Genie is already asking Tynn about this one.');
            // Put away: it is not asked about or started any more, also after a restart.
            if (optionId !== TYNN_RETRY && kept) await this.#forget(kept.id);
            this.#left = this.#left.filter((l) => l !== left);
            this.#changed();
            if (optionId !== TYNN_RETRY) return;
            if (left.agent) {
                // Being started: a list read meanwhile does not start it again.
                if (left.approve !== null) this.#answering.add(left.approve);
                try { await this.#run(left.workspaceId, left.agent, left.approve); } finally { if (left.approve !== null) this.#answering.delete(left.approve); }
            }
            else if (kept) await this.#confirm(kept);
            return;
        }
        const waiting = this.#find(itemId);
        if (!waiting) throw new Error(DECK_ITEM_GONE);
        if (optionId !== TYNN_APPROVE && optionId !== TYNN_DECLINE) throw new Error(`${optionId} is not an answer to this request`);
        const { approval, workspaceId } = waiting;
        if (this.#answering.has(approval.id)) throw new Error('Your answer to this request is already on its way to Tynn.');
        this.#answering.add(approval.id);
        try {
            const approve = optionId === TYNN_APPROVE;
            const done = await this.#decide(approval, approve, note);
            this.#decided.add(approval.id);
            this.#drop(approval.id);
            // Decided, so it leaves every Deck now, not when its agent has started (Tynn #1255).
            this.#changed();
            if (approve) await this.#carryOut(workspaceId, approval, done);
            else if (done.status === 'executed') this.#say(workspaceId, `${approval.name} was not declined`, 'It was already approved on tynn.ai.');
        } finally {
            this.#answering.delete(approval.id);
            this.#changed();
        }
    }

    async #decide(approval: TynnApproval, approve: boolean, note: string): Promise<Decided> {
        // Nothing is known to be decided: the item stays, says why, and can be answered again (Tynn answers a repeat as it stands).
        const again = (why: string): never => {
            this.#waiting = this.#waiting.map((w) => (w.approval.id === approval.id ? { ...w, why, n: w.n + 1 } : w));
            throw new Error(why);
        };
        const person = this.ports.tynn.person();
        try {
            // On disk before it is sent, whatever becomes of the answer or of Genie.
            if (approve && person !== null) await this.#keep([...this.#kept.filter((k) => k.id !== approval.id), { id: approval.id, digest: approval.digest, projectId: approval.projectId, name: approval.name, person, at: this.#now() }]);
            else await this.#forget(approval.id);
        } catch (error) {
            return again(`Genie could not write your answer down, so nothing was sent: ${words(error)}. Answer again.`);
        }
        const reply = await this.#send(approval, approve, note);
        if (reply.decided) return reply.decided;
        if (refused(reply.status)) await this.#forget(approval.id).catch((error: unknown) => this.ports.log(`tynn approvals: ${words(error)}`));
        if (reply.status === 404) { this.#drop(approval.id); throw new Error(DECK_ITEM_GONE); }
        return again(reply.status === null ? `Genie could not reach Tynn, so your answer may not have arrived: ${reply.why}. Answer again.` : `Tynn did not take your answer (${reply.status}). Answer again.`);
    }

    /** One answer sent to Tynn, to the request exactly as it was read (its digest). */
    async #send(approval: { readonly id: string; readonly digest: string }, approve: boolean, note: string): Promise<Reply> {
        let response: Answer;
        try {
            response = await this.ports.tynn.request(`${PATH}/${encodeURIComponent(approval.id)}/${approve ? 'approve' : 'reject'}`,
                { method: 'POST', body: { digest: approval.digest, ...(!approve && note !== '' ? { reason: note } : {}) } });
        } catch (error) {
            return { decided: null, status: null, why: words(error) };
        }
        const body = (await response.json().catch(() => null)) as { approval?: { status?: unknown; error?: unknown; agent?: { name?: unknown; purpose?: unknown } | null } } | null;
        const status = body?.approval?.status;
        if (!response.ok || typeof status !== 'string' || status === 'pending') return { decided: null, status: response.status, why: `Tynn answered ${response.status}` };
        const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
        const name = str(body?.approval?.agent?.name);
        return { decided: { status, error: str(body?.approval?.error), agent: name === null ? null : { name, purpose: str(body?.approval?.agent?.purpose) ?? '' } } };
    }

    /**
     * WHAT BECAME OF AN APPROVE NOT KNOWN TO HAVE ARRIVED: the same answer once more. By itself only for a request known to be
     * decided (`tick`), where the repeat changes nothing; or the person pressed Try again. Tynn says how it stands, and an
     * approved agent is started.
     */
    async #confirm(kept: KeptApprove): Promise<void> {
        const workspaceId = this.ports.workspaceOf(kept.projectId);
        if (workspaceId === null || this.#answering.has(kept.id)) return;
        this.#answering.add(kept.id);
        try {
            const reply = await this.#send(kept, true, '');
            // Put away, or declined, while Tynn was asked: nothing is started.
            if (!this.#kept.some((k) => k.id === kept.id)) return;
            if (!reply.decided) {
                this.#unconfirmed(kept, workspaceId, refused(reply.status) ? 'Tynn does not say what became of it: the request is no longer yours to answer.' : sentence(reply.status === null ? `Genie could not reach Tynn: ${reply.why}` : reply.why), !refused(reply.status));
                return;
            }
            this.#decided.add(kept.id);
            this.#drop(kept.id);
            this.#left = this.#left.filter((l) => l.approve !== kept.id);
            await this.#carryOut(workspaceId, kept, reply.decided);
        } finally {
            this.#answering.delete(kept.id);
            this.#changed();
        }
    }

    /** Tynn's word on an approved request: its agent is run, or why there is none is said. */
    async #carryOut(workspaceId: string, approval: { readonly id: string; readonly name: string }, done: Decided): Promise<void> {
        if (done.status === 'executed' && done.agent) return this.#run(workspaceId, done.agent, approval.id);
        await this.#forget(approval.id).catch((error: unknown) => this.ports.log(`tynn approvals: ${words(error)}`));
        if (done.status === 'executed') this.#say(workspaceId, `${approval.name} was not started`, 'It was approved, but it has been removed in Tynn since.');
        else this.#say(workspaceId, `${approval.name} was not created`, done.status === 'rejected' ? 'It was already declined on tynn.ai.' : done.error ?? `Tynn says the request is ${done.status}.`);
    }

    /** The kept Approves of the person signed in now. */
    #mine(): readonly KeptApprove[] {
        const person = this.ports.tynn.person();
        return person === null ? [] : this.#kept.filter((k) => k.person === person);
    }

    /** Tynn's list was not read, or does not show all (`which`): what the person approved is not lost, so each one that is not on the Deck as waiting is said. */
    #unanswered(why: string, refusal = false, which: (kept: KeptApprove) => boolean = () => true): void {
        for (const kept of this.#mine().filter(which)) {
            const workspaceId = this.ports.workspaceOf(kept.projectId);
            if (workspaceId === null || this.#answering.has(kept.id) || (!refusal && this.#waiting.some((w) => w.approval.id === kept.id)) || this.#left.some((l) => l.approve === kept.id && !l.asks)) continue;
            this.#unconfirmed(kept, workspaceId, why, true);
        }
    }

    /** Said once, and kept the same while Genie goes on asking, so it is one notice and its buttons stay live. */
    #unconfirmed(kept: KeptApprove, workspaceId: string, why: string, asks: boolean): void {
        const said = this.#left.find((l) => l.approve === kept.id);
        const text = asks ? `${why} It starts by itself once Tynn confirms it, or try again now.` : why;
        if (said) this.#left = this.#left.map((l) => (l === said ? { ...l, why: text, asks } : l));
        else this.#say(workspaceId, `Genie cannot confirm yet that ${kept.name} was approved`, text, null, kept.id, asks);
        this.#changed();
    }

    async #keep(rows: readonly KeptApprove[]): Promise<void> {
        const before = this.#kept;
        this.#kept = rows;
        try { await this.ports.kept.save(rows); }
        catch (error) { if (this.#kept === rows) this.#kept = before; throw error; }
    }

    async #forget(id: string): Promise<void> {
        if (this.#kept.some((k) => k.id === id)) await this.#keep(this.#kept.filter((k) => k.id !== id));
    }

    /** The rest of an approval: the agent of exactly that name, made here when there is none, and started. `approve`: its kept Approve, over now. */
    async #run(workspaceId: string, agent: { name: string; purpose: string }, approve: string | null): Promise<void> {
        const done = await this.#start(workspaceId, agent).catch((error: unknown): Done => ({ ok: false, reason: words(error) }));
        if (!done.ok) { this.#say(workspaceId, `${agent.name} is approved in Tynn, but it is not running here`, done.reason, agent, approve); await this.#approved(approve); return; }
        // Not running yet, and lost if Genie quits now: its Approve stays, and the next list read sees whether it runs.
        if (done.held) { this.ports.log(`tynn approvals: ${agent.name} approved; it starts once its CLI is ready`); await this.#approved(approve); return; }
        this.ports.log(`tynn approvals: ${agent.name} approved and started`);
        if (approve !== null) await this.#forget(approve).catch((error: unknown) => this.ports.log(`tynn approvals: ${words(error)}`));
    }

    /** Its Approve stays, now known to be taken: its agent seen running ends it (`seen`), also after a restart. */
    async #approved(id: string | null): Promise<void> {
        if (!this.#kept.some((k) => k.id === id && !k.approved)) return;
        try { await this.#keep(this.#kept.map((k) => (k.id === id ? { ...k, approved: true as const } : k))); }
        catch (error) { this.ports.log(`tynn approvals: ${words(error)}`); }
    }

    async #start(workspaceId: string, agent: { name: string; purpose: string }): Promise<Done> {
        const own = this.ports.agentNamed(workspaceId, agent.name);
        const made = own ? { ok: true as const, id: own.id } : await this.ports.create(workspaceId, agent);
        if (made.ok) return this.ports.start(made.id);
        // The agent that asked may have made it a moment earlier (createAgent, once Tynn says it is approved).
        const theirs = this.ports.agentNamed(workspaceId, agent.name);
        return theirs ? this.ports.start(theirs.id) : made;
    }

    #say(workspaceId: string, title: string, why: string, agent: Left['agent'] = null, approve: string | null = null, asks = false): void {
        this.#left = [...this.#left, { id: `${TYNN_NOTICE_DECK_PREFIX}${agent?.name ?? ''}_${this.#now()}_${(this.#saidCount += 1)}`, workspaceId, at: this.#now(), title, why, agent, approve, asks }];
        this.#changed();
    }

    #drop(id: string): void { this.#waiting = this.#waiting.filter((w) => w.approval.id !== id); }

    #find(itemId: string): Waiting | undefined {
        return this.#waiting.find((w) => itemId === `${TYNN_APPROVAL_DECK_PREFIX}${w.approval.id}${w.n > 0 ? `_${w.n}` : ''}`);
    }

    #now(): number { return (this.ports.now ?? Date.now)(); }

    #changed(): void {
        const now = JSON.stringify([this.#waiting, this.#left, this.#read, this.#whole]);
        if (now === this.#said) return;
        this.#said = now;
        for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change announces again */ } }
    }
}

/** The kept file: none is nothing kept; one that cannot be read or parsed throws. */
export function readKeptFile(file: string): unknown {
    let text: string;
    try { text = readFileSync(file, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    return JSON.parse(text);
}

/** Asks at once, then every half minute and whenever the sign-in changes. */
export function startTynnApprovals(approvals: TynnApprovals, onAccountChange: (listener: () => void) => () => void): { stop(): void } {
    const poll = (): void => { void approvals.tick(); };
    const timer = setInterval(poll, POLL_MS);
    timer.unref?.();
    const off = onAccountChange(poll);
    poll();
    return { stop: () => { clearInterval(timer); off(); } };
}
