import type { TynnMismatchKind } from '../core/tynn-api-version.js';
import { answeredApart, isApart, tynnApart } from '../core/tynn-apart.js';
import type { ArchiveAnswer, ArchiveOutlook, LeavingAgent, LeavingChoice, LeavingState } from '../core/agent-archive.js';
import { leavingWords, nameIsLeaving, restoreApart, RESTORE_NO_ANSWER, RESTORE_REFUSED, RESTORE_SIGN_IN } from '../core/agent-archive.js';
import type { SyncFile } from './agent-sync-queue.js';
import { remoteAgentsOf } from './tynn-agent-identities.js';
import type { TynnSessionPort } from './tynn-agent-token.js';

/**
 * A DELETE HERE ARCHIVES THE AGENT IN TYNN, FOR EVERYONE, AND CAN BE UNDONE (Tynn #1275).
 *
 * - WRITTEN DOWN FIRST. What is owed is on disk before the agent leaves this computer's list, and stays until Tynn has said that
 *   it is archived, that it is gone, or that this person may not.
 * - ONLY WHERE IT CAN BE RESTORED. An older Tynn says no `revision` with its agents, and its archive is final: nothing is sent to it.
 * - ONCE. The change has a name and the revision it started from, both kept: after a lost answer the very same one is repeated.
 * - NOT WHAT SOMEBODY USES AGAIN. An agent of that name here, or one here that has this Tynn agent, ends the wait. A key made after
 *   the delete means somebody set it up elsewhere: then nothing is sent, and the person decides on its row.
 */
interface Place { readonly userId: string; readonly projectId: string; readonly remoteId: string }
interface Leaving extends Place {
    readonly id: string; readonly workspaceId: string; readonly name: string; readonly provider: string; readonly askedAt: number;
    /** Its keys in Tynn when it was deleted. null: Tynn was not there to say; then by when they were made. */
    readonly seen: readonly string[] | null;
    readonly state: LeavingState;
    /** Asked for, and its answer not here yet. */
    readonly sending?: { readonly changeId: string; readonly revision: number };
}
export interface AgentArchivePorts {
    readonly file: SyncFile;
    tynn(): TynnSessionPort | null;
    /** The Tynn agent an agent here is, for this person when they have one. null: none. */
    placeOf(agentId: string): Promise<Place | null>;
    /** Has an agent of this computer that Tynn agent? */
    placeTaken(place: Place): Promise<boolean>;
    /** The project a workspace is linked to. null: none. Throws when that cannot be read. */
    projectOf(workspaceId: string): Promise<string | null>;
    /** Is an agent of this name on this computer's list, in that workspace? */
    registered(workspaceId: string, name: string): boolean;
    /** Its files out of the workspace's .trash. Why not, or null. */
    putBack(workspaceId: string, name: string): Promise<string | null>;
    /** It was restored: an agent here that is this one asks for its key again. */
    restored(workspaceId: string, name: string): Promise<void>;
    schedule(ms: number, run: () => void): () => void;
    now(): number;
    newId(): string;
    /** A row of this workspace's list changed. */
    onChange(workspaceId: string): void;
    log?(line: string): void;
}

type Remote = NonNullable<ReturnType<typeof remoteAgentsOf>>[number] & { readonly revision?: unknown };
type Key = Remote['tokens'][number] & { readonly created_at?: unknown };
type Reply = { readonly status: number; readonly body: unknown };
class Later extends Error { constructor(/** Not asked: Genie and Tynn are too far apart in version. */ readonly apart: TynnMismatchKind | null = null) { super(); } }
const waitsFor = (why: Later): 'no-answer' | TynnMismatchKind => why.apart ?? 'no-answer';
/** After no answer; the last one repeats while something waits for one. */
const RETRY_MS: readonly number[] = [30_000, 120_000, 600_000, 1_800_000];
/** A Tynn that cannot restore yet may be a newer one by then. */
const NEWER_MS = 3_600_000;
/** The question before a Delete does not wait longer than this for Tynn. */
const OUTLOOK_MS = 6_000;
const TRIES = 3;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const canRestore = (a: Remote): boolean => typeof a.revision === 'number';
const active = (a: Remote): string[] => a.tokens.filter((t) => t.active).map((t) => t.public_id.toLowerCase());
const STATES: ReadonlySet<unknown> = new Set<LeavingState>(['sending', 'signed-out', 'no-answer', 'cannot-restore', 'used-again', 'not-allowed']);
function parsed(text: string): Leaving[] {
    const list: unknown = JSON.parse(text);
    if (!isRecord(list) || list.version !== 1 || !Array.isArray(list.agents)) throw new Error('not this list');
    for (const e of list.agents) {
        if (!isRecord(e) || ![e.id, e.workspaceId, e.name, e.provider, e.userId, e.projectId, e.remoteId].every((v) => typeof v === 'string') || typeof e.askedAt !== 'number' || !(STATES.has(e.state) || isApart(e.state)) || (e.seen !== null && !Array.isArray(e.seen))) throw new Error('not this list');
    }
    return list.agents as unknown as Leaving[];
}

export function agentArchive(ports: AgentArchivePorts) {
    let entries: Leaving[] = [];
    let opened: Promise<void> | null = null;
    /** Written down, and the agent not off the list yet. */
    const leaving = new Set<string>();
    let timer: (() => void) | null = null, failures = 0;
    let running: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const work = running.then(run, run); running = work.catch(() => {}); return work; };
    const log = (line: string): void => ports.log?.(`tynn agent archive ${line}`);

    const open = (): Promise<void> => (opened ??= (async () => {
        const text = await ports.file.read();
        if (text === null) return;
        try { entries = parsed(text); }
        // It holds no secret and nothing that cannot be done again by hand: kept beside, and said in the log.
        catch { await ports.file.setAside(); log('list unreadable, put aside'); }
    })().catch((error: unknown) => { opened = null; throw error; }));
    const write = async (next: Leaving[]): Promise<void> => {
        await ports.file.write(JSON.stringify({ version: 1, agents: next }));
        const before = entries;
        entries = next;
        const rows = (list: Leaving[], id: string) => JSON.stringify(list.filter((e) => e.workspaceId === id).map((e) => [e.id, e.state]));
        for (const id of new Set([...before, ...next].map((e) => e.workspaceId))) if (rows(before, id) !== rows(next, id)) ports.onChange(id);
    };
    const drop = (id: string): Promise<void> => write(entries.filter((e) => e.id !== id));
    const set = (id: string, more: Partial<Leaving>): Promise<void> => {
        const next = entries.map((e) => (e.id === id ? { ...e, ...more } : e));
        return JSON.stringify(next) === JSON.stringify(entries) ? Promise.resolve() : write(next);
    };

    const signedIn = (): string | null => { const tynn = ports.tynn(); return tynn?.status().signedIn ? tynn.userId?.() ?? null : null; };
    const ask = async (user: string, path: string, method: 'GET' | 'POST' | 'PATCH', body?: unknown): Promise<Reply> => {
        const tynn = ports.tynn();
        if (!tynn || signedIn() !== user) throw new Later();
        try {
            const answer = await tynn.request(path, { method, ...(body === undefined ? {} : { body }) });
            const apart = answer.ok ? null : await answeredApart(answer);
            if (apart) throw new Later(apart);
            if (signedIn() !== user || (!answer.ok && (answer.status >= 500 || [401, 408, 419, 426, 429].includes(answer.status)))) throw new Later();
            return { status: answer.status, body: await answer.json().catch((error: unknown) => { if (answer.ok) throw error; return null; }) };
        } catch (error) { throw error instanceof Later ? error : new Later(tynnApart(error)); }
    };
    const pathOf = (projectId: string): string => `/api/v1/projects/${encodeURIComponent(projectId)}/agents`;
    /** null: this person may not. Tynn says that as it says that a sign-in has ended, so the account is asked first. */
    const list = async (user: string, projectId: string): Promise<Remote[] | null> => {
        const answer = await ask(user, pathOf(projectId), 'GET');
        if (answer.status >= 400) {
            if ((await ask(user, '/api/v1/me', 'GET')).status >= 400) throw new Later();
            return null;
        }
        const agents = remoteAgentsOf(answer.body, projectId);
        if (agents === null) throw new Later();
        return agents as Remote[];
    };
    const inTime = async <T>(work: Promise<T>): Promise<T> => {
        let stop = (): void => {};
        try { return await Promise.race([work, new Promise<never>((_, no) => { stop = ports.schedule(OUTLOOK_MS, () => no(new Later())); })]); } finally { stop(); }
    };

    const lookAt = async (agentId: string): Promise<{ place: Place; outlook: Exclude<ArchiveOutlook, null>; seen: string[] | null } | null> => {
        const place = await ports.placeOf(agentId);
        if (place === null) return null;
        const user = signedIn();
        if (user === null) return { place, outlook: 'signed-out', seen: null };
        // Whoever is signed in and asks for it archives it, whoever's key the agent had.
        const mine = { ...place, userId: user };
        try {
            const agents = await inTime(list(user, place.projectId));
            if (agents === null) return { place: mine, outlook: 'not-allowed', seen: null };
            const remote = agents.find((a) => a.id === place.remoteId);
            if (!remote || remote.status === 'archived') return null;
            return { place: mine, outlook: canRestore(remote) ? 'archives' : 'cannot-restore', seen: active(remote) };
        } catch (error) {
            if (!(error instanceof Later)) throw error;
            return { place: mine, outlook: signedIn() === null ? 'signed-out' : waitsFor(error), seen: null };
        }
    };

    /** One of them, to its end or to why it waits. */
    const settleOne = async (id: string): Promise<void> => {
        for (let tries = 0; tries < TRIES; tries++) {
            const e = entries.find((x) => x.id === id);
            if (!e || leaving.has(id)) return;
            const usedHere = async (): Promise<boolean> => ports.registered(e.workspaceId, e.name) || await ports.placeTaken(e);
            if (await usedHere()) { log(`${e.name} is used here again: not archived`); return drop(id); }
            if (e.state === 'used-again' || e.state === 'not-allowed') return;
            if (signedIn() !== e.userId) return set(id, { state: 'signed-out' });
            const agents = await list(e.userId, e.projectId);
            if (agents === null) return set(id, { state: 'not-allowed' });
            const remote = agents.find((a) => a.id === e.remoteId);
            if (!remote || remote.status === 'archived') { log(`${e.name} archived`); return drop(id); }
            if (!canRestore(remote)) return set(id, { state: 'cannot-restore' });
            let sending = e.sending;
            if (!sending) {
                const since = (t: Key): boolean => (e.seen !== null ? !e.seen.includes(t.public_id.toLowerCase()) : Date.parse(String(t.created_at)) > e.askedAt);
                if (remote.tokens.some((t) => t.active && since(t as Key))) return set(id, { state: 'used-again' });
                sending = { changeId: ports.newId(), revision: remote.revision as number };
                await set(id, { state: 'sending', sending });
                if (await usedHere()) continue;
            }
            const answer = await ask(e.userId, `${pathOf(e.projectId)}/${encodeURIComponent(e.remoteId)}`, 'PATCH', { status: 'archived', expected_revision: sending.revision, change_id: sending.changeId });
            if (answer.status < 400) { log(`${e.name} archived`); return drop(id); }
            // Changed there since: looked at anew.
            const { sending: _answered, ...rest } = entries.find((x) => x.id === id) ?? e;
            await write(entries.map((x) => (x.id === id ? rest : x)));
            if (answer.status !== 409) { log(`${e.name} refused ${answer.status}`); return set(id, { state: 'not-allowed' }); }
        }
        throw new Later();
    };

    const wait = (ms: number): void => { timer?.(); timer = ports.schedule(ms, () => { timer = null; void settle(); }); };
    const pass = async (): Promise<void> => {
        await open();
        let away: Later | null = null;
        for (const { id } of [...entries]) {
            if (away) { if (entries.find((e) => e.id === id)?.state === 'sending') await set(id, { state: waitsFor(away) }); continue; }
            try { await settleOne(id); }
            catch (error) {
                if (!(error instanceof Later)) throw error;
                if (signedIn() === entries.find((e) => e.id === id)?.userId) { away = error; await set(id, { state: waitsFor(error) }); } else await set(id, { state: 'signed-out' });
            }
        }
        if (away) return wait(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!);
        failures = 0;
        if (entries.some((e) => e.state === 'cannot-restore')) wait(NEWER_MS); else { timer?.(); timer = null; }
    };
    /** Look at what is owed: at Genie's start, when an account signs in, when Tynn answers again, and after a delete. */
    const settle = (): Promise<void> => inTurn(pass).catch((error: unknown) => {
        log(`stopped: ${error instanceof Error ? error.message : String(error)}`);
        wait(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!);
    });

    return {
        settle,
        /** What the question before a Delete says of Tynn. */
        outlook: async (agentId: string): Promise<ArchiveOutlook> => (await lookAt(agentId))?.outlook ?? null,
        /**
         * AN AGENT IS BEING DELETED: written down, before it leaves the list. Throws when it could not be; then nothing has
         * changed. `done`: it is off the list. `undo`: it stays after all.
         */
        begin: async (agent: { readonly id: string; readonly workspaceId: string; readonly name: string; readonly provider: string }): Promise<{ done(): void; undo(): Promise<void> }> => {
            const at = await lookAt(agent.id);
            if (at === null || at.outlook === 'not-allowed') return { done: () => {}, undo: async () => {} };
            const id = ports.newId();
            const state: LeavingState = at.outlook === 'archives' ? 'sending' : at.outlook;
            leaving.add(id);
            try {
                await inTurn(async () => {
                    await open();
                    await write([...entries.filter((e) => e.remoteId !== at.place.remoteId), { ...at.place, id, workspaceId: agent.workspaceId, name: agent.name, provider: agent.provider, askedAt: ports.now(), seen: at.seen, state }]);
                });
            } catch (error) { leaving.delete(id); throw error; }
            return {
                done: () => { leaving.delete(id); void settle(); },
                undo: async () => {
                    // One that cannot be written off now is not sent either, as its agent is on the list; it is written off later.
                    try { await inTurn(async () => { leaving.delete(id); await drop(id); }); } catch (error) { void settle(); throw error; }
                },
            };
        },
        /** Those of a workspace not archived yet, for its list. One that is on the list again is not among them. */
        of: (workspaceId: string): LeavingAgent[] => entries.filter((e) => e.workspaceId === workspaceId && !leaving.has(e.id) && !ports.registered(workspaceId, e.name)).map(({ id, name, provider, state }) => ({ id, name, provider, state })),
        /** Is that one leaving Tynn from here? It is then not offered as one of the project's. */
        isLeaving: (remoteId: string): boolean => entries.some((e) => e.remoteId === remoteId),
        /**
         * A new agent of this name is about to be here: what is owed for the one before is not sent any more. `stays`: by
         * somebody who may not decide about that (Tynn #1832): why not, and it is owed as before.
         */
        usedAgain: async (workspaceId: string, name: string, stays = false): Promise<string | null> => {
            const same = (e: Leaving): boolean => e.workspaceId === workspaceId && e.name.toLowerCase() === name.toLowerCase();
            if (!entries.some(same)) return null;
            if (stays) return nameIsLeaving(name);
            await inTurn(() => write(entries.filter((e) => !same(e))));
            return null;
        },
        /** The person's press on its row. */
        choose: (workspaceId: string, id: string, choice: LeavingChoice): Promise<ArchiveAnswer> => inTurn(async (): Promise<ArchiveAnswer> => {
            await open();
            const e = entries.find((x) => x.id === id && x.workspaceId === workspaceId);
            if (!e) return { ok: false, reason: 'This is settled already: look at the list again.' };
            if (choice !== 'archive') {
                // Asked for and not answered: it may be archived by now, and then only a Restore brings it back.
                if (e.sending) return { ok: false, reason: 'Genie has asked Tynn to archive it and has no answer yet. Once it is archived you can restore it here.' };
                await drop(id);
                const note = choice === 'keep' ? await ports.putBack(workspaceId, e.name) : null;
                return { ok: true, ...(note === null ? {} : { note }) };
            }
            // The yes is to every key there is now.
            if (signedIn() !== e.userId) return { ok: false, reason: RESTORE_SIGN_IN };
            try {
                const remote = (await list(e.userId, e.projectId))?.find((a) => a.id === e.remoteId);
                await set(id, { seen: remote ? active(remote) : e.seen, state: 'sending' });
                await settleOne(id);
                return { ok: true };
            } catch (error) {
                if (!(error instanceof Later)) throw error;
                await set(id, { state: waitsFor(error) });
                wait(RETRY_MS[0]!);
                return { ok: false, reason: error.apart ? leavingWords(error.apart) : 'Tynn did not answer. Genie asks again by itself.' };
            }
        }),
        /** THE RESTORE BUTTON: back in Tynn for everyone, and its files back in the workspace when this computer has them. */
        restore: (workspaceId: string, remoteId: string): Promise<ArchiveAnswer> => inTurn(async (): Promise<ArchiveAnswer> => {
            await open();
            const user = signedIn();
            let projectId: string | null;
            try { projectId = await ports.projectOf(workspaceId); } catch { return { ok: false, reason: 'The workspace’s link to Tynn (project.json) could not be read.' }; }
            if (projectId === null) return { ok: false, reason: 'This workspace is not linked to Tynn.' };
            if (user === null) return { ok: false, reason: RESTORE_SIGN_IN };
            try {
                const answer = await ask(user, `${pathOf(projectId)}/${encodeURIComponent(remoteId)}/restore`, 'POST', {});
                const done = answer.status < 400 || (answer.status === 409 && isRecord(answer.body) && answer.body.error === 'agent-not-archived');
                const agents = await list(user, projectId);
                if (agents === null) return { ok: false, reason: RESTORE_REFUSED };
                const remote = agents.find((a) => a.id === remoteId);
                if (!remote) return { ok: false, reason: 'Tynn no longer has this agent.' };
                if (!done || remote.status === 'archived') return { ok: false, reason: `Tynn did not restore ${remote.name} (${answer.status}).` };
                log(`${remote.name} restored`);
                if (entries.some((e) => e.remoteId === remoteId)) await write(entries.filter((e) => e.remoteId !== remoteId));
                const note = await ports.putBack(workspaceId, remote.name);
                await ports.restored(workspaceId, remote.name);
                return { ok: true, ...(note === null ? {} : { note }) };
            } catch (error) {
                if (error instanceof Later) return { ok: false, reason: signedIn() === null ? RESTORE_SIGN_IN : error.apart ? restoreApart(error.apart) : RESTORE_NO_ANSWER };
                throw error;
            }
        }),
    };
}
export type AgentArchive = ReturnType<typeof agentArchive>;
