import { readFile, stat } from 'node:fs/promises';
import type { Question } from '../core/attention.js';
import type { AnsweredBy } from '../core/compliance/profile.js';
import type { RunEnd } from '../core/compliance/runs.js';
import type { ComplianceScope } from '../core/compliance/scope.js';
import { fileOf } from '../core/compliance/review-steps.js';
import { answersOn, cardOf, foundIn, ON_A_CARD, toAsk, type ToAsk } from '../core/compliance/which-apply.js';
import type { AgentId } from '../core/identity.js';
import type { AttentionStore, QuestionLeft } from './attention-store.js';
import type { ComplianceHost } from './compliance-host.js';
import type { Settled, WriteOutcome } from './compliance-files.js';
import { writeJsonAtomic } from './store.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * WHAT "WHICH OBLIGATIONS APPLY" DOES WITH WHAT IT FOUND (Tynn #515). What the repo's code shows is written into the profile as
 * an agent's answer. The rest is asked of the person, in Genie's questions: four at a time, and the next four once those are
 * answered. Putting one aside ends the asking; what is open stays open in the workspace's Compliance tab.
 *
 * AN ANSWER IS WRITTEN AS WHOSE IT IS, and only to the questions Genie asked. A card is asked in the agent's name, so that agent
 * can rewrite it: it is kept here as it was asked, and an answer to anything else is not written.
 *
 * Every write goes through ComplianceHost, so where git would commit the file it waits for a person first (Tynn #511). The
 * cards are on disk: an answer given just before Genie stopped is written at the next start.
 */
export interface AskingFor {
    readonly id: string;
    readonly name: string;
}

export interface ComplianceAskingPorts {
    readonly compliance: Pick<ComplianceHost, 'scope' | 'fill' | 'answer'>;
    readonly folderOf: (workspaceId: string) => string | null;
    readonly attention: Pick<AttentionStore, 'ask' | 'asked' | 'pending' | 'withdraw' | 'onLeave'>;
    /** Mail to the agent, when an answer could not be written. */
    readonly tell: (agentId: string, text: string) => Promise<void>;
    /** Null keeps the cards for this run only. */
    readonly file: string | null;
    readonly log?: (line: string) => void;
}

/** How the saving went: for the history (Tynn #520), and in words for the agent that ran it. */
export interface Handed {
    readonly end: RunEnd;
    readonly told: string;
}
type Answers = Extract<RunEnd, { kind: 'answers' }>;
const nothing = (reason: string): Handed => ({ end: { kind: 'no_report', reason }, told: reason });

/** A card that waits, by the question's id. */
interface Waiting {
    readonly workspaceId: string;
    readonly agent: AskingFor;
    readonly ids: readonly string[];
    readonly card: readonly Question[];
    readonly rest: readonly ToAsk[];
}

const isText = (v: unknown): v is string => typeof v === 'string';
function waitingOf(raw: unknown): Map<string, Waiting> {
    const entries = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw as Record<string, Partial<Waiting> | null>) : [];
    return new Map(entries.flatMap(([id, w]): [string, Waiting][] => (isText(w?.workspaceId) && isText(w.agent?.id) && isText(w.agent.name) && Array.isArray(w.ids) && w.ids.every(isText)
        && Array.isArray(w.card) && Array.isArray(w.rest) && w.rest.every((r) => isText(r?.id) && isText(r.told)) ? [[id, w as Waiting]] : [])));
}

const openIn = (scope: ComplianceScope): ReadonlySet<string> => new Set(scope.obligations.flatMap((o) => o.open.map((q) => q.question_id as string)));

export class ComplianceAsking {
    readonly #ports: ComplianceAskingPorts;
    #cards: Map<string, Waiting> | null = null;
    #turn: Promise<unknown> = Promise.resolve();

    constructor(ports: ComplianceAskingPorts) {
        this.#ports = ports;
        ports.attention.onLeave((id, outcome) => { void this.#inTurn(() => this.#left(id, outcome)).catch((error: unknown) => this.#failed('go on', error)); });
    }

    /** Why there is nothing to run for here, or null. */
    async refusal(workspaceId: string): Promise<string | null> {
        const now = await this.#open(workspaceId);
        if (!now.ok) return now.reason;
        return now.open.size === 0 ? 'Every question about what applies here is answered. A person can change an answer in the workspace’s Compliance tab.' : null;
    }

    /**
     * What a run found: saved, and the rest asked. The agent hears how a write that waited ended only if it ran it (`by`);
     * `later` hears it for the history, once it did.
     */
    save(workspaceId: string, given: unknown, agent: AskingFor, by: AnsweredBy, later: (end: RunEnd) => void = () => undefined): Promise<Handed> {
        return this.#inTurn(async () => {
            let end: Answers | null = null, was: Parameters<Settled>[0] | null = null;
            const after = (base: Answers, how: Parameters<Settled>[0]): Answers => (how === 'dropped' ? { ...base, not_saved: 'A person chose not to save that.' } : 'refused' in how ? { ...base, not_saved: how.refused } : base);
            const settled: Settled = (how) => { was = how; if (end !== null) later(after(end, how)); };
            let waits = false;
            const read = foundIn(given);
            if (read === null) return nothing('What came back is not a list of findings. Nothing was saved, and nobody was asked.');
            const now = await this.#open(workspaceId);
            if (!now.ok) return nothing(now.reason);
            const found = new Map<string, readonly string[]>();
            for (const { id, rests_on } of read.about) {
                if (!now.open.has(id)) continue;
                const there: string[] = [];
                for (const where of rests_on) if (await this.#isThere(workspaceId, where)) there.push(where);
                if (there.length > 0) found.set(id, there);
            }
            const says: string[] = [];
            if (found.size > 0) {
                const saved = await this.#ports.compliance.fill(workspaceId, found, by === 'agent' ? agent.id : null, settled);
                waits = !saved.ok && saved.held !== undefined;
                if (!saved.ok && saved.held === undefined) return nothing(saved.reason);
                says.push(`The repo's code shows a yes to ${[...found.keys()].join(', ')}. ${saved.ok ? `That is saved in ${saved.path}, as an agent's answer.` : saved.reason}`);
            } else says.push('The repo alone answers none of the questions.');
            await this.#putAway(workspaceId);
            const rest = toAsk(new Set([...now.open].filter((id) => !found.has(id))), read.about);
            await this.#ask(workspaceId, agent, rest);
            if (rest.length > 0) says.push(`${rest.length} ${rest.length === 1 ? 'question is' : 'questions are'} for the person. Genie asks them, ${ON_A_CARD} at a time: do not ask or answer them yourself.`);
            if (read.unused > 0) says.push(`${read.unused} of the findings could not be used.`);
            says.push('`applies` of the `compliance` tool says what concerns this workspace, as far as it is answered.');
            end = { kind: 'answers', found: found.size, asked: rest.length };
            // The person may have chosen while the rest was being asked.
            return { end: !waits ? end : was === null ? { ...end, waits: true } : after(end, was), told: says.join(' ') };
        });
    }

    /** At the host's start: what left while nobody listened. */
    resume(): Promise<void> {
        return this.#inTurn(async () => {
            const pending = new Set(this.#ports.attention.pending().map((q) => q.id));
            for (const id of [...(await this.#read()).keys()].filter((q) => !pending.has(q))) {
                const was = this.#ports.attention.asked(id);
                await this.#left(id, was?.outcome === 'answered' ? { kind: 'answered', answer: { selections: was.selections, note: '', ...(was.by ? { by: was.by } : {}) } } : { kind: 'withdrawn' });
            }
        });
    }

    async #left(id: string, outcome: QuestionLeft): Promise<void> {
        const cards = await this.#read(), card = cards.get(id);
        if (!card) return;
        try {
            if (outcome.kind === 'answered' && await this.#write(id, card, outcome.answer.selections, outcome.answer.by ?? 'person')) {
                const now = await this.#open(card.workspaceId);
                if (now.ok) await this.#ask(card.workspaceId, card.agent, card.rest.filter((r) => now.open.has(r.id)));
            }
        } finally {
            // Last, so that an answer Genie stopped under is written at the next start.
            cards.delete(id);
            await this.#keep();
        }
    }

    /** Writes what was answered. Whether to go on asking. */
    async #write(id: string, { workspaceId, agent, ids, card }: Waiting, selections: readonly (readonly string[])[], by: 'person' | 'guest'): Promise<boolean> {
        const answers = answersOn(ids, selections);
        const same = JSON.stringify(this.#ports.attention.asked(id)?.questions) === JSON.stringify(card);
        if (same && Object.keys(answers).length === 0) return true;
        const done: WriteOutcome = !same ? { ok: false, reason: 'The question was rewritten after Genie asked it. Nothing was saved.' }
            : await this.#ports.compliance.answer(workspaceId, answers, by).catch((error: unknown) => { this.#failed('save an answer', error); return { ok: false as const, reason: 'Genie could not write it. The questions are still open.' }; });
        // One that waits for a person is kept.
        if (done.ok || done.held !== undefined) return true;
        await this.#ports.tell(agent.id, `Genie: what was answered about ${ids.join(', ')} could not be saved. ${done.reason}`).catch((error: unknown) => this.#failed('say so', error));
        return false;
    }

    async #ask(workspaceId: string, agent: AskingFor, questions: readonly ToAsk[]): Promise<void> {
        if (questions.length === 0) return;
        const now = questions.slice(0, ON_A_CARD), card = cardOf(now);
        const { questionId } = await this.#ports.attention.ask({ agentId: agent.id as AgentId, agentName: agent.name, workspaceId, questions: card }, { userActive: false });
        (await this.#read()).set(questionId, { workspaceId, agent, ids: now.map((q) => q.id), card, rest: questions.slice(ON_A_CARD) });
        await this.#keep();
    }

    /** An earlier run's card: this run asks what is still open. */
    async #putAway(workspaceId: string): Promise<void> {
        const cards = await this.#read();
        for (const [id, card] of [...cards]) {
            if (card.workspaceId !== workspaceId) continue;
            cards.delete(id);
            await this.#ports.attention.withdraw({ agentId: card.agent.id as AgentId, workspaceId }, id).catch(() => undefined);
        }
    }

    async #open(workspaceId: string): Promise<{ readonly ok: true; readonly open: ReadonlySet<string> } | { readonly ok: false; readonly reason: string }> {
        const found = await this.#ports.compliance.scope(workspaceId);
        if (!found.ok) return found;
        const { profile } = found.scope;
        return profile.state === 'not_known' ? { ok: false, reason: profile.reason } : { ok: true, open: openIn(found.scope) };
    }

    async #isThere(workspaceId: string, where: string): Promise<boolean> {
        const folder = this.#ports.folderOf(workspaceId);
        if (folder === null) return false;
        try { return (await stat(confinePathSync(folder, fileOf(where), 'it was not looked at'))).isFile(); } catch { return false; }
    }

    async #read(): Promise<Map<string, Waiting>> {
        if (this.#cards === null) {
            let raw: unknown = null;
            if (this.#ports.file !== null) try { raw = JSON.parse(await readFile(this.#ports.file, 'utf8')); } catch { /* none that can be known */ }
            this.#cards = waitingOf(raw);
        }
        return this.#cards;
    }

    async #keep(): Promise<void> {
        if (this.#ports.file !== null) await writeJsonAtomic(this.#ports.file, Object.fromEntries(await this.#read())).catch((error: unknown) => this.#failed('be kept', error));
    }

    #failed(what: string, error: unknown): void { this.#ports.log?.(`compliance questions: could not ${what}: ${error instanceof Error ? error.name : typeof error}`); }

    #inTurn<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#turn.then(run);
        this.#turn = mine.catch(() => undefined);
        return mine;
    }
}
