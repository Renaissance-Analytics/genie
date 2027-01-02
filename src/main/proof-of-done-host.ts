import { readFile } from 'node:fs/promises';
import { gitExecFile } from './git-exec.js';
import { ChecksWait, GIT_NEEDS_TRUST, gitArgs, noAnswer, folderSaid, setNotesWait } from './git-read-policy.js';
import { writeJsonAtomic } from './store.js';
import { resolveProgram } from '../core/program-lookup.js';
import { ProofOfDone, type PendingNote, type PodPorts } from './proof-of-done.js';
import type { ApprovalQueue } from './approval-queue.js';
import type { Caller } from './mcp-tools.js';

/**
 * PROOF-OF-DONE ON THE HOST (Tynn #742): the real git, the file of what git is still owed, and the clock. The signing key is
 * not here — it is the credential store's, reached only through `ports.keychain` (proof-of-done.ts). The file holds notes
 * (a token and a claim), never a key.
 */
const POLL_MS = 60_000;
const GIT_TIMEOUT_MS = 60_000;

/**
 * One git command in a folder, as an answer and never a throw: the poll must go on.
 *
 * THROUGH GENIE'S GIT SAFETY (Tynn #364), as every other git of Genie's: a folder's own git config can name a program
 * (`core.sshCommand` runs on a push over ssh, `core.fsmonitor` on a read), so in a workspace the person has not trusted, a
 * folder whose config holds such a key gets no git at all, and the answer says why (`refused`). The policy reads the
 * verdict and the folder's config at this call, not a copy kept from before (git-read-policy.ts).
 */
export async function runGit(cwd: string, args: readonly string[]): Promise<{ ok: boolean; stdout: string; error?: string; refused?: true; waits?: true }> {
    const given = await gitArgs(cwd, args).catch((error: Error) => error);
    if (given instanceof ChecksWait) { setNotesWait(cwd, true); return { ok: false, stdout: '', error: given.message, refused: true, waits: true }; }
    if (given instanceof Error) return { ok: false, stdout: '', error: given.message, refused: true };
    if (!given) return { ok: false, stdout: '', error: GIT_NEEDS_TRUST, refused: true };
    if (args[0] === 'push') setNotesWait(cwd, false);
    const r = await started(cwd, given[0]);
    return r.error !== undefined && args[0] === 'push' ? { ...r, error: await folderSaid(cwd, r.error) } : r;
}

function started(cwd: string, args: readonly string[]): Promise<{ ok: boolean; stdout: string; error?: string; refused?: true }> {
    return new Promise((resolve) => {
        try {
            gitExecFile(resolveProgram('git'), args, { cwd, windowsHide: true, timeout: GIT_TIMEOUT_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (error, stdout, stderr) => {
                const none = noAnswer(error, GIT_TIMEOUT_MS);
                if (none) { resolve({ ok: false, stdout: '', error: none.message, refused: true }); return; }
                resolve(error ? { ok: false, stdout: String(stdout ?? ''), error: String(stderr ?? '').trim() || error.message } : { ok: true, stdout: String(stdout) });
            });
        } catch (error) {
            resolve({ ok: false, stdout: '', error: error instanceof Error ? error.message : String(error) });
        }
    });
}

/** What git is still owed, in one JSON file in Genie's home. */
export function noteFile(file: string): PodPorts['retry'] {
    return {
        load: async () => {
            // One that is there and cannot be read now is not taken for an empty one: the next change would write over it.
            const text = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return '[]'; throw error; });
            try {
                const parsed = JSON.parse(text) as unknown;
                return Array.isArray(parsed) ? (parsed as PendingNote[]) : [];
            } catch { return []; }
        },
        save: (notes) => writeJsonAtomic(file, notes),
    };
}

/**
 * THE PERSON'S SIGN, ON THE DECK: a HITL claim the person finished parks as a `pod.sign` approval, one line per Slice, and
 * never expires (Tynn #772; an agent's task is never asked). Its signal is the claim's: when Tynn stops
 * listing the claim (Tynn #858) the approval leaves the Deck, recorded as cancelled with that reason, and is never signed.
 */
export function podApproval(approvals: Pick<ApprovalQueue, 'gate'>, caller: Caller): PodPorts['approve'] {
    return async (request) => {
        const verdict = await approvals.gate(caller, 'pod.sign', request.detail, { signal: request.signal });
        return verdict === 'allowed' || verdict === 'expired' ? verdict : 'denied';
    };
}

export interface ProofOfDoneHostOptions extends Omit<PodPorts, 'git' | 'retry'> {
    readonly file: string;
    /** Whoever must run the poll again when the Tynn account changes. */
    readonly onAccountChange?: (listener: () => void) => () => void;
}

/** Starts the poll; `stop` ends it. The first look is at once, then every minute and whenever the account changes. */
export function startProofOfDone(options: ProofOfDoneHostOptions): { readonly pod: ProofOfDone; stop(): void } {
    const { file, onAccountChange, ...ports } = options;
    const pod = new ProofOfDone({ ...ports, git: runGit, retry: noteFile(file) });
    const poll = (): void => { void pod.tick(); };
    const timer = setInterval(poll, POLL_MS);
    timer.unref?.();
    const off = onAccountChange?.(poll);
    poll();
    return { pod, stop: () => { clearInterval(timer); off?.(); } };
}
