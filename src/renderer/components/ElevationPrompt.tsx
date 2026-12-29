import { Button } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ElevationBridge, ElevationPromptEvent } from '../../core/elevation.js';

/**
 * GENIE'S OWN PASSWORD PROMPT (Tynn #973; the owner's decision of 2026-11-20). An elevated step on Linux (installing or
 * updating a system package) asks the client the person clicked from for their password, naming the exact packages and
 * the commands that will run. The host runs them once with it and drops it.
 *
 * THE PASSWORD IS NEVER KEPT HERE: the field is uncontrolled (no React state holds what is typed), it is read once on
 * Allow, emptied at once, and handed to the bridge's answer, which sends it to the host and nowhere else. Cancel says
 * so; a wrong password comes back as a NEW prompt (a new id, an empty field) saying it was not accepted.
 *
 * A CHECK OF WHO THE PERSON IS (Tynn #1193) is the same prompt in other words: it runs nothing and needs no administrator.
 * It shows what the person confirms, in full, before they do. Where the system asks for itself (Windows Hello), nothing is typed
 * here, and the answer is which window this is, so that Windows asks over it. Two can wait at once, a step and a check: the first is shown until it is over.
 */

type Ask = Extract<ElevationPromptEvent, { kind: 'ask' }>;

export interface ElevationPromptProps {
    readonly elevation: ElevationBridge | undefined;
    /** Which window this is, as the system knows it. */
    readonly windowNumber?: (() => Promise<string | null>) | undefined;
}

export function ElevationPrompt({ elevation, windowNumber }: ElevationPromptProps) {
    const [asks, setAsks] = useState<readonly Ask[]>([]);
    const ask = asks[0] ?? null, identity = ask?.purpose === 'identity';
    // Each belongs to its prompt: the next one, which may come in the same moment, starts with its field on and nothing said.
    const [sent, setSent] = useState<string | null>(null);
    const [wentWrong, setWentWrong] = useState<{ readonly id: string; readonly says: string } | null>(null);
    const sending = ask !== null && sent === ask.id, failed = ask !== null && wentWrong?.id === ask.id ? wentWrong.says : null;
    const field = useRef<HTMLInputElement | null>(null), reading = useRef<HTMLDListElement | null>(null);

    useEffect(() => {
        if (!elevation) return;
        return elevation.onPrompt((event) => {
            setAsks((now) => (event.kind === 'ask' ? [...now.filter((a) => a.id !== event.id), event] : now.filter((a) => a.id !== event.id)));
        });
    }, [elevation]);

    // The field takes the keyboard when a prompt appears: the person clicked Install a moment ago and expects to type.
    useEffect(() => { if (ask) (field.current ?? reading.current)?.focus({ preventScroll: true }); }, [ask?.id]);

    if (!ask || !elevation) return null;

    const send = (answer: string | null | Promise<string>): void => {
        const { id } = ask, fails = (says: string): void => { setSent((now) => (now === id ? null : now)); setWentWrong({ id, says }); };
        setSent(id);
        setWentWrong(null);
        void (answer instanceof Promise ? answer.then((said) => elevation.answer(id, said)) : elevation.answer(id, answer)).then((taken) => {
            if (!taken) fails('Genie did not take the answer: the prompt may have expired. Start it again.');
        }, () => fails('Your answer did not reach Genie; check the connection and try again.'));
    };
    const submit = (e: FormEvent): void => {
        e.preventDefault();
        // One that cannot say which it is still answers: the host refuses it, in words.
        if (ask.confirm) { send((windowNumber ? windowNumber() : Promise.resolve(null)).then((n) => n ?? '', () => '')); return; }
        const input = field.current;
        if (!input || input.value === '') return;
        const password = input.value;
        input.value = '';
        send(password);
    };

    return (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40">
            <form
                key={ask.id}
                data-elevation-prompt={ask.id}
                role="dialog"
                aria-modal="true"
                aria-labelledby={`elevation-title-${ask.id}`}
                onSubmit={submit}
                className={`flex ${identity ? 'w-[560px]' : 'w-[420px]'} max-h-[calc(100vh-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border border-[var(--warning)] bg-[var(--bg-1)] p-4 text-sm text-[var(--fg-1)] shadow-xl`}
            >
                <h2 id={`elevation-title-${ask.id}`} className="text-[15px] font-semibold">{identity ? ask.title : `${ask.title}: your password`}</h2>
                {identity && ask.shows ? (
                    <dl ref={reading} data-elevation-shows="" tabIndex={0} aria-label="What you confirm" className="flex min-h-0 flex-col gap-2 overflow-y-auto rounded-lg bg-[var(--bg-2)] p-3">
                        {ask.shows.map((line, i) => (
                            <div key={i}>
                                <dt className="text-xs font-medium text-[var(--fg-3)]">{line.label}</dt>
                                <dd className="whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere]">{line.text}</dd>
                            </div>
                        ))}
                    </dl>
                ) : null}
                {identity ? <p>{ask.confirm ? 'Windows Hello asks next, so that Genie knows that it is you.' : 'Type the password of this computer, so that Genie knows that it is you.'}</p> : <><p>
                    {'Genie needs your administrator password to change '}
                    <span data-elevation-items="" className="font-semibold">{ask.items.join(', ')}</span>
                    {' on this computer. It runs, once:'}
                </p>
                <ul data-elevation-commands="" className="flex flex-col gap-1 rounded-lg bg-[var(--bg-2)] p-2 font-mono text-xs">
                    {ask.commands.map((c, i) => <li key={i}>{c}</li>)}
                </ul></>}
                {ask.retry ? <p data-elevation-retry="" role="alert" className="text-[var(--danger)]">{`${ask.retry[0]!.toUpperCase()}${ask.retry.slice(1)}.${identity ? '' : ` Try again (try ${ask.attempt} of 3).`}`}</p> : null}
                {ask.confirm ? null : <input
                    ref={field}
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    aria-label="Your password"
                    data-elevation-password=""
                    disabled={sending}
                    className="rounded-lg border border-[var(--border-1)] bg-[var(--bg-0)] px-3 py-2 text-[13px]"
                />}
                {ask.confirm ? null : <p className="text-xs text-[var(--fg-3)]">{identity ? 'Genie checks it on this computer and does not keep it.' : 'Genie hands it to sudo once and does not keep it.'}</p>}
                {failed ? <p data-elevation-failed="" role="alert" className="text-xs text-[var(--danger)]">{failed}</p> : null}
                <div className="flex items-center justify-end gap-2">
                    <Button size="xs" type="button" data-action="elevation-cancel" disabled={sending} onClick={() => { if (field.current) field.current.value = ''; send(null); }} className="rounded-lg border border-[var(--border-1)] px-3 py-1.5 text-[13px] font-medium">
                        Cancel
                    </Button>
                    <Button size="xs" color="blue" type="submit" data-action="elevation-allow" disabled={sending} className="rounded-lg px-3 py-1.5 text-[13px] font-medium">
                        {sending ? 'Checking…' : ask.confirm ? 'Continue' : identity ? 'It is me' : 'Allow'}
                    </Button>
                </div>
            </form>
        </div>
    );
}
