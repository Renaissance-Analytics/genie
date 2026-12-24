import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { startFixOf, type StartFailure, type StartFix } from '../../core/claude-start-failure.js';

/** What the button would do to a file of the person's, said first: nothing is done before `go`. */
export interface StartFixAsk { readonly words: string; readonly yes: string; readonly go: () => Promise<StartFixAnswer> }
/** `done`: what came of it, when that is more than the agent starting. */
export type StartFixAnswer = { readonly ok: true; readonly done?: string } | { readonly ok: false; readonly reason: string } | { readonly ok: false; readonly ask: StartFixAsk };

/**
 * CLAUDE CODE (or Codex, when it is not installed) DID NOT START (Tynn #1218), in the chat and the Agent view alike: Genie's sentence, Claude Code's own last
 * lines as a quote, how it ended, and the one button that fixes it. `onFix` absent = this window may not: no button.
 */
export function StartFailureCard({ failure, onFix, instead }: { readonly failure: StartFailure; /** What to do, said where the button would be: it cannot be done from here (Tynn #1220). */ readonly instead?: string | undefined; readonly onFix?: ((fix: StartFix) => Promise<StartFixAnswer>) | undefined }) {
    const { fix, label, busy } = startFixOf(failure);
    const [running, setRunning] = useState(false);
    const [refused, setRefused] = useState<string | null>(null);
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    const press = () => {
        if (running || !onFix) return;
        setRunning(true);
        setRefused(null);
        void onFix(fix).catch((e: unknown): StartFixAnswer => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })).then((answer) => {
            if (!here.current) return;
            setRunning(false);
            if (!answer.ok && 'reason' in answer) setRefused(answer.reason);
        });
    };
    return (
        <div data-start-failure={failure.cause} role="status" className="flex min-w-0 flex-col items-start gap-2 whitespace-normal font-sans text-[12px] leading-normal text-[var(--fg-1)]">
            <p className="flex items-start gap-2 text-[13px]"><Icon name="circle-alert" size="xs" className="mt-0.5 shrink-0 text-[var(--danger)]" /><span data-start-words="">{failure.words}</span></p>
            {failure.said.length > 0 ? (
                <div className="w-full min-w-0">
                    <div className="mb-1 text-[11px] text-[var(--fg-3)]">Claude Code said:</div>
                    <pre data-start-said="" className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md bg-[var(--bg-2)] px-2.5 py-2 font-mono text-[11px] leading-[17px] text-[var(--fg-2)] [overflow-wrap:anywhere]">{failure.said.join('\n')}</pre>
                </div>
            ) : null}
            {failure.ended ? <span data-start-ended="" className="font-mono text-[11px] text-[var(--fg-3)]">{failure.ended}</span> : null}
            {onFix ? <Button type="button" size="xs" color="blue" data-action="start-fix" data-start-fix={fix} disabled={running} onClick={press}>{running ? busy : label}</Button> : null}
            {instead ? <p data-start-instead="" className="text-[13px]">{instead}</p> : null}
            {refused !== null ? <span data-start-refused="" className="text-[var(--danger)]">{refused}</span> : null}
        </div>
    );
}
