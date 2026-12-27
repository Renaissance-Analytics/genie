import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNCIL_APPROVE, councilAskRequest, isCouncilAsk } from '../core/council-deck.js';
import type { CouncilMail } from '../core/council-mail.js';
import { COUNCIL_CLOSE, askWith, askedRules, councilAskItem, councilAskOf, type AskFace, type CouncilAsk, type CouncilAskInput } from '../core/council-request.js';
import { choose, weightsTold, type Chosen } from '../core/council-weights.js';
import { CouncilError, generateKey, signRecord } from '../core/council/index.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import type { DeckItem } from '../core/deck.js';
import { secretIn, type EnvValues } from '../core/secret-scan.js';
import { flagsIn, heldBack, type Me } from './council-desk.js';
import { councilSlug, type CouncilOwner } from './council-store.js';
import type { CouncilPlan } from './council-maker.js';
import { noteRefusal } from './council-notices.js';
import { runtimeDir } from './paths.js';
import { writeJsonAtomic } from './store.js';

/**
 * THE COUNCILS AGENTS ASK FOR (Tynn #867 part 2). An agent asks with the `council` tool; the person approves it on the Deck,
 * or not, and only `answer` makes one (its caller is the Deck's own answer, as council-notices.ts's is).
 *
 * KEPT IN A FILE OF ITS OWN, not in the councils' store: with no council here there is no store and no key, and asking for
 * one makes neither. What is approved is read from here again, and refused unless it is the card that was shown.
 */
export interface CouncilRequestPorts {
    readonly home: string;
    owner(): CouncilOwner;
    /** An agent as the person knows it, one in a hibernated workspace too; null when it is gone. */
    agent(id: string): { readonly name: string; readonly workspaceId: string } | null;
    /** The one agent this name, address or id means; throws a refusal in words. */
    find(named: string): { readonly id: string; readonly name: string };
    /** The workspaces by the name in their address. */
    slugs(): ReadonlyMap<string, string>;
    env(workspaceId: string): Promise<EnvValues>;
    /** Why the councils stand still, or null. */
    stopped(): string | null;
    /** What this agent asked for already in a council that is there, by its name (council-changes.ts). */
    waiting?(agent: string): string | null;
    make(plan: CouncilPlan): Promise<{ readonly council: { readonly id: string; readonly name: string; readonly slug: string }; readonly failed: readonly string[] }>;
    send(mail: CouncilMail & { readonly to: string; readonly key: string }): Promise<void>;
    log(line: string): void;
    now?(): number;
}

interface Ended { readonly weights?: ReturnType<typeof weightsTold>; readonly council: { readonly id: string; readonly name: string } | null; readonly note: string; readonly failed: readonly string[]; /** Genie stopped while it was making it. */ readonly unfinished?: true }
interface Kept {
    readonly id: string; readonly at: number; readonly asker: { readonly id: string; readonly name: string }; readonly ask: CouncilAsk;
    /** The vote weights the person chose on the card (Tynn #1288); `ask` stays what was asked. */
    chosen?: Chosen;
    /** `making`: it was approved. Still so after a restart, nobody knows how far it came. */
    state: 'waiting' | 'making' | 'ended';
    /** How it ended, until the agent has been told. */
    ended?: Ended;
}

/** Waiting for the person at once, from all agents; each agent has one. */
const AT_MOST = 20;
const CHANGED = 'This has changed since you read it. Read it again, then answer.';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class CouncilRequests {
    readonly #p: CouncilRequestPorts;
    readonly #file: string;
    #kept: Kept[];
    readonly #held = new Map<string, string | null>();
    readonly #failed = new Map<string, { readonly n: number; readonly why: string }>();
    readonly #making = new Set<string>();
    readonly #listeners = new Set<() => void>();
    #said = '[]';
    #telling: Promise<void> = Promise.resolve();

    constructor(ports: CouncilRequestPorts) {
        this.#p = ports;
        this.#file = join(runtimeDir(ports.home), 'council-requests.json');
        this.#kept = this.#read();
    }

    #read(): Kept[] {
        let text: string;
        try { text = readFileSync(this.#file, 'utf8'); } catch { return []; }
        try {
            const kept: unknown = JSON.parse(text);
            return Array.isArray(kept) ? (kept as Kept[]).filter((k) => typeof k?.id === 'string' && typeof k.asker?.id === 'string' && Array.isArray(k.ask?.members)) : [];
        } catch (error) { this.#p.log(`the councils agents asked for could not be read, so they are asked for again: ${words(error)}`); return []; }
    }
    async #save(): Promise<void> { await writeJsonAtomic(this.#file, this.#kept); }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #changed(): void {
        const now = JSON.stringify(this.items());
        if (now === this.#said) return;
        this.#said = now;
        for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } }
    }

    // --- The agent ---------------------------------------------------------------------------------------------------

    /** What this agent waits for already, by its name. */
    waiting(agent: string): string | null { return this.#kept.find((k) => k.state !== 'ended' && k.asker.id === agent)?.ask.name ?? null; }

    async ask(me: Me, input: CouncilAskInput): Promise<{ readonly name: string }> {
        const project = input.project ?? this.#p.slugs().get(me.workspaceId) ?? '';
        if (![...this.#p.slugs().values()].includes(project)) throw new CouncilError(`There is no workspace ${JSON.stringify(project.slice(0, 80))} here for \`project\`. Nothing was asked`);
        const ask = councilAskOf(input, project, (named) => this.#p.find(named));
        const rule = secretIn(ask, await this.#p.env(me.workspaceId));
        if (rule !== null) throw new CouncilError(`This holds what looks like ${rule}, and the person and other agents would read it. Nothing was asked`);
        // Signed with a key nobody keeps: whether the records would be taken, before a person is asked.
        const key = generateKey().secret_key, { charter, workflow } = askedRules(ask, 'nobody');
        councilSlug(ask.name);
        signRecord('charter', { ...charter, schema: 'council/charter.v1', protocol: 1, version: 1, council: { id: 'cnc_new', name: ask.name, domain: ask.domain, scope: 'local' } }, key);
        signRecord('workflow', { ...workflow, schema: 'council/workflow.v1', version: 1 }, key);
        const waiting = this.#kept.filter((k) => k.state !== 'ended'), mine = waiting.find((k) => k.asker.id === me.agent);
        if (mine) throw new CouncilError(`You asked for ${mine.ask.name} already, and the person has not answered yet. You are told when they have. Nothing was asked`);
        const other = this.#p.waiting?.(me.agent) ?? null;
        if (other !== null) throw new CouncilError(`You asked for a change of ${other} already, and the person has not answered yet. You are told when they have. Nothing was asked`);
        if (waiting.length >= AT_MOST) throw new CouncilError('Too many councils wait for the person already. Nothing was asked');
        const kept: Kept = { id: randomUUID(), at: (this.#p.now ?? Date.now)(), asker: { id: me.agent, name: this.#p.agent(me.agent)?.name ?? me.agent }, ask, state: 'waiting' };
        this.#held.set(kept.id, null);
        this.#kept.push(kept);
        try { await this.#save(); } catch (error) { this.#kept = this.#kept.filter((k) => k !== kept); throw error; }
        this.#changed();
        return { name: ask.name };
    }

    // --- The person --------------------------------------------------------------------------------------------------

    #face(ask: CouncilAsk, id: string): AskFace {
        const now = this.#p.agent(id);
        return { name: now?.name ?? ask.members.find((m) => m.id === id)?.name ?? id, workspace: now ? this.#p.slugs().get(now.workspaceId) ?? 'hibernated' : null };
    }

    #cannot(k: Kept): string | null {
        const owner = this.#p.owner(), stopped = this.#p.stopped();
        const gone = [...k.ask.members, k.asker].filter((m, i, all) => this.#p.agent(m.id) === null && all.findIndex((o) => o.id === m.id) === i).map((m) => m.name);
        return this.#making.has(k.id) ? 'It is being made.' : k.state === 'making' ? 'Genie stopped while it was making this, so all, part or none of it may be there.'
            : owner.kind !== 'person' ? (owner.kind === 'none' ? 'Sign in to Tynn first: a council belongs to a person.' : 'Genie cannot confirm who is signed in to Tynn right now.')
                : stopped !== null ? 'Your councils have stopped, so none can be made now.'
                    : gone.length ? `${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} not in Genie any more.` : ![...this.#p.slugs().values()].includes(k.ask.project) ? `There is no workspace ${k.ask.project} here any more.` : null;
    }

    #item(k: Kept): DeckItem {
        const owner = this.#p.owner(), { ask } = k;
        const asker = { id: k.asker.id, name: this.#p.agent(k.asker.id)?.name ?? k.asker.name };
        return councilAskItem({
            id: k.id, ask, ...(k.chosen ? { chosen: k.chosen } : {}), asker, face: (id) => (id === asker.id ? { ...this.#face(ask, id), name: asker.name } : this.#face(ask, id)), person: owner.kind === 'person' ? owner.id : null,
            // Not looked at since this start: it may hold a secret now.
            held: this.#held.has(k.id) ? this.#held.get(k.id)! : 'Genie is still looking whether it holds a secret', flagged: flagsIn([ask.name, ask.domain, ask.subjects, ask.kind, ask.why ?? '']).length > 0,
            stage: this.#making.has(k.id) ? 'making' : k.state === 'making' ? 'unfinished' : 'waiting', cannot: this.#cannot(k), at: k.at, failed: this.#failed.get(k.id),
        });
    }

    items(): DeckItem[] { return this.#kept.filter((k) => k.state !== 'ended').map((k) => this.#item(k)); }
    /** Whether this item is one of these. */
    owns(itemId: string): boolean { return isCouncilAsk(itemId); }
    /** Said for a card that says something else now, while its request still waits. */
    changed(itemId: string): string | null {
        const request = councilAskRequest(itemId);
        return request !== null && this.items().some((i) => councilAskRequest(i.id) === request && i.id !== itemId) ? CHANGED : null;
    }

    /** ANOTHER VOTE WEIGHT, chosen by the person on the card (Tynn #1288; its caller is the councils page's own act). It makes nothing: it is another card to approve. */
    async weigh(itemId: string, member: string, was: number, weight: number): Promise<void> {
        const k = this.#kept.find((x) => x.state === 'waiting' && x.id === councilAskRequest(itemId)), weights = k && this.#item(k).weights;
        if (!k || !weights) throw new Error(DECK_ITEM_GONE);
        const before = k.chosen;
        k.chosen = choose(weights, before ?? {}, member, was, weight);
        try { await this.#save(); } catch (error) { if (before) k.chosen = before; else delete k.chosen; throw error; }
        this.#changed();
    }

    async #look(k: Kept): Promise<void> { this.#held.set(k.id, await heldBack(this.#p.agent(k.asker.id)?.workspaceId ?? null, k.ask, (id) => this.#p.env(id))); }

    /** THE PERSON'S ANSWER, from their Deck. A refusal is thrown in words, and the card stays. */
    async answer(itemId: string, optionId: string, note: string): Promise<void> {
        const now = () => this.#kept.find((k) => k.state !== 'ended' && this.#item(k).id === itemId);
        const k = now();
        if (!k) throw new Error(this.changed(itemId) ?? DECK_ITEM_GONE);
        const offered = (): boolean => { const { answer } = this.#item(k); return answer.kind === 'inline' && answer.options.some((o) => o.id === optionId); };
        if (!offered()) throw new Error(this.#cannot(k) ?? `${optionId} is not an answer to this`);
        // Only the agent that asked reads the note.
        const asker = this.#p.agent(k.asker.id);
        const refusal = await noteRefusal(note, asker ? [asker] : [], (workspace) => this.#p.env(workspace), true);
        if (refusal !== null) throw new Error(refusal);
        // It may have been answered while that was read.
        if (now() !== k || !offered()) throw new Error(now() ? this.#cannot(k) ?? CHANGED : this.changed(itemId) ?? DECK_ITEM_GONE);
        if (optionId === COUNCIL_CLOSE) return this.#end(k, { council: null, note, failed: [], unfinished: true });
        if (optionId !== COUNCIL_APPROVE) return this.#end(k, { council: null, note, failed: [] });
        await this.#look(k);
        const owner = this.#p.owner();
        // Read again after the wait: the same card, with the same person signed in.
        const held = this.#held.get(k.id) ?? null, cannot = this.#cannot(k);
        if (held !== null || cannot !== null || now() !== k || owner.kind !== 'person') {
            this.#changed();
            throw new Error(held !== null ? `Part of it cannot be shown any more: ${held}` : cannot ?? CHANGED);
        }
        const rules = askedRules(k.ask, owner.id), weights = this.#item(k).weights ?? [], ask = askWith(k.ask, k.chosen ?? {});
        this.#making.add(k.id);
        k.state = 'making';
        let made: Awaited<ReturnType<CouncilRequestPorts['make']>>;
        try {
            await this.#save();
            made = await this.#p.make({ name: k.ask.name, domain: k.ask.domain, subjects: k.ask.subjects, members: ask.members.map((m) => ({ ...m, asked: { by: k.asker.id, weight: weights.find((w) => w.id === m.id)!.asked } })), steward: k.ask.steward, ...rules });
        } catch (error) {
            this.#making.delete(k.id);
            k.state = 'waiting';
            this.#failed.set(k.id, { n: (this.#failed.get(k.id)?.n ?? 0) + 1, why: words(error) });
            await this.#save().catch((e: unknown) => this.#p.log(`a council that was asked for could not be kept: ${words(e)}`));
            this.#changed();
            throw error;
        }
        this.#making.delete(k.id);
        await this.#end(k, { council: { id: made.council.id, name: made.council.name }, note, failed: made.failed, weights: weightsTold(weights) });
        // It is there, so the card is gone; what is missing is done on its page.
        if (made.failed.length) throw new Error(`${made.council.name} was made, but ${made.failed.join('; ')}. Put it right on its page.`);
    }

    async #end(k: Kept, ended: Ended): Promise<void> {
        k.state = 'ended';
        k.ended = ended;
        this.#failed.delete(k.id);
        this.#changed();
        await this.#save();
        // The person's answer is recorded and the card is gone; the mail goes out after (Tynn #1255).
        void this.#tell();
    }

    // --- Telling the agent -------------------------------------------------------------------------------------------

    /** Each agent whose request ended, once: the inbox drops a second mail with the same key. Never rejects: after an answer nobody waits for it, and the next one follows it. */
    #tell(): Promise<void> {
        return (this.#telling = this.#telling.then(() => this.#tellAll()).catch((error: unknown) => {
            try { this.#p.log(`agents were not told how their requests for a council ended: ${words(error)}`); } catch { /* the next look tells them */ }
        }));
    }
    async #tellAll(): Promise<void> {
        for (const k of this.#kept.filter((x) => x.state === 'ended')) {
            try {
                if (this.#p.agent(k.asker.id)) await this.#p.send({ ...this.#mail(k, k.ended!), to: k.asker.id, key: `council-request:${k.id}` });
                this.#kept = this.#kept.filter((x) => x !== k);
                this.#held.delete(k.id);
                await this.#save();
            } catch (error) { this.#p.log(`${k.asker.name} was not told how its request for a council ended: ${words(error)}`); }
        }
    }

    #mail(k: Kept, { council, note, failed, unfinished, weights = {} }: Ended): CouncilMail {
        const { name } = k.ask, says = note.trim() ? { owner_says: note } : {};
        if (unfinished) return { subject: `Genie stopped while it was making the council ${name}`, level: 'info', body: { event: 'council_unfinished', name, ...says, what_now: 'A person had approved your request, and Genie stopped while it was making the council. Nobody knows how far it came: all, part or none of it may be there. Look with `council` `list` first, which shows it if you are a member. Ask again only if it is not there; if you are not one of its members, ask the person whether it is.' } };
        return council
            ? { subject: `The council ${name} is there`, level: 'success', body: { event: 'council_made', council, ...says, ...(failed.length ? { not_done: failed } : {}), ...weights, what_now: `A person approved your request, and it was made ${weights.weights_changed ? 'with other vote weights than you asked for (weights_changed)' : 'as you asked'}. Its members see it with \`council\` \`list\`, and \`get\` shows its rules.` } }
            : { subject: `The council ${name} was not made`, level: 'failure', body: { event: 'council_not_made', name, ...says, what_now: 'A person decided against it. Do not ask for the same one again unless they say so.' } };
    }

    /** Looks at what waits again, and tells who was not told yet. */
    async tick(): Promise<void> {
        for (const k of this.#kept.filter((x) => x.state !== 'ended')) await this.#look(k);
        this.#changed();
        await this.#tell();
    }
}
