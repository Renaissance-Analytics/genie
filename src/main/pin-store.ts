import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
    PIN_BACK_MS, PIN_LIMITS, PIN_SIZES, PIN_TOLD_AFTER_MS, agentFull, isPinned, messageTitle, personFull, pinFields, pinOfMessage,
    type Pin, type PinAction, type PinAnswer, type PinView, type PinnedWho, type PinsView,
} from '../core/pins.js';
import { PINS_METHODS, type CallContext, type PinsMethod, type RemoteMethod } from '../core/remote-protocol.js';
import { runtimeDir } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';

/**
 * WHAT IS PINNED FOR THE PERSON, KEPT BY GENIE-HOST (Tynn #1611; the rules: core/pins.ts). One file under Genie's home, this
 * machine's and no account's: a restart, an update and a switch of accounts leave it as it is.
 *
 * One change at a time, and none is said to be made before it is on the disk. A file that cannot be read is left as it is:
 * nothing is pinned over it, and the window says why.
 */
export interface PinStorePorts {
    readonly home: string;
    /** An agent here, by its id. null: there is none (any more). */
    readonly agent: (id: string) => { readonly name: string; readonly workspaceId: string } | null;
    readonly workspaceName: (id: string) => string | null;
    /** Tells an agent something from the person. */
    readonly tell: (agentId: string, text: string) => Promise<unknown>;
    readonly now?: () => number;
    readonly later?: (ms: number, run: () => void) => void;
    readonly log?: (line: string) => void;
}
export interface AgentPins { readonly agentId: string; readonly workspaceId: string }
export type AgentPinAnswer = { readonly ok: true; readonly pin: PinView } | { readonly ok: false; readonly reason: string };

const WHO: readonly PinnedWho[] = ['you', 'agent', 'peer', 'mail'];
const no = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const text = (v: unknown): v is string => typeof v === 'string';
const isPin = (v: unknown): v is Pin => { const p = v as Partial<Pin> | null; return typeof p === 'object' && p !== null && (p.steps === undefined || (Array.isArray(p.steps) && p.steps.every(text))) && text(p.id) && text(p.title) && text(p.text) && text(p.agentId) && text(p.workspaceId) && typeof p.at === 'number' && typeof p.pinnedAt === 'number' && typeof p.rev === 'number' && typeof p.seen === 'number' && (p.kind === 'info' || p.kind === 'todo' || p.kind === 'message'); };

export class PinStore {
    readonly file: string;
    readonly #ports: PinStorePorts;
    readonly #listeners = new Set<() => void>();
    #pins: readonly Pin[] = [];
    #problem: string | null = null;
    #last: Promise<unknown> = Promise.resolve();

    private constructor(ports: PinStorePorts) {
        this.#ports = ports;
        this.file = join(runtimeDir(ports.home), 'pins.json');
    }

    static async open(ports: PinStorePorts): Promise<PinStore> {
        const store = new PinStore(ports);
        try {
            const kept = await readJson<{ pins?: unknown }>(store.file, { pins: [] });
            if (!Array.isArray(kept?.pins) || !kept.pins.every(isPin)) throw new Error(`${store.file} does not hold pins as this Genie writes them; it was left as it is`);
            store.#pins = kept.pins;
        } catch (error) {
            store.#problem = words(error);
            ports.log?.(`pins: ${store.#problem}`);
        }
        // Ticked just before Genie stopped: its agent is still to be told.
        for (const pin of store.#pins) if (store.#owesWord(pin)) store.#tellSoon(pin.id);
        return store;
    }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    list(): PinsView {
        return { pins: this.#pins.filter(isPinned).map((p) => this.#view(p)), ...(this.#problem === null ? {} : { problem: this.#problem }) };
    }

    /** An agent's own pins that the person has not taken off. */
    listFor(agentId: string): readonly PinView[] { return this.#pins.filter((p) => isPinned(p) && this.#owns(p, agentId)).map((p) => this.#view(p)); }

    add(by: AgentPins, kind: 'info' | 'todo', given: { title?: unknown; text?: unknown; steps?: unknown }): Promise<AgentPinAnswer> {
        return this.#change((pins) => {
            const fields = pinFields(kind, given);
            if (typeof fields === 'string') return no(fields);
            if (pins.filter((p) => isPinned(p) && this.#owns(p, by.agentId)).length >= PIN_LIMITS.agent) return no(agentFull());
            const at = this.#now();
            return { pin: { id: `pin_${randomUUID().slice(0, 8)}`, kind, ...fields, ...this.#from(by.agentId, by.workspaceId), at, pinnedAt: at, rev: 1, seen: 0 } };
        });
    }

    /** Its agent writes it anew. One it had taken off is pinned again. */
    change(by: AgentPins, id: string, given: { title?: unknown; text?: unknown; steps?: unknown }): Promise<AgentPinAnswer> {
        return this.#change((pins) => {
            const pin = this.#own(pins, by.agentId, id);
            if ('ok' in pin) return pin;
            const fields = pinFields(pin.kind as 'info' | 'todo', given, pin);
            if (typeof fields === 'string') return no(fields);
            const same = pin.withdrawnAt === undefined && pin.title === fields.title && pin.text === fields.text && JSON.stringify(pin.steps) === JSON.stringify(fields.steps);
            const { withdrawnAt: _back, ...rest } = pin;
            return { pin: same ? pin : { ...rest, ...fields, rev: pin.rev + 1 } };
        });
    }

    /** Its agent takes it off: the person is shown that it did. */
    withdraw(by: AgentPins, id: string): Promise<AgentPinAnswer> {
        return this.#change((pins) => {
            const pin = this.#own(pins, by.agentId, id);
            if ('ok' in pin) return pin;
            return { pin: pin.withdrawnAt === undefined ? { ...pin, withdrawnAt: this.#now(), rev: pin.rev + 1 } : pin };
        });
    }

    /** What the person does. The caller has been let in (main/remote-host.ts); what it sent is checked here. */
    async act(raw: unknown): Promise<PinAnswer> {
        const action = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<string, unknown>> & { kind?: PinAction['kind'] };
        if (action.kind === 'message') return this.#pinMessage(action);
        if (!text(action.id)) return no('Genie could not tell which pin this is about');
        const id = action.id, rev = action.rev;
        const done = await this.#change((pins) => {
            const pin = pins.find((p) => p.id === id);
            if (!pin) return no('That pin is not here any more');
            if (action.kind === 'see') return { pin: typeof rev === 'number' && Number.isInteger(rev) && rev > pin.seen && rev <= pin.rev ? { ...pin, seen: rev } : pin };
            if (action.kind === 'off') return { pin: isPinned(pin) ? { ...pin, offAt: this.#now() } : pin };
            if (action.kind !== 'back') return no('Genie does not know how to do that with a pin');
            const { offAt: _off, told: _told, ...on } = pin;
            return { pin: on, ...(pin.told ? { then: () => this.#say(pin, `Not done after all: ${pin.title}. The person took back the tick, and it is pinned again.`) } : {}) };
        });
        if (!done.ok) return done;
        const now = this.#pins.find((p) => p.id === id);
        if (action.kind === 'off' && now && this.#owesWord(now)) this.#tellSoon(id);
        return { ok: true, id };
    }

    async #pinMessage(action: Partial<Record<string, unknown>>): Promise<PinAnswer> {
        const { agentId, who, at, text: said, from } = action;
        if (!text(agentId) || !text(said) || said.trim() === '' || !WHO.includes(who as PinnedWho) || !(at === null || (typeof at === 'number' && Number.isFinite(at)))) return no('Genie could not read the message to pin');
        if (said.length > PIN_SIZES.message) return no(`This message is too long to pin: it has ${said.length.toLocaleString('en-US')} characters, and at most ${PIN_SIZES.message.toLocaleString('en-US')} can be`);
        const done = await this.#change((pins) => {
            const agent = this.#ports.agent(agentId);
            if (!agent) return no('The agent of this chat is not here any more');
            const was = pinOfMessage(pins, { agentId, who: who as PinnedWho, at: at as number | null, text: said });
            if (was && isPinned(was)) return { pin: was };
            if (pins.filter((p) => isPinned(p) && p.kind === 'message').length >= PIN_LIMITS.person) return no(personFull());
            const pinnedAt = this.#now();
            if (was) { const { offAt: _off, ...on } = was; return { pin: { ...on, pinnedAt } }; }
            return { pin: { id: `pin_${randomUUID().slice(0, 8)}`, kind: 'message', title: messageTitle(said), text: said, who: who as PinnedWho, ...(text(from) && (who === 'peer' || who === 'mail') ? { from: from.slice(0, 200) } : {}),
                ...this.#from(agentId, agent.workspaceId), at: (at as number | null) ?? pinnedAt, pinnedAt, rev: 1, seen: 1 } };
        });
        return done.ok ? { ok: true, id: done.pin.id } : done;
    }

    #now(): number { return this.#ports.now?.() ?? Date.now(); }
    /** The person's own pins name an agent too: the one whose chat it is. They are not that agent's. */
    #owns(pin: Pin, agentId: string): boolean { return pin.kind !== 'message' && pin.agentId === agentId; }
    #own(pins: readonly Pin[], agentId: string, id: string): Pin | { ok: false; reason: string } {
        const pin = pins.find((p) => p.id === id);
        // One of somebody else's is not said to be there.
        if (!pin || !this.#owns(pin, agentId)) return no(`none of your pins is ${JSON.stringify(id.slice(0, 80))}; \`list\` shows them`);
        return isPinned(pin) ? pin : no(pin.kind === 'todo' ? 'the person ticked this to-do off' : 'the person took this pin off; pin a new one if there is something new to read');
    }
    #from(agentId: string, workspaceId: string): Pick<Pin, 'agentId' | 'agentName' | 'workspaceId' | 'workspaceName'> {
        return { agentId, agentName: this.#ports.agent(agentId)?.name ?? 'an agent', workspaceId, workspaceName: this.#ports.workspaceName(workspaceId) ?? '' };
    }
    /** Named as they are called now, or as they were when they are gone. */
    #view(pin: Pin): PinView {
        const { offAt: _off, told: _told, ...rest } = pin;
        return { ...rest, agentName: this.#ports.agent(pin.agentId)?.name ?? pin.agentName, workspaceName: this.#ports.workspaceName(pin.workspaceId) ?? pin.workspaceName };
    }

    #change(make: (pins: readonly Pin[]) => { readonly pin: Pin; readonly then?: () => void } | { readonly ok: false; readonly reason: string }): Promise<AgentPinAnswer> {
        const run = this.#last.then(async (): Promise<AgentPinAnswer> => {
            if (this.#problem !== null) return no(`The pins cannot be read, so nothing was changed: ${this.#problem}`);
            const made = make(this.#pins);
            if ('ok' in made) return made;
            const { pin, then } = made, was = this.#pins.find((p) => p.id === pin.id);
            if (was === pin) return { ok: true, pin: this.#view(pin) };
            const old = this.#now() - PIN_BACK_MS;
            const next = (was ? this.#pins.map((p) => (p.id === pin.id ? pin : p)) : [...this.#pins, pin]).filter((p) => p.offAt === undefined || p.offAt > old || this.#owesWord(p));
            try { await writeJsonAtomic(this.file, { v: 1, pins: next }); } catch (error) {
                this.#ports.log?.(`pins: ${this.file} could not be written: ${words(error)}`);
                return no(`Genie could not save it, so nothing was changed: ${words(error)}`);
            }
            this.#pins = next;
            then?.();
            for (const listener of [...this.#listeners]) listener();
            return { ok: true, pin: this.#view(pin) };
        });
        this.#last = run.catch(() => undefined);
        return run;
    }

    #owesWord(pin: Pin): boolean { return pin.kind === 'todo' && pin.offAt !== undefined && pin.withdrawnAt === undefined && pin.told !== true; }

    #tellSoon(id: string): void {
        const later = this.#ports.later ?? ((ms: number, run: () => void) => { setTimeout(run, ms).unref(); });
        const ticked = this.#pins.find((p) => p.id === id)?.offAt;
        later(PIN_TOLD_AFTER_MS, () => {
            void this.#change((pins) => {
                const pin = pins.find((p) => p.id === id);
                // Put back meanwhile; or ticked again, which has a word of its own coming.
                if (!pin || !this.#owesWord(pin) || pin.offAt !== ticked) return no('');
                return { pin: { ...pin, told: true }, then: () => this.#say(pin, `Done: ${pin.title}. The person ticked off the to-do you pinned.`) };
            });
        });
    }
    #say(pin: Pin, line: string): void { void this.#ports.tell(pin.agentId, line).catch((error: unknown) => { this.#ports.log?.(`pins: ${pin.id}: its agent was not told: ${words(error)}`); }); }
}

export const isPinsMethod = (method: string): method is PinsMethod => (PINS_METHODS as readonly string[]).includes(method);

/** genie-host's own answers for the family. A host without pins (a test's) has none to show. */
export function pinsOwnAnswers(store: () => PinStore | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return {
        'pins.list': async () => store()?.list() ?? null,
        'pins.act': async ([action]) => store()?.act(action) ?? no('This Genie has no pins'),
    };
}
