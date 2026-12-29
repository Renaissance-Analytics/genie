/**
 * `Genie --quit` — A GRACEFUL QUIT FROM OUTSIDE (the owner's decision, 2026-10-15).
 *
 * Since close-to-tray (#279) closing the window hides Genie, and the quit is the tray's or the menu's Quit — neither of
 * which a script, an installer or a test VM can click. `Genie.exe --quit` (the AppImage with `--quit` on Linux) is that
 * Quit, asked for from outside:
 *
 *   - A Genie is running: this launch is a SECOND instance. It hands `--quit` to the first through the single-instance
 *     lock (argv, and `additionalData` — Chromium may rewrite a second instance's argv, the data rides beside it) and
 *     exits at once, never opening a window. The first runs EXACTLY the tray's Quit (main.ts `requestQuit`): the
 *     confirmation only where the tray's Quit would ask, the shutdown once (core/quit.ts `quitSequence`).
 *   - No Genie is running: this launch got the lock, so there is nothing to quit. It exits 0 WITHOUT booting Genie.
 *
 * A plain second launch is unchanged: it reveals the first one's window (hidden in the tray included).
 */

import { remoteFromSearch } from './remote-window.js';
import { launcherShowRoute } from './launcher-link.js';
import { genieUrlRoutes } from './tynn-sign-in.js';

export const QUIT_ARG = '--quit';

/**
 * THE ADDRESS ON THE COMMAND LINE. A genie:// address is handed to the client as one positional argument, and a link is
 * one address and brings nothing else. `protocolLinkIn` is that address: the first argument beginning with `genie:` (any
 * case, whether or not it is a well-formed address) that is not the value of our own `--show` flag — the launcher asks
 * for a page with `--show <genie:// page>`, which is ours, not an address a caller handed us. `null` when there is none.
 */
export function protocolLinkIn(argv: readonly string[]): string | null {
    for (let i = 1; i < argv.length; i++) {
        const a = argv[i]!;
        if (/^genie:/i.test(a) && argv[i - 1] !== '--show') return a;
    }
    return null;
}

/** A well-formed address Genie can open: the `genie://` scheme and a host, whatever the host is. */
export function wellFormedGenieUrl(link: string): boolean {
    if (!/^genie:\/\//i.test(link)) return false;
    try {
        return new URL(link).hostname !== '';
    } catch {
        return false;
    }
}

/** The launcher's own word when it starts the client for an address (native/launcher window_args: `--open-window <link>`);
 *  contracts/link-routes.json holds it, and a test on each side reads that file. */
export const LAUNCHER_WORDS: readonly string[] = ['--open-window'];

/**
 * What stands beside the address that is not ours, whole words only: ours are the `--` of the registered entry, the
 * launcher's own word, and a development start's app path (`entry`).
 */
function extrasBesideLink(argv: readonly string[], link: string, entry: string | null): readonly string[] {
    return argv.slice(1).filter((a) => a !== link && a !== '--' && a !== entry && !LAUNCHER_WORDS.includes(a));
}

/**
 * Whether something stands beside an address, in a start with no launcher behind it: none of our own words belongs there.
 * The entry adds a `--` before the address and nothing else, so a start that carries more opens nothing
 * (native/launcher/src/forward.rs `more_than_a_link` reads it the same).
 */
export function moreThanAnAddress(argv: readonly string[]): boolean {
    return protocolLinkIn(argv) !== null && argv.slice(1).filter((a) => a !== '--').length > 1;
}

/**
 * What Genie is started again with (the tray's Restart): what it was started with, less the address, which was opened
 * once and would otherwise stand beside the restart's own word.
 */
export function restartArgs(argv: readonly string[], hidden: string): string[] {
    const link = protocolLinkIn(argv);
    return [...argv.slice(1).filter((a) => a !== hidden && (link === null || (a !== link && a !== '--'))), hidden];
}

/** What a `--quit` launch hands the first instance beside its argv (`app.requestSingleInstanceLock(additionalData)`). */
export const QUIT_DATA = { genie: 'quit' } as const;

/** Whether this argv asks for the quit: `--quit` as a whole argument, wherever Electron and Chromium put their own. */
export function asksToQuit(argv: readonly string[]): boolean {
    return argv.includes(QUIT_ARG);
}

export type LaunchDecision =
    /** The first instance, asked to run Genie: boot. The only kind that creates a window. */
    | { readonly kind: 'boot' }
    /** Exit now, without booting: nothing of Genie runs in this process and no window is created. */
    | { readonly kind: 'exit'; readonly reason: string };

/**
 * What this process does, decided before anything boots. `primary` = it got the single-instance lock.
 * A second instance never boots (the first one has its request); a `--quit` that found no Genie never boots either.
 */
export function launchDecision(input: { readonly argv: readonly string[]; readonly primary: boolean; readonly entry?: string | null }): LaunchDecision {
    const quit = asksToQuit(input.argv);
    if (!input.primary) return { kind: 'exit', reason: quit ? 'asked the running Genie to quit' : 'Genie is already running; its window is shown' };
    // AN ADDRESS ON THE COMMAND LINE IS READ BEFORE ANYTHING COMES UP. A link is one address and brings nothing else, so an
    // address that arrives with any word but our own opens nothing. The launcher's own word
    // (`--open-window`) stands beside the address when the launcher starts the client, so a launcher start reads the same
    // way and boots. A well-formed address with nothing but our words beside it boots — main opens it if it is one Genie
    // routes, else the window simply comes up — while a made-up one opens nothing.
    const link = protocolLinkIn(input.argv);
    if (link !== null) {
        if (extrasBesideLink(input.argv, link, input.entry ?? null).length > 0) return { kind: 'exit', reason: 'an address arrived with other arguments; it opens nothing' };
        if (!wellFormedGenieUrl(link)) return { kind: 'exit', reason: 'that is not an address Genie opens' };
    }
    if (quit) return { kind: 'exit', reason: 'no Genie is running; --quit has nothing to quit' };
    return { kind: 'boot' };
}

/*
 * PRISM-ACP'S APPROVAL HOOK (genie#1235). Before prism-acp 0.30.0 Claude's PreToolUse hook launched Genie.exe on
 * approve.cjs WITHOUT ELECTRON_RUN_AS_NODE: a second Genie, which raised the running one's window on every shell call
 * (main.ts recognised that launch, genie#1237). From 0.30.0 the hook sets ELECTRON_RUN_AS_NODE=1 for its own process, so
 * Electron runs the script as Node and no hook launch reaches main at all (test/prism-hook-runs-as-node.test.ts). The rule
 * below stays as defence in depth: whatever runs Genie.exe on a script, it never raises Genie.
 */

/** A launch argument that is a script: never something a person launches Genie with. */
const SCRIPT_ARG = /\.(c|m)?js$/i;

/**
 * What the FIRST instance does when a second launch arrives: quit (the tray's Quit), reveal its window — or IGNORE it
 * when it carries a script (genie#1235): that is a program running Genie.exe as if it were Node, never a person, and only
 * a person's launch may raise Genie.
 */
/**
 * THE HOST A LAUNCH ASKS FOR (Tynn #1058 L4): the launcher's `launcher.openWindow {host}` starts the client with
 * `--host <address>` (native/launcher/src/control.rs). Only what a host window takes (ws://, wss://, relay:<id>), else none.
 */
export function hostAsked(argv: readonly string[]): string | null {
    const at = argv.indexOf('--host');
    const address = at >= 0 ? argv[at + 1] : undefined;
    if (typeof address !== 'string' || address === '') return null;
    return remoteFromSearch(`?${new URLSearchParams({ remote: address }).toString()}`) === address ? address : null;
}

export function secondInstanceAction(argv: readonly string[], additionalData: unknown): 'quit' | 'reveal' | 'ignore' | 'open' {
    // An address at an open window counts only the address; anything beside it is ignored, so a `--quit` that arrives with
    // one does not quit. An address Genie routes opens; a well-formed one it does not route brings the window forward; a
    // made-up one does nothing.
    const link = protocolLinkIn(argv);
    if (link !== null) {
        if (genieUrlRoutes(link)) return 'open';
        return wellFormedGenieUrl(link) ? 'reveal' : 'ignore';
    }
    const data = additionalData !== null && typeof additionalData === 'object' ? (additionalData as { genie?: unknown }) : null;
    if (data?.genie === QUIT_DATA.genie || asksToQuit(argv)) return 'quit';
    return argv.slice(1).some((a) => SCRIPT_ARG.test(a)) ? 'ignore' : 'reveal';
}

/**
 * ANSWER a second launch — and WHEN. A plain second launch reveals the window at once. A `--quit` is DEFERRED past the
 * notification (`defer`, main.ts: `setImmediate`): the quit can ask "Quit Genie?" (core/quit.ts `quitPlan`, whenever an
 * agent runs), and that question is a synchronous modal. Asked inside the `second-instance` handler it held the asking
 * launch's single-instance notification unanswered, and the asking launch had Chromium's ProcessSingleton terminate
 * Genie as hung (RESULT_CODE_HUNG, exit code 2): no before-quit, no shutdown, the agents' providers left running
 * (installed-app acceptance, Windows VM, 2026-10-15). Deferred, the handler returns, the asking launch exits, and the
 * question waits for the person like the tray's Quit does.
 */
export function answerSecondInstance(
    argv: readonly string[],
    additionalData: unknown,
    act: { readonly quit: () => void; readonly reveal: () => void; readonly defer: (run: () => void) => void; readonly open?: (url: string) => void; readonly openHost?: (address: string) => void; readonly show?: (route: string) => void },
): 'quit' | 'reveal' | 'ignore' | 'open-host' | 'open' {
    const action = secondInstanceAction(argv, additionalData);
    if (action === 'quit') { act.defer(act.quit); return 'quit'; }
    // A routable address forwarded to the open window (the browser handing Tynn's sign-in back on Windows and Linux, a
    // share link): reveal and open it after the handler returns, like the quit — the sign-in makes a network call. Only
    // the address counts; any switches beside it were ignored by secondInstanceAction.
    if (action === 'open') {
        act.reveal();
        const link = protocolLinkIn(argv)!;
        const open = act.open;
        if (open) act.defer(() => { open(link); });
        return 'open';
    }
    if (action === 'ignore') return 'ignore';
    // ONE WINDOW PER HOST, ONE CLIENT PROCESS (Tynn #1058 L4): that host's window, focused or opened; not the main window.
    if (hostAsked(argv) !== null && act.openHost) {
        const address = hostAsked(argv)!;
        const openHost = act.openHost;
        act.defer(() => { openHost(address); });
        return 'open-host';
    }
    act.reveal();
    // THE LAUNCHER'S TRAY (Tynn #1058 L5): Needs you, Settings…, Task Manager… open Genie THERE (`--show <route>`, only a
    // route the tray offers), after the handler returns.
    const route = launcherShowRoute(argv);
    const show = act.show;
    if (route !== null && show) act.defer(() => { show(route); });
    return 'reveal';
}
