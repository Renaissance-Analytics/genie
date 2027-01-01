/**
 * THE RESTART SCREEN (genie#1201; the owner, 2026-10-26: "when I hit the 'restart genie to install..' button … the whole
 * Genie UI freezes, turns a pale white … We need a better UX during that time"). From the click until Genie is gone the
 * window shows one screen saying what is happening and what it waits for. The click shows it at once (`asked`), before
 * main has answered; main's progress (`installing`) fills it in. An install that failed is not a restart: no screen.
 */
export interface InstallScreenInput {
    readonly phase: string;
    readonly version: string | null;
    /** Under the launcher (L6): its own window shows the host's update, and this window has left; no screen here. */
    readonly launcher?: { readonly ready: number };
    readonly installing?: { readonly step: 'waiting' | 'agents' | 'processes' | 'restarting'; readonly agents: number; readonly left: number; readonly reason?: 'upgrade' | 'quit'; readonly waiting?: readonly { id: string; name: string }[]; readonly moving?: readonly string[]; readonly movesCancel?: boolean | 'asked'; readonly deadline?: number; readonly interrupted?: readonly { id: string; name: string }[] };
}

export interface InstallScreen {
    readonly title: string;
    readonly detail: string;
    readonly forceLabel?: string;
    /** The move it waits for can be cancelled here (Tynn #1778). `cancelling`: it was pressed. */
    readonly cancelLabel?: string;
    readonly cancelling?: boolean;
}

const movingWords = (names: readonly string[]): string => `Waiting until ${names.join(', ')} ${names.length === 1 ? 'is in its new folder' : 'are in their new folders'}. This has no time limit: a big workspace can take a while.`;
/** What is said of a wait for a move, and of both ways out of it. */
function movingScreen(title: string, names: readonly string[], can: boolean | 'asked' | undefined, now: string): InstallScreen {
    const [move, back] = names.length === 1 ? ['move', `${names[0]} goes back to where it was`] : ['moves', 'they go back to where they were'];
    const cancel = can === true ? ` “Cancel the ${move}” leaves ${names.join(', ')} where ${names.length === 1 ? 'it was' : 'they were'}.` : can === 'asked' ? ` The ${move} ${names.length === 1 ? 'is' : 'are'} being cancelled: ${back}.` : can === false ? ` The ${move} can no longer be cancelled.` : '';
    return {
        title, forceLabel: now, ...(can === true || can === 'asked' ? { cancelLabel: `Cancel the ${move}`, cancelling: can === 'asked' } : {}),
        detail: `${movingWords(names)}${cancel} “${now}” cuts the ${move} off and stops your agents without waiting for a safe point. Genie takes the ${move} up again when it starts.`,
    };
}

export function installScreen(state: InstallScreenInput | null, asked: boolean): InstallScreen | null {
    if (!state || state.phase === 'error') return null;
    // Under the launcher an UPDATE's restart screen is the launcher's; the window's own quit keeps "Quitting Genie…".
    if (state.launcher && state.installing?.reason !== 'quit') return null;
    if (state.phase !== 'installing' && !(asked && state.phase === 'downloaded')) return null;
    const p = state.phase === 'installing' ? state.installing : undefined;
    const title = p?.reason === 'quit' ? 'Quitting Genie…' : `Restarting to install Genie${state.version ? ` ${state.version}` : ''}…`;
    if (!p) return { title, detail: 'Getting ready…' };
    if (p.step === 'waiting' && p.moving?.length) return movingScreen(title, p.moving, p.movesCancel, p.reason === 'quit' ? 'Quit now' : 'Upgrade now');
    if (p.step === 'waiting') return { title, detail: `Waiting for ${p.waiting?.map((a) => a.name).join(', ') || 'agents'} to reach a safe point. Up to 120 seconds; you can proceed now.`, forceLabel: p.reason === 'quit' ? 'Quit now' : 'Upgrade now' };
    const interrupted = p.interrupted?.length ? ` Stopped mid-turn: ${p.interrupted.map((a) => a.name).join(', ')}.` : '';
    if (p.step === 'agents') return { title, detail: `${p.agents > 0 ? `Stopping agents — ${p.left} of ${p.agents} still stopping` : 'Stopping agents'}${interrupted}` };
    if (p.step === 'processes') return { title, detail: `Closing what runs from Genie’s install folder${interrupted}` };
    return { title, detail: `${p.reason === 'quit' ? 'Quitting…' : 'Restarting…'}${interrupted}` };
}
