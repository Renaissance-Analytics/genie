import { lstatSync } from 'node:fs';
import { childEnv, encodeLine, JsonRpcPeer, launchProvider, NdjsonFramer, readCodexRateLimit, RpcError, stripAnsiControlSequences } from '@particle-academy/prism-acp';
import { isCodexSignInUrl } from '../core/codex-accounts.js';
import { headroomFromMeta, type Headroom } from '../core/headroom.js';
import { USAGE_FAILURE, UsageReadError } from '../core/usage-failure.js';

/**
 * ONE CODEX ACCOUNT, ASKED IN ITS OWN FOLDER (Tynn #1190): who is signed in, its limits, sign in and sign out. All of it is Codex's own
 * (`codex app-server`, `codex logout`) with CODEX_HOME set to that account's folder; Genie opens no file Codex keeps a sign-in in.
 * Each run is hidden, holds its whole process tree, and has ended before the answer is given.
 */
export interface CodexCliOptions {
    readonly binary?: string;
    readonly binaryArgs?: readonly string[];
    readonly parentEnv?: Readonly<Record<string, string | undefined>>;
    readonly allowEnv?: readonly string[];
}
export interface CodexAccountStatus { readonly signedIn: boolean; readonly email?: string; readonly subscriptionType?: string }

const ANSWER_MS = 30_000;
/** The person finishes it in the browser, so it is given minutes. */
const SIGN_IN_MS = 10 * 60_000;

/** How long Codex gets to end by itself, its input closed, before it is ended (Tynn #1378; measured with 0.180.0: some milliseconds). */
const CODEX_END_MS = 5_000;

/** `code`: `timeout`, `ended`, `cannot-ask` (as usage failures say them), `aborted`, `missingDirectory`, `page` or `failed`. */
export class CodexAccountError extends Error {
    readonly code: string;
    constructor(code: string, message: string) { super(message); this.name = 'CodexAccountError'; this.code = code; }
}

interface RunOptions { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined; /** Cut short, it ends at once: nobody is signed in yet, and nobody shall be. */ readonly cutAtOnce?: boolean }

/** The host's environment by prism-acp's allow-list, and THIS account's folder whatever spelling of CODEX_HOME the host had. */
export function codexAccountEnv(configDir: string, cli: CodexCliOptions): Record<string, string | undefined> {
    return childEnv(cli.parentEnv ?? process.env, { allow: (cli.allowEnv ?? []).filter((name) => name.toUpperCase() !== 'CODEX_HOME'), set: { CODEX_HOME: configDir } }).env;
}

/** Run Codex in that folder for as long as `use` takes; ended, with all it started, before this settles. */
async function inAccount<T>(configDir: string, cli: CodexCliOptions, args: readonly string[], options: RunOptions, use: (run: ReturnType<typeof launchProvider>, exited: Promise<number | null>) => Promise<T>): Promise<T> {
    if (!lstatSync(configDir, { throwIfNoEntry: false })?.isDirectory()) throw new CodexAccountError('missingDirectory', 'This account\'s folder is not there.');
    if (options.signal?.aborted) throw new CodexAccountError('aborted', 'cancelled');
    // From the account's own folder: started in the person's home, Codex would read the main account's settings as a project's.
    const notStarted = () => new CodexAccountError(USAGE_FAILURE.cannotAsk, 'Codex could not be started.');
    let run: ReturnType<typeof launchProvider>;
    try { run = launchProvider(cli.binary ?? 'codex', [...(cli.binaryArgs ?? []), ...args], { cwd: configDir, env: codexAccountEnv(configDir, cli) }); } catch { throw notStarted(); }
    let code: number | null = null;
    run.child.once('exit', (c) => { code = c; });
    const closed = run.closed ?? new Promise<void>((done) => { run.child.once('close', () => done()); });
    const exited = run.started.then(() => closed, () => { throw notStarted(); }).then(() => code);
    exited.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abort: (() => void) | undefined;
    const cut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CodexAccountError(USAGE_FAILURE.timeout, 'Codex did not answer in time.')), options.timeoutMs);
        abort = () => reject(new CodexAccountError('aborted', 'cancelled'));
        options.signal?.addEventListener('abort', abort, { once: true });
    });
    let over = false;
    cut.catch(() => { over = true; });
    try {
        return await Promise.race([use(run, exited), cut]);
    } finally {
        clearTimeout(timer);
        if (abort) options.signal?.removeEventListener('abort', abort);
        // Never cut off (Tynn #1378): it may be saving the sign-in. Its input is closed, and it ends by itself.
        await run.stop({ graceMs: over && options.cutAtOnce === true ? 0 : CODEX_END_MS }).catch(() => undefined);
    }
}

/** Codex's words for a refusal, for a person to read. */
const said = (error: unknown): string => stripAnsiControlSequences(error instanceof Error ? error.message : String(error)).text.trim().slice(0, 300);

/** One question, answered within the time one answer gets (a sign-in as a whole is given minutes). */
async function ask(peer: JsonRpcPeer, method: string, params: unknown): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new CodexAccountError(USAGE_FAILURE.timeout, 'Codex did not answer in time.')), ANSWER_MS); });
    try { return await Promise.race([peer.request(method, params), late]); } finally { clearTimeout(timer); }
}

/** Codex's app server in that folder, spoken to over its input and output. */
function withServer<T>(configDir: string, cli: CodexCliOptions, options: RunOptions, use: (peer: JsonRpcPeer) => Promise<T>): Promise<T> {
    return inAccount(configDir, cli, ['app-server', '--listen', 'stdio://'], options, async (run, exited) => {
        const io = run.io ?? run.child;
        const framer = new NdjsonFramer();
        const peer = new JsonRpcPeer({ send: (message) => { io.stdin?.write(encodeLine(message)); } });
        io.stdin?.on('error', () => {});
        io.stderr?.resume();
        io.stdout?.on('data', (chunk: Buffer) => { for (const frame of framer.push(chunk)) if (frame.ok) void peer.receive(frame.value); });
        const gone = exited.then(() => { throw new CodexAccountError(USAGE_FAILURE.ended, 'Codex stopped before it answered.'); });
        gone.catch((error: Error) => { peer.fail(error); });
        const talk = async (): Promise<T> => {
            await run.started.catch(() => exited);
            await ask(peer, 'initialize', { clientInfo: { name: 'genie-account', version: '1' }, capabilities: {} });
            peer.notify('initialized');
            return use(peer);
        };
        try { return await Promise.race([talk(), gone]); } catch (error) {
            if (error instanceof RpcError) throw new CodexAccountError('failed', said(error));
            throw error;
        }
    });
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' && value.length <= 512 && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : undefined);

/** Who is signed in there now. `refreshToken: false`: asking never changes the sign-in. */
async function read(peer: JsonRpcPeer): Promise<CodexAccountStatus> {
    const answer = () => ask(peer, 'account/read', { refreshToken: false }) as Promise<{ account?: Record<string, unknown> | null } | null>;
    /*
     * A SIGN-IN CODEX WAS REFUSED IS NONE (Tynn #1325). Measured with Codex 0.180.0 and a made-up sign-in: the first question in a process
     * is answered with an error that has no code of its own (-32603, "… Please log out and sign in again."), and the next one with
     * `account: null`. With no network every one is an error. So it is asked once more, and what Codex then says counts, not its words;
     * an error again is no answer, and signs nobody out.
     */
    const first = await answer().catch((error: unknown) => {
        if (!(error instanceof RpcError)) throw error;
        return answer().catch(() => { throw error; });
    });
    const account = first?.account ?? null;
    if (account === null) return { signedIn: false };
    const email = text(account['email']), plan = text(account['planType']);
    return { signedIn: true, ...(email !== undefined ? { email } : {}), ...(plan !== undefined ? { subscriptionType: plan } : {}) };
}

export function describeCodexAccount(configDir: string, cli: CodexCliOptions = {}, signal?: AbortSignal): Promise<CodexAccountStatus> {
    return withServer(configDir, cli, { timeoutMs: ANSWER_MS, signal }, read);
}

/** The account's own limits, as Codex reports them with no turn. Rejects as a usage read does: with a code the panel has words for. */
export async function readCodexUsage(configDir: string, cli: CodexCliOptions = {}, signal?: AbortSignal): Promise<Headroom> {
    return withServer(configDir, cli, { timeoutMs: ANSWER_MS, signal }, async (peer) => {
        if (!(await read(peer)).signedIn) throw new UsageReadError(USAGE_FAILURE.signedOut, 'Codex says this account is not signed in');
        const limits = await ask(peer, 'account/rateLimits/read', {}).catch(async (error: unknown) => {
            // Refused only here: who is signed in is asked again (Tynn #1325). Not signed in any more is why.
            if (error instanceof RpcError && (await read(peer).catch(() => null))?.signedIn === false) throw new UsageReadError(USAGE_FAILURE.signedOut, 'Codex was refused, and says this account is not signed in now');
            throw error;
        });
        const limit = readCodexRateLimit(limits);
        const room = limit.ok ? headroomFromMeta(limit.limit) : null;
        if (room === null) throw new UsageReadError(USAGE_FAILURE.noReading, limit.ok ? 'Codex reported no limit for this account' : limit.reason);
        return room;
    });
}

/**
 * SIGN IN, IN THE BROWSER: Codex names its page and waits for the person to finish there. Only OpenAI's own sign-in page is handed on.
 * Cancelling ends Codex, which gives up the sign-in with nothing written.
 */
export function signInCodexAccount(configDir: string, options: { readonly onUrl: (url: string) => void; readonly signal?: AbortSignal; readonly timeoutMs?: number }, cli: CodexCliOptions = {}): Promise<CodexAccountStatus> {
    return withServer(configDir, cli, { timeoutMs: options.timeoutMs ?? SIGN_IN_MS, signal: options.signal, cutAtOnce: true }, async (peer) => {
        // Listened for before it is asked: the answer to the start and the end can come together.
        const ended: Array<Record<string, unknown>> = [];
        let look = (): void => {};
        peer.onNotify('account/login/completed', (params) => { ended.push((params ?? {}) as Record<string, unknown>); look(); });
        const started = await ask(peer, 'account/login/start', { type: 'chatgpt' }) as { loginId?: unknown; authUrl?: unknown } | null;
        const url = started?.authUrl;
        if (!isCodexSignInUrl(url)) throw new CodexAccountError('page', 'Codex named a sign-in page that is not OpenAI\'s, so Genie did not open it.');
        const done = new Promise<Record<string, unknown>>((resolve) => {
            look = () => { const mine = ended.find((e) => e['loginId'] === started?.loginId || (e['loginId'] ?? null) === null); if (mine) resolve(mine); };
        });
        options.onUrl(url);
        look();
        const result = await done;
        if (result['success'] !== true) throw new CodexAccountError('failed', said(text(result['error']) ?? 'Codex did not complete the sign-in.'));
        return read(peer);
    });
}

/** Sign that account out: its own sign-in only, given back by Codex. */
export function signOutCodexAccount(configDir: string, cli: CodexCliOptions = {}, signal?: AbortSignal): Promise<void> {
    return inAccount(configDir, cli, ['logout'], { timeoutMs: ANSWER_MS, signal }, async (run, exited) => {
        const io = run.io ?? run.child;
        io.stdout?.resume(); io.stderr?.resume();
        const code = await exited;
        if (code !== 0) throw new CodexAccountError('failed', 'Codex did not sign this account out.');
    });
}
