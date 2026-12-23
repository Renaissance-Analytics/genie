import type { DeckItem } from '../core/deck.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import { readTynnApprovals, TYNN_APPROVAL_DECK_PREFIX, TYNN_APPROVE, TYNN_DECLINE, TYNN_DISMISS, TYNN_RETRY, tynnApprovalItem, type KeptApprove, type TynnApproval } from '../core/tynn-approvals.js';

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
 *  - Nothing here decides on a timer, at a quit, or when an item leaves: `tick` only reads.
 */

const POLL_MS = 30_000;
/** Tynn answers what it refuses with a 404: not asked again every half minute, but from 2 min, doubling to an hour. */
const REFUSED_FIRST_MS = 2 * 60_000;
const REFUSED_CAP_MS = 60 * 60_000;
const PATH = '/api/v1/me/approvals';

type Answer = { ok: boolean; status: number; json(): Promise<unknown> };
type Done = { ok: true; held?: true } | { ok: false; reason: string };

export interface TynnApprovalPorts {
    readonly tynn: {
        signedIn(): boolean;
        /** Which sign-in it is (never the secret): a new one starts over. */
        credentialId(): string | null;
        person(): string | null;
        request(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Answer>;
    };
    /** The open workspace of a Tynn project, or null: a request for a project that is not open here is not shown here. */
    workspaceOf(projectId: string): string | null;
    agentNamed(workspaceId: string, name: string): { readonly id: string } | null;
    /** Add agent, and Start: the person's own (project.json, AGENT.md, the registry; the session). */
    create(workspaceId: string, agent: { name: string; purpose: string }): Promise<{ ok: true; id: string } | { ok: false; reason: string }>;
    start(agentId: string): Promise<Done>;
    readonly kept: { load(): unknown; save(rows: readonly KeptApprove[]): Promise<void> };
    held(): boolean;
    log(line: string): void;
    now?(): number;
}

/** `workspaceId`: its project's open workspace, read once a poll. `n`, `why`: answers that did not reach Tynn. */
interface Waiting { readonly approval: TynnApproval; readonly workspaceId: string; readonly n: number; readonly why: string | null }
/** An approved agent that could not be made or started here, or a decision that made nothing: said until the person acts. */
interface Left { readonly id: string; readonly workspaceId: string; readonly at: number; readonly title: string; readonly why: string; readonly agent: { name: string; purpose: string } | null }

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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

    constructor(private readonly ports: TynnApprovalPorts) {}

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    items(): DeckItem[] {
        const waiting = this.#waiting.map(({ approval, workspaceId, why, n }) =>
            tynnApprovalItem(approval, { workspaceId, agentId: approval.by === null ? null : this.ports.agentNamed(workspaceId, approval.by)?.id ?? null }, why, n));
        return [...waiting, ...this.#left.map((l): DeckItem => ({
            id: l.id, source: 'agent-question', agentId: null, agentName: 'Tynn', workspaceId: l.workspaceId, title: l.title, why: l.why, blocking: false, priority: 'high', at: l.at,
            answer: { kind: 'inline', options: [...(l.agent ? [{ id: TYNN_RETRY, label: 'Try again', tone: 'ok' as const }] : []), { id: TYNN_DISMISS, label: 'Dismiss', tone: 'neutral' }] },
            forwardedFrom: null,
        }))];
    }

    /** Whether what is not in `items` is known not to wait (activity-log-host.ts): Tynn answered this sign-in with its list. */
    isRead(): boolean { return this.#read; }

    /** Reads what waits. Decides nothing. */
    async tick(): Promise<void> {
        if (this.#ticking) return;
        this.#ticking = true;
        try {
            const credential = this.ports.tynn.signedIn() ? this.ports.tynn.credentialId() : null;
            if (credential !== this.#credential) { this.#credential = credential; this.#read = false; this.#waiting = []; this.#left = []; this.#refusals = 0; this.#notBefore = 0; }
            if (credential === null || this.#now() < this.#notBefore) return;
            const response = await this.ports.tynn.request(PATH, { method: 'GET' });
            if (credential !== this.#credential) return;
            if (!response.ok) {
                // An outage takes nothing away: what waited still waits. A refusal does: it is not this sign-in's to decide.
                if (response.status < 400 || response.status >= 500) return;
                this.#waiting = [];
                this.#read = false;
                this.#notBefore = this.#now() + Math.min(REFUSED_CAP_MS, REFUSED_FIRST_MS * 2 ** this.#refusals);
                this.#refusals += 1;
                return;
            }
            const listed = readTynnApprovals(await response.json());
            this.#refusals = 0;
            this.#read = true;
            const before = new Map(this.#waiting.map((w) => [w.approval.id, w]));
            // Not listed any more = decided on tynn.ai, by someone else, or expired: it leaves.
            this.#waiting = listed.flatMap((approval): Waiting[] => {
                const workspaceId = this.ports.workspaceOf(approval.projectId);
                if (workspaceId === null || this.#decided.has(approval.id)) return [];
                const known = before.get(approval.id);
                return [{ approval, workspaceId, n: known?.n ?? 0, why: known?.why ?? null }];
            });
        } catch (error) {
            this.ports.log(`tynn approvals: not read: ${words(error)}`);
        } finally {
            this.#ticking = false;
            this.#changed();
        }
    }

    /** Whether `itemId` is a request still to be decided (the note of an answer goes to the agent that asked). */
    isWaiting(itemId: string): boolean { return this.#find(itemId) !== undefined; }

    /** THE PERSON'S ANSWER, from their Deck (deck-answer.ts, the only caller). A refusal is thrown in words. */
    async answer(itemId: string, optionId: string, note: string): Promise<void> {
        const left = this.#left.find((l) => l.id === itemId);
        if (left) {
            this.#left = this.#left.filter((l) => l !== left);
            this.#changed();
            if (optionId === TYNN_RETRY && left.agent) await this.#run(left.workspaceId, left.agent);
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
            if (done.status === 'executed') {
                if (approve) await this.#run(workspaceId, { name: done.name ?? approval.name, purpose: done.purpose ?? '' });
                else this.#say(workspaceId, `${approval.name} was not declined`, 'It was already approved on tynn.ai.');
            } else if (approve) {
                this.#say(workspaceId, `${approval.name} was not created`, done.status === 'rejected' ? 'It was already declined on tynn.ai.' : done.error ?? `Tynn says the request is ${done.status}.`);
            }
        } finally {
            this.#answering.delete(approval.id);
            this.#changed();
        }
    }

    async #decide(approval: TynnApproval, approve: boolean, note: string): Promise<{ status: string; error: string | null; name: string | null; purpose: string | null }> {
        // Nothing is known to be decided: the item stays, says why, and can be answered again (Tynn answers a repeat as it stands).
        const again = (why: string): never => {
            this.#waiting = this.#waiting.map((w) => (w.approval.id === approval.id ? { ...w, why, n: w.n + 1 } : w));
            throw new Error(why);
        };
        let response: Answer;
        try {
            response = await this.ports.tynn.request(`${PATH}/${encodeURIComponent(approval.id)}/${approve ? 'approve' : 'reject'}`,
                { method: 'POST', body: { digest: approval.digest, ...(!approve && note !== '' ? { reason: note } : {}) } });
        } catch (error) {
            return again(`Genie could not reach Tynn, so your answer may not have arrived: ${words(error)}. Answer again.`);
        }
        if (response.status === 404) { this.#drop(approval.id); throw new Error(DECK_ITEM_GONE); }
        const body = (await response.json().catch(() => null)) as { approval?: { status?: unknown; error?: unknown; agent?: { name?: unknown; purpose?: unknown } | null } } | null;
        const status = body?.approval?.status;
        if (!response.ok || typeof status !== 'string' || status === 'pending') return again(`Tynn did not take your answer (${response.status}). Answer again.`);
        const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
        return { status, error: str(body?.approval?.error), name: str(body?.approval?.agent?.name), purpose: str(body?.approval?.agent?.purpose) };
    }

    /** The rest of an approval: the agent of exactly that name, made here when there is none, and started. */
    async #run(workspaceId: string, agent: { name: string; purpose: string }): Promise<void> {
        const done = await this.#start(workspaceId, agent).catch((error: unknown): Done => ({ ok: false, reason: words(error) }));
        if (done.ok) { this.ports.log(`tynn approvals: ${agent.name} approved and started`); return; }
        this.#say(workspaceId, `${agent.name} is approved in Tynn, but it is not running here`, done.reason, agent);
    }

    async #start(workspaceId: string, agent: { name: string; purpose: string }): Promise<Done> {
        const own = this.ports.agentNamed(workspaceId, agent.name);
        const made = own ? { ok: true as const, id: own.id } : await this.ports.create(workspaceId, agent);
        if (made.ok) return this.ports.start(made.id);
        // The agent that asked may have made it a moment earlier (createAgent, once Tynn says it is approved).
        const theirs = this.ports.agentNamed(workspaceId, agent.name);
        return theirs ? this.ports.start(theirs.id) : made;
    }

    #say(workspaceId: string, title: string, why: string, agent: Left['agent'] = null): void {
        this.#left = [...this.#left, { id: `${TYNN_APPROVAL_DECK_PREFIX}left_${agent?.name ?? ''}_${this.#now()}_${this.#left.length}`, workspaceId, at: this.#now(), title, why, agent }];
        this.#changed();
    }

    #drop(id: string): void { this.#waiting = this.#waiting.filter((w) => w.approval.id !== id); }

    #find(itemId: string): Waiting | undefined {
        return this.#waiting.find((w) => itemId === `${TYNN_APPROVAL_DECK_PREFIX}${w.approval.id}${w.n > 0 ? `_${w.n}` : ''}`);
    }

    #now(): number { return (this.ports.now ?? Date.now)(); }

    #changed(): void {
        const now = JSON.stringify([this.#waiting, this.#left, this.#read]);
        if (now === this.#said) return;
        this.#said = now;
        for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change announces again */ } }
    }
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
