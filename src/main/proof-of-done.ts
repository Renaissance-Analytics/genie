import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { canonicalize } from '../core/jcs.js';
import type { KeychainRead, KeychainResult, SecretName } from './keychain.js';

/**
 * PROOF-OF-DONE, THE HOST'S HALF (Tynn #742; the owner, 2026-11-15: "the genie host signs on behalf of the logged in tynn
 * user on the host machine"). One Ed25519 key per host. Its private half lives in the OS credential store and nowhere
 * else: no file, no log line, no workspace. Its public half is registered with the signed-in person's Tynn. Tynn then lists
 * the claims waiting for this key; the host checks each claim's hash is the SHA-256 of the claim's canonical form (RFC 8785)
 * and signs the 32 bytes — alone when Tynn says an agent's Done may be signed by the agent, after the person's Sign when it
 * says HITL — and then only for a task the PERSON finished, asked once per Slice (Tynn #772: an agent's task is backed by its
 * Slice's gate, merge and review, and is never put to the person). A signed PoD is written as a git note on each attested
 * commit and the notes ref is pushed.
 *
 * NOTHING HERE BLOCKS. A failed request, a commit that is not here yet, a push that has no route: each is said in the log,
 * kept for the next poll, and never stops the next claim.
 */

export const POD_KEY_SECRET: SecretName = 'pod/host-key';
export const POD_NOTES_REF = 'refs/notes/proof-of-done';
/** A note that could not be written or pushed is given up on after this long. */
const RETRY_FOR_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * A REFUSAL IS NOT ASKED AGAIN EVERY MINUTE (Tynn #755). Tynn answers every unauthorized request with 404, so a 4xx from
 * the PoD routes says "not for this credential", not "try again in a minute": the whole conversation waits, from 2 minutes
 * doubling to 6 hours. A new pairing credential or another person starts it again at once; a 5xx or the network does not
 * count as a refusal and is tried on the next poll.
 */
const REFUSED_FIRST_MS = 2 * 60 * 1000;
const REFUSED_CAP_MS = 6 * 60 * 60 * 1000;
const refusal = (status: number): boolean => status >= 400 && status < 500;
/** Why a parked Sign is taken off the Deck (Tynn #858): the approval queue records it as the reason. */
export const POD_WITHDRAWN = 'Tynn no longer lists this claim as waiting';
const inWords = (ms: number): string => (ms < 60 * 60 * 1000 ? `${Math.round(ms / 60_000)} min` : `${Number((ms / 3_600_000).toFixed(1))} h`);

/** Hex of the first 16 bytes of SHA-256 of the raw 32-byte public key — Tynn's `key_id`. */
export function podKeyId(rawPublicKey: Uint8Array): string {
    return createHash('sha256').update(rawPublicKey).digest().subarray(0, 16).toString('hex');
}

/** A git note still to be written (`note`) or its notes ref still to be pushed (`push`). */
export interface PendingNote {
    readonly stage: 'note' | 'push';
    readonly sha: string;
    readonly text: string;
    /** The repository the note is in, once found (always for `push`). */
    readonly path: string | null;
    readonly at: number;
    /** It waits for the person's yes to the workspace: kept until then, however long. */
    readonly waits?: true;
}

type Response = { ok: boolean; status: number; json(): Promise<unknown> };
/** `refused`: git was not run there at all (Genie's git safety, Tynn #364); `error` says why. `waits`: until the person trusts the workspace. */
type GitResult = { readonly ok: boolean; readonly stdout: string; readonly error?: string; readonly refused?: true; readonly waits?: true };

export interface PodPorts {
    readonly keychain: {
        get(name: SecretName): Promise<KeychainRead>;
        set(name: SecretName, value: string): Promise<KeychainResult>;
    };
    readonly tynn: {
        signedIn(): boolean;
        userId(): string | null;
        /** Who the pairing credential is (never the secret): a new one, after signing in again, asks again at once. */
        credentialId?(): string | null;
        request(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Response>;
    };
    /**
     * The person's Sign / Decline for one HITL claim: `detail` names the task, the score and the commits. `signal` aborts
     * (reason `POD_WITHDRAWN`) when Tynn stops listing the claim as waiting (Tynn #858): the ask leaves the Deck unanswered.
     */
    approve(request: { readonly id: string; readonly detail: string; readonly signal: AbortSignal }): Promise<'allowed' | 'denied' | 'expired'>;
    workspaces(): readonly { readonly id: string; readonly path: string }[];
    git(cwd: string, args: readonly string[]): Promise<GitResult>;
    /** What is still owed to git, kept across restarts. */
    readonly retry: { load(): Promise<PendingNote[]>; save(notes: PendingNote[]): Promise<void> };
    label(): string;
    log(line: string): void;
    now?(): number;
}

interface Held { readonly privateKey: KeyObject; readonly raw: Buffer; readonly keyId: string }

const SHA = /^[0-9a-f]{7,64}$/i;
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const rawPublic = (privateKey: KeyObject): Buffer => Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x as string, 'base64url');

export class ProofOfDone {
    readonly #ports: PodPorts;
    #held: Held | null = null;
    /** The person and credential the key was registered for (`#who`). */
    #registeredFor: string | null = null;
    /** Tynn refused this person and credential: nothing is asked until `until` (Tynn #755). */
    #refused: { readonly who: string; readonly until: number; readonly wait: number } | null = null;
    #told = new Set<string>();
    /** Every claim answered or being answered this run: Tynn's list is asked again each poll. */
    readonly #handled = new Set<string>();
    readonly #inFlight = new Set<Promise<void>>();
    /** Each HITL claim waiting on the person, by id: what a poll that no longer lists it withdraws (Tynn #858). */
    readonly #asking = new Map<string, AbortController>();
    /**
     * Claims the person SIGNED whose signature Tynn has not taken yet (a 429 or a 5xx, Tynn #742: Sign all on a long list
     * outruns Tynn's 60 a minute). The next poll that lists one sends its signature again, never asking the person twice.
     */
    readonly #signed = new Set<string>();
    /** Each task's words, as Tynn describes it, by project and task: asked once a run, however often its claim is listed. */
    readonly #tasks = new Map<string, Promise<TaskWords | null>>();
    /**
     * ONE ASK PER SLICE (Tynn #772). The line the person is asked to sign for each Slice, made once a run so every claim of
     * the Slice joins the one ask (the approval queue joins asks with the same words); and the person's answer for each
     * Slice this run, so a later task of a Slice they signed is signed without asking again, and one they declined is not
     * asked again.
     */
    readonly #sliceLines = new Map<string, Promise<string>>();
    readonly #sliceAnswers = new Map<string, 'allowed' | 'denied'>();
    #retrying = false;
    #changing: Promise<void> = Promise.resolve();

    constructor(ports: PodPorts) {
        this.#ports = ports;
    }

    #say(line: string, once?: string): void {
        if (once !== undefined) { if (this.#told.has(once)) return; this.#told.add(once); }
        this.#ports.log(`proof-of-done: ${line}`);
    }

    /** The key, from the credential store; made and kept there the first time. Null (and said) when the store would not keep it. */
    async #key(): Promise<Held | null> {
        if (this.#held) return this.#held;
        const read = await this.#ports.keychain.get(POD_KEY_SECRET);
        if (read.kind === 'unavailable') { this.#say('the credential store did not answer, so no signing key is kept or used', 'store'); return null; }
        let privateKey: KeyObject;
        if (read.kind === 'value') {
            try { privateKey = createPrivateKey({ key: Buffer.from(read.value, 'base64url'), format: 'der', type: 'pkcs8' }); }
            catch { this.#say('the kept signing key could not be read, so nothing is signed', 'unreadable'); return null; }
        } else {
            privateKey = generateKeyPairSync('ed25519').privateKey;
            const der = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
            const stored = await this.#ports.keychain.set(POD_KEY_SECRET, der);
            // A key the store would not keep is gone at the next start: never used, so nothing is registered that cannot sign later.
            if (!stored.ok) { this.#say('the credential store would not keep the signing key, so none is used', 'store'); return null; }
        }
        const raw = rawPublic(privateKey);
        this.#held = { privateKey, raw, keyId: podKeyId(raw) };
        return this.#held;
    }

    #now(): number { return (this.#ports.now ?? Date.now)(); }

    /** Tynn refused `who`: wait twice as long as last time (from 2 minutes, to 6 hours), and say when it asks again. */
    #refuse(who: string, line: string): void {
        const wait = this.#refused?.who === who ? Math.min(this.#refused.wait * 2, REFUSED_CAP_MS) : REFUSED_FIRST_MS;
        this.#refused = { who, until: this.#now() + wait, wait };
        this.#say(`${line}; asking again in ${inWords(wait)}`);
    }

    async #register(held: Held, who: string): Promise<boolean> {
        if (this.#registeredFor === who) return true;
        const res = await this.#ports.tynn.request('/api/v1/pod/host-keys', { method: 'POST', body: { public_key: held.raw.toString('base64url'), label: this.#ports.label() } });
        if (res.ok) { this.#registeredFor = who; this.#refused = null; this.#say(`host key ${held.keyId} registered with Tynn`); return true; }
        if (refusal(res.status)) this.#refuse(who, `Tynn did not take the host key (${res.status})`);
        else this.#say(`Tynn did not take the host key (${res.status})`);
        return false;
    }

    /** One poll: register the key, finish what git is owed, then answer each claim waiting for this host. Claims are not awaited past starting them. */
    async tick(): Promise<void> {
        try {
            if (!this.#ports.tynn.signedIn()) return;
            const userId = this.#ports.tynn.userId();
            if (userId === null) return;
            // The person AND the credential: signing in again (a new pairing) or as someone else asks again at once.
            const who = `${userId}\u0000${this.#ports.tynn.credentialId?.() ?? ''}`;
            if (this.#refused !== null) {
                if (this.#refused.who !== who) this.#refused = null;
                else if (this.#now() < this.#refused.until) return;
            }
            const held = await this.#key();
            if (!held) return;
            if (!(await this.#register(held, who))) return;
            await this.#retryNotes();
            const res = await this.#ports.tynn.request('/api/v1/pod/pending', { method: 'GET' });
            if (!res.ok) {
                if (refusal(res.status)) this.#refuse(who, `Tynn did not list the claims waiting (${res.status})`);
                else this.#say(`Tynn did not list the claims waiting (${res.status})`);
                return;
            }
            this.#refused = null;
            const body = (await res.json().catch(() => null)) as { data?: unknown } | null;
            const items = Array.isArray(body?.data) ? body.data : [];
            this.#withdraw(new Set(items.map((raw) => (raw as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === 'string')));
            for (const raw of items) {
                const item = raw as { id?: unknown; approval?: unknown; host_key_id?: unknown; claim?: unknown; claim_hash?: unknown };
                if (typeof item.id !== 'string' || item.host_key_id !== held.keyId || this.#handled.has(item.id)) continue;
                this.#handled.add(item.id);
                const work = this.#answer(held, item.id, item).catch((error: unknown) => {
                    // Not Tynn's answer: the network. The claim is still waiting, so the next poll tries it again.
                    this.#handled.delete(item.id as string);
                    this.#say(`claim ${String(item.id)} could not be answered: ${said(error)}`);
                });
                this.#inFlight.add(work);
                void work.finally(() => this.#inFlight.delete(work));
            }
        } catch (error) {
            this.#say(`poll failed: ${said(error)}`);
        }
    }

    /**
     * A SIGN NOBODY CAN GIVE IS NOT ASKED FOR (Tynn #858). Only after a poll Tynn answered: each HITL ask whose claim is no
     * longer among `waiting` (superseded, signed elsewhere, withdrawn) is aborted, so its card leaves the Deck with no
     * answer and the claim is never signed. A failed poll never gets here, so it withdraws nothing.
     */
    #withdraw(waiting: ReadonlySet<string>): void {
        // A signature still owed for a claim Tynn no longer lists is owed no more.
        for (const id of this.#signed) if (!waiting.has(id)) this.#signed.delete(id);
        for (const [id, asking] of this.#asking) {
            if (waiting.has(id)) continue;
            this.#asking.delete(id);
            // Not answered: should Tynn list it again, it is asked again.
            this.#handled.delete(id);
            asking.abort(POD_WITHDRAWN);
        }
    }

    /**
     * WHAT THE CLAIM IS FOR, IN WORDS (Tynn #742): the claim names its project and task by id only, so Tynn's own task
     * detail is read — the Tynn tab's door (`GET /api/v1/projects/{project}/tasks/{task}`: its `number`, `title` and
     * `project.name`). Asked once per task a run; null when Tynn would not say, and the ask names the repository instead.
     */
    #taskWords(claim: unknown): Promise<TaskWords | null> {
        const request = (claim as { request?: { project?: unknown; task?: unknown } } | null)?.request;
        const project = request?.project;
        const task = request?.task;
        if ((typeof project !== 'string' && typeof project !== 'number') || (typeof task !== 'string' && typeof task !== 'number')) return Promise.resolve(null);
        const key = `${String(project)}\u0000${String(task)}`;
        let words = this.#tasks.get(key);
        if (!words) {
            words = (async (): Promise<TaskWords | null> => {
                try {
                    const res = await this.#ports.tynn.request(`/api/v1/projects/${encodeURIComponent(String(project))}/tasks/${encodeURIComponent(String(task))}`, { method: 'GET' });
                    if (!res.ok) return null;
                    const body = (await res.json().catch(() => null)) as { number?: unknown; title?: unknown; project?: { name?: unknown } | null; slice?: { number?: unknown; title?: unknown } | null } | null;
                    const title = typeof body?.title === 'string' && body.title.trim() !== '' ? body.title.trim() : null;
                    if (title === null) return null;
                    const number = typeof body?.number === 'number' || (typeof body?.number === 'string' && body.number !== '') ? String(body!.number) : null;
                    const projectName = typeof body?.project?.name === 'string' && body.project.name.trim() !== '' ? body.project.name.trim() : null;
                    const sliceTitle = typeof body?.slice?.title === 'string' && body.slice.title.trim() !== '' ? body.slice.title.trim() : null;
                    const sliceNumber = typeof body?.slice?.number === 'number' || (typeof body?.slice?.number === 'string' && body.slice.number !== '') ? String(body!.slice!.number) : null;
                    return { number, title, project: projectName, slice: sliceTitle === null ? null : { number: sliceNumber, title: sliceTitle } };
                } catch { return null; }
            })();
            // A lookup that failed is asked again next time: only an answer is kept.
            void words.then((w) => { if (w === null) this.#tasks.delete(key); });
            this.#tasks.set(key, words);
        }
        return words;
    }

    /** The one line a Slice is asked with, made once a run from the first of its claims. */
    #sliceLine(slice: string, claim: unknown): Promise<string> {
        let line = this.#sliceLines.get(slice);
        if (!line) {
            line = this.#taskWords(claim).then((words) => describeSlice(claim, words));
            this.#sliceLines.set(slice, line);
        }
        return line;
    }

    /** Everything started so far has finished (a claim waiting on the person included). */
    async idle(): Promise<void> {
        while (this.#inFlight.size > 0) await Promise.all([...this.#inFlight]);
    }

    async #answer(held: Held, id: string, item: { approval?: unknown; claim?: unknown; claim_hash?: unknown }): Promise<void> {
        let canonical: string;
        try { canonical = canonicalize(item.claim); } catch { this.#say(`claim ${id} refused: it is not canonical JSON`); return; }
        const expected = createHash('sha256').update(canonical, 'utf8').digest();
        const given = typeof item.claim_hash === 'string' ? Buffer.from(item.claim_hash, 'base64url') : Buffer.alloc(0);
        if (given.length !== 32 || !given.equals(expected)) { this.#say(`claim ${id} refused: its hash is not the SHA-256 of its claim`); return; }

        if (item.approval === 'hitl' && !this.#signed.has(id)) {
            // AN AGENT'S TASK IS NEVER PUT TO THE PERSON (Tynn #772): a task finished inside a Slice is backed by the Slice's
            // gate run, merge and independent review, which Tynn enforces at accept. A per-task Sign was only noise, and a
            // person-approval claim is never signed without the person either: it is left with Tynn.
            if (finishedByAgent(item.claim)) {
                this.#say(`claim ${id} not asked: an agent finished this task, so its Slice's gate, merge and review stand for it`, `agent:${id}`);
                return;
            }
            const slice = sliceOf(item.claim);
            const answered = this.#sliceAnswers.get(slice);
            if (answered === 'denied') { this.#say(`claim ${id} not signed: the person declined its Slice`, `declined:${id}`); return; }
            if (answered !== 'allowed') {
                const asking = new AbortController();
                this.#asking.set(id, asking);
                let verdict: 'allowed' | 'denied' | 'expired';
                try { verdict = await this.#ports.approve({ id, detail: await this.#sliceLine(slice, item.claim), signal: asking.signal }); }
                finally { if (this.#asking.get(id) === asking) this.#asking.delete(id); }
                // Withdrawn while it waited: whatever the ask answered after that, Tynn is no longer waiting for this claim.
                if (asking.signal.aborted) { this.#say(`claim ${id} withdrawn: Tynn no longer lists it as waiting`); return; }
                if (verdict !== 'allowed') {
                    // A Proof-of-Done ask never expires on the Deck (Tynn #772); an 'expired' from elsewhere is not a Deny.
                    if (verdict === 'denied') this.#sliceAnswers.set(slice, 'denied');
                    else this.#handled.delete(id);
                    this.#say(`claim ${id} not signed: ${verdict === 'denied' ? 'the person declined its Slice' : 'the ask ended unanswered'}`);
                    return;
                }
                this.#sliceAnswers.set(slice, 'allowed');
            }
            this.#signed.add(id);
        } else if (item.approval !== 'agent' && item.approval !== 'hitl') {
            this.#say(`claim ${id} refused: unknown approval`);
            return;
        }

        const signature = sign(null, expected, held.privateKey).toString('base64url');
        const res = await this.#ports.tynn.request(`/api/v1/pod/${encodeURIComponent(id)}/signature`, { method: 'POST', body: { key_id: held.keyId, signature } });
        if (!res.ok) {
            // Not now (429) or not working (5xx): the next poll that lists the claim sends it again. A refusal is final.
            if (res.status === 429 || res.status >= 500) { this.#handled.delete(id); this.#say(`Tynn did not take the signature for ${id} yet (${res.status}); sending it again at the next poll`); return; }
            this.#signed.delete(id);
            this.#say(`Tynn did not take the signature for ${id} (${res.status})`);
            return;
        }
        this.#signed.delete(id);
        const body = (await res.json().catch(() => null)) as { data?: { token?: unknown }; token?: unknown } | null;
        const token = body?.data?.token ?? body?.token;
        if (typeof token !== 'string' || token === '') { this.#say(`Tynn signed ${id} but sent no token, so no note is written`); return; }
        this.#say(`signed ${id}`);
        const text = `${token}\n${canonical}`;
        const at = (this.#ports.now ?? Date.now)();
        const owed = commitsOf(item.claim).map((sha): PendingNote => ({ stage: 'note', sha, text, path: null, at }));
        if (owed.length === 0) return;
        // Kept before git is asked: Genie may end meanwhile.
        await this.#change((held) => [...held, ...owed]);
        await this.#settle(owed, owed);
    }

    /** Does what is owed, and only then takes it out of what is kept: what could not be done stays. */
    async #settle(owed: readonly PendingNote[], live: readonly PendingNote[]): Promise<void> {
        const kept = await this.#write(live), done = owed.map((n) => JSON.stringify(n));
        await this.#change((held) => [...held.filter((n) => { const at = done.indexOf(JSON.stringify(n)); if (at >= 0) done.splice(at, 1); return at < 0; }), ...kept]);
    }

    /** Write each note where its commit is and push what was written. Answers what could not be done. */
    async #write(notes: readonly PendingNote[]): Promise<PendingNote[]> {
        const kept: PendingNote[] = [];
        /** Where to push, and since when that is owed. */
        const pushed = new Map<string, number>(), now = (this.#ports.now ?? Date.now)();
        for (const note of notes) {
            let path = note.path;
            if (note.stage === 'note') {
                path = await this.#holder(note.sha);
                if (path === null) { kept.push(note); continue; }
                const added = await this.#ports.git(path, ['notes', '--ref=proof-of-done', 'add', '-f', '-m', note.text, note.sha]);
                if (!added.ok) { this.#say(`note on ${note.sha.slice(0, 7)} not written: ${added.error ?? 'git failed'}`, added.waits ? `waits:${note.sha}` : undefined); kept.push(added.waits ? { ...note, waits: true } : note); continue; }
            }
            if (path !== null) pushed.set(path, note.stage === 'note' ? now : Math.max(note.at, pushed.get(path) ?? 0));
            else kept.push(note);
        }
        for (const [path, at] of pushed) {
            const result = await this.#ports.git(path, ['push', 'origin', `${POD_NOTES_REF}:${POD_NOTES_REF}`]);
            if (!result.ok) {
                this.#say(`notes not pushed from ${path}: ${result.error ?? 'git failed'}`, result.waits ? `waits:${path}` : undefined);
                kept.push({ stage: 'push', sha: '', text: '', path, at, ...(result.waits ? { waits: true as const } : {}) });
            }
        }
        return kept;
    }

    async #holder(sha: string): Promise<string | null> {
        if (!SHA.test(sha)) return null;
        const refused: string[] = [];
        for (const workspace of this.#ports.workspaces()) {
            const has = await this.#ports.git(workspace.path, ['cat-file', '-e', `${sha}^{commit}`]);
            if (has.ok) return workspace.path;
            if (has.refused) refused.push(`${workspace.path}: ${has.error ?? 'git does not run there'}`);
        }
        // Not found where git ran; where it was not run, said (once a run), and the note waits for a later poll.
        if (refused.length > 0) this.#say(`note on ${sha.slice(0, 7)} waits: git was not run in ${refused.join('; ')}`, `refused:${sha}:${refused.join('|')}`);
        return null;
    }

    /** One change of what is kept at a time: two at once would lose one. */
    #change(to: (held: readonly PendingNote[]) => PendingNote[]): Promise<void> {
        this.#changing = this.#changing.then(async () => { await this.#ports.retry.save(to(await this.#ports.retry.load())); })
            .catch((error: unknown) => { this.#say(`could not keep what git is owed: ${said(error)}`); });
        return this.#changing;
    }

    async #retryNotes(): Promise<void> {
        if (this.#retrying) return;
        this.#retrying = true;
        try {
            const owed = await this.#ports.retry.load();
            if (owed.length === 0) return;
            const now = (this.#ports.now ?? Date.now)();
            // The time a note is tried for begins when its wait ends.
            const live = owed.filter((n) => n.waits === true || now - n.at < RETRY_FOR_MS).map(({ waits, ...n }): PendingNote => (waits === true ? { ...n, at: now } : n));
            // One push per repository is enough, however many entries ask for it: the newest counts.
            const newest = new Map<string | null, PendingNote>();
            for (const n of live) if (n.stage === 'push' && n.at > (newest.get(n.path)?.at ?? -1)) newest.set(n.path, n);
            await this.#settle(owed, live.filter((n) => n.stage === 'note' || (n.path !== null && newest.get(n.path) === n)));
        } catch (error) {
            this.#say(`retry failed: ${said(error)}`);
        } finally {
            this.#retrying = false;
        }
    }
}

/** The commits a claim attests: `work.commits`, each a sha or an object naming one. Anything that is not a hex sha is dropped. */
function commitsOf(claim: unknown): string[] {
    const commits = (claim as { work?: { commits?: unknown } } | null)?.work?.commits;
    if (!Array.isArray(commits)) return [];
    const shas = commits.map((c) => (typeof c === 'string' ? c : (c as { sha?: unknown; commit?: unknown; id?: unknown } | null)?.sha ?? (c as { commit?: unknown } | null)?.commit ?? (c as { id?: unknown } | null)?.id));
    return [...new Set(shas.filter((s): s is string => typeof s === 'string' && SHA.test(s)))];
}

/** A task as Tynn describes it: its number on the board, its title, its project's name, and its Slice. */
interface TaskWords { readonly number: string | null; readonly title: string; readonly project: string | null; readonly slice: { readonly number: string | null; readonly title: string } | null }

/** Whether an agent finished the task the claim is for: Tynn names that agent as the claim's `claimant.agent` (Tynn #856). */
function finishedByAgent(claim: unknown): boolean {
    const agent = (claim as { claimant?: { agent?: unknown } } | null)?.claimant?.agent;
    return (typeof agent === 'string' && agent !== '') || typeof agent === 'number';
}

/** The Slice a claim's task is in (`request.slice`; an older claim's `story`): the key its one ask is kept by. */
function sliceOf(claim: unknown): string {
    const r = (claim as { request?: { project?: unknown; slice?: unknown; story?: unknown; task?: unknown } } | null)?.request;
    const id = r?.slice ?? r?.story;
    return id !== undefined && id !== null && id !== ''
        ? `slice\u0000${String(r?.project ?? '')}\u0000${String(id)}`
        : `task\u0000${String(r?.project ?? '')}\u0000${String(r?.task ?? '?')}`;
}

/**
 * What the person is asked to sign, one line per Slice (Tynn #772): the Tynn project, the Slice's number and title. Without
 * Tynn's words, the claim's own repository and Slice stand in. No task and no score: the line stands for every task the
 * person finished in the Slice, and stays the same as more of them join it.
 */
function describeSlice(claim: unknown, words: TaskWords | null): string {
    const c = claim as { request?: { slice?: unknown; story?: unknown; task?: unknown }; work?: { repo?: unknown } } | null;
    const repo = typeof c?.work?.repo === 'string' && c.work.repo !== '' ? c.work.repo : null;
    if (words?.slice) return `${words.project ?? repo ?? 'Tynn'} · Slice ${words.slice.number !== null ? `#${words.slice.number} ` : ''}${words.slice.title} · the tasks you finished in it`;
    const slice = c?.request?.slice ?? c?.request?.story;
    const what = slice !== undefined && slice !== null && slice !== '' ? `Slice ${String(slice)}` : `task ${String(c?.request?.task ?? '?')}`;
    return `${words?.project ?? repo ?? 'Tynn'} · ${what} (Tynn did not send its title) · the tasks you finished in it`;
}
