import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { choosesCloud, choosesProvider, cloudEnv, CLOUD_PROGRAMS, type CloudKind, type CloudPlace } from '../core/cloud-accounts.js';
import { findBatchFile, findProgram, resolveProgram } from '../core/program-lookup.js';
import { systemProcessTree } from '../core/process-tree.js';
import { platformArgv, type Platform } from '../core/toolchain.js';
import { endChildTrees } from './end-child-trees.js';

/**
 * WHO IS SIGNED IN AT THE CLOUD (Tynn #752), asked of the provider's own program and read from how it ends. What it prints is asked away
 * where it can be, and never read: Google's prints a token. What it says of a failure is only told apart, never shown.
 */
export interface CloudRunning {
    /** How it ended; rejects with ENOENT when there is no such program. */
    readonly ended: Promise<{ readonly exitCode: number; readonly stderr: string }>;
    readonly write: (text: string) => void;
    /** Ends it with everything it started, and nothing else. Resolves once that is done. */
    readonly stop: () => Promise<void>;
}
export type CloudProgram = (binary: string, args: readonly string[], options: {
    readonly env: Readonly<Record<string, string>>;
    /** All it says, and it may be answered. */
    readonly onText?: (text: string) => void;
    /** Its answer alone, without what it says of errors. */
    readonly onOut?: (text: string) => void;
}) => CloudRunning;
/** The provider's page to sign in on, and the code to type there; without a code the page gives one, to bring back. */
export interface CloudPage { readonly url: string; readonly code?: string }
export interface CloudSignInHow {
    readonly signal: AbortSignal;
    readonly onPage: (page: CloudPage) => void;
    readonly onCodeRequested: (signal: AbortSignal) => Promise<string>;
}
export type CloudSignInState =
    | { readonly state: 'ready' }
    /** `missing`: the program is not on this machine. `unknown`: it could not say, so nothing is guessed. */
    | { readonly state: 'signed-out' | 'missing' | 'unknown'; readonly reason: string };

const ASK_MS = 30_000;
/** A person reads a page, finds a phone, types a code. */
const SIGN_IN_MS = 10 * 60_000;

const asks = (place: CloudPlace): readonly string[] => place.kind === 'bedrock' ? ['sts', 'get-caller-identity', '--profile', place.profile, '--region', place.region, '--no-cli-pager']
    : place.kind === 'vertex' ? ['auth', 'application-default', 'print-access-token', '--format=none', '--quiet']
    : ['account', 'get-access-token', '--resource', 'https://cognitiveservices.azure.com', '--output', 'none'];
/**
 * NO BROWSER IS OPENED BY ANY OF THEM: the person may be at another computer. By default the page of all three comes back to this machine
 * (localhost), which that computer cannot reach, so each is asked for its other way: AWS and Azure name a code to type on their page,
 * Google's page gives one to bring back. `--quiet`: Google asks nothing else.
 */
const signsIn = (place: CloudPlace): readonly string[] => place.kind === 'bedrock' ? ['sso', 'login', '--profile', place.profile, '--no-browser', '--use-device-code']
    : place.kind === 'vertex' ? ['auth', 'application-default', 'login', '--no-launch-browser', '--quiet']
    : ['login', '--use-device-code', '--output', 'none'];

const PAGE_HOSTS: Readonly<Record<CloudKind, RegExp>> = {
    bedrock: /(^|[.])(amazonaws[.]com|amazonaws[.]com[.]cn|awsapps[.]com|awsapps[.]cn|app[.]aws|sso[.][a-z0-9-]+[.]api[.]aws)$/,
    vertex: /^accounts[.]google[.]com$/,
    foundry: /^(aka[.]ms|(www[.]|login[.])?microsoft[.]com|login[.]microsoftonline[.](com|us)|login[.]partner[.]microsoftonline[.]cn)$/,
};
function onItsOwnAddress(kind: CloudKind, value: string): boolean {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && PAGE_HOSTS[kind].test(url.hostname);
    } catch { return false; }
}

/** The page in what the program has printed so far, once all of it is there; only on that provider's own address. */
export function signInPageOf(kind: CloudKind, said: string): CloudPage | null {
    // An address counts once something follows it: before that, more of it may come.
    const urls = [...said.matchAll(/(https:[/][/][^ \t\r\n"'<>]+)(?=[ \t\r\n])/g)].map((m) => ({ url: m[1]!, end: m.index + m[1]!.length })).filter(({ url }) => onItsOwnAddress(kind, url));
    if (kind === 'vertex') return urls[0] ? { url: urls[0].url } : null;
    if (kind === 'bedrock') {
        // Its second address has the code in it already; the person still sees that it is the same one.
        const filled = urls.find(({ url }) => /[?&]user_code=/.test(url));
        const code = filled && /[?&]user_code=([A-Za-z0-9-]+)/.exec(filled.url)?.[1];
        return filled && code ? { url: filled.url, code } : null;
    }
    const code = urls[0] && /(?:^|[ \t\r\n])([A-Z0-9]{8,12})(?=[ \t\r\n.])/.exec(said.slice(urls[0].end))?.[1];
    return urls[0] && code ? { url: urls[0].url, code } : null;
}

/** As the agents are started: this account's names, and nothing of Genie's own environment that says who is asking. */
export function asTheAgents(place: CloudPlace, parent: Readonly<Record<string, string | undefined>>): Record<string, string> {
    const rest = Object.entries(parent).filter((entry): entry is [string, string] => entry[1] !== undefined && !choosesCloud(entry[0]) && !choosesProvider(entry[0]));
    return { ...Object.fromEntries(rest), ...cloudEnv(place) };
}

export const missing = (place: CloudPlace): string => `${CLOUD_PROGRAMS[place.kind].name} is not on this machine, and signing in needs it. Install it, then sign in.`;
export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
const noProfile = (place: CloudPlace, stderr: string): string | null => place.kind === 'bedrock' && /config profile .* could not be found/i.test(stderr)
    ? `This machine has no AWS profile named ${place.profile}. Genie can set it up, from four names of your company’s AWS sign-in. If this machine has it by another name, add the account again with that name.` : null;

/** How it ended, or `cut`: the time was up or the person cancelled, and it has been ended with all it started. */
export async function endOf(running: CloudRunning, ms: number, signal?: AbortSignal): Promise<{ readonly exitCode: number; readonly stderr: string } | 'cut'> {
    let timer: ReturnType<typeof setTimeout> | undefined, cut: () => void = () => {};
    const cutShort = new Promise<'cut'>((done) => { cut = () => done('cut'); timer = setTimeout(cut, ms); });
    signal?.addEventListener('abort', cut, { once: true });
    if (signal?.aborted) cut();
    try {
        const how = await Promise.race([running.ended, cutShort]);
        if (how === 'cut') await running.stop();
        return how;
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cut); }
}

export async function cloudSignedIn(place: CloudPlace, label: string, run: CloudProgram = startCloudProgram, parent: Readonly<Record<string, string | undefined>> = process.env, ms = ASK_MS, signal?: AbortSignal): Promise<CloudSignInState> {
    const unknown: CloudSignInState = { state: 'unknown', reason: `${CLOUD_PROGRAMS[place.kind].name} could not say whether ${label} is signed in. Try again in a moment.` };
    try {
        const how = await endOf(run(CLOUD_PROGRAMS[place.kind].binary, asks(place), { env: asTheAgents(place, parent) }), ms, signal);
        if (how === 'cut') return unknown;
        if (how.exitCode === 0) return { state: 'ready' };
        const none = noProfile(place, how.stderr);
        if (none !== null) return { state: 'signed-out', reason: none };
        if (/could not connect|connection (error|refused|reset|aborted)|timed? ?out|getaddrinfo|name resolution|unreachable|proxy/i.test(how.stderr)) return unknown;
        return { state: 'signed-out', reason: `${label} is not signed in on this machine. Press Sign in.` };
    } catch (error) {
        return isMissing(error) ? { state: 'missing', reason: missing(place) } : unknown;
    }
}

/**
 * The provider's own sign-in. Its page and code go to the person, a code the page gives goes back to it and is kept nowhere; then it is
 * asked whether that worked. Throws, in Genie's words. Cancel, or the time being up, ends the program with what it started first.
 */
export async function signInToCloud(place: CloudPlace, label: string, how: CloudSignInHow, run: CloudProgram = startCloudProgram, parent: Readonly<Record<string, string | undefined>> = process.env): Promise<{ signedIn: true }> {
    let said = '', shown = false;
    let running: CloudRunning | undefined;
    const over = new AbortController();
    const show = () => {
        const page = shown || running === undefined ? null : signInPageOf(place.kind, said);
        if (page === null) return;
        shown = true;
        said = '';
        how.onPage(page);
        if (page.code !== undefined) return;
        // One line and no more: what is pasted answers that question alone.
        void how.onCodeRequested(over.signal).then((code) => { running?.write(`${code.replace(/[\r\n]+/g, '').trim()}\n`); }, () => {});
    };
    try {
        running = run(CLOUD_PROGRAMS[place.kind].binary, signsIn(place), { env: asTheAgents(place, parent), onText: (text) => { if (!shown) { said = (said + text).slice(-16_384); show(); } } });
        show();
        const end = await endOf(running, SIGN_IN_MS, how.signal);
        if (end === 'cut') throw Object.assign(new Error('It was ended'), { code: how.signal.aborted ? 'cancelled' : 'timeout' });
        const none = end.exitCode === 0 ? null : noProfile(place, end.stderr);
        if (none !== null) throw Object.assign(new Error(none), { code: 'no-profile' });
        if (end.exitCode !== 0) throw new Error(`${CLOUD_PROGRAMS[place.kind].name} did not sign ${label} in. Sign in again when you are ready.`);
    } catch (error) {
        throw isMissing(error) ? Object.assign(new Error(missing(place)), { code: 'missing' }) : error;
    } finally { over.abort(); }
    const now = await cloudSignedIn(place, label, run, parent, ASK_MS, how.signal);
    if (now.state !== 'ready') throw new Error(now.reason);
    return { signedIn: true };
}

/** Where Amazon's installers put it: Genie's PATH is from before one that was run meanwhile. */
function awsInItsFolder(): string | null {
    const folders = [[process.env['LOCALAPPDATA'], 'Programs'], [process.env['ProgramFiles']]].flatMap(([top, ...rest]) => (top ? [join(top, ...rest as string[], 'Amazon', 'AWSCLIV2', 'aws.exe')] : []));
    return folders.find((path) => existsSync(path)) ?? null;
}

/** One of those programs, hidden, with exactly this environment: the one Genie installed (`own`), else the machine's. */
export const cloudProgramStarter = (own: (binary: string) => readonly string[] | null): CloudProgram => (binary, args, { env, onText, onOut }) => {
    const platform = process.platform as Platform, ours = own(binary) ?? (platform === 'win32' && binary === 'aws' && findProgram('aws') === null ? [awsInItsFolder()].filter((p) => p !== null) : []);
    // Two of them are batch files on Windows: asked by a name cmd cannot find, it would end as any other failure does.
    if (ours.length === 0 && platform === 'win32' && (binary === 'gcloud' || binary === 'az') && findBatchFile(binary) === null) {
        const ended = Promise.reject(Object.assign(new Error(`${binary} is not there`), { code: 'ENOENT' }));
        ended.catch(() => {});
        return { ended, write: () => {}, stop: async () => {} };
    }
    const [program, argv] = ours.length > 0 ? [ours[0]!, [...ours.slice(1), ...args]] : platformArgv(binary, args, platform);
    const child = spawn(resolveProgram(program), argv, { env: { ...env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8').on('data', (text: string) => { onText?.(text); onOut?.(text); });
    child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr = (stderr + text).slice(-4096); onText?.(text); });
    const ended = new Promise<{ exitCode: number; stderr: string }>((done, fail) => {
        child.once('error', fail);
        child.once('close', (code) => { done({ exitCode: code ?? 1, stderr }); });
    });
    ended.catch(() => {});
    // Nothing to answer: a question it asks reads the end of its input instead of waiting.
    if (onText === undefined) child.stdin.end();
    return {
        ended,
        write: (text) => { child.stdin.write(text); },
        stop: async () => { try { await endChildTrees([child], systemProcessTree); } catch { child.kill(); } },
    };
};
export const startCloudProgram: CloudProgram = cloudProgramStarter(() => null);
