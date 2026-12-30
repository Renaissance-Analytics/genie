import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { reasonForAgent } from '../core/compliance/claims.js';
import type { AgentId } from '../core/identity.js';
import { HUMAN } from '../core/inbox.js';
import { writeJsonAtomic } from './store.js';

/**
 * HOW A WRITE THAT WAITED ENDED, told to the agent that asked for it (Tynn #512), and how a run of a Flow that Genie
 * brings did (Tynn #513). For a write: one mail, when it was saved, dropped or
 * refused, so an agent never has to ask. The write itself is only in memory (compliance-held.ts). That an agent was
 * promised a mail is a file, so that the next start of Genie says of a write that went with the last one that it is lost.
 *
 * WHAT IS TOLD IS TRUE WHEREVER GENIE STOPS (Tynn #1606). How it ended is in the file before the mail goes out, and the mail has a
 * key of its own: sent again at the next start, it is the one that is there. While something is being saved, the promise says so.
 *
 * Nothing here decides anything about the write. A reason goes through the check that the tool's own answers do (claims.ts).
 */

export type HeldEnd = 'saved' | 'dropped' | { readonly refused: string } | { readonly told: string };
/** What a promise is about: a write that waits for a person, or a run that is under way. */
export type Awaited = 'write' | 'run';

export interface HeldMailPorts {
    /** Where the promises are kept; null keeps them for this run only. */
    readonly file: string | null;
    /** `key` names this one mail: the inbox keeps it once, however often it is sent. */
    readonly send: (agentId: string, text: string, key: string) => Promise<void>;
    readonly log?: (line: string) => void;
}

/** Told as a mail in the agent's inbox; an agent that is no longer here is told nothing. */
export const toInbox = (inbox: { send(input: { from: typeof HUMAN; to: AgentId; text: string; key?: string }): Promise<unknown> }, registered: (agentId: string) => unknown) =>
    async (agentId: string, text: string, key?: string): Promise<void> => { if (registered(agentId)) await inbox.send({ from: HUMAN, to: agentId as AgentId, text, ...(key === undefined ? {} : { key }) }); };

interface Promised {
    readonly agentId: string;
    readonly what: string;
    readonly about: Awaited;
    /** How it ended, from before the mail goes out until it is sent. */
    readonly text: string | null;
    /** It is being saved, or it was when Genie stopped: whether it is there cannot be said here. */
    readonly saving?: true;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 20_000;
function promisesOf(raw: unknown): Map<string, Promised> {
    const entries = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? Object.entries(raw) : [];
    return new Map(entries.flatMap(([id, given]): [string, Promised][] => {
        const p = given as Partial<Promised> | null;
        return isText(p?.agentId) && isText(p.what) ? [[id, { agentId: p.agentId, what: p.what, about: p.about === 'run' ? 'run' : 'write', text: isText(p.text) ? p.text : null, ...(p.saving === true ? { saving: true as const } : {}) }]] : [];
    }));
}

const RUN_UNSAID = 'How it ended cannot be passed on here. A person can read it in the workspace’s Compliance tab.';
const endedText = (what: string, end: HeldEnd): string => {
    if (end === 'saved') return `Genie: saved now, after it waited for a person: ${what}.`;
    if (end === 'dropped') return `Genie: not saved: ${what}. It waited for a person, who chose not to save it. Do not send it again unless they ask for it.`;
    if ('told' in end) return `Genie: ended: ${what}. ${reasonForAgent(end.told, RUN_UNSAID)}`;
    return `Genie: not saved: ${what}. It waited for a person, and could not be written then. ${reasonForAgent(end.refused)}`;
};
const lostText = ({ what, about, saving }: Promised): string => saving ? about === 'run'
    ? `Genie: interrupted: ${what}. Genie stopped while what it found was being saved, so it may be there or not. Look with \`runs\` and \`result\` of the \`compliance\` tool before you run it again.`
    : `Genie: interrupted: ${what}. Genie stopped while it was being saved, so it may be there or not. Look at how things stand now before you send it again.`
    : about === 'run'
    ? `Genie: interrupted: ${what}. Genie stopped while it was under way, so it did not finish and there is no report of it. If it still matters, run it again.`
    : `Genie: lost: ${what}. It waited for a person when Genie stopped. It was not saved, and waits no more. If it still matters, look at how things stand now and send it again.`;

export class HeldMail {
    readonly #ports: HeldMailPorts;
    readonly #mine = new Set<string>();
    #promised: Map<string, Promised> | null = null;
    #turn: Promise<unknown> = Promise.resolve();

    constructor(ports: HeldMailPorts = { file: null, send: async () => undefined }) { this.#ports = ports; }

    /** Promises an agent a mail about a write that waits, or a run: what to end it by, or null when the promise cannot be kept. */
    waits(agentId: string, what: string, about: Awaited = 'write'): Promise<string | null> {
        return this.#inTurn(async () => {
            const id = randomUUID();
            this.#mine.add(id);
            const promised = (await this.#read()).set(id, { agentId, what, about, text: null });
            try { await this.#save(); return id; } catch (error) { promised.delete(id); this.#failed('keep a promise', error); return null; }
        });
    }

    /** What it is about is being saved from now on: stopped after this, nobody can say that nothing of it is there. */
    saving(id: string | null): Promise<void> {
        return this.#inTurn(async () => {
            const promises = await this.#read(), promised = id === null ? undefined : promises.get(id);
            if (id === null || !promised) return;
            promises.set(id, { ...promised, saving: true });
            await this.#save().catch((error: unknown) => this.#failed('change a promise', error));
        });
    }

    /** It ended. `id` null: nobody was promised anything. */
    ended(id: string | null, end: HeldEnd): Promise<void> {
        return this.#inTurn(async () => {
            const promises = await this.#read(), promised = id === null ? undefined : promises.get(id);
            if (id === null || !promised) return;
            const text = endedText(promised.what, end);
            promises.set(id, { ...promised, text });
            await this.#save().catch((error: unknown) => this.#failed('keep how it ended', error));
            await this.#send(id, promised, text);
        });
    }

    /** What a promise is about is less now; `what` null: another mail tells it, so none comes for this one. */
    isAbout(id: string | null, what: string | null): Promise<void> {
        return this.#inTurn(async () => {
            const promises = await this.#read(), promised = id === null ? undefined : promises.get(id);
            if (id === null || !promised || promised.what === what) return;
            if (what === null) promises.delete(id); else promises.set(id, { ...promised, what });
            await this.#save().catch((error: unknown) => this.#failed('change a promise', error));
        });
    }

    /** At the host's start: whatever an earlier run promised went with it. */
    tellLost(): Promise<void> {
        return this.#inTurn(async () => {
            for (const [id, p] of [...(await this.#read())]) if (!this.#mine.has(id)) await this.#send(id, p, p.text ?? lostText(p));
        });
    }

    async #send(id: string, p: Promised, text: string): Promise<void> {
        const promised = await this.#read();
        try {
            // The key is the promise's own: two runs of one Flow are two mails.
            await this.#ports.send(p.agentId, text, `compliance ${id}`);
            promised.delete(id);
        } catch (error) {
            promised.set(id, { ...p, text });
            this.#failed('send', error);
        }
        await this.#save().catch((error: unknown) => this.#failed('put away', error));
    }

    async #read(): Promise<Map<string, Promised>> {
        if (this.#promised === null) {
            let raw: unknown = null;
            if (this.#ports.file !== null) try { raw = JSON.parse(await readFile(this.#ports.file, 'utf8')); } catch { /* nothing promised that can be known */ }
            this.#promised = promisesOf(raw);
        }
        return this.#promised;
    }

    async #save(): Promise<void> { if (this.#ports.file !== null) await writeJsonAtomic(this.#ports.file, Object.fromEntries(await this.#read())); }

    #failed(what: string, error: unknown): void { this.#ports.log?.(`compliance mail: could not ${what}: ${error instanceof Error ? error.name : typeof error}`); }

    #inTurn<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#turn.then(run);
        this.#turn = mine.catch(() => undefined);
        return mine;
    }
}
