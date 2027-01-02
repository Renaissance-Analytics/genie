import { Button } from '@particle-academy/react-fancy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { timeLeftWords, type PairRequest } from '../../core/pair-confirm.js';
import { pressOfFeature } from '../../core/feature-press.js';
import { useNow } from '../use-now.js';
import { useHostWork } from './HostButton.js';
import { isNo } from './HostChoice.js';

/**
 * "PAIR THIS DEVICE?" — ON THIS MACHINE'S OWN SCREEN (the owner, 2026-10-31, q_8c07b142: "add the confirm").
 *
 * A phone typed the right PIN; nothing is paired until the person presses Allow here. Genie 1 asked the same question
 * (v0.7.0-beta.342 main/background.ts:2841: who, from where, "Approve only if this is YOUR device", Pair / Deny). Here:
 * - a card over the window, on every page — NOT a modal and never focused: it must not take the keyboard out of a
 *   sentence the person is typing (the question window's rule, main/question-window-electron.ts). It has no autoFocus and
 *   calls no focus(); main flashes the taskbar for a window not in front, which does not take focus either;
 * - a real Allow and a real Deny, each a button, both disabled with "Allowing…"/"Denying…" while the answer travels;
 * - what happened, in words, after: paired, denied, nobody answered in time, or the device left — never silent;
 * - an answer that did not land says why and offers Retry; one that does not come in 30 s says so, and can be given again (Tynn #1285).
 */

type Outcome = { id: string; kind: 'allowed' | 'denied' | 'expired' | 'gone'; label: string; host: string; guest: boolean; own: boolean };

const OUTCOME_MS = 8000;
/** A window that was built for the press has no list yet. */
const LIST_MS = 30_000;
// Above every modal (react-fancy's backdrop is `fixed inset-0 z-50`): an open dialog must never hide Allow and Deny behind
// its backdrop for the two minutes the prompt lives (found live on omarchy-test, 2026-10-31, with What's new open).

function outcomeWords(o: Outcome): string {
    // Who came through Tynn (Tynn #731, #1117) is let in or not; a device is paired or not.
    if (o.own) {
        switch (o.kind) {
            case 'allowed': return 'Your device is connected.';
            case 'denied': return 'Denied: that device was not let in.';
            case 'expired': return 'Nobody answered in time: that device was not let in.';
            case 'gone': return 'That device left before you answered.';
        }
    }
    if (o.guest) {
        switch (o.kind) {
            case 'allowed': return `${o.label} is connected.`;
            case 'denied': return `Denied: ${o.label} was not let in.`;
            case 'expired': return `Nobody answered in time: ${o.label} was not let in.`;
            case 'gone': return `${o.label} left before you answered.`;
        }
    }
    switch (o.kind) {
        case 'allowed': return `${o.label} is paired with ${o.host}.`;
        case 'denied': return `Denied: ${o.label} was not paired.`;
        case 'expired': return `Nobody answered in time: ${o.label} was not paired.`;
        case 'gone': return `${o.label} went away before it was allowed; nothing was paired.`;
    }
}

const EVERYTHING = 'every workspace, its settings, files, terminals and accounts.';

/** What a guest could reach once let in (Tynn #731). `machine`: its name, when this window is not on it. */
function guestReachWords(guest: NonNullable<PairRequest['guest']>, machine: string | null): string {
    if (guest.workspace === null && !guest.readonly) return `They would have full control of ${machine ?? 'this computer'}: ${EVERYTHING} Their agents could message yours.`;
    const what = guest.workspace === null ? (machine === null ? 'this whole machine' : `the whole of ${machine}`) : `the ${guest.workspace} workspace`;
    return `They could ${guest.readonly ? 'see' : 'see and use'} ${what}.${guest.readonly ? '' : ' Their agents could message yours.'}`;
}

export interface PairPromptProps {
    readonly requests: readonly PairRequest[];
    /** Allow (`true`) or Deny (`false`) one request; resolves once main has it, rejects or answers `ok: false` with why it did not. */
    readonly onAnswer: (id: string, allow: boolean) => Promise<unknown>;
    /** This window shows another machine, a cloud workstation its owner answers for: the card names it. */
    readonly elsewhere?: boolean | undefined;
    /** The one whose notice was pressed: it comes first, and how it ended is said before the next one is asked about (Tynn #1817). */
    readonly first?: { readonly id: string } | null | undefined;
    /** The clock, for tests; absent = the real one, ticking while a request is up. */
    readonly now?: number | undefined;
}

export function PairPrompt({ requests, onAnswer, elsewhere = false, first = null, now: fixedNow }: PairPromptProps) {
    const [passed, setPassed] = useState<PairPromptProps['first']>(null);
    const wanted = first === passed ? null : first;
    const named = wanted ? requests.find((r) => r.id === wanted.id) ?? null : null;
    // The pressed one is over while others wait: another name does not take its place at once.
    const between = wanted !== null && named === null && requests.length > 0;
    // Once it was there and is over, the press counts no longer than how it ended is said, whoever asks meanwhile.
    const wasThere = useRef<PairPromptProps['first']>(null);
    const holds = between || wasThere.current === wanted ? OUTCOME_MS : LIST_MS;
    const request = between ? null : named ?? requests[0] ?? null;
    const now = useNow(request !== null, fixedNow);
    // One question, one answer, whichever of its buttons gives it and in whichever window.
    const asked = useHostWork('feature.act', pressOfFeature({ kind: 'remote.answerPair', id: request?.id ?? '', allow: true }).of);
    const [chosen, setChosen] = useState<{ id: string; allow: boolean; taken: boolean } | null>(null);
    const [outcome, setOutcome] = useState<Outcome | null>(null);
    // What was on screen, and what the person answered: so a request that leaves the snapshot is explained, not dropped.
    const shown = useRef(new Map<string, PairRequest>());
    const answered = useRef(new Map<string, boolean>());
    // Answers on their way, and what left the screen before they came: which of them the host took says how it ended.
    const sent = useRef(new Map<string, number>());
    const left = useRef(new Map<string, PairRequest>());
    const ended = (r: PairRequest, allow: boolean | undefined): void => {
        // The clock read NOW (the countdown's may be up to a tick behind main's timer): within a second and a half of the
        // deadline, the request lapsed rather than its device leaving.
        const clock = fixedNow ?? Date.now();
        const kind: Outcome['kind'] = allow === true ? 'allowed' : allow === false ? 'denied' : clock >= r.expiresAt - 1500 ? 'expired' : 'gone';
        setOutcome({ id: r.id, kind, label: r.label, host: r.host, guest: r.guest !== undefined, own: r.own === true });
    };

    useLayoutEffect(() => {
        const live = new Set(requests.map((r) => r.id));
        for (const r of requests) shown.current.set(r.id, r);
        for (const [id, r] of shown.current) {
            if (live.has(id)) continue;
            shown.current.delete(id);
            const allow = answered.current.get(id);
            answered.current.delete(id);
            if (allow === undefined && sent.current.has(id)) left.current.set(id, r); else ended(r, allow);
            setChosen((c) => (c?.id === id ? null : c));
        }
    }, [requests, fixedNow]);

    useEffect(() => {
        if (named !== null) wasThere.current = wanted;
        if (wanted === null || named !== null) return;
        const t = setTimeout(() => setPassed(wanted), holds);
        return () => clearTimeout(t);
    }, [holds, wanted, named === null]);

    useEffect(() => {
        if (!outcome || request) return;
        const t = setTimeout(() => setOutcome(null), OUTCOME_MS);
        return () => clearTimeout(t);
    }, [outcome, request]);

    const answer = (id: string, allow: boolean): void => {
        setChosen({ id, allow, taken: false });
        asked.start(async () => {
            sent.current.set(id, (sent.current.get(id) ?? 0) + 1);
            try {
                const answer = await onAnswer(id, allow);
                if (isNo(answer)) return answer;
                const gone = left.current.get(id);
                if (gone) { left.current.delete(id); ended(gone, allow); return undefined; }
                // The host takes one answer, the first: a second is refused.
                if (shown.current.has(id)) answered.current.set(id, allow);
                setChosen((c) => (c?.id === id ? { id, allow, taken: true } : c));
                return undefined;
            } finally {
                const more = (sent.current.get(id) ?? 1) - 1, gone = left.current.get(id);
                if (more > 0) sent.current.set(id, more); else { sent.current.delete(id); if (gone) { left.current.delete(id); ended(gone, undefined); } }
            }
        });
    };

    const card = 'pointer-events-auto w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border bg-[var(--bg-1)] p-4 text-sm text-[var(--fg-1)] shadow-xl';
    const btn = 'rounded-lg px-3 py-1.5 text-[13px] font-medium disabled:opacity-60';

    if (!request) {
        const how = between && outcome?.id !== wanted?.id ? null : outcome;
        // Nothing is said of the pressed one while the answer to it is on its way.
        if (!how && (!between || sent.current.has(wanted!.id))) return null;
        return (
            <div className="pointer-events-none fixed bottom-4 right-4 z-[60]">
                <div data-pair-result="" role="status" className={`${card} flex items-center gap-3 border-[var(--border-1)]`}>
                    <span data-pair-outcome={how?.kind ?? 'over'} className="flex-1">
                        {how ? outcomeWords(how) : 'Whoever that was no longer waits.'}
                        {between ? <span className="block text-xs text-[var(--fg-3)]">{`${requests.length} more waiting`}</span> : null}
                    </span>
                    <Button size="xs" type="button" data-action="dismiss-pair-outcome" onClick={() => { setOutcome(null); if (between) setPassed(wanted); }} className={`${btn} border border-[var(--border-1)]`}>{between ? 'Next' : 'Dismiss'}</Button>
                </div>
            </div>
        );
    }

    const mine = chosen?.id === request.id ? chosen : null;
    const late = asked.late && !asked.theirs;
    // Taken by the host, it is over when the question leaves the screen.
    const busy = asked.theirs || (asked.on && !late) || mine?.taken === true;
    const more = requests.length - 1;
    return (
        <div className="pointer-events-none fixed bottom-4 right-4 z-[60]">
            <div data-pair-prompt={request.id} role="alertdialog" aria-modal="false" aria-labelledby={`pair-title-${request.id}`} className={`${card} flex flex-col gap-2 border-[var(--warning)]`}>
                <div className="flex items-baseline gap-2">
                    <h2 id={`pair-title-${request.id}`} className="text-[15px] font-semibold">{request.own ? 'Let this device in?' : request.guest ? `Let ${request.label} in?` : 'Pair this device?'}</h2>
                    <span data-pair-countdown="" className="ml-auto font-mono text-xs text-[var(--fg-3)]">{timeLeftWords(request.expiresAt - now)}</span>
                </div>
                {request.own ? (
                    <>
                        <p>{`It wants to connect to ${request.host}. It is signed in to Tynn as ${request.label} and is not one of your registered computers.`}</p>
                        <p className="text-xs text-[var(--fg-3)]">{`It would have full control of ${elsewhere ? request.host : 'this computer'}: ${EVERYTHING} Allow only if this is you.`}</p>
                    </>
                ) : request.guest ? (
                    <>
                        <p>{request.guest.given ? `${request.label} wants to connect to ${request.host}, with the access you gave.` : `${request.label} opened a share link to ${request.host}.`}</p>
                        <p className="break-words text-xs text-[var(--fg-3)]">{guestReachWords(request.guest, elsewhere ? request.host : null)}</p>
                    </>
                ) : (
                    <>
                        <p>
                            <span className="font-semibold">{request.label}</span>
                            {` wants to pair with ${request.host}, from `}
                            <span className="font-mono text-xs">{request.from}</span>
                            {'. It typed the PIN shown here.'}
                        </p>
                        {request.replaces ? <p className="text-[var(--fg-2)]">{`It replaces ${request.replaces.label}, whose pairing ends when you allow this one.`}</p> : null}
                        <p className="text-xs text-[var(--fg-3)]">{`Once paired it can chat with agents and read and upload files on ${request.host}. Allow only if this is your device.`}</p>
                    </>
                )}
                {late ? <p data-pair-late="" role="status" className="text-xs text-[var(--fg-3)]">No answer yet. You can try again.</p> : null}
                {asked.refused !== null && mine && !mine.taken ? (
                    <p data-pair-failed="" role="alert" className="flex items-center gap-2 text-xs text-[var(--danger)]">
                        <span className="flex-1">{`Your answer did not reach Genie: ${asked.refused}`}</span>
                        <Button size="xs" type="button" data-action="retry-pair-answer" loading={busy} onClick={() => answer(request.id, mine.allow)} className={`${btn} border border-[var(--danger)]`}>Retry</Button>
                    </p>
                ) : null}
                <div className="flex items-center justify-end gap-2">
                    {more > 0 ? <span className="mr-auto text-xs text-[var(--fg-3)]">{`${more} more waiting`}</span> : null}
                    <Button size="xs" type="button" data-action="deny-pair" loading={busy && mine?.allow === false} disabled={busy} onClick={() => answer(request.id, false)} className={`${btn} border border-[var(--border-1)] hover:bg-[var(--bg-2)]`}>
                        {busy && mine?.allow === false ? 'Denying…' : 'Deny'}
                    </Button>
                    <Button size="xs" color="blue" type="button" data-action="allow-pair" loading={busy && mine?.allow === true} disabled={busy} onClick={() => answer(request.id, true)} className={btn}>
                        {busy && mine?.allow === true ? 'Allowing…' : 'Allow'}
                    </Button>
                </div>
            </div>
        </div>
    );
}
