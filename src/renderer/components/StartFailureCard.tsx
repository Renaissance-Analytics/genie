import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { START_FIXES, type StartFailure, type StartFix } from '../../core/claude-start-failure.js';

/** What the button would do to a file of the person's, said first: nothing is done before `go`. */
export interface StartFixAsk { readonly words: string; readonly yes: string; readonly go: () => Promise<StartFixAnswer> }
export type StartFixAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string } | { readonly ok: false; readonly ask: StartFixAsk };

/**
 * CLAUDE CODE DID NOT START (Tynn #1218), in the chat and the Agent view alike: Genie's sentence, Claude Code's own last
 * lines as a quote, how it ended, and the one button that fixes it. A fix that changes a file of the person's says what it
 * would do first, with a yes and Cancel (Tynn #1226). `onFix` absent = this window may not: no button.
 */
export function StartFailureCard({ failure, onFix, instead }: { readonly failure: StartFailure; /** What to do, said where the button would be: it cannot be done from here (Tynn #1220). */ readonly instead?: string | undefined; readonly onFix?: ((fix: StartFix) => Promise<StartFixAnswer>) | undefined }) {
    const { fix, label, busy } = START_FIXES[failure.cause];
    const [running, setRunning] = useState(false);
    const [refused, setRefused] = useState<string | null>(null);
    const [ask, setAsk] = useState<StartFixAsk | null>(null);
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    const run = (step: () => Promise<StartFixAnswer>) => {
        if (running) return;
        setRunning(true);
        setRefused(null);
        void step().catch((e: unknown): StartFixAnswer => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })).then((answer) => {
            if (!here.current) return;
            setRunning(false);
            setAsk(!answer.ok && 'ask' in answer ? answer.ask : null);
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
            {onFix && ask && fix === 'repair' ? (
                <div data-start-ask="" className="flex w-full min-w-0 flex-col items-start gap-2">
                    <p className="text-[13px] [overflow-wrap:anywhere]">{ask.words}</p>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" size="xs" color="blue" data-action="start-fix-yes" disabled={running} onClick={() => run(ask.go)}>{running ? 'Repairing…' : ask.yes}</Button>
                        <Button type="button" size="xs" variant="ghost" data-action="start-fix-no" disabled={running} onClick={() => setAsk(null)}>Cancel</Button>
                    </div>
                </div>
            ) : onFix ? <Button type="button" size="xs" color="blue" data-action="start-fix" data-start-fix={fix} disabled={running} onClick={() => run(() => onFix(fix))}>{running ? busy : label}</Button> : null}
            {instead ? <p data-start-instead="" className="text-[13px]">{instead}</p> : null}
            {refused !== null ? <span data-start-refused="" className="text-[var(--danger)]">{refused}</span> : null}
        </div>
    );
}
