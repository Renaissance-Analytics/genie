import { launcherShowRoute } from '../core/launcher-link.js';
import { hostAsked } from '../core/quit-flag.js';
import { genieUrlIn } from '../core/tynn-sign-in.js';

/*
 * GENIE OPENED PAST ITS LAUNCHER (Tynn #1456). Windows' Start menu entry, the genie:// links and a pressed notice name the
 * client's own program. Started so, it has no launcher behind it, so it opens nothing itself: it starts the launcher, hands
 * over what it was asked, and ends (through-launcher-process.ts).
 */

/** What the launcher is told: another computer's host, a page of the tray's or a genie:// link; nothing for a plain open. */
export function handedArgs(argv: readonly string[]): string[] {
    const host = hostAsked(argv);
    if (host !== null) return ['open', '--host', host];
    const show = launcherShowRoute(argv);
    if (show !== null) return ['open', '--show', show];
    const url = genieUrlIn(argv);
    return url !== null ? ['open', '--url', url] : [];
}

export interface ThroughLauncherPorts {
    /** The launcher's program, or `null` when none is installed here. */
    readonly program: () => string | null;
    /** Starts it; answers its exit code, `running` when it has not ended within the wait, or `failed` when it could not start. */
    readonly start: (program: string, args: readonly string[]) => Promise<number | 'running' | 'failed'>;
    readonly log: (line: string) => void;
}

/** Opens Genie through its launcher: `null` when it was handed over, else why not, in words for the person. */
export async function openThroughLauncher(ports: ThroughLauncherPorts, argv: readonly string[]): Promise<string | null> {
    const program = ports.program();
    if (program === null) return 'Genie’s launcher is not on this computer. Run Genie’s installer again.';
    const args = handedArgs(argv);
    let ended = await ports.start(program, args);
    // The option alone: a link can carry a sign-in's code.
    ports.log(`opened through ${program}${args.length > 0 ? ` (${args[1]})` : ''}: ${ended}`);
    // A launcher from before `open` refuses it and starts nothing: Genie is then opened without what was asked.
    if (args.length > 0 && typeof ended === 'number' && ended !== 0) {
        ended = await ports.start(program, []);
        ports.log(`opened through ${program}: ${ended}`);
    }
    if (ended === 'running' || ended === 0) return null;
    if (ended === 'failed') return 'Genie’s launcher could not be started. Run Genie’s installer again.';
    return 'Genie’s launcher could not open Genie. Run Genie’s installer again.';
}
