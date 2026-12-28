import { choosesCloud, cloudEnv, CLOUD_PROGRAMS, type CloudPlace } from '../core/cloud-accounts.js';
import { findBatchFile } from '../core/program-lookup.js';
import { platformArgv, type Platform } from '../core/toolchain.js';
import { execFileRunner } from './toolchain-runner.js';

/**
 * WHO IS SIGNED IN AT THE CLOUD (Tynn #752), asked of the provider's own program and read from how it ends. What it prints is asked away
 * where it can be, and never read: Google's prints a token. What it says of a failure is only told apart, never shown.
 */
export type CloudRun = (binary: string, args: readonly string[], options: { readonly env: Readonly<Record<string, string>>; readonly timeoutMs: number }) => Promise<{ readonly exitCode: number; readonly stderr: string }>;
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
const signsIn = (place: CloudPlace): readonly string[] => place.kind === 'bedrock' ? ['sso', 'login', '--profile', place.profile]
    : place.kind === 'vertex' ? ['auth', 'application-default', 'login', '--quiet']
    : ['login', '--output', 'none'];

/** As the agents are started: this account's names, and none of Genie's own environment that say who is asking. */
function asTheAgents(place: CloudPlace, parent: Readonly<Record<string, string | undefined>>): Record<string, string> {
    return { ...Object.fromEntries(Object.keys(parent).filter(choosesCloud).map((name) => [name, ''])), ...cloudEnv(place) };
}

const missing = (place: CloudPlace): CloudSignInState => ({ state: 'missing', reason: `${CLOUD_PROGRAMS[place.kind].name} is not on this machine, and signing in needs it. Install it, then sign in.` });

async function ended(place: CloudPlace, args: readonly string[], run: CloudRun, parent: Readonly<Record<string, string | undefined>>, timeoutMs: number): Promise<{ readonly exitCode: number; readonly stderr: string } | 'missing' | 'silent'> {
    try {
        return await run(CLOUD_PROGRAMS[place.kind].binary, args, { env: asTheAgents(place, parent), timeoutMs });
    } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'silent';
    }
}

const noProfile = (place: CloudPlace, stderr: string): string | null => place.kind === 'bedrock' && /config profile .* could not be found/i.test(stderr)
    ? `This machine has no AWS profile named ${place.profile}. Add the account again with one it has, or ask an agent on another account to set that profile up.` : null;

export async function cloudSignedIn(place: CloudPlace, label: string, run: CloudRun = realCloudRun, parent: Readonly<Record<string, string | undefined>> = process.env): Promise<CloudSignInState> {
    const how = await ended(place, asks(place), run, parent, ASK_MS);
    if (how === 'missing') return missing(place);
    if (how !== 'silent') {
        if (how.exitCode === 0) return { state: 'ready' };
        const none = noProfile(place, how.stderr);
        if (none !== null) return { state: 'signed-out', reason: none };
        if (!/could not connect|connection (error|refused|reset|aborted)|timed? ?out|getaddrinfo|name resolution|unreachable|proxy/i.test(how.stderr)) return { state: 'signed-out', reason: `${label} is not signed in on this machine. Press Sign in.` };
    }
    return { state: 'unknown', reason: `${CLOUD_PROGRAMS[place.kind].name} could not say whether ${label} is signed in. Try again in a moment.` };
}

/** The provider's own sign-in, which opens its page in this machine's browser; then it is asked whether that worked. Throws, in Genie's words. */
export async function signInToCloud(place: CloudPlace, label: string, run: CloudRun = realCloudRun, parent: Readonly<Record<string, string | undefined>> = process.env): Promise<{ signedIn: true }> {
    const how = await ended(place, signsIn(place), run, parent, SIGN_IN_MS);
    if (how === 'missing') throw new Error((missing(place) as { reason: string }).reason);
    if (how === 'silent') throw Object.assign(new Error('It did not end in time'), { code: 'timeout' });
    if (how.exitCode !== 0) throw new Error(noProfile(place, how.stderr) ?? `${CLOUD_PROGRAMS[place.kind].name} did not sign ${label} in. Sign in again when you are ready.`);
    const now = await cloudSignedIn(place, label, run, parent);
    if (now.state !== 'ready') throw new Error(now.reason);
    return { signedIn: true };
}

export const realCloudRun: CloudRun = async (binary, args, options) => {
    const platform = process.platform as Platform;
    // Two of them are batch files on Windows: asked by a name cmd cannot find, it would end as any other failure does.
    if (platform === 'win32' && binary !== 'aws' && findBatchFile(binary) === null) throw Object.assign(new Error(`${binary} is not there`), { code: 'ENOENT' });
    const [program, argv] = platformArgv(binary, args, platform);
    const { exitCode, streams } = await execFileRunner(program, argv, { env: options.env, timeoutMs: options.timeoutMs });
    return { exitCode, stderr: streams.stderr };
};
