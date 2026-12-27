import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { OutputStream } from '../../core/terminal-output-stream.js';
import { outputViewObserver } from '../terminal-output-view.js';
import { terminalAction, watchTerminal } from '../local-terminal-client.js';
import type { GenieBridge } from '../bridge.js';
import type { TerminalPaneProps } from './TerminalPane.js';
import { DESIGN_LOGIN } from '../../core/design-login.js';
import { accountSwitchSteps, providerLogin } from '../../core/provider-login.js';
import { noTynnWords, type NoTynn } from '../../core/take-over-tynn.js';
import { ProviderLogo } from './ProviderLogo.js';
import { UpdateGenieHere } from './UpdateGenieButton.js';

/**
 * THE TAKE OVER WINDOW — one terminal, nothing else (§1).
 *
 * A second BrowserWindow loads the renderer with `genie://takeover/<terminalId>` and `App`
 * renders this instead of the Shell: no rail, no title bar, no Deck. The TUI is the window.
 *
 * It does not open the terminal — the main process did, at the click — it ATTACHES: asks for
 * the terminal's scrollback through `open` (which re-joins an existing pty rather than
 * spawning), then streams. Closing the window is what ends the TUI, and that is the main
 * process's `closed` handler, not anything here.
 *
 * The pane is the same client-side-only `TerminalPane` the Workspace uses, for the same
 * reason: `@xterm/addon-fit` cannot be evaluated under Node.
 */

export interface TakeOverWindowProps {
    terminalId: string;
    terminals: GenieBridge['terminals'];
    /** A provider's LOGIN window (main/login-host.ts): the provider, for the notice that says what to do. */
    login?: string | undefined;
    /** That login is an ACCOUNT SWITCH (Tynn #753): the provider's own login in its one home, with its own steps. */
    switching?: boolean | undefined;
    /** The account the person pressed Switch on (Tynn #483), named in the steps. */
    choose?: string | undefined;
    /** The account a Claude Design sign-in opened as (Tynn #1161), named in the notice. */
    account?: string | undefined;
    /** Why the agent has no Tynn in this TUI (Tynn #1230), said over it. */
    noTynn?: NoTynn | undefined;
    /** This machine's Genie updates, for when that is because this Genie is too old (Tynn #1313). Absent in another machine's terminal. */
    updates?: GenieBridge['updates'] | undefined;
}

/**
 * THE LOGIN NOTICE (the owner, 2026-10-18: "make sure the window … includes a loud notice that tells the user what to do"):
 * what is running in the terminal below, and every step. A provider Genie has no login for gets the steps by hand.
 */
function LoginNotice({ provider, switching, choose, account }: { provider: string; switching?: boolean | undefined; choose?: string | undefined; account?: string | undefined }) {
    // SWITCH ACCOUNT (Tynn #753): the steps are the provider's own, and the agents are not stopped.
    const steps = switching ? accountSwitchSteps(provider, choose) : [];
    if (steps.length > 0) {
        return (
            <section data-login-notice={provider} data-account-switch={provider} className="shrink-0 border-b-2 border-[var(--warning)] bg-[var(--warning)]/15 px-5 py-3 text-[var(--fg-1)]">
                <h1 className="flex items-center gap-2 text-base font-semibold"><ProviderLogo provider={provider} size="lg" className="text-[var(--fg-1)]" />Switch account</h1>
                <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[13px]">
                    {steps.map((step) => <li key={step}>{step}</li>)}
                    <li>This is the provider&apos;s own sign-in, run unchanged: Genie never sees or keeps your sign-in code or token.</li>
                </ol>
            </section>
        );
    }
    // CLAUDE DESIGN (#1081): Claude Code's interactive CLI is open; `/design-login` is typed by the person, never passed in.
    if (provider === DESIGN_LOGIN) {
        return (
            <section data-login-notice={provider} className="shrink-0 border-b-2 border-[var(--warning)] bg-[var(--warning)]/15 px-5 py-3 text-[var(--fg-1)]">
                <h1 className="text-base font-semibold">Log in to Claude Design</h1>
                <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[13px]">
                    <li>Genie has opened Claude Code in the terminal below{account ? <>, with your active Claude account, <strong data-design-account={account}>{account}</strong></> : null}, in a scratch folder of its own.</li>
                    <li>Type <code className="font-mono">/design-login</code> and press Enter, then follow it. A browser may open: sign in there, then come back to this window.</li>
                    <li>When it says you are logged in, close this window. Genie tells the agents that were waiting to try again.</li>
                </ol>
            </section>
        );
    }
    const known = providerLogin(provider);
    return (
        <section data-login-notice={provider} className="shrink-0 border-b-2 border-[var(--warning)] bg-[var(--warning)]/15 px-5 py-3 text-[var(--fg-1)]">
            <h1 className="flex items-center gap-2 text-base font-semibold"><ProviderLogo provider={provider} size="lg" className="text-[var(--fg-1)]" />Log in</h1>
            {known ? (
                <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[13px]">
                    <li>Genie is running <code className="font-mono">{known.login}</code> in the terminal below, in a scratch folder of its own.</li>
                    <li>Follow its prompts. A browser may open: sign in there, then come back to this window.</li>
                    <li>If it asks you to paste a code, paste it into the terminal below and press Enter.</li>
                    <li>This is {known.name}&apos;s own sign-in, run unchanged: Genie never sees or keeps your sign-in code or token.</li>
                    <li>When it says you are signed in, close this window. Genie checks the login and brings your {known.name} agents back.</li>
                </ol>
            ) : (
                <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-[13px]">
                    <li>Genie has opened {provider} in the terminal below, in a scratch folder of its own. Genie does not know its login command.</li>
                    <li>Type {provider}&apos;s login command into the terminal (its documentation names it), and follow its prompts.</li>
                    <li>When it says you are signed in, close this window, then restart your {provider} agents from their header.</li>
                </ol>
            )}
        </section>
    );
}

export function TakeOverWindow({ terminalId, terminals, login, switching, choose, account, noTynn, updates }: TakeOverWindowProps) {
    // Batched, kept to the cap, and written as appended (Tynn #544): see terminal-output-view.ts.
    const [stream, setStream] = useState<OutputStream | null>(null);
    const [exited, setExited] = useState<number | null>(null);
    const [terminalError, setTerminalError] = useState<string | null>(null);
    const [Pane, setPane] = useState<ComponentType<TerminalPaneProps> | null>(null);
    const size = useRef<{ cols: number; rows: number }>({ cols: 120, rows: 36 });

    useEffect(() => {
        let live = true;
        void import('./TerminalPane.js').then((m) => { if (live) setPane(() => m.TerminalPane); });
        return () => { live = false; };
    }, []);

    useEffect(() => {
        const view = outputViewObserver({ update: (fn) => setStream(fn), exited: setExited, error: setTerminalError });
        const off = watchTerminal(terminals, null, terminalId, view);
        return () => { view.close(); off(); };
    }, [terminals, terminalId]);

    return (
        <main data-surface="takeover" data-terminal={terminalId} className="flex h-screen w-screen flex-col bg-[var(--bg-0)]">
            {terminalError ? <p role="alert" className="p-2 text-sm text-[var(--danger)]">{terminalError}</p> : null}
            {login ? <LoginNotice provider={login} switching={switching} choose={choose} account={account} /> : null}
            {noTynn ? <div data-take-over-no-tynn={noTynn} role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-2 text-[12px] text-[var(--fg-2)]"><span>{noTynnWords(noTynn)}</span>{noTynn === 'update-genie' && updates ? <UpdateGenieHere updates={updates} /> : null}</div> : null}
            <div className="relative min-h-0 flex-1">
            {Pane ? (
                <Pane
                    paneId={terminalId}
                    output={stream?.text ?? ''}
                    outputEnd={stream?.end ?? 0}
                    outputEpoch={stream?.epoch ?? 0}
                    readOnly={exited !== null}
                    onData={(data) => terminalAction(() => terminals.write(terminalId, data), setTerminalError)}
                    onResize={({ cols, rows }) => {
                        size.current = { cols, rows };
                        terminalAction(() => terminals.resize(terminalId, cols, rows), setTerminalError);
                    }}
                />
            ) : null}
            {/*
             * The TUI ended. The window stays so the last screen can be read; its title says
             * what happened, with the code. Closing it is the user's, and there is nothing to
             * restart — Genie does not manage this (§1).
             */}
            {exited !== null ? (
                <div data-takeover-ended={exited} className="absolute inset-x-0 top-0 bg-[var(--bg-2)] px-3 py-1 font-mono text-[11px] text-[var(--fg-3)]">
                    the TUI exited with code {exited} — close this window when you are done reading
                </div>
            ) : null}
            </div>
        </main>
    );
}
