import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { workspaceFolderName } from '../core/add-workspace.js';
import { samePath } from './claude-settings-follow.js';
import type { GitAuth } from './git-ports.js';
import { whileItIsCloned } from './git-read-policy.js';

/**
 * THE WORKSPACES TYNN ASSIGNS TO A CLOUD WORKSTATION (Tynn #1569). Nobody sits there to add one, so what its owner assigns on
 * tynn.ai is cloned and listed here, and what they take off it is put away: its agents and terminals end and it leaves the
 * list, and its folder stays as it is, with whatever was not pushed. Assigned again, that folder is used again.
 *
 * Tynn's list is the truth and every pass reads all of it, so an assignment made while this machine was off is found at the
 * next connect. A push only says "look now". Each step is told to Tynn, in order; how it ended is told again until it is taken.
 */
export type ProvisionStep = 'received' | 'cloning' | 'submodules' | 'agent_config' | 'ready';
interface Tick { readonly step: ProvisionStep; readonly status: 'running' | 'done' | 'error'; readonly message?: string }

export interface AssignedProject { readonly id: string; readonly name: string; readonly slug: string }
interface Assignment extends AssignedProject { readonly cloneUrl: string | null; readonly reason: string | null; readonly ownerSlug: string | null }
/** One this machine was given. `leaving`: being put away, which may stop half way. `away`: taken off it again; the folder is still there. */
interface Kept { readonly id: string; readonly path: string; readonly leaving?: true; readonly away?: true }
interface Listed { readonly id: string; readonly path: string; readonly asleep?: boolean }
export type Done = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface AssignedWorkspacesPorts {
    /** Where this is kept over a restart. */
    readonly file: string;
    /** The folder the workspaces are cloned into. */
    readonly parent: string;
    /** A call under this workstation at Tynn, signed with its key (host-contacts.ts workstationCalls). Throws when there is no answer. */
    readonly call: (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<{ readonly status: number; readonly body: unknown }>;
    readonly git: {
        /** The repository alone. */
        clone(url: string, into: string, auth: GitAuth): Promise<void>;
        /** The repositories directly in one, by their folder in it, with the address its `.gitmodules` gives each. */
        submodulesIn(path: string): Promise<readonly { readonly path: string; readonly url: string }[]>;
        /** Clone those, and not the ones in them. */
        checkoutSubmodules(path: string, auth: GitAuth): Promise<void>;
    };
    readonly folders: {
        exists(path: string): Promise<boolean>;
        /** The Tynn project its project.json names, or null. */
        projectOf(path: string): Promise<string | null>;
        /** Name this project in its project.json. */
        link(path: string, project: AssignedProject): Promise<Done>;
        move(from: string, to: string): Promise<void>;
        /** Only ever a clone that did not finish. */
        discard(path: string): Promise<void>;
    };
    readonly genie: {
        workspaces(): readonly Listed[];
        add(id: string, path: string): Promise<void>;
        /** End what runs in it and take it off the list; its folder is not touched. */
        putAway(id: string): Promise<Done>;
        /** Wake one that sleeps. */
        wake(id: string): Promise<Done>;
    };
    /** Run `fn` after `ms`; answers a cancel. */
    readonly schedule: (fn: () => void, ms: number) => () => void;
    readonly now: () => number;
    readonly log: (line: string) => void;
}

/** Read again without a push this often: a network may let calls through and no socket. */
export const ASSIGNED_RECHECK_MS = 5 * 60_000;
/** How long one that could not be cloned is left before it is tried again by itself; assigning it again tries at once. */
export const CLONE_RETRY_MS = [ASSIGNED_RECHECK_MS, 30 * 60_000, 2 * 3_600_000] as const;
/** Tynn was too busy to give a clone its access, or did not answer: looked again this soon. */
export const BUSY_RETRY_MS = 60_000;
/** Tynn refuses a longer message, and the whole report with it. */
export const MESSAGE_MAX = 500;
const CUT = '…';
/** What Genie lists a folder as. */
const idAt = (path: string): string => basename(path).replace(/[.]agi$/i, '');
const nameTaken = (id: string): string => `There is already a workspace named ${id} on this machine.`;

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** Its end is kept: git says the reason last. Counted as Tynn counts, by whole characters. */
export function fitMessage(message: string): string {
    const chars = Array.from(message);
    return chars.length <= MESSAGE_MAX ? message : CUT + chars.slice(chars.length - MESSAGE_MAX + 1).join('');
}

function parseAssignment(raw: unknown): Assignment | null {
    if (!isRecord(raw)) return null;
    const id = text(raw.projectId), slug = text(raw.slug);
    if (id === null || slug === null || workspaceFolderName(slug) === '') return null;
    return { id, slug, name: text(raw.name) ?? slug, cloneUrl: text(raw.cloneUrl), reason: text(raw.reason), ownerSlug: text(raw.ownerSlug) };
}

/** The GitHub account an address names, as it is written there; null for any other place. */
export function githubOwnerIn(url: string): string | null {
    return /^(?:https:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)github\.com[/:]([^/:]+)\/[^/]/i.exec(url.trim())?.[1] ?? null;
}

/** The address of a repository named beside another (`../api.git`), as git makes it from the other's. */
export function besideAddress(parent: string, url: string): string {
    if (!/^[.][.]?[/]/.test(url)) return url;
    let base = parent.replace(/[/]+$/, ''), rest = url, by = '/';
    for (;;) {
        if (rest.startsWith('./')) { rest = rest.slice(2); continue; }
        if (!rest.startsWith('../')) return base + by + rest;
        rest = rest.slice(3);
        const slash = base.lastIndexOf('/'), at = slash >= 0 ? slash : base.lastIndexOf(':');
        if (at < 0) return url;
        by = slash >= 0 ? '/' : ':';
        base = base.slice(0, at);
    }
}

/**
 * The access Tynn gives, as config for one git command, each token for its own account's repositories only: git compares an
 * address by its letters, so an account is named as each address writes it. An SSH address of such an account is fetched over
 * HTTPS, for this machine has no SSH key. It is in the environment of that command and nowhere else (git-ports.ts).
 */
export function gitAccess(credentials: unknown, urls: readonly string[]): GitAuth & { readonly covers: (owner: string) => boolean } {
    const tokens = new Map<string, string>();
    for (const c of Array.isArray(credentials) ? credentials : []) {
        const owner = isRecord(c) ? text(c.owner) : null, token = isRecord(c) ? text(c.token) : null;
        if (owner !== null && token !== null) tokens.set(owner.toLowerCase(), token);
    }
    const config: Array<readonly [string, string]> = [];
    const secrets = new Set<string>();
    for (const owner of new Set(urls.map(githubOwnerIn).filter((o): o is string => o !== null))) {
        const token = tokens.get(owner.toLowerCase());
        if (token === undefined) continue;
        const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
        secrets.add(token).add(basic);
        const at = `https://github.com/${owner}/`;
        config.push([`http.${at}.extraheader`, `AUTHORIZATION: basic ${basic}`], [`url.${at}.insteadOf`, `git@github.com:${owner}/`], [`url.${at}.insteadOf`, `ssh://git@github.com/${owner}/`]);
    }
    return { config, secrets: [...secrets], covers: (owner) => tokens.has(owner.toLowerCase()) };
}

const NO_ADDRESS: Readonly<Record<string, string>> = {
    no_envelope_repository: 'Tynn has no workspace repository for this project, so there is nothing to clone. Add its .agi repository to the project in Tynn.',
    unparseable_envelope_url: 'The address of this project’s workspace repository in Tynn is not a GitHub repository.',
};

/** Which step it stopped at, with the reason in words. */
class Stopped extends Error { constructor(readonly step: ProvisionStep, reason: string) { super(reason); } }

/** Nothing is wrong with it: Tynn could not say just now. */
class NotNow extends Error {}

export class AssignedWorkspaces {
    readonly #p: AssignedWorkspacesPorts;
    readonly #kept = new Map<string, Kept>();
    /** Tynn was told of this one's end. */
    readonly #told = new Set<string>();
    /** How it ended, not taken by Tynn yet. */
    readonly #unsaid = new Map<string, Tick>();
    readonly #failed = new Map<string, { tries: number; next: number }>();
    /** Assigned just now: what held it back before does not count. */
    readonly #rung = new Set<string>();
    #seq = 0;
    #running: Promise<void> | null = null;
    #again = false;
    /** One was put off by a busy Tynn. */
    #soon = false;
    #stopped = false;
    #cancel: (() => void) | null = null;

    static async open(ports: AssignedWorkspacesPorts): Promise<AssignedWorkspaces> {
        const it = new AssignedWorkspaces(ports);
        await it.#read();
        return it;
    }
    private constructor(ports: AssignedWorkspacesPorts) { this.#p = ports; }

    /** Hear them on this workstation's channel (workstation-channel.ts). */
    listen(channel: { on(event: string, listener: (data: unknown) => void): unknown; onLive(listener: () => void): unknown }): void {
        channel.on('workspace.assigned', (data) => {
            const id = isRecord(data) ? text(data.projectId) : null;
            if (id !== null) this.#rung.add(id);
            void this.look();
        });
        channel.on('workspace.unassigned', () => { void this.look(); });
        channel.onLive(() => { void this.look(); });
    }

    /** Make this machine as Tynn's list says. One pass at a time; asked for during one, another follows it. */
    look(): Promise<void> {
        if (this.#stopped) return Promise.resolve();
        if (this.#running) { this.#again = true; return this.#running; }
        this.#running = (async () => {
            do {
                this.#again = false;
                this.#soon = false;
                try { await this.#pass(); } catch (error) { this.#p.log(`assigned workspaces: ${said(error)}`); }
            } while (this.#again && !this.#stopped);
        })().finally(() => {
            this.#running = null;
            this.#cancel?.();
            if (!this.#stopped) this.#cancel = this.#p.schedule(() => { void this.look(); }, this.#soon ? BUSY_RETRY_MS : ASSIGNED_RECHECK_MS);
        });
        return this.#running;
    }

    stop(): void { this.#stopped = true; this.#cancel?.(); this.#cancel = null; }

    async #pass(): Promise<void> {
        for (const [id, tick] of [...this.#unsaid]) await this.#tell(id, tick);
        const answer = await this.#p.call('GET', '/workspaces');
        const rows = isRecord(answer.body) ? answer.body.workspaces : null;
        if (answer.status !== 200 || !Array.isArray(rows)) throw new Error(`Tynn did not say which workspaces are assigned here (HTTP ${answer.status})`);
        const wanted = rows.map(parseAssignment).filter((w): w is Assignment => w !== null);
        // One row that is not understood may be any of them, so then nothing is put away.
        if (wanted.length === rows.length) {
            const ids = new Set(wanted.map((w) => w.id));
            for (const [id, kept] of [...this.#kept]) if (!kept.away && !ids.has(id) && !this.#stopped) await this.#putAway(id, kept);
        } else this.#p.log('assigned workspaces: Tynn named one in a way this Genie does not understand');
        for (const w of wanted) if (!this.#stopped) await this.#ensure(w);
    }

    /**
     * This project's workspace in Genie's list. What was kept of it says where to look first; whose a folder is, only the
     * folder says: another project may have its place and its name by now.
     */
    async #find(projectId: string, kept: Kept | undefined): Promise<Listed | null> {
        const listed = this.#p.genie.workspaces();
        const was = kept && listed.find((x) => x.id === kept.id);
        if (was) {
            const names = await this.#p.folders.projectOf(was.path);
            if (names === projectId || (names === null && samePath(was.path, kept.path))) return was;
        }
        for (const x of listed) if (x !== was && await this.#p.folders.projectOf(x.path) === projectId) return x;
        return null;
    }

    async #putAway(projectId: string, kept: Kept): Promise<void> {
        const listed = await this.#find(projectId, kept);
        if (listed !== null) {
            await this.#keep(projectId, { id: listed.id, path: listed.path, leaving: true });
            const done = await this.#p.genie.putAway(listed.id).catch((error: unknown): Done => ({ ok: false, reason: said(error) }));
            if (!done.ok) { this.#p.log(`assigned workspaces: ${listed.id} was taken off this machine and could not be put away yet: ${done.reason}`); return; }
        }
        this.#told.delete(projectId);
        this.#unsaid.delete(projectId);
        const { id, path } = listed ?? kept;
        await this.#keep(projectId, { id, path, away: true });
        this.#p.log(`assigned workspaces: ${id} was taken off this machine; its folder is still at ${path}`);
    }

    async #ensure(w: Assignment): Promise<void> {
        const rung = this.#rung.delete(w.id);
        const kept = this.#kept.get(w.id);
        const settled = kept !== undefined && !kept.away && !kept.leaving;
        const failed = this.#failed.get(w.id);
        const listed = await this.#find(w.id, kept);
        // Someone took it off Genie's list on this machine: it stays off until it is assigned again.
        if (listed === null && settled && !rung) return;
        if (listed !== null && settled && !rung && !failed && listed.id === kept.id) return this.#here(w.id, false);
        if (listed === null && failed && !rung && this.#p.now() < failed.next) return;
        try {
            if (listed === null) await this.#bring(w, kept);
            else {
                // Put to sleep to be taken off, and given back since: there is only what is awake.
                if (listed.asleep === true) {
                    const woken = await this.#p.genie.wake(listed.id).catch((error: unknown): Done => ({ ok: false, reason: said(error) }));
                    if (!woken.ok) throw new Stopped('agent_config', `It sleeps on this machine and could not be woken: ${woken.reason}`);
                }
                await this.#keep(w.id, { id: listed.id, path: listed.path });
            }
        } catch (error) {
            if (error instanceof NotNow) {
                this.#soon = true;
                if (rung) this.#rung.add(w.id);
                this.#p.log(`assigned workspaces: ${w.slug} waits: ${error.message}`);
                return;
            }
            const tries = failed?.tries ?? 0;
            this.#failed.set(w.id, { tries: tries + 1, next: this.#p.now() + CLONE_RETRY_MS[Math.min(tries, CLONE_RETRY_MS.length - 1)]! });
            const step = error instanceof Stopped ? error.step : 'agent_config';
            this.#p.log(`assigned workspaces: ${w.slug} is not here (${step}): ${said(error)}`);
            return this.#end(w.id, { step, status: 'error', message: said(error) });
        }
        this.#p.log(`assigned workspaces: ${w.slug} is here`);
        await this.#here(w.id, true);
    }

    async #here(projectId: string, again: boolean): Promise<void> {
        this.#failed.delete(projectId);
        if (again || !this.#told.has(projectId)) await this.#end(projectId, { step: 'ready', status: 'done' });
    }

    /** Its folder, from before or cloned now, and then the workspace in Genie. */
    async #bring(w: Assignment, kept: Kept | undefined): Promise<void> {
        await this.#tell(w.id, { step: 'received', status: 'done' });
        let path = kept && await this.#mayUse(kept.path, w.id) ? kept.path : null;
        if (path === null) {
            const place = await this.#place(w);
            path = place.path;
            if (!place.mine) await this.#clone(w, path);
        }
        await this.#tell(w.id, { step: 'agent_config', status: 'running' });
        // Before it is named in that folder: a folder that is refused is left as it was.
        const id = idAt(path);
        if (this.#nameTaken(id)) throw new Stopped('agent_config', nameTaken(id));
        const linked = await this.#p.folders.link(path, w);
        if (!linked.ok) throw new Stopped('agent_config', linked.reason);
        await this.#p.genie.add(id, path);
        await this.#keep(w.id, { id, path });
        await this.#tell(w.id, { step: 'agent_config', status: 'done' });
    }

    #nameTaken(id: string): boolean { return this.#p.genie.workspaces().some((x) => x.id === id); }

    /** The folder it had: still its own, or one that names no project and is no workspace of Genie's. */
    async #mayUse(path: string, projectId: string): Promise<boolean> {
        if (!await this.#p.folders.exists(path)) return false;
        const names = await this.#p.folders.projectOf(path);
        return names === projectId || (names === null && !this.#p.genie.workspaces().some((x) => samePath(x.path, path)));
    }

    /** A folder for it: its own name, or with its owner's in front when that one is taken. `mine`: this project is in it already. */
    async #place(w: Assignment): Promise<{ path: string; mine: boolean }> {
        const paths = [w.slug, ...(w.ownerSlug ? [`${w.ownerSlug}-${w.slug}`] : [])].map((name) => join(this.#p.parent, workspaceFolderName(name)));
        for (const path of paths) if (await this.#p.folders.exists(path) && await this.#p.folders.projectOf(path) === w.id) return { path, mine: true };
        for (const path of paths) if (!await this.#p.folders.exists(path) && !this.#nameTaken(idAt(path))) return { path, mine: false };
        throw new Stopped('cloning', await this.#p.folders.exists(paths[0]!) ? `${paths[0]} is already there and holds something else. Genie left it as it is.` : nameTaken(idAt(paths[0]!)));
    }

    /** Beside its place first, and moved there whole: a clone that stopped half way is never taken for a workspace. */
    async #clone(w: Assignment, path: string): Promise<void> {
        const url = w.cloneUrl;
        if (url === null) throw new Stopped('cloning', NO_ADDRESS[w.reason ?? ''] ?? 'Tynn gave no address to clone this workspace from.');
        if (!/^(?:https:\/\/|ssh:\/\/|git@)/i.test(url)) throw new Stopped('cloning', 'Tynn gave an address for this workspace that Genie does not clone from.');
        const credentials = await this.#credentials();
        await this.#tell(w.id, { step: 'cloning', status: 'running' });
        // What is there under this name is only ever Genie's own: nobody else picks it, and no workspace is named so.
        const part = join(dirname(path), `.genie-clone-${basename(path)}`);
        let step: ProvisionStep = 'cloning';
        let access = gitAccess(null, []);
        let urls: readonly string[] = [url];
        try {
            await this.#p.folders.discard(part);
            access = gitAccess(credentials, urls);
            await this.#p.git.clone(url, part, access);
            await this.#tell(w.id, { step, status: 'done' });
            step = 'submodules';
            await this.#tell(w.id, { step, status: 'running' });
            // Level by level: which repositories are in one is known once it is here, and each may be another account's.
            await whileItIsCloned(part, async () => {
                for (const levels = [{ at: part, url }]; levels.length > 0;) {
                    const { at, url: parent } = levels.shift()!;
                    const inside = (await this.#p.git.submodulesIn(at)).map((sub) => ({ at: join(at, sub.path), url: besideAddress(parent, sub.url) }));
                    if (inside.length === 0) continue;
                    urls = inside.map((sub) => sub.url);
                    access = gitAccess(credentials, urls);
                    await this.#p.git.checkoutSubmodules(at, access);
                    levels.push(...inside);
                }
            });
            // Named before it is in its place, so that a folder there always says whose it is.
            const linked = await this.#p.folders.link(part, w);
            if (!linked.ok) throw new Error(linked.reason);
            await this.#p.folders.move(part, path);
            await this.#tell(w.id, { step, status: 'done' });
        } catch (error) {
            await this.#p.folders.discard(part).catch((e: unknown) => this.#p.log(`assigned workspaces: ${part} could not be removed: ${said(e)}`));
            const without = [...new Set(urls.map(githubOwnerIn).filter((o): o is string => o !== null && !access.covers(o)))];
            // What is known: Tynn also answers without a token it could not make just then.
            const hint = without.length > 0 ? ` Tynn gave no access to ${without.map((o) => `${o}’s`).join(' and ')} repositories. Install Tynn’s GitHub app there. If it is installed already, Genie tries again by itself.` : '';
            throw new Stopped(step, said(error) + hint);
        }
    }

    /** Short-lived, asked for at each clone, held only while it runs. */
    async #credentials(): Promise<unknown> {
        const { status, body } = await this.#p.call('GET', '/git-credential').catch((error: unknown) => { throw new NotNow(`Tynn did not answer when asked for its access: ${said(error)}`); });
        if (status === 408 || status === 429 || status >= 500) throw new NotNow(`Tynn could not give its access just now (HTTP ${status})`);
        return status === 200 && isRecord(body) ? body.credentials : null;
    }

    async #end(projectId: string, tick: Tick): Promise<void> {
        this.#unsaid.set(projectId, tick);
        await this.#tell(projectId, tick);
    }

    /** One report. How it ended is kept until Tynn has taken it; a step on the way is not worth a second try. */
    async #tell(projectId: string, tick: Tick): Promise<void> {
        // Never behind an earlier one, also over a restart: Tynn's page keeps the highest.
        this.#seq = Math.max(this.#seq + 1, this.#p.now());
        let status = 0;
        try {
            status = (await this.#p.call('POST', '/provision-progress', { workspaceId: projectId, step: tick.step, status: tick.status, seq: this.#seq, ...(tick.message ? { message: fitMessage(tick.message) } : {}) })).status;
        } catch { /* no answer: as not taken */ }
        if (this.#unsaid.get(projectId) !== tick) return;
        // 404: it is no longer assigned here, so nobody waits for this.
        if ((status >= 200 && status < 300) || status === 404) { this.#unsaid.delete(projectId); this.#told.add(projectId); }
        else this.#p.log(`assigned workspaces: Tynn did not take the ${tick.step} report (${status === 0 ? 'no answer' : `HTTP ${status}`}); it is told again`);
    }

    async #keep(projectId: string, kept: Kept): Promise<void> {
        this.#kept.set(projectId, kept);
        await mkdir(dirname(this.#p.file), { recursive: true });
        await writeFile(`${this.#p.file}.new`, JSON.stringify({ workspaces: Object.fromEntries(this.#kept) }, null, 2), 'utf8');
        await rename(`${this.#p.file}.new`, this.#p.file);
    }

    async #read(): Promise<void> {
        let raw: unknown;
        try { raw = JSON.parse(await readFile(this.#p.file, 'utf8')); } catch (error) {
            // Lost, it is made again from what each folder says of itself.
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.#p.log(`assigned workspaces: ${this.#p.file} could not be read: ${said(error)}`);
            return;
        }
        for (const [projectId, k] of Object.entries(isRecord(raw) && isRecord(raw.workspaces) ? raw.workspaces : {})) {
            if (isRecord(k) && typeof k.id === 'string' && typeof k.path === 'string') this.#kept.set(projectId, { id: k.id, path: k.path, ...(k.leaving === true ? { leaving: true as const } : {}), ...(k.away === true ? { away: true as const } : {}) });
        }
    }
}
