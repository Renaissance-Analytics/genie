import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { CHANGE_CLOSE, CHANGE_DECLINE, changeWith, changesMembers, councilChangeItem, councilChangeOf, outgrown, type ChangeFace, type CouncilChange, type CouncilChangeInput, type CouncilNow, type Subjects } from '../core/council-change.js';
import { asksWords } from '../core/council-page.js';
import { COUNCIL_APPROVE, councilChangeRequest, isCouncilChange } from '../core/council-deck.js';
import type { CouncilMail } from '../core/council-mail.js';
import { choose, weightsTold, type Chosen } from '../core/council-weights.js';
import { CouncilError } from '../core/council/index.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import type { DeckItem } from '../core/deck.js';
import { secretIn, type EnvValues } from '../core/secret-scan.js';
import { AskedList } from './asked-list.js';
import { flagsIn, heldBack, type CouncilDesk, type Me } from './council-desk.js';
import { noteRefusal } from './council-notices.js';
import { CHANGED_SINCE, type CouncilOwner, type CouncilStore } from './council-store.js';
import { runtimeDir } from './paths.js';

/**
 * THE CHANGES OF A COUNCIL'S MEMBERS THAT A MEMBER ASKS FOR (Tynn #1394). It asks with the `council` tool; an owner the
 * council's charter names approves it on the Deck, or not, and only `answer` does it (its caller is the Deck's own answer).
 *
 * THE CARD IS DRAWN FROM THE COUNCIL AS IT IS NOW, so one that is old names a card that is not there any more, and the store
 * asks once more inside its write (`still`). WHAT WAS DONE IS IN THE COUNCILS' LOG with this request's id: after a crash
 * that says whether it was, so it is never done twice and nobody is told it was not.
 */
export interface CouncilChangePorts {
    readonly home: string;
    /** This host's store; null while there is no council here. */
    store(): CouncilStore | null;
    readonly desk: Pick<CouncilDesk, 'change'>;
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
    /** What this agent asked for already and still waits for, by name: a new council (council-requests.ts). */
    waiting?(agent: string): string | null;
    send(mail: CouncilMail & { readonly to: string; readonly key: string }): Promise<void>;
    log(line: string): void;
    now?(): number;
}

/** What waits for the person on the Deck in the councils' name, however many keep it. */
export interface AskedOfPerson {
    items(): DeckItem[];
    owns(itemId: string): boolean;
    answer(itemId: string, optionId: string, note: string): Promise<void>;
    tick(): Promise<void>;
    onChange(listener: () => void): () => void;
    changed?(itemId: string): string | null;
    /** Another vote weight for one member, on a card that waits (Tynn #1288). A refusal is thrown in words. */
    weigh?(itemId: string, member: string, was: number, weight: number): Promise<void>;
}
/** Several of them as one. One that fails holds up no other. */
export function askedTogether(...all: readonly AskedOfPerson[]): AskedOfPerson {
    return {
        items: () => all.flatMap((a) => a.items()),
        owns: (id) => all.some((a) => a.owns(id)),
        answer: async (id, option, note) => { const one = all.find((a) => a.owns(id)); if (!one) throw new Error(DECK_ITEM_GONE); return one.answer(id, option, note); },
        tick: async () => { const failed = (await Promise.allSettled(all.map(async (a) => a.tick()))).find((r) => r.status === 'rejected'); if (failed) throw failed.reason; },
        onChange: (listener) => { const off = all.map((a) => a.onChange(listener)); return () => { for (const o of off) o(); }; },
        changed: (id) => all.find((a) => a.owns(id))?.changed?.(id) ?? null,
        weigh: async (id, member, was, weight) => { const one = all.find((a) => a.owns(id)); if (!one?.weigh) throw new Error(DECK_ITEM_GONE); return one.weigh(id, member, was, weight); },
    };
}

type How = 'done' | 'declined' | 'outgrown';
interface Kept {
    readonly id: string; readonly at: number; readonly asker: { readonly id: string; readonly name: string }; readonly change: CouncilChange;
    /** The vote weights the person chose on the card (Tynn #1288); `change` stays what was asked. */
    chosen?: Chosen;
    /** How it ended, until everyone it concerns has been told. */
    ended?: { readonly how: How; readonly note: string; readonly because?: string; readonly weights?: ReturnType<typeof weightsTold> };
}

/** Waiting for the person at once, from all agents; each agent has one. */
const AT_MOST = 20;
const STEP_UP = 'This council’s charter asks for a second check of who its owner is before its members change. The person does that on the council’s page';
const RULES_STEP_UP = 'This council’s charter asks for a second check of who its owner is before its rules change. The person does that in the council’s settings';
const BY_VOTE = 'This council’s charter asks for a council vote on a change of its rules, and Genie cannot take one yet';
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class CouncilChanges implements AskedOfPerson {
    readonly #p: CouncilChangePorts;
    readonly #kept: AskedList<Kept>;
    readonly #held = new Map<string, string | null>();
    readonly #failed = new Map<string, { readonly n: number; readonly why: string }>();
    readonly #making = new Set<string>();
    readonly #listeners = new Set<() => void>();
    #said = '[]';
    #telling: Promise<void> = Promise.resolve();

    constructor(ports: CouncilChangePorts) {
        this.#p = ports;
        this.#kept = new AskedList(join(runtimeDir(ports.home), 'council-changes.json'), 'the changes agents asked for in a council',
            (k) => typeof k?.id === 'string' && typeof k.asker?.id === 'string' && [k.change?.add, k.change?.remove, k.change?.change].every(Array.isArray), (line) => ports.log(line));
    }

    #waits(): readonly Kept[] { return this.#kept.all.filter((k) => !k.ended); }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #changed(): void {
        const now = JSON.stringify(this.items());
        if (now === this.#said) return;
        this.#said = now;
        for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } }
    }

    // --- The agent ---------------------------------------------------------------------------------------------------

    /** What this agent waits for already, by its council's name. */
    waiting(agent: string): string | null { return this.#waits().find((k) => k.asker.id === agent)?.change.name ?? null; }

    async ask(me: Me, input: CouncilChangeInput): Promise<{ readonly name: string }> {
        const stopped = this.#p.stopped();
        if (stopped !== null) throw new CouncilError('The councils have stopped, so none can be changed now. Nothing was asked');
        const store = this.#p.store(), council = store?.council(input.council);
        // The same words when there is none: an outsider learns nothing.
        if (!store || !council || !store.isMember(council.id, me.agent)) throw new CouncilError(`You are not a member of a council ${String(input.council).slice(0, 80)} here. Nothing was asked`);
        const now = this.#now(store, council.id)!;
        const change = councilChangeOf(input, now, (named) => this.#named(store, now, named)), locked = this.#locked(store, change);
        if (locked !== null) throw new CouncilError(`${locked}. Nothing was asked`);
        const rule = secretIn(change, await this.#p.env(me.workspaceId).catch(() => { throw new CouncilError('Your workspace’s env could not be read, so Genie cannot tell whether this holds a secret. Nothing was asked'); }));
        if (rule !== null) throw new CouncilError(`This holds what looks like ${rule}, and the person would read it. Nothing was asked`);
        if (!this.#kept.load()) throw new CouncilError('What was asked before cannot be read right now, so nothing more can be asked. Try again in a few minutes. Nothing was asked');
        const mine = this.waiting(me.agent) ?? this.#p.waiting?.(me.agent) ?? null;
        if (mine !== null) throw new CouncilError(`You asked for something about ${mine} already, and the person has not answered yet. You are told when they have. Nothing was asked`);
        if (this.#waits().length >= AT_MOST) throw new CouncilError('Too many changes of councils wait for the person already. Nothing was asked');
        const kept: Kept = { id: randomUUID(), at: (this.#p.now ?? Date.now)(), asker: { id: me.agent, name: this.#p.agent(me.agent)?.name ?? me.agent }, change };
        this.#held.set(kept.id, null);
        await this.#kept.add(kept);
        this.#changed();
        return { name: council.name };
    }

    /** What the charter wants first, and a card on the Deck cannot give; null when nothing. */
    #locked(store: CouncilStore, change: CouncilChange): string | null {
        const { owner_step_up: step, amendment } = store.charter(change.council)!;
        return changesMembers(change) && step.member_change === 'required' ? STEP_UP : !change.asks ? null : step.rules_change === 'required' ? RULES_STEP_UP : amendment === 'owners' ? null : BY_VOTE;
    }

    /** A member is found by its name here too when it has left Genie: that is one to remove. */
    #named(store: CouncilStore, now: CouncilNow, named: string): { readonly id: string; readonly name: string } {
        const left = now.members.filter((m) => this.#p.agent(m.id) === null && (m.id === named || store.called(m.id) === named));
        return left.length === 1 ? { id: left[0]!.id, name: store.called(left[0]!.id) ?? left[0]!.id } : this.#p.find(named);
    }

    // --- The person --------------------------------------------------------------------------------------------------

    #now(store: CouncilStore, id: string): CouncilNow | null {
        const council = store.council(id), charter = council && store.charter(id);
        if (!council || !charter) return null;
        const members = store.members(id).filter((m) => m.state !== 'removed'), named: Record<string, string[]> = {};
        for (const m of members) for (const by of [m.subjects, m.watches]) for (const [project, names] of Object.entries(by)) (named[project] ??= []).push(...names);
        return {
            id, slug: council.slug, name: council.name, subjects: council.subjects, steward: council.steward, defaultWeight: charter.default_weight, named,
            members: members.map((m) => ({ id: m.member, weight: m.weight, subjects: m.subjects })), workflows: store.workflows(id),
        };
    }

    #face(store: CouncilStore | null, id: string): ChangeFace {
        const agent = this.#p.agent(id);
        return { name: agent?.name ?? store?.called(id) ?? id, workspace: agent ? this.#p.slugs().get(agent.workspaceId) ?? 'hibernated' : null };
    }

    /** Whose it is to answer: an owner the charter names. Nobody else is shown it. */
    #theirs(store: CouncilStore | null, k: Kept): boolean {
        const owner = this.#p.owner(), charter = store?.council(k.change.council) ? store.charter(k.change.council) : null;
        return owner.kind === 'unknown' || (owner.kind === 'person' && (charter == null || charter.owners.includes(owner.id)));
    }

    #cannot(store: CouncilStore | null, k: Kept): string | null {
        if (this.#making.has(k.id)) return 'It is being done.';
        if (this.#p.owner().kind !== 'person') return 'Genie cannot confirm who is signed in to Tynn right now.';
        const locked = store?.council(k.change.council) ? this.#locked(store, k.change) : null;
        if (locked !== null) return `${locked}.`;
        const gone = k.change.add.filter((a) => this.#p.agent(a.id) === null).map((a) => a.name);
        return gone.length ? `${gone.join(', ')} ${gone.length === 1 ? 'is' : 'are'} not in Genie any more.` : null;
    }

    #item(k: Kept, store: CouncilStore | null): DeckItem {
        const { change } = k, id = change.council, now = store ? this.#now(store, id) : null;
        const asker = { id: k.asker.id, name: this.#p.agent(k.asker.id)?.name ?? k.asker.name }, leaving = change.remove.map((r) => r.id);
        const theirs = (r: string): boolean => leaving.includes(r);
        return councilChangeItem({
            id: k.id, change, ...(k.chosen ? { chosen: k.chosen } : {}), asker, now, face: (a) => (a === asker.id ? { ...this.#face(store, a), name: asker.name } : this.#face(store, a)),
            open: now ? store!.proposals(id).filter((p) => p.state === 'round_open').map((p) => ({ ref: p.ref, ...store!.without(id, p.ref, leaving) })) : [],
            stuck: now ? store!.proposals(id).filter((p) => p.state === 'awaiting_revision' && theirs(p.initiator)).map((p) => ({ ref: p.ref, by: p.initiator })) : [],
            // Not looked at since this start: it may hold a secret now.
            held: this.#held.has(k.id) ? this.#held.get(k.id)! : 'Genie is still looking whether it holds a secret', flagged: flagsIn(change.why ?? '').length > 0,
            making: this.#making.has(k.id), cannot: this.#cannot(store, k), at: k.at, failed: this.#failed.get(k.id),
        });
    }

    items(): DeckItem[] {
        // While the councils stand still nothing is decided in them; the cards are there again when they go on.
        if (this.#p.stopped() !== null) return [];
        const store = this.#p.store();
        return this.#waits().filter((k) => this.#theirs(store, k)).map((k) => this.#item(k, store));
    }
    /** Whether this item is one of these. */
    owns(itemId: string): boolean { return isCouncilChange(itemId); }
    /** Said for a card that is not the one on screen any more, while its request still waits. */
    changed(itemId: string): string | null {
        const request = councilChangeRequest(itemId);
        return request !== null && this.items().some((i) => councilChangeRequest(i.id) === request && i.id !== itemId) ? CHANGED_SINCE : null;
    }

    /** ANOTHER VOTE WEIGHT, chosen by the person on the card (Tynn #1288; its caller is the councils page's own act). It changes no council: it is another card to approve. */
    async weigh(itemId: string, member: string, was: number, weight: number): Promise<void> {
        const request = councilChangeRequest(itemId), k = this.#waits().find((x) => x.id === request), weights = this.items().find((i) => councilChangeRequest(i.id) === request)?.weights;
        if (!k || !weights) throw new Error(DECK_ITEM_GONE);
        const before = k.chosen;
        k.chosen = choose(weights, before ?? {}, member, was, weight);
        try { await this.#kept.save(); } catch (error) { if (before) k.chosen = before; else delete k.chosen; throw error; }
        this.#changed();
    }

    async #look(k: Kept): Promise<void> { this.#held.set(k.id, await heldBack(this.#p.agent(k.asker.id)?.workspaceId ?? null, k.change, (id) => this.#p.env(id))); }

    /** THE PERSON'S ANSWER, from their Deck. A refusal is thrown in words, and the card stays. */
    async answer(itemId: string, optionId: string, note: string): Promise<void> {
        const shown = (): DeckItem | undefined => this.items().find((i) => i.id === itemId);
        const gone = (): Error => new Error(this.changed(itemId) ?? DECK_ITEM_GONE);
        const offered = (): boolean => { const item = shown(); return item?.answer.kind === 'inline' && item.answer.options.some((o) => o.id === optionId); };
        const k = this.#waits().find((x) => x.id === councilChangeRequest(itemId));
        if (!k || !shown()) throw gone();
        const refused = (): Error => new Error(shown()?.why ?? `${optionId} is not an answer to this`);
        if (!offered()) throw refused();
        const readers = [k.asker, ...k.change.add, ...k.change.remove].flatMap((a) => this.#p.agent(a.id) ?? []);
        const refusal = await noteRefusal(note, readers, (workspace) => this.#p.env(workspace), true);
        if (refusal !== null) throw new Error(refusal);
        // It may have been answered, or have changed, while that was read.
        if (!shown()) throw gone();
        if (!offered()) throw refused();
        if (optionId === CHANGE_CLOSE) return this.#end(k, { how: 'outgrown', note, because: shown()!.why ?? '' });
        if (optionId === CHANGE_DECLINE) return this.#end(k, { how: 'declined', note });
        if (optionId !== COUNCIL_APPROVE) throw refused();
        await this.#look(k);
        const held = this.#held.get(k.id) ?? null;
        if (held !== null) { this.#changed(); throw new Error(`Part of it cannot be shown any more: ${held}`); }
        if (!shown()) throw gone();
        if (!offered()) throw refused();
        // As it was shown, and what of it was asked for: both go into the log.
        const { change } = k, weights = shown()!.weights ?? [], store = this.#p.store()!, all = changeWith(change, k.chosen ?? {}, this.#now(store, change.council)!, (id) => this.#face(store, id).name);
        const put = (weight: number | null | undefined, subjects: Subjects | undefined) => ({ ...(weight == null ? {} : { weight }), ...(subjects === undefined ? {} : { subjects }) });
        const askedOf = (id: string) => { const x = [...change.add, ...change.change].find((a) => a.id === id); return { asked: put(x?.weight, x?.subjects) }; };
        // One the person set back to how it is has nothing to do, and is in the log all the same.
        const back = change.change.filter((x) => !all.change.some((y) => y.id === x.id));
        this.#making.add(k.id);
        this.#changed();
        try {
            await this.#p.desk.change(change.council, {
                request: k.id, by: k.asker.id, ...(change.asks ? { asks: change.asks.to } : {}), remove: change.remove.map((r) => r.id),
                add: all.add.map(({ id, weight, subjects }) => ({ agent: id, ...put(weight, subjects), ...askedOf(id) })),
                change: [...all.change.map(({ id, weight, subjects }) => ({ member: id, ...put(weight, subjects), ...askedOf(id) })), ...back.map(({ id }) => ({ member: id, ...askedOf(id) }))],
            }, () => shown() !== undefined);
        } catch (error) {
            this.#making.delete(k.id);
            // Written, though something after it failed: it is done.
            if (this.#done(k)) return this.#end(k, { how: 'done', note, weights: weightsTold(weights) });
            this.#failed.set(k.id, { n: (this.#failed.get(k.id)?.n ?? 0) + 1, why: words(error) });
            this.#changed();
            throw error;
        }
        this.#making.delete(k.id);
        await this.#end(k, { how: 'done', note, weights: weightsTold(weights) });
    }

    #done(k: Kept): boolean {
        try { return this.#p.store()?.changedBy(k.change.council, k.id) ?? false; } catch { return false; }
    }

    /** What the person chose on the card, of what the council has now: for a change that was written before Genie could say so. */
    #weightsKept(k: Kept): ReturnType<typeof weightsTold> {
        const store = this.#p.store(), now = store ? this.#now(store, k.change.council) : null;
        return weightsTold((now?.members ?? []).flatMap((m) => {
            const own = k.chosen?.[m.id], weight = m.weight ?? now!.defaultWeight;
            return own?.to === weight ? [{ id: m.id, ...this.#face(store, m.id), asked: own.over, weight }] : [];
        }));
    }

    async #end(k: Kept, ended: NonNullable<Kept['ended']>): Promise<void> {
        k.ended = ended;
        this.#failed.delete(k.id);
        this.#changed();
        await this.#kept.save();
        // The person's answer is recorded and the card is gone; the mail goes out after (Tynn #1255).
        void this.#tell();
    }

    // --- Telling the agents ------------------------------------------------------------------------------------------

    /** Everyone it concerns, once each: the inbox drops a second mail with the same key. Never rejects: nobody waits for it, and the next one follows it. */
    #tell(): Promise<void> {
        return (this.#telling = this.#telling.then(() => this.#tellAll()).catch((error: unknown) => {
            try { this.#p.log(`agents were not told how a change of a council ended: ${words(error)}`); } catch { /* the next look tells them */ }
        }));
    }
    async #tellAll(): Promise<void> {
        for (const k of this.#kept.all.filter((x) => x.ended)) {
            let all = true;
            for (const { to, mail } of this.#mails(k)) {
                if (!this.#p.agent(to)) continue;
                try { await this.#p.send({ ...mail, to, key: `council-change:${k.id}:${to}` }); } catch (error) { all = false; this.#p.log(`${this.#face(null, to).name} was not told of a change in the council ${k.change.name}: ${words(error)}`); }
            }
            if (!all) continue;
            this.#held.delete(k.id);
            await this.#kept.remove(k);
        }
    }

    #mails(k: Kept): readonly { readonly to: string; readonly mail: CouncilMail }[] {
        const { change: c, asker } = k, { how, note, because, weights = {} } = k.ended!, council = { id: c.council, name: c.name }, says = note.trim() ? { owner_says: note } : {};
        const mine: CouncilMail = how === 'done'
            ? { subject: c.asks && !changesMembers(c) ? `Who must vote in ${c.name} is changed` : `The members of ${c.name} are changed`, level: 'success', body: { event: 'council_changed', council, ...says, added: c.add.map((a) => a.name), removed: c.remove.map((r) => r.name), changed: c.change.map((x) => x.name), ...(c.asks ? { who_must_vote: asksWords({ asks: c.asks.to }) } : {}), ...weights, what_now: `A person approved your request, and all of it was done${weights.weights_changed ? ', with other vote weights than you asked for (weights_changed)' : ''}. \`council\` \`get\` shows the members as they are. A vote that is open keeps who was asked.` } }
            : how === 'declined'
                ? { subject: c.asks && !changesMembers(c) ? `Who must vote in ${c.name} stays as it is` : `The members of ${c.name} stay as they are`, level: 'failure', body: { event: 'council_not_changed', council, ...says, what_now: 'A person decided against your request, and nothing was changed. Do not ask for the same again unless they say so.' } }
                : { subject: `Your request about ${c.name} no longer fits`, level: 'info', body: { event: 'council_change_outgrown', council, because: because ?? '', ...says, what_now: 'The council changed before a person answered, so nothing of your request was done, and nobody decided against it. Look with `council` `get`, and ask again if it is still needed.' } };
        const others = how !== 'done' ? [] : [
            ...c.add.map((a) => ({ to: a.id, mail: { subject: `You are a member of the council ${c.name}`, level: 'info', body: { event: 'council_joined', council, asked_by: asker.name, you_must_vote_on: a.subjects, what_now: 'A person let you in. You are asked from the next round on; one that is open keeps who was asked. `council` `get` shows its rules and members.' } } satisfies CouncilMail as CouncilMail })),
            ...c.remove.filter((r) => r.id !== asker.id).map((r) => ({ to: r.id, mail: { subject: `You are no longer a member of the council ${c.name}`, level: 'info', body: { event: 'council_left', council, asked_by: asker.name, what_now: 'A person approved it. The votes you gave stay; you are asked for no more, and need do nothing.' } } satisfies CouncilMail as CouncilMail })),
        ];
        return [{ to: asker.id, mail: mine }, ...others];
    }

    /** Looks at what waits again, ends what was done before Genie could say so, and tells who was not told yet. */
    async tick(): Promise<void> {
        this.#kept.load();
        if (this.#p.stopped() === null) {
            for (const k of this.#waits()) {
                if (!this.#making.has(k.id) && this.#done(k)) { await this.#end(k, { how: 'done', note: '', weights: this.#weightsKept(k) }); continue; }
                await this.#look(k);
            }
        }
        this.#changed();
        await this.#tell();
    }
}
