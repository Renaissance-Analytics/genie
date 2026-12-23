import { renameOver } from '../core/atomic-rename.js';
import { unreadableFile, type MigrationSource, type OldRead } from './keychain-migration.js';
import type { SecretName } from './keychain.js';
import { gitAddSubmodule, gitClone, gitPushMain } from './git-ports.js';
import type { TynnSecrets } from './tynn-account.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import {
    GENIE_GITHUB_CLIENT_ID,
    GITHUB_AUTHORIZATIONS_URL,
    GITHUB_INSTALL_URL,
    GithubApiError,
    GithubAuthError,
    GithubNotInstalledError,
    GithubPermissionError,
    GithubRateLimitError,
    accessibleRepoFrom,
    cloneAuthFor,
    createdRepoFrom,
    deviceCodeFrom,
    githubErrorMessage,
    githubInstallUrl,
    githubCapabilities,
    githubSignal,
    installationsFrom,
    pollOutcomeFrom,
    pushAuthFor,
    rateLimitWaitMs,
    refreshOutcomeFrom,
    repoCreateBlocker,
    v1GithubLogin,
    type AccessibleRepo,
    type CreatedRepo,
    type RepoListing,
    type GithubInstallation,
    type GithubStatus,
    type GithubView,
    type TokenGrant,
} from '../core/github.js';

/**
 * THIS GENIE'S GITHUB SIGN-IN (beta.33 item 25, Tynn #780) — Genie 1's, carried over and ported.
 *
 * The owner (2026-10-20): "I already had github setup with this app with genie 1 so why is it not functional anymore?"
 *
 * CARRIED OVER, MEASURED (on the owner's machine, values never printed): Genie 1 keeps `github_token_enc` (base64 of
 * Electron `safeStorage.encryptString(token)`, a Chromium `v10` blob) and `github_user` in its `genie.db`, under
 * Chromium's userData (`%APPDATA%\genie`). Genie 2 runs with the SAME userData — both packages are named `genie` — so its
 * safeStorage uses the same `Local State` key: that key, unwrapped with DPAPI, AES-GCM-decrypted the blob to a 40-char
 * `ghu_` token, and GitHub answered `GET /user/installations` 200. So the import is: read Genie 1's row (read-only), decrypt
 * it with this Genie's cipher, keep it encrypted in Genie 2's own file. A blob that cannot be decrypted (another OS user,
 * a reset keychain, Linux on another password store) is said in words, and the fallback is the one-click device flow.
 *
 * SIGN IN is Genie 1's device flow (`v1:main/github/device-flow.ts`): GitHub hands a code, the browser opens at GitHub's
 * page, and Genie polls at the interval GitHub dictates — slowing when GitHub says `slow_down` (RFC 8628: that polling IS
 * the protocol; there is no push). No client secret, no scope (a GitHub App's permissions live on the App).
 *
 * THE TOKEN never leaves this object: not in a view, a message, an error or a log. At rest it is only ever encrypted
 * (the OS's encryption via safeStorage, passed in as the cipher, as main/workstation-identity.ts keeps the Tynn
 * workstation key); without OS encryption a sign-in is refused before GitHub is asked, so a token that could only be kept
 * in the clear is never minted. Sign out forgets it and records that, so Genie 1's login is not imported again.
 *
 * WRITES (add-workspace parity item 9; Genie 1's `v1:main/github/api.ts`): the same user token writes — JSON bodies,
 * GitHub's own error message (with `errors[]`), rate limits waited out when near and named when not. When the App
 * expires user tokens, GitHub's refresh token is kept beside the access token, encrypted the same way, and exchanged
 * (once, for every caller) when the access token is due or GitHub answers 401. A refused renewal ends the sign-in in
 * GitHub's words; a passing fault keeps it. A write refused on an account the App is not installed on carries the
 * install chooser for that account.
 */

export type GithubFetch = (url: string, init: { method: 'GET' | 'POST' | 'PATCH'; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; headers?: { get(name: string): string | null }; text(): Promise<string> }>;

/** What `createRepo` makes: a repository under the signed-in person (`owner` = their login) or an organization. */
export interface CreateRepoOptions {
    readonly owner: string;
    readonly name: string;
    readonly private: boolean;
    readonly description?: string;
}

export interface GithubAccountPorts {
    /** Genie 2's own file (`~/.genie/github.json`): who is signed in, and when its tokens run out. The tokens are in the keychain. */
    readonly file: string;
    /** The keychain. No keychain refuses a sign-in; it never falls back to a file (decision 3). */
    readonly secrets: TynnSecrets;
    readonly fetch: GithubFetch;
    /** Opens the person's browser. */
    readonly openExternal?: (url: string) => Promise<void>;
    /** Waits between polls; rejects when the signal aborts. */
    readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
    readonly now?: () => number;
}

export type GithubPage = { page: 'install' } | { page: 'device' } | { page: 'authorizations' } | { page: 'installation'; installationId: number };

/**
 * WHAT AN OLDER GENIE SEALED, for the one-time move (keychain-migration.ts). Only a window can open it: this Genie's own file, or, with no file yet, Genie 1's login, as
 * Genie 1 left it in its database. The delete takes the field out and leaves the rest of the record. With no file, the delete is what writes one, so the record
 * follows the token into being. After a sign-out there is a file, so Genie 1's is not carried over again.
 */
export async function githubSealedSources(options: { file: string; cipher: { decrypt(bytes: Buffer): string }; v1Settings?: () => Readonly<Record<string, string>> | null }): Promise<MigrationSource[]> {
    const textOf = async (): Promise<string | null> => readFile(options.file, 'utf8').catch(() => null);
    const write = async (value: unknown): Promise<void> => {
        await mkdir(dirname(options.file), { recursive: true });
        const tmp = `${options.file}.tmp`;
        await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
        await renameOver(tmp, options.file);
    };
    const open = (blob: string): OldRead => {
        try {
            const value = options.cipher.decrypt(Buffer.from(blob, 'base64'));
            return value ? { kind: 'value', value } : { kind: 'unreadable' };
        } catch { return { kind: 'unreadable' }; }
    };
    // Read for itself: "no file" is known absent, anything else that stops the read is not.
    let text: string | null;
    try { text = await readFile(options.file, 'utf8'); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return [unreadableFile(basename(options.file), 'github/')];
        text = null;
    }
    if (text !== null) {
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(text) as Record<string, unknown>; } catch { return [unreadableFile(basename(options.file), 'github/')]; }
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [unreadableFile(basename(options.file), 'github/')];
        const field = (name: SecretName, key: 'tokenEnc' | 'refreshEnc'): MigrationSource[] => (typeof parsed[key] !== 'string' || parsed[key] === '' ? [] : [{
            name,
            old: {
                read: async () => {
                    const now = JSON.parse(await textOf() ?? '{}') as Record<string, unknown>;
                    return typeof now[key] === 'string' && now[key] !== '' ? open(now[key]) : { kind: 'none' };
                },
                remove: async () => {
                    const now = JSON.parse(await textOf() ?? '{}') as Record<string, unknown>;
                    const { [key]: _gone, ...kept } = now;
                    await write(kept);
                },
            },
        }]);
        return [...field(ACCESS, 'tokenEnc'), ...field(REFRESH, 'refreshEnc')];
    }
    let settings: Readonly<Record<string, string>> | null = null;
    try { settings = options.v1Settings?.() ?? null; } catch { settings = null; }
    const v1 = v1GithubLogin(settings);
    if (!v1) return [];
    const remember = async (): Promise<void> => {
        if (await textOf() !== null) return;
        await write({
            version: 1, state: 'signed-in', login: v1.login ?? PLACEHOLDER_LOGIN, name: null, source: 'genie-1',
            ...(v1.accessExpiresAt ? { accessExpiresAt: v1.accessExpiresAt } : {}),
            ...(v1.refreshExpiresAt ? { refreshExpiresAt: v1.refreshExpiresAt } : {}),
        });
    };
    return [
        { name: ACCESS, old: { read: async () => open(v1.tokenEnc), remove: remember } },
        ...(v1.refreshEnc ? [{ name: REFRESH, old: { read: async (): Promise<OldRead> => open(v1.refreshEnc!), remove: remember } }] : []),
    ];
}

/** What the Settings surface and the IPC need — the account as a port, faked in tests. */
export interface GithubAccountPort {
    view(): GithubView;
    startSignIn(): Promise<void>;
    cancelSignIn(): void;
    signOut(): Promise<void>;
    refresh(): Promise<void>;
    openPage(target: GithubPage): Promise<void>;
    onChange(listener: () => void): () => void;
}

/**
 * `refreshEnc` (encrypted like `tokenEnc`) and the two expiries (epoch ms) are there only when the App expires user
 * tokens; a file without them is a non-expiring token, as every file written before them was.
 */
type StoredFile =
    | { version: 1; state: 'signed-out' }
    | { version: 1; state: 'signed-in'; login: string; name: string | null; source: 'genie-1' | 'sign-in'; accessExpiresAt?: number; refreshExpiresAt?: number };
type SignedInFile = Extract<StoredFile, { state: 'signed-in' }>;
/** The tokens in memory: the host only, never in a view, a message, an error or a log. */
type HeldTokens = { token: string; refreshToken: string | null; accessExpiresAt: number | null; refreshExpiresAt: number | null };

const API = 'https://api.github.com';
const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const NO_ENCRYPTION = 'This computer has no keyring running, so Genie will not keep a GitHub sign-in (it would be in the clear). On Linux, install or start gnome-keyring.';
const ACCESS: SecretName = 'github/access';
const REFRESH: SecretName = 'github/refresh';
const reach = (error: unknown) => `GitHub could not be reached (${error instanceof Error ? error.message : String(error)})`;
const NOT_ACCEPTED = 'GitHub no longer accepts this sign-in (it was revoked, or the app was uninstalled from your account). Sign in again.';
const PLACEHOLDER_LOGIN = 'your GitHub account';
/** An access token this close to its recorded expiry is renewed first, so a request never goes out on one about to die (Genie 1). */
const EXPIRY_SKEW_MS = 60_000;
/** The longest rate-limit wait Genie sits out by itself; a longer one is an error that says when to try again. */
const MAX_RATE_WAIT_MS = 60_000;
/** Import from Git's browser reads at most this many pages (of 100) per installation, and says when it stopped there. */
const MAX_REPO_PAGES = 50;
const MAX_INSTALL_PAGES = 10;
/** Tries before a fork still being copied is given up on: waits of 1, 2, 4, 8, then 15 s — about two minutes in all. */
const FORK_READY_TRIES = 12;

type Answer = { status: number; json: unknown; text: string; headers?: { get(name: string): string | null } };

const defaultSleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new Error('cancelled')); return; }
    const t = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); reject(new Error('cancelled')); };
    signal.addEventListener('abort', onAbort, { once: true });
});

export class GithubAccount implements GithubAccountPort {
    readonly #ports: GithubAccountPorts;
    #status: GithubStatus = 'signed-out';
    #token: string | null = null;
    #refreshToken: string | null = null;
    #accessExpiresAt: number | null = null;
    #refreshExpiresAt: number | null = null;
    /** The one renewal under way: GitHub rotates the refresh token on use, so every caller shares it (Genie 1's single flight). */
    #renewing: Promise<string> | null = null;
    #user:{ login: string; name: string | null } | null = null;
    #device: GithubView['device'] = null;
    #installations: GithubInstallation[] | null = null;
    #checking = false;
    #message: string | null = null;
    #flow: { abort: AbortController; done: Promise<void> } | null = null;
    readonly #listeners = new Set<() => void>();

    /** Who opens a page for the person: in the host, a window. */
    #open: ((url: string) => Promise<void>) | undefined;

    private constructor(ports: GithubAccountPorts) {
        this.#ports = ports;
        this.#open = ports.openExternal;
    }

    useBrowser(open: (url: string) => Promise<void>): void { this.#open = open; }

    /** Reads this Genie's sign-in. Does not touch the network. */
    static async open(ports: GithubAccountPorts): Promise<GithubAccount> {
        const account = new GithubAccount(ports);
        const stored = await account.#load();
        if (stored?.state === 'signed-in') await account.#restore(stored);
        return account;
    }

    view(): GithubView {
        const signedIn = this.#status === 'signed-in';
        return {
            status: this.#status,
            user: this.#user,
            device: this.#device,
            installations: this.#installations,
            capabilities: githubCapabilities({ signedIn, installations: signedIn ? this.#installations : null }),
            checking: this.#checking,
            signal: githubSignal({ status: this.#status, installations: this.#installations }),
            message: this.#message,
        };
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #changed(): void {
        for (const l of this.#listeners) l();
    }

    async #load(): Promise<StoredFile | null> {
        let text: string;
        try {
            text = await readFile(this.#ports.file, 'utf8');
        } catch {
            return null;
        }
        try {
            const parsed = JSON.parse(text) as Partial<StoredFile> | null;
            if (parsed?.state === 'signed-out') return { version: 1, state: 'signed-out' };
            if (parsed?.state === 'signed-in' && typeof parsed.login === 'string') {
                const p = parsed as Partial<SignedInFile>;
                return {
                    version: 1, state: 'signed-in', login: parsed.login, name: typeof parsed.name === 'string' ? parsed.name : null, source: parsed.source === 'genie-1' ? 'genie-1' : 'sign-in',
                    ...(typeof p.accessExpiresAt === 'number' ? { accessExpiresAt: p.accessExpiresAt } : {}),
                    ...(typeof p.refreshExpiresAt === 'number' ? { refreshExpiresAt: p.refreshExpiresAt } : {}),
                };
            }
        } catch {
            // Damaged: treated as signed out here, and not re-imported over (a person's file is never second-guessed).
        }
        return { version: 1, state: 'signed-out' };
    }

    async #save(file: StoredFile): Promise<void> {
        await mkdir(dirname(this.#ports.file), { recursive: true });
        const tmp = `${this.#ports.file}.tmp`;
        await writeFile(tmp, JSON.stringify(file, null, 2), { mode: 0o600 });
        await renameOver(tmp, this.#ports.file);
    }

    async #restore(stored: SignedInFile): Promise<void> {
        this.#user = { login: stored.login, name: stored.name };
        const access = await this.#ports.secrets.get(ACCESS);
        if (access.kind === 'value') {
            const refresh = await this.#ports.secrets.get(REFRESH);
            this.#token = access.value;
            // No refresh token to be had is no renewal: the access token is used until GitHub refuses it.
            this.#refreshToken = refresh.kind === 'value' ? refresh.value : null;
            this.#accessExpiresAt = stored.accessExpiresAt ?? null;
            this.#refreshExpiresAt = stored.refreshExpiresAt ?? null;
            this.#status = 'signed-in';
            this.#message = null;
            return;
        }
        // A locked keychain is not signed out: the record and the entries stand, and a reload picks them up.
        this.#status = 'expired';
        this.#message = access.kind === 'unavailable'
            ? `${NO_ENCRYPTION} The saved sign-in for ${stored.login} cannot be read until it is.`
            : `The saved GitHub sign-in for ${stored.login} is not in this computer's keychain. Sign in again.`;
    }

    /** Read again what is kept: the move of an older Genie's sign-in has finished, or the keychain answers now. */
    async reload(): Promise<void> {
        if (this.#status === 'signed-in') return;
        const stored = await this.#load();
        if (stored?.state !== 'signed-in') return;
        await this.#restore(stored);
        this.#changed();
    }

    /** The tokens first, then the record that says they are there. */
    async #keep(t: HeldTokens): Promise<void> {
        const access = await this.#ports.secrets.set(ACCESS, t.token);
        if (!access.ok) throw new Error(access.reason);
        const refresh = t.refreshToken ? await this.#ports.secrets.set(REFRESH, t.refreshToken) : await this.#ports.secrets.delete(REFRESH);
        if (!refresh.ok) throw new Error(refresh.reason);
    }

    #fileFor(t: HeldTokens, login: string, name: string | null, source: SignedInFile['source']): SignedInFile {
        return {
            version: 1, state: 'signed-in', login, name, source,
            ...(t.accessExpiresAt !== null ? { accessExpiresAt: t.accessExpiresAt } : {}),
            ...(t.refreshExpiresAt !== null ? { refreshExpiresAt: t.refreshExpiresAt } : {}),
        };
    }

    #hold(t: HeldTokens): void {
        this.#token = t.token;
        this.#refreshToken = t.refreshToken;
        this.#accessExpiresAt = t.accessExpiresAt;
        this.#refreshExpiresAt = t.refreshExpiresAt;
    }

    /** A grant GitHub just handed over, with its lifetimes made absolute. A renewal without a new refresh token keeps the old one. */
    #tokensFrom(grant: TokenGrant, keepRefresh: string | null = null): HeldTokens {
        const now = this.#now();
        return {
            token: grant.token,
            refreshToken: grant.refreshToken ?? keepRefresh,
            accessExpiresAt: grant.expiresIn !== undefined ? now + grant.expiresIn * 1000 : null,
            refreshExpiresAt: grant.refreshToken
                ? (grant.refreshExpiresIn !== undefined ? now + grant.refreshExpiresIn * 1000 : null)
                : keepRefresh ? this.#refreshExpiresAt : null,
        };
    }

    #now(): number {
        return (this.#ports.now ?? Date.now)();
    }

    /** One request with the given token, as sent: JSON in (with its Content-Type) when there is a body, the answer parsed. */
    async #api(path: string, token: string, method: 'GET' | 'POST' | 'PATCH' = 'GET', body?: unknown): Promise<Answer> {
        const res = await this.#ports.fetch(`${API}${path}`, {
            method,
            headers: {
                Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Genie',
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const text = await res.text().catch(() => '');
        let json: unknown = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        return { status: res.status, json, text, ...(res.headers ? { headers: res.headers } : {}) };
    }

    /** The sign-in's access token, renewed first when its recorded expiry is (about to be) reached. */
    async #freshToken(): Promise<string> {
        if (this.#status !== 'signed-in' || !this.#token) throw new GithubAuthError(this.#status === 'expired' && this.#message ? this.#message : 'Sign in to GitHub first (Settings → GitHub).');
        if (this.#accessExpiresAt === null || this.#now() < this.#accessExpiresAt - EXPIRY_SKEW_MS) return this.#token;
        return this.#renew();
    }

    #renew(): Promise<string> {
        this.#renewing ??= this.#doRenew().finally(() => { this.#renewing = null; });
        return this.#renewing;
    }

    /** The sign-in is over: said in words, the Deck told, the tokens dropped. */
    #expire(message: string): GithubAuthError {
        this.#token = null;
        this.#refreshToken = null;
        this.#accessExpiresAt = null;
        this.#refreshExpiresAt = null;
        this.#status = 'expired';
        this.#installations = null;
        this.#message = message;
        this.#changed();
        return new GithubAuthError(message);
    }

    /**
     * Exchange the refresh token for a new pair (Genie 1's `doRenew`, `v1:main/github/api.ts`) and keep it encrypted. A
     * REFUSAL (GitHub's 200 with an `error`) ends the sign-in, in GitHub's words; a PASSING fault (5xx, 429, no network)
     * does not — the sign-in is kept and the caller is told to try again, so a blip never throws a good sign-in away.
     */
    async #doRenew(): Promise<string> {
        const refresh = this.#refreshToken;
        if (!refresh) throw this.#expire('The GitHub sign-in ran out, and there is nothing to renew it with. Sign in again.');
        if (this.#refreshExpiresAt !== null && this.#now() >= this.#refreshExpiresAt) throw this.#expire('The GitHub sign-in ran out, and so did its renewal. Sign in again.');
        const retry = (status: number, why: string) => new GithubApiError(status, `Genie could not renew the GitHub sign-in right now (${why}); try again in a moment.`);
        let res: Awaited<ReturnType<GithubFetch>>;
        try {
            res = await this.#ports.fetch(TOKEN_URL, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Genie' }, body: new URLSearchParams({ client_id: GENIE_GITHUB_CLIENT_ID, grant_type: 'refresh_token', refresh_token: refresh }).toString() });
        } catch (error) {
            throw retry(0, reach(error));
        }
        if (!res.ok) throw retry(res.status, `GitHub answered ${res.status}`);
        let json: unknown = null;
        try { json = JSON.parse(await res.text()); } catch { json = null; }
        const outcome = refreshOutcomeFrom(json);
        if (outcome.kind === 'rejected') {
            // genie#263: GitHub's refresh grant wants the App's client secret, and Genie ships none (a secret in a desktop
            // app is not a secret). That is not a dead token, and saying it is sends the person round a loop.
            throw this.#expire(outcome.code === 'incorrect_client_credentials'
                ? 'GitHub will not renew this sign-in without the Genie AOS app’s client secret, which Genie does not carry. Sign in again (turning off “Expire user authorization tokens” on the app ends this for good).'
                : `GitHub refused to renew the sign-in: ${outcome.description ?? outcome.code}. Sign in again.`);
        }
        const tokens = this.#tokensFrom(outcome, refresh);
        this.#hold(tokens);
        const stored = await this.#load();
        try {
            if (stored?.state === 'signed-in') { await this.#keep(tokens); await this.#save(this.#fileFor(tokens, stored.login, stored.name, stored.source)); }
        } catch (error) {
            // GitHub has already rotated the refresh token: the new pair is used this run, and the person is told it is not kept.
            this.#message = `The GitHub sign-in was renewed, but could not be saved for next time (${error instanceof Error ? error.message : String(error)}).`;
            this.#changed();
        }
        return tokens.token;
    }

    /**
     * A request on the sign-in: renewed before when due, renewed and sent once more on a 401, a rate limit waited out when
     * GitHub's reset is near (once), and an error naming the wait when it is not. Answers every other status as it came.
     */
    async #request(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<Answer> {
        let token = await this.#freshToken();
        let renewed = false;
        let waited = false;
        for (;;) {
            const answer = await this.#api(path, token, method, body);
            if (answer.status === 401) {
                if (!renewed && this.#refreshToken) { renewed = true; token = await this.#renew(); continue; }
                throw this.#expire(NOT_ACCEPTED);
            }
            const wait = rateLimitWaitMs(answer.status, answer.headers, this.#now());
            if (wait !== null) {
                if (!waited && wait <= MAX_RATE_WAIT_MS) {
                    waited = true;
                    await (this.#ports.sleep ?? defaultSleep)(wait, new AbortController().signal);
                    continue;
                }
                const minutes = Math.max(1, Math.ceil(wait / 60_000));
                throw new GithubRateLimitError(answer.status, `GitHub’s rate limit is reached (${githubErrorMessage(answer.status, answer.json, answer.text)}). It lifts in about ${minutes} min; try again then.`, wait);
            }
            return answer;
        }
    }

    /**
     * A SECURITY ALERT AS GITHUB HAS IT NOW (Tynn #1118): `GET /repos/{owner}/{repo}/{dependabot|code-scanning|secret-scanning}/alerts/{n}`
     * on the sign-in, only that shape of path, only a read. Signed out, or anything but a 2xx, is thrown in GitHub's words:
     * the caller then closes nothing.
     */
    async securityAlert(path: string): Promise<unknown> {
        if (!/^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(dependabot|code-scanning|secret-scanning)\/alerts\/\d+$/.test(path) || path.includes('/../')) throw new Error(`not a security alert's path: ${path}`);
        if (this.#status !== 'signed-in' || !this.#token) throw new GithubAuthError('not signed in to GitHub');
        return this.#call('GET', path);
    }

    /** Whether GitHub has this repository as private (Tynn #511). Null when it does not say: signed out, not visible to this sign-in, no answer. */
    async repoIsPrivate(owner: string, repo: string): Promise<boolean | null> {
        if (this.#status !== 'signed-in' || !this.#token) return null;
        const found = await this.#call('GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`).catch(() => null) as { private?: unknown } | null;
        return typeof found?.private === 'boolean' ? found.private : null;
    }

    /** `#request`, with anything but a 2xx thrown as GitHub said it. */
    async #call(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<unknown> {
        const answer = await this.#request(method, path, body);
        if (answer.status < 200 || answer.status >= 300) throw new GithubApiError(answer.status, githubErrorMessage(answer.status, answer.json, answer.text));
        return answer.json;
    }

    async #form(url: string, body: Record<string, string>): Promise<unknown> {
        const res = await this.#ports.fetch(url, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Genie' }, body: new URLSearchParams(body).toString() });
        if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
        const text = await res.text();
        return text ? (JSON.parse(text) as unknown) : null;
    }

    /** One installation's repositories: listed (every page) when it is a selection, counted when it is all. */
    async #repositories(id: number, selection: 'all' | 'selected'): Promise<{ repoCount: number | null; repos: string[] | null }> {
        if (selection === 'all') {
            const r = await this.#request('GET', `/user/installations/${id}/repositories?per_page=1`);
            const count = (r.json as { total_count?: unknown } | null)?.total_count;
            return { repoCount: typeof count === 'number' ? count : null, repos: null };
        }
        const repos: string[] = [];
        let total: number | null = null;
        for (let page = 1; page <= 50; page++) {
            const r = await this.#request('GET', `/user/installations/${id}/repositories?per_page=100&page=${page}`);
            const body = r.json as { total_count?: unknown; repositories?: Array<{ full_name?: unknown }> } | null;
            if (r.status !== 200 || !body) break;
            if (typeof body.total_count === 'number') total = body.total_count;
            const batch = Array.isArray(body.repositories) ? body.repositories : [];
            for (const repo of batch) if (typeof repo.full_name === 'string') repos.push(repo.full_name);
            if (batch.length < 100 || (total !== null && repos.length >= total)) break;
        }
        return { repoCount: total ?? repos.length, repos };
    }

    /** Read GitHub now: who this sign-in is, where the App is installed, the repositories and the permissions granted. */
    async refresh(): Promise<void> {
        if (!this.#token || this.#status === 'signing-in') return;
        this.#checking = true;
        this.#changed();
        try {
            // Through #request: a token due is renewed first, a 401 renewed once, and a sign-in GitHub no longer accepts
            // (and cannot renew) is marked expired there, in words.
            const me = await this.#request('GET', '/user');
            if (me.status !== 200) {
                this.#message = `GitHub answered ${me.status} when asked who this sign-in is. Check again in a moment.`;
                return;
            }
            const u = me.json as { login?: unknown; name?: unknown } | null;
            if (typeof u?.login === 'string') {
                const user = { login: u.login, name: typeof u.name === 'string' ? u.name : null };
                this.#user = user;
                // The file's login follows GitHub's (a renamed account), so the card is right before GitHub is read next time.
                const stored = await this.#load();
                if (stored?.state === 'signed-in' && (stored.login !== user.login || stored.name !== user.name)) await this.#save({ ...stored, login: user.login, name: user.name });
            }
            const list = await this.#request('GET', '/user/installations?per_page=100');
            if (list.status !== 200) {
                this.#message = `GitHub answered ${list.status} when asked where the Genie AOS app is installed. Check again in a moment.`;
                return;
            }
            const installs = installationsFrom(list.json);
            this.#installations = await Promise.all(installs.map(async (i) => ({ ...i, ...(await this.#repositories(i.id, i.selection)) })));
            this.#status = 'signed-in';
            this.#message = null;
        } catch (error) {
            // A sign-in that ended says so itself (#expire); a refused renewal or a rate limit is GitHub's own words.
            if (error instanceof GithubApiError) this.#message = error.message;
            else if (!(error instanceof GithubAuthError)) this.#message = reach(error);
        } finally {
            this.#checking = false;
            this.#changed();
        }
    }

    /** One button: GitHub's code shown, its page opened, then Genie waits for GitHub by itself. */
    async startSignIn(open: ((url: string) => Promise<void>) | null = this.#open ?? null): Promise<void> {
        // A sign-in already under way ends first (and puts its status back), so two flows never share the state.
        const previous = this.#flow;
        this.cancelSignIn();
        if (previous) await previous.done;
        if (!(await this.#ports.secrets.probe()).ok) {
            this.#message = NO_ENCRYPTION;
            this.#changed();
            return;
        }
        let code: ReturnType<typeof deviceCodeFrom>;
        try {
            code = deviceCodeFrom(await this.#form(DEVICE_CODE_URL, { client_id: GENIE_GITHUB_CLIENT_ID }));
        } catch (error) {
            this.#message = reach(error);
            this.#changed();
            return;
        }
        if (!code) {
            this.#message = 'GitHub did not start a sign-in for the Genie AOS app. Try again in a moment.';
            this.#changed();
            return;
        }
        const now = this.#ports.now ?? Date.now;
        // Where to return if this flow is cancelled or fails: never 'signing-in' (the previous flow has ended above).
        const before = this.#status;
        this.#status = 'signing-in';
        this.#message = null;
        const expiresAt = now() + code.expiresIn * 1000;
        this.#device = { userCode: code.userCode, verificationUri: code.verificationUri, expiresAt };
        const abort = new AbortController();
        const done = this.#poll(code.deviceCode, code.interval, expiresAt, abort.signal, before);
        this.#flow = { abort, done };
        this.#changed();
        try {
            await open?.(code.verificationUri);
        } catch {
            // No browser here: the page and the code stay on screen to use on any device.
        }
    }

    /** Settles when the sign-in under way ends, however it ends (for the tests and for main's ordering). */
    signInSettled(): Promise<void> {
        return this.#flow?.done ?? Promise.resolve();
    }

    cancelSignIn(): void {
        this.#flow?.abort.abort();
    }

    async #poll(deviceCode: string, interval: number, deadline: number, signal: AbortSignal, before: GithubStatus): Promise<void> {
        const sleep = this.#ports.sleep ?? defaultSleep;
        const now = this.#ports.now ?? Date.now;
        let seconds = interval;
        const end = (message: string | null) => {
            this.#device = null;
            this.#flow = null;
            // Back to where it was: a cancelled re-sign-in leaves an expired sign-in expired, a working one working.
            this.#status = before;
            this.#message = message;
            this.#changed();
        };
        for (;;) {
            try {
                await sleep(seconds * 1000, signal);
            } catch {
                end(null);
                return;
            }
            if (signal.aborted) { end(null); return; }
            if (now() > deadline) { end('The code expired before it was entered on GitHub. Sign in again for a fresh one.'); return; }
            let outcome;
            try {
                outcome = pollOutcomeFrom(await this.#form(TOKEN_URL, { client_id: GENIE_GITHUB_CLIENT_ID, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }));
            } catch (error) {
                end(reach(error));
                return;
            }
            if (signal.aborted) { end(null); return; }
            if (outcome.kind === 'pending') continue;
            if (outcome.kind === 'slow-down') { seconds = outcome.interval ?? seconds + 5; continue; }
            if (outcome.kind === 'failed') { end(outcome.message); return; }
            await this.#signedIn(outcome, before);
            return;
        }
    }

    async #signedIn(grant: TokenGrant, before: GithubStatus): Promise<void> {
        const token = grant.token;
        // GitHub's refresh token and lifetimes, kept with the token (a non-expiring sign-in has none).
        const tokens = this.#tokensFrom(grant);
        this.#flow = null;
        this.#device = null;
        let login: string | null = null;
        let name: string | null = null;
        try {
            const me = await this.#api('/user', token);
            const u = me.json as { login?: unknown; name?: unknown } | null;
            if (me.status === 200 && typeof u?.login === 'string') { login = u.login; name = typeof u.name === 'string' ? u.name : null; }
        } catch {
            // Read again by refresh below.
        }
        if (!(await this.#ports.secrets.probe()).ok) {
            this.#status = before;
            this.#message = NO_ENCRYPTION;
            this.#changed();
            return;
        }
        try {
            await this.#keep(tokens);
            await this.#save(this.#fileFor(tokens, login ?? PLACEHOLDER_LOGIN, name, 'sign-in'));
        } catch (error) {
            this.#status = before;
            this.#message = `Signed in on GitHub, but the sign-in could not be saved (${error instanceof Error ? error.message : String(error)}). Try again.`;
            this.#changed();
            return;
        }
        this.#hold(tokens);
        this.#user = { login: login ?? PLACEHOLDER_LOGIN, name };
        this.#status = 'signed-in';
        this.#installations = null;
        this.#message = null;
        this.#changed();
        await this.refresh();
    }

    /** Forgets the token here (GitHub keeps the authorization until it is revoked on GitHub's page) and records it. */
    async signOut(): Promise<void> {
        this.cancelSignIn();
        await this.#flow?.done;
        await this.#save({ version: 1, state: 'signed-out' });
        // Signed out is on disk. A locked keychain's entries are overwritten by the next sign-in.
        await this.#ports.secrets.delete(ACCESS).catch(() => {});
        await this.#ports.secrets.delete(REFRESH).catch(() => {});
        this.#token = null;
        this.#refreshToken = null;
        this.#accessExpiresAt = null;
        this.#refreshExpiresAt = null;
        this.#user = null;
        this.#installations = null;
        this.#status = 'signed-out';
        this.#message = null;
        this.#changed();
    }

    /** Opens one of GitHub's pages — always a URL of Genie's own or GitHub's own answer, never one a window sent. */
    async openPage(target: GithubPage, open: ((url: string) => Promise<void>) | null = this.#open ?? null): Promise<void> {
        let url: string | null = null;
        if (target.page === 'install') url = GITHUB_INSTALL_URL;
        else if (target.page === 'authorizations') url = GITHUB_AUTHORIZATIONS_URL;
        else if (target.page === 'device') url = this.#device?.verificationUri ?? null;
        else url = this.#installations?.find((i) => i.id === target.installationId)?.settingsUrl ?? null;
        if (!url || !/^https:\/\/github\.com\//.test(url)) return;
        await open?.(url);
    }

    /**
     * Create a repository (Genie 1's `createRepo`): under the signed-in person when `owner` is their login (POST
     * /user/repos), else under that organization (POST /orgs/{org}/repos). Main-side only — for the add-workspace wizard
     * to make its `<slug>.agi` (item 11). Never auto-initialised: the caller pushes its own first commit.
     *
     * - 422 "name already exists": the repository an earlier, half-finished run made is read back and handed over as
     *   `created: false` instead of dead-ending the retry (Genie 1).
     * - Installed there without Administration (write): GithubPermissionError naming that installation, before GitHub is
     *   asked — the request could only fail. (Tynn's own GitHub App no longer creates an organization's `.agi`, so this
     *   sign-in is the only thing that does; Tynn, 2026-10-27.)
     * - 403/404 with the App installed and granted: the person's own access on that account, in GitHub's words.
     * - 403/404 with no installation known there: the App is not installed → GithubNotInstalledError with the install
     *   chooser for it (Genie 1, `v0.7.0-beta.342:main/github/api.ts:582-610`).
     */
    async createRepo(opts: CreateRepoOptions): Promise<CreatedRepo> {
        const body = { name: opts.name, private: opts.private, auto_init: false, description: opts.description ?? '' };
        const installation = this.#installationOn(opts.owner);
        if (installation && repoCreateBlocker(installation)) throw new GithubPermissionError(installation.account, installation.id, installation.settingsUrl);
        const personal = await this.#isPersonal(opts.owner);
        const path = personal ? '/user/repos' : `/orgs/${encodeURIComponent(opts.owner)}/repos`;
        let json: unknown;
        let created = true;
        try {
            json = await this.#call('POST', path, body);
        } catch (error) {
            if (!(error instanceof GithubApiError) || error instanceof GithubRateLimitError) throw error;
            if (error.status === 422 && /already exists/i.test(error.message)) {
                json = await this.#call('GET', `/repos/${encodeURIComponent(opts.owner)}/${encodeURIComponent(opts.name)}`);
                created = false;
            } else if ((error.status === 403 || error.status === 404) && installation) {
                throw new GithubApiError(error.status, `You may not create repositories in ${opts.owner} (${error.message}). An owner of ${opts.owner} can allow it.`);
            } else if (error.status === 403 || error.status === 404) {
                throw await this.#notInstalled(error, opts.owner);
            } else {
                throw error;
            }
        }
        const repo = createdRepoFrom(json, created);
        if (!repo) throw new GithubApiError(0, `GitHub answered without the repository ${opts.owner}/${opts.name}.`);
        return repo;
    }

    /** The App's installation on `account` as last read from GitHub; `null` when there is none or none was read yet. */
    #installationOn(account: string): GithubInstallation | null {
        const lower = account.toLowerCase();
        return this.#installations?.find((i) => i.account.toLowerCase() === lower) ?? null;
    }

    /** Is `owner` the signed-in person (not an organization)? The installation says so when there is one; else their login. */
    async #isPersonal(owner: string): Promise<boolean> {
        const lower = owner.toLowerCase();
        const installation = this.#installationOn(owner);
        if (installation) return !installation.isOrg;
        let login = this.#user?.login ?? null;
        if (!login || login === PLACEHOLDER_LOGIN) {
            const me = await this.#call('GET', '/user');
            login = typeof (me as { login?: unknown } | null)?.login === 'string' ? (me as { login: string }).login : null;
        }
        return login !== null && login.toLowerCase() === lower;
    }

    /** The not-installed error for `account`, the chooser pre-targeted at its id when GitHub says it (best effort). */
    async #notInstalled(error: GithubApiError, account: string): Promise<GithubNotInstalledError> {
        let id: number | null = null;
        try {
            const r = await this.#request('GET', `/users/${encodeURIComponent(account)}`);
            const raw = (r.json as { id?: unknown } | null)?.id;
            if (r.status === 200 && typeof raw === 'number') id = raw;
        } catch {
            // The plain chooser still lands on GitHub's account picker.
        }
        return new GithubNotInstalledError(account, githubInstallUrl(id), error.status, error.message);
    }

    /**
     * Every repository this sign-in reaches, for Import from Git's browser (Add workspace parity item 8; Genie 1's
     * `listAccessibleRepositories`): each installation's repositories — "all" and "selected" alike — page by page until a
     * short page or GitHub's `total_count`, the installations list paged too. A repository two installations reach is
     * listed once. A listing longer than the bound is cut there and SAYS so (`truncated`); a page GitHub refuses fails the
     * whole listing in GitHub's words rather than passing a short list off as complete.
     */
    async repoListing(): Promise<RepoListing> {
        if (this.#status !== 'signed-in' || !this.#token) return { status: 'signed-out' };
        try {
            const installs: Array<{ id: number }> = [];
            for (let page = 1; page <= MAX_INSTALL_PAGES; page++) {
                const body = await this.#call('GET', `/user/installations?per_page=100&page=${page}`) as { total_count?: unknown; installations?: unknown } | null;
                installs.push(...installationsFrom(body));
                const total = typeof body?.total_count === 'number' ? body.total_count : null;
                const rows = Array.isArray(body?.installations) ? (body!.installations as unknown[]).length : 0;
                if (rows < 100 || (total !== null && installs.length >= total)) break;
            }
            if (installs.length === 0) return { status: 'not-installed' };
            const byName = new Map<string, AccessibleRepo>();
            let truncated = false;
            for (const i of installs) {
                let seen = 0;
                let page = 1;
                for (; page <= MAX_REPO_PAGES; page++) {
                    const body = await this.#call('GET', `/user/installations/${i.id}/repositories?per_page=100&page=${page}`) as { total_count?: unknown; repositories?: unknown } | null;
                    const batch: unknown[] = Array.isArray(body?.repositories) ? (body!.repositories as unknown[]) : [];
                    seen += batch.length;
                    for (const raw of batch) {
                        const repo = accessibleRepoFrom(raw);
                        if (repo && !byName.has(repo.fullName.toLowerCase())) byName.set(repo.fullName.toLowerCase(), repo);
                    }
                    const total = typeof body?.total_count === 'number' ? body.total_count : null;
                    if (batch.length < 100 || (total !== null && seen >= total)) break;
                }
                if (page > MAX_REPO_PAGES) truncated = true;
            }
            const repos = [...byName.values()].sort((a, b) => a.fullName.localeCompare(b.fullName, 'en', { sensitivity: 'base' }));
            return { status: 'listed', repos, truncated };
        } catch (error) {
            if (error instanceof GithubAuthError) return { status: 'signed-out' };
            return { status: 'failed', message: error instanceof GithubApiError ? error.message : reach(error) };
        }
    }

    /**
     * Fork `owner/repo` into `into` (Add workspace parity item 12; Genie 1's `forkRepo`, `v1:main/github/api.ts:1118-1134`):
     * `POST /repos/{owner}/{repo}/forks`, with `organization` when `into` is an organization (without it GitHub forks to
     * the signed-in person). GitHub answers at once with the fork it is still copying — wait for it with
     * {@link waitUntilReady} before cloning. An existing fork is handed back by GitHub as it is. A 403/404 is the App not
     * being installed on `into` → GithubNotInstalledError with the install chooser for it, GitHub's words kept.
     */
    async forkRepo(opts: { owner: string; repo: string; into: string }): Promise<CreatedRepo> {
        const personal = await this.#isPersonal(opts.into);
        const body = personal ? { default_branch_only: false } : { organization: opts.into, default_branch_only: false };
        let json: unknown;
        try {
            json = await this.#call('POST', `/repos/${encodeURIComponent(opts.owner)}/${encodeURIComponent(opts.repo)}/forks`, body);
        } catch (error) {
            if (error instanceof GithubApiError && !(error instanceof GithubRateLimitError) && (error.status === 403 || error.status === 404)) throw await this.#notInstalled(error, opts.into);
            throw error;
        }
        const fork = createdRepoFrom(json, true);
        if (!fork) throw new GithubApiError(0, `GitHub answered without the fork of ${opts.owner}/${opts.repo}.`);
        return fork;
    }

    /**
     * Wait until GitHub has finished copying a fork: `GET /repos/{full}/commits?per_page=1` answers 200 once its commits are
     * there; 404 (not there yet) and 409 (still empty) mean try again. Each wait is longer than the last (1 s doubling, at
     * most 15 s), and after FORK_READY_TRIES tries (about 2 minutes) it gives up in words. Any other answer stops at once,
     * in GitHub's words.
     */
    async waitUntilReady(fullName: string): Promise<void> {
        const path = `/repos/${fullName.split('/').map(encodeURIComponent).join('/')}/commits?per_page=1`;
        const sleep = this.#ports.sleep ?? defaultSleep;
        for (let attempt = 0; attempt < FORK_READY_TRIES; attempt++) {
            if (attempt > 0) await sleep(Math.min(1000 * 2 ** (attempt - 1), 15_000), new AbortController().signal);
            const answer = await this.#request('GET', path);
            if (answer.status >= 200 && answer.status < 300) return;
            if (answer.status !== 404 && answer.status !== 409) throw new GithubApiError(answer.status, githubErrorMessage(answer.status, answer.json, answer.text));
        }
        throw new GithubApiError(0, `GitHub has not finished making the fork ${fullName} (it is not ready after about two minutes). Try again in a moment — GitHub hands the same fork back.`);
    }

    /** Authenticated git where the account is. With a host, the host runs it (github-account-service.ts) and a window never sees a credential. */
    gitClone(url: string, into: string, branch: string | null | undefined): Promise<void> { return gitClone(url, into, this.cloneAuth(url) ?? undefined, branch); }
    gitAddSubmodule(envelope: string, url: string, at: string, branch: string | null, local: boolean | undefined): Promise<string | null> { return gitAddSubmodule(envelope, url, at, branch, this.cloneAuth(url) ?? undefined, local ?? false); }
    gitPushMain(path: string, url: string): Promise<void> { return gitPushMain(path, this.pushAuth(url) ?? undefined); }

    /** The credential for a clone of `url`, when this sign-in can read it (core/github.ts cloneAuthFor). Host-side only. */
    cloneAuth(url: string): { url: string; config: Array<[string, string]>; secrets: string[] } | null {
        return this.#status === 'signed-in' ? cloneAuthFor(url, this.#token, this.#installations) : null;
    }

    /** The credential for a push to `url`, when the App may WRITE there (core/github.ts pushAuthFor). Host-side only. */
    pushAuth(url: string): { config: Array<[string, string]>; secrets: string[] } | null {
        return this.#status === 'signed-in' ? pushAuthFor(url, this.#token, this.#installations) : null;
    }
}
