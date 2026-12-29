import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useId, useRef, useState } from 'react';
import { startFixOf, type StartFailure, type StartFix } from '../../core/claude-start-failure.js';
import { HostButton, useHostWork } from './HostButton.js';

/** What the button would do to a file of the person's, said first: nothing is done before `go`. */
export interface StartFixAsk { readonly words: string; readonly yes: string; /** What the yes says while it is done. */ readonly busy?: string; readonly go: () => Promise<StartFixAnswer> }
/** `done`: what came of it, when that is more than the agent starting. */
export type StartFixAnswer = { readonly ok: true; readonly done?: string } | { readonly ok: false; readonly reason: string } | { readonly ok: false; readonly ask: StartFixAsk };

/** Which program a fix updates, installs or repairs, by its name in the Toolchain. */
const PROGRAM: Partial<Record<StartFix, string>> = { update: 'claude-code', 'install-claude-code': 'claude-code', 'install-codex': 'codex', 'repair-claude-code': 'claude-code', 'repair-codex': 'codex' };

/** How long the result stands where the button was. The card goes when the agent starts; one that is still here has its button again. */
const DONE_MS = 8_000;

/**
 * CLAUDE CODE (or Codex, when it is not installed) DID NOT START (Tynn #1218), in the chat and the Agent view alike: Genie's sentence, Claude Code's own last
 * lines as a quote, how it ended, and the one button that fixes it. A fix that changes a file of the person's says what it
 * would do first, with a yes and Cancel (Tynn #1226). `onFix` absent, or `instead`, = this window may not: no button.
 *
 * It stands in the chat and on the agent's page at once: both say that it is under way, and so does every other window while the
 * host updates or installs the program it needs (`programsAtWork`, Tynn #1285). What came of it is said where it was pressed.
 */
export function StartFailureCard({ agentId, failure, programsAtWork, onFix, instead }: { readonly agentId?: string | undefined; readonly failure: StartFailure; /** The programs the host is updating or installing now. */ readonly programsAtWork?: readonly string[] | undefined; /** What to do, or who can, said where the button would be: it cannot be done from here (Tynn #1220). */ readonly instead?: string | undefined; readonly onFix?: ((fix: StartFix) => Promise<StartFixAnswer>) | undefined }) {
    const { fix, label, busy } = startFixOf(failure);
    const own = useId(), of = agentId ?? own;
    const running = useHostWork('agent.start-fix', of).on, program = PROGRAM[fix], underWay = program !== undefined && programsAtWork?.includes(program) === true;
    const [refused, setRefused] = useState<string | null>(null);
    const [ask, setAsk] = useState<StartFixAsk | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const here = useRef(true);
    useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
    useEffect(() => {
        if (done === null) return;
        const timer = setTimeout(() => setDone(null), DONE_MS);
        return () => clearTimeout(timer);
    }, [done]);
    const run = (step: () => Promise<StartFixAnswer>): Promise<void> => {
        setRefused(null);
        return step().catch((e: unknown): StartFixAnswer => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })).then((answer) => {
            if (!here.current) return;
            setAsk(!answer.ok && 'ask' in answer ? answer.ask : null);
            if (!answer.ok && 'reason' in answer) setRefused(answer.reason);
            // A sign-in has only been opened: the person finishes it in its own window.
            if (answer.ok && fix !== 'sign-in') setDone(answer.done ?? 'The agent is starting.');
        });
    };
    const may = instead === undefined ? onFix : undefined;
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
            {done !== null ? <p data-start-done="" className="text-[13px]">{done}</p> : may && ask ? (
                <div data-start-ask="" className="flex w-full min-w-0 flex-col items-start gap-2">
                    <p className="text-[13px] [overflow-wrap:anywhere]">{ask.words}</p>
                    <div className="flex flex-wrap gap-2">
                        <HostButton action="agent.start-fix" of={of} type="button" size="xs" color="blue" data-action="start-fix-yes" busyWords={ask.busy ?? 'Repairing…'} run={() => run(ask.go)}>{ask.yes}</HostButton>
                        <Button type="button" size="xs" variant="ghost" data-action="start-fix-no" disabled={running} onClick={() => setAsk(null)}>Cancel</Button>
                    </div>
                </div>
            ) : may ? <HostButton action="agent.start-fix" of={of} underWay={underWay} type="button" size="xs" color="blue" data-action="start-fix" data-start-fix={fix} busyWords={busy} run={() => run(() => may(fix))}>{label}</HostButton> : null}
            {instead ? <p data-start-instead="" className="text-[13px]">{instead}</p> : null}
            {refused !== null ? <span data-start-refused="" className="text-[var(--danger)]">{refused}</span> : null}
        </div>
    );
}
