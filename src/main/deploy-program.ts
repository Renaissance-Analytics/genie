import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { CLOUD_NAMES } from '../core/deploy-account.js';
import type { CloudAccountBook } from './deploy-accounts.js';
import type { CloudProvider } from './deploy-plan.js';
import type { Failure, ProgramPlace, Ran, Reply } from './deploy-provider.js';
import type { RunOptions, RunResult } from './spawn-exec.js';

/**
 * DEPLOYMENT: A PROVIDER'S OWN PROGRAM, EACH SIGN-IN IN A PLACE OF ITS OWN (Tynn #872).
 *
 * The person may use the same program in their terminal, signed in as somebody else. So Genie's runs have another HOME: an empty folder
 * for each sign-in, and of the environment only what is named in KEEPS. What the person has in ~/.aws, ~/.azure or a variable is neither
 * read nor changed, and two accounts of Genie never meet. Fixed arguments, no shell.
 *
 * WHAT IT DOES NOT HOLD APART: a program that keeps its sign-in in the system's key store and not in its folder. Such a way is not offered
 * before it is known that its entry is another one for each folder.
 */
export interface ProgramAsk {
    readonly provider: CloudProvider;
    /** Which sign-in: the name of its folder. */
    readonly signIn: string;
    readonly args: readonly string[];
    readonly input?: string;
    readonly place?: ProgramPlace;
    readonly signal: AbortSignal;
}

export interface ProgramPorts {
    /** Where the folders are. */
    readonly root: string;
    /** The program as Genie manages it, and what stands before every argument; null: it is not installed. */
    readonly program: (provider: CloudProvider) => Promise<{ readonly file: string; readonly args?: readonly string[] } | null>;
    readonly run: (file: string, args: readonly string[], options: RunOptions) => Promise<RunResult>;
    readonly parent: Readonly<Record<string, string | undefined>>;
    readonly timeoutMs?: number;
}

/** What a program needs of the machine: where programs are, the words' language, the way to the network and to a browser. No name of an account. */
const KEEPS = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS',
    'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS',
    'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS',
]);
const FOLDER = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TIMEOUT_MS = 60_000;

const homesIn = (folder: string): Record<string, string> => ({
    HOME: folder, USERPROFILE: folder, APPDATA: join(folder, 'AppData', 'Roaming'), LOCALAPPDATA: join(folder, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(folder, '.config'), XDG_DATA_HOME: join(folder, '.local', 'share'), XDG_STATE_HOME: join(folder, '.local', 'state'), XDG_CACHE_HOME: join(folder, '.cache'),
});

export interface ProviderPrograms {
    run(ask: ProgramAsk): Promise<Reply<Ran>>;
    /** Deletes the folder of a sign-in, and with it what the program kept there. False: it is still there. */
    leave(signIn: string): Promise<boolean>;
    /** At start: the folders that no account has any more. The list of accounts says which are used; when it cannot, nothing is deleted. Nor is one that was used since. */
    sweep(book: Pick<CloudAccountBook, 'signIns'>): Promise<void>;
}

export function providerPrograms(ports: ProgramPorts): ProviderPrograms {
    /** Used since Genie started: a sign-in that is being made has no account yet. */
    const since = new Set<string>();
    const no = (why: Failure['why'], reason: string): Failure => ({ ok: false, why, reason });
    const leave = async (signIn: string): Promise<boolean> => {
        if (!FOLDER.test(signIn)) return false;
        try { await rm(join(ports.root, signIn), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); return true; } catch { return false; }
    };
    return {
        run: async ({ provider, signIn, args, input, place, signal }) => {
            const name = CLOUD_NAMES[provider];
            // It becomes a path: nothing but an id that Genie made.
            if (!FOLDER.test(signIn)) return no('refused', `Genie did not start the program of ${name}: this sign-in has no folder. Connect the account again.`);
            since.add(signIn);
            const missing = no('not-found', `The program of ${name} is not installed. Install it, then connect again.`), program = await ports.program(provider);
            if (!program) return missing;
            const folder = join(ports.root, signIn), homes = homesIn(folder), own = place?.(folder);
            try { for (const dir of Object.values(homes)) await mkdir(dir, { recursive: true, mode: 0o700 }); } catch { return no('refused', `Genie could not make the folder for the program of ${name}. Look whether the disk is full, then try again.`); }
            const kept = Object.entries(ports.parent).filter((entry): entry is [string, string] => entry[1] !== undefined && KEEPS.has(entry[0].toUpperCase()));
            try {
                const ran = await ports.run(program.file, [...(program.args ?? []), ...(own?.args ?? []), ...args], {
                    onlyEnv: true, env: { ...Object.fromEntries(kept), ...homes, ...own?.env }, cwd: folder, timeoutMs: ports.timeoutMs ?? TIMEOUT_MS, signal, ...(input === undefined ? {} : { input }),
                });
                return { ok: true, text: ran.streams.stdout, errors: ran.streams.stderr, exit: ran.exitCode };
            } catch (error) {
                const code = (error as NodeJS.ErrnoException).code;
                return code === 'ENOENT' ? missing : signal.aborted || code === 'ABORT_ERR' ? no('unreachable', 'It was stopped. There is nothing to do.') : no('unreachable', `The program of ${name} did not answer. Try again.`);
            }
        },
        leave,
        sweep: async (book) => {
            for (const name of await readdir(ports.root).catch(() => [])) {
                const used = book.signIns();
                if (used === null) return;
                if (FOLDER.test(name) && !used.includes(name) && !since.has(name)) await leave(name);
            }
        },
    };
}
