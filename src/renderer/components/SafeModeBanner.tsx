import { useEffect, useReducer, useRef, useState } from 'react';
import { Acts, KeptAway } from '../only-look.js';
import { Button, Icon, Modal, Progress } from '@particle-academy/react-fancy';
import { clockAmPm, fullDateTime } from '../../core/clock-words.js';
import { UNKNOWN_CAUSE, type SafeModeView } from '../../core/safe-mode.js';
import {
    SafeModeStarter, bannerWords, safeModeGroups, safeModeItems, safeModeLive, statusOfItem, whatStopped,
    type ItemStatus, type SafeModeEstate, type SafeModeItemRow, type SafeModeKind, type Sleep, type StartAnswer,
} from '../../core/safe-mode-start.js';

export type SafeModeAnswer = StartAnswer;

/**
 * A crash report's send (Tynn #386 part 4): `signIn` = this Genie is not signed in or enrolled with Tynn, so it cannot
 * send; `cleaned` = Genie's redaction would change the text, which comes back to be looked at again instead of being sent.
 */
export type CrashReportAnswer = { ok: true; issueUrl: string } | { ok: false; reason: string; signIn?: boolean; cleaned?: string; cleanedNotes?: string };
export interface CrashReportPort {
    /** The report as Genie built it, redacted: exactly what the person is shown. */
    draft(): Promise<{ text: string }>;
    send(text: string, notes: string): Promise<CrashReportAnswer>;
    copy(text: string): Promise<boolean>;
}

export interface SafeModeBannerProps {
    view: SafeModeView | null | undefined;
    /** The name of the machine this window is on; absent = this one. */
    machine?: string | null | undefined;
    /** Where each thing belongs and how it is now, from the window's own snapshot. */
    estate: SafeModeEstate;
    /** How the time reads (`11:12 PM`); the viewer's own clock by default. */
    clock?: (at: number) => string;
    /** The runner's waits; the page's timers by default. */
    sleep?: Sleep;
    /** The normal Start for that one thing: an agent's is the one Restart every Start calls (genie#1238). */
    onStart: (kind: SafeModeKind, id: string) => Promise<SafeModeAnswer>;
    /** "Leave safe mode": starts nothing; automatic behaviour is back on. */
    onLeave: () => Promise<SafeModeAnswer>;
    /** "Send a crash report" (never automatic). Absent = this window cannot send one. */
    crashReport?: CrashReportPort | undefined;
}

const timer: Sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** How long the result stays once safe mode is off and nothing failed. */
const RESULT_MS = 10_000;

/**
 * SAFE MODE'S BANNER (spec §2; Tynn #386, #841), on every window while genie-host is in safe mode. ONE LINE at any count:
 * Genie stopped unexpectedly and nothing was started; Start everything, Choose…, Leave safe mode, and the crash report as a
 * quiet action. What was running is in the Choose dialog, by workspace, each with its own Start.
 */
export function SafeModeBanner({ view, ...rest }: SafeModeBannerProps) {
    // The last view that was on: a run goes on, and its result is said, after safe mode is left. Each unclean end is a banner
    // of its own, with nothing remembered from the one before.
    const last = useRef<SafeModeView | null>(null);
    if (view?.active) last.current = view;
    if (last.current === null) return null;
    return <HeldBanner key={String(last.current.at)} view={last.current} active={view?.active === true} {...rest} />;
}

type LeaveStep = { phase: 'busy' } | { phase: 'done' } | { phase: 'failed'; reason: string };

function HeldBanner({ view, active, machine = null, estate, clock = clockAmPm, sleep = timer, onStart, onLeave, crashReport }: Omit<SafeModeBannerProps, 'view'> & { view: SafeModeView; active: boolean }) {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    const [leaving, setLeaving] = useState<LeaveStep | null>(null);
    const [dismissed, setDismissed] = useState(false);
    const [confirming, setConfirming] = useState(false);
    /** The dialog: `all`, or only what had failed when it was opened. */
    const [choosing, setChoosing] = useState<'all' | ReadonlySet<string> | null>(null);

    // THE LATEST OF EACH, for the runner: a run outlives many renders, and asks about a thing when its turn comes.
    const now = useRef({ view, active, estate, onStart, sleep });
    now.current = { view, active, estate, onStart, sleep };
    const made = useRef<SafeModeStarter | null>(null);
    const starter = made.current ??= new SafeModeStarter({
        start: (kind, id) => now.current.onStart(kind, id),
        live: (item) => safeModeLive(item, now.current.estate),
        sleep: (ms, why) => now.current.sleep(ms, why),
        onChange: redraw,
    });
    const statusOf = (item: SafeModeItemRow, at: SafeModeEstate = estate): ItemStatus => statusOfItem(starter.step(item.key), safeModeLive(item, at), starter.queued(item.key));

    const items = safeModeItems(view, estate);
    const statuses = items.map((item) => statusOf(item));
    const count = (kind: ItemStatus['kind']) => statuses.filter((s) => s.kind === kind).length;
    const started = count('started');
    const failed = count('failed');
    const idle = count('idle');
    const run = starter.run();
    const running = run?.phase === 'running';

    useEffect(() => { for (const item of items) if (safeModeLive(item, estate).phase === 'up') starter.seenUp(item.key); });
    const resultOnly = !active && run?.phase === 'ended' && !dismissed;
    useEffect(() => {
        if (!resultOnly || failed > 0) return undefined;
        const t = setTimeout(() => setDismissed(true), RESULT_MS);
        return () => clearTimeout(t);
    }, [resultOnly, failed]);

    if (!active && !running && !resultOnly) return null;

    const leave = (byPerson: boolean) => {
        setLeaving({ phase: 'busy' });
        void onLeave().then(
            (a) => { setLeaving(a.ok ? { phase: 'done' } : { phase: 'failed', reason: a.reason }); if (a.ok && byPerson) setDismissed(true); },
            (error: unknown) => setLeaving({ phase: 'failed', reason: error instanceof Error ? error.message : String(error) }),
        );
    };
    /*
     * START EVERYTHING ENDS SAFE MODE when all of it started: the person asked for Genie as it was, and staying would keep the
     * flows, schedules and mail wakes held with nothing left here to press. Not when something failed or was left out by Stop, and
     * never in a crash loop, whose promise is that Genie stays in safe mode until the person leaves it.
     */
    const startAll = async () => {
        setConfirming(false);
        setDismissed(false);
        await starter.startMany(items.filter((_, i) => statuses[i]!.kind === 'idle' || statuses[i]!.kind === 'failed'));
        const at = now.current;
        const open = safeModeItems(at.view, at.estate).some((item) => { const k = statusOf(item, at.estate).kind; return k === 'idle' || k === 'failed'; });
        if (at.active && !at.view.crashLoop && !open) leave(false);
    };

    const pending = idle + failed;
    const touched = started + failed > 0;
    const words = running ? `Starting ${run.begun} of ${run.total}`
        : !touched ? bannerWords(view, clock, machine)
        : failed === 0 && idle === 0 && started === items.length ? `${started} started.`
        : failed > 0 && started + failed === items.length ? `${started} started, ${failed} not started.`
        : `${started} of ${items.length} started${failed > 0 ? `, ${failed} failed` : ''}.`;
    const hover = view.at === null ? undefined : `${fullDateTime(view.at)}${view.cause === UNKNOWN_CAUSE ? '' : `: ${view.cause}`}`;
    const icon = running ? null : failed > 0 || view.crashLoop || !touched ? 'triangle-alert' : 'circle-check';
    const tone = view.crashLoop || failed > 0 ? 'text-[var(--danger,#d33)]' : touched && pending === 0 ? 'text-[var(--success,#16a34a)]' : 'text-[var(--warning)]';

    return (
        <div data-safe-mode={view.crashLoop ? 'crash-loop' : 'on'} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1.5 text-[12px] text-[var(--fg-2)]">
            <span className="flex min-w-0 flex-[1_1_18rem] items-center gap-2" title={hover}>
                {icon ? <Icon name={icon} size="xs" className={`shrink-0 ${tone}`} /> : null}
                <span role={running ? 'status' : 'alert'} data-safe-mode-words="" className="min-w-0 [overflow-wrap:anywhere]">{words}{!active && !running ? ' Safe mode is off.' : ''}</span>
                {running ? <Progress value={run.begun} max={run.total} size="sm" className="w-28 shrink-0" aria-label={words} /> : null}
            </span>
            <Acts><div className="flex flex-wrap items-center gap-1.5">
                {failed > 0 && !running ? (
                    <Button type="button" size="xs" variant="ghost" data-action="safe-mode-failures" onClick={() => setChoosing(new Set(items.filter((_, i) => statuses[i]!.kind === 'failed').map((i) => i.key)))}>See why</Button>
                ) : null}
                {running ? <Button type="button" size="xs" icon="square" data-action="safe-mode-stop" disabled={run.stopped} onClick={() => starter.stop()}>{run.stopped ? 'Stopping…' : 'Stop'}</Button> : null}
                {pending > 0 && !running ? (
                    <Button type="button" size="xs" color="blue" icon={idle === 0 ? 'rotate-ccw' : 'play'} data-action="safe-mode-start-all" onClick={() => { if (view.crashLoop && idle > 0) setConfirming(true); else void startAll(); }}>
                        {idle === 0 ? 'Retry' : touched ? 'Start the rest' : 'Start everything'}
                    </Button>
                ) : null}
                {items.length > 0 ? <Button type="button" size="xs" data-action="safe-mode-choose" onClick={() => setChoosing('all')}>Choose…</Button> : null}
                {leaving?.phase === 'failed' ? <span data-safe-mode-outcome="leave" role="status" className="text-[var(--danger,#d33)]">Not left: {leaving.reason}</span> : null}
                {!active ? (running ? null : <Button type="button" size="xs" variant="ghost" icon="x" data-action="safe-mode-dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => setDismissed(true)} />)
                    : leaving?.phase === 'done' ? <span data-safe-mode-outcome="leave" role="status" className="text-[var(--fg-3)]">Left safe mode. Automatic starts are back on.</span>
                    : running ? null
                    : (
                        <Button type="button" size="xs" {...(pending === 0 ? { color: 'blue' as const } : {})} data-action="safe-mode-leave" title="Automatic starts come back on. Starts nothing now." disabled={leaving?.phase === 'busy'} onClick={() => leave(true)}>
                            {leaving?.phase === 'busy' ? 'Leaving…' : 'Leave safe mode'}
                        </Button>
                    )}
            </div></Acts>
            {/* Last on the line; open, it takes a row of its own below. Hidden, not dropped, while a run goes on: a report being written is kept. */}
            {crashReport && active ? <div className={running ? 'hidden' : 'contents'}><KeptAway><CrashReport port={crashReport} quiet /></KeptAway></div> : null}
            <Acts>{confirming ? (
                <Modal open onClose={() => setConfirming(false)} size="sm">
                    <Modal.Header>Start everything?</Modal.Header>
                    <Modal.Body>
                        <p data-safe-mode-confirm="" className="text-sm [overflow-wrap:anywhere]">{whatStopped(view, machine)} stopped twice within 10 minutes. Something it starts may make it stop again. Start a few with Choose… to find which.</p>
                    </Modal.Body>
                    <Modal.Footer className="flex-wrap">
                        <Button type="button" size="sm" variant="ghost" data-action="safe-mode-start-all-cancel" onClick={() => setConfirming(false)}>Cancel</Button>
                        <Button type="button" size="sm" color="red" data-action="safe-mode-start-all-confirm" onClick={() => void startAll()}>Start everything</Button>
                        <Button type="button" size="sm" color="blue" data-action="safe-mode-confirm-choose" onClick={() => { setConfirming(false); setChoosing('all'); }}>Choose…</Button>
                    </Modal.Footer>
                </Modal>
            ) : null}
            {choosing !== null ? (
                <ChooseDialog items={choosing === 'all' ? items : items.filter((i) => choosing.has(i.key))} all={choosing === 'all'} started={started} total={items.length} estate={estate}
                    statusOf={(item) => statusOf(item)} onStart={(item) => void starter.startOne(item)} onStartMany={(many) => void starter.startMany(many)}
                    onAll={() => setChoosing('all')} onClose={() => setChoosing(null)} />
            ) : null}</Acts>
        </div>
    );
}

const KIND: Readonly<Record<SafeModeKind, { icon: string; word: string }>> = {
    agent: { icon: 'bot', word: 'Agent' }, process: { icon: 'cpu', word: 'Process' }, site: { icon: 'globe', word: 'Site' },
};

/** WHAT WAS RUNNING, BY WORKSPACE (Tynn #841): it scrolls inside itself; a Start for each thing and for each workspace. */
function ChooseDialog({ items, all, started, total, estate, statusOf, onStart, onStartMany, onAll, onClose }: {
    items: readonly SafeModeItemRow[]; all: boolean; started: number; total: number; estate: SafeModeEstate;
    statusOf: (item: SafeModeItemRow) => ItemStatus; onStart: (item: SafeModeItemRow) => void; onStartMany: (items: readonly SafeModeItemRow[]) => void;
    onAll: () => void; onClose: () => void;
}) {
    return (
        <Modal open onClose={onClose} size="lg">
            <Modal.Header>
                <span className="flex flex-wrap items-baseline gap-x-3">
                    {all ? 'Choose what to start' : 'Not started'}
                    <span className="text-[12px] font-normal text-[var(--fg-3)]">{started} of {total} started</span>
                </span>
            </Modal.Header>
            <Modal.Body className="px-0 py-0">
                <div data-safe-mode-choose={all ? 'all' : 'failed'} className="text-[13px] text-[var(--fg-1)]">
                    {safeModeGroups(items, estate).map((group) => {
                        const statuses = group.items.map((item) => statusOf(item));
                        const open = group.items.filter((_, i) => statuses[i]!.kind === 'idle' || statuses[i]!.kind === 'failed');
                        return (
                            <section key={group.id} data-safe-mode-group={group.id} aria-label={group.name}>
                                <div className="sticky top-0 z-10 flex min-h-9 items-center gap-2 border-b border-[var(--border-1)] bg-[var(--surface-raised)] px-6 py-1">
                                    <span className="size-2 shrink-0 rounded-full" style={{ background: group.color ?? 'var(--fg-4)' }} />
                                    <span className="min-w-0 flex-1 truncate font-medium" title={group.name}>{group.name}</span>
                                    {open.length > 1
                                        ? <Button type="button" size="xs" icon="play" data-action="safe-mode-start-group" data-workspace={group.id} onClick={() => onStartMany(open)}>Start all {open.length}</Button>
                                        : statuses.every((s) => s.kind === 'started') ? <Icon name="check" size="xs" className="text-[var(--fg-3)]" /> : null}
                                </div>
                                <ul>
                                    {group.items.map((item, i) => <ItemLine key={item.key} item={item} status={statuses[i]!} onStart={() => onStart(item)} />)}
                                </ul>
                            </section>
                        );
                    })}
                </div>
            </Modal.Body>
            {all ? null : (
                <Modal.Footer>
                    <Button type="button" size="sm" data-action="safe-mode-choose-all" onClick={onAll}>Show everything</Button>
                </Modal.Footer>
            )}
        </Modal>
    );
}

function ItemLine({ item, status, onStart }: { item: SafeModeItemRow; status: ItemStatus; onStart: () => void }) {
    const kind = KIND[item.kind];
    return (
        <li data-safe-mode-item={item.key} className="px-6 py-1">
            <div className="flex min-h-7 items-center gap-2">
                <span title={kind.word} className="flex shrink-0 text-[var(--fg-3)]"><Icon name={kind.icon} size="xs" /></span>
                <span className="min-w-0 truncate" title={item.name}>{item.name}</span>
                {item.detail ? <span className="min-w-0 truncate text-[12px] text-[var(--fg-3)]" title={item.detail}>{item.detail}</span> : null}
                <span className="ml-auto shrink-0">
                    {status.kind === 'started' ? (
                        <span className="flex items-center gap-1 text-[12px] text-[var(--fg-3)]"><Icon name="check" size="xs" /><span data-safe-mode-outcome={item.key}>Started</span></span>
                    ) : status.kind === 'waiting' ? (
                        <span data-safe-mode-outcome={item.key} className="text-[12px] text-[var(--fg-3)]">Waiting</span>
                    ) : (
                        <Button type="button" size="xs" {...(status.kind === 'starting' ? {} : { icon: status.kind === 'failed' ? 'rotate-ccw' : 'play' })} data-action="safe-mode-start" data-kind={item.kind} data-id={item.id} loading={status.kind === 'starting'} disabled={status.kind === 'starting'} onClick={onStart}>
                            {status.kind === 'starting' ? 'Starting…' : status.kind === 'failed' ? 'Retry' : 'Start'}
                        </Button>
                    )}
                </span>
            </div>
            {status.kind === 'failed' ? <p data-safe-mode-outcome={item.key} role="status" className="pb-1 pl-6 text-[12px] break-words text-[var(--danger,#d33)]">{status.reason}</p> : null}
        </li>
    );
}

type ReportStep =
    | { phase: 'closed' }
    | { phase: 'opening' }
    | { phase: 'editing'; text: string; notes: string; status: { kind: 'idle' } | { kind: 'busy' } | { kind: 'failed'; reason: string } | { kind: 'cleaned'; reason: string } | { kind: 'sign-in' } | { kind: 'sent'; issueUrl: string } | { kind: 'copied' } };

/**
 * SEND A CRASH REPORT (Tynn #386 part 4; spec §4). Never automatic: the person opens it, sees the EXACT text Genie built
 * (already redacted), may edit it and say what they were doing, and nothing leaves until Send. Send shows progress, then
 * the issue's link — or the reason with Retry. A Genie that cannot send (not signed in to Tynn) says so in one line, with
 * a Copy of the report. Cancel discards it.
 */
export function CrashReport({ port, quiet = false }: { port: CrashReportPort; /** A secondary action on the safe-mode banner's line. */ quiet?: boolean }) {
    const [step, setStep] = useState<ReportStep>({ phase: 'closed' });
    if (step.phase === 'closed' || step.phase === 'opening') {
        return (
            <div className={quiet ? 'ml-auto' : undefined}>
                <Button type="button" size="xs" {...(quiet ? { variant: 'ghost' as const } : {})} data-action="crash-report-open" loading={step.phase === 'opening'} disabled={step.phase === 'opening'}
                    onClick={() => { setStep({ phase: 'opening' }); void port.draft().then((d) => setStep({ phase: 'editing', text: d.text, notes: '', status: { kind: 'idle' } }), () => setStep({ phase: 'closed' })); }}>
                    Send a crash report
                </Button>
            </div>
        );
    }
    const { text, notes, status } = step;
    const edit = (next: Partial<{ text: string; notes: string }>) => setStep({ ...step, ...next, status: status.kind === 'busy' ? status : { kind: 'idle' } });
    const send = () => {
        setStep({ ...step, status: { kind: 'busy' } });
        void port.send(text, notes).then(
            (a) => {
                if (a.ok) setStep({ phase: 'editing', text, notes, status: { kind: 'sent', issueUrl: a.issueUrl } });
                else if (a.signIn) setStep({ phase: 'editing', text, notes, status: { kind: 'sign-in' } });
                // Redaction changed something: nothing failed. The cleaned boxes are shown, and the button stays Send (Tynn #598).
                else if (a.cleaned !== undefined || a.cleanedNotes !== undefined) setStep({ phase: 'editing', text: a.cleaned ?? text, notes: a.cleanedNotes ?? notes, status: { kind: 'cleaned', reason: a.reason } });
                else setStep({ phase: 'editing', text, notes, status: { kind: 'failed', reason: a.reason } });
            },
            (e: unknown) => setStep({ phase: 'editing', text, notes, status: { kind: 'failed', reason: e instanceof Error ? e.message : String(e) } }),
        );
    };
    if (status.kind === 'sent') {
        return (
            <div className="flex items-center gap-2">
                <span>Crash report sent.</span>
                <Button type="button" size="xs" variant="ghost" href={status.issueUrl} target="_blank" data-crash-report-issue="">See the issue</Button>
            </div>
        );
    }
    const busy = status.kind === 'busy';
    return (
        <div data-crash-report="" className={quiet ? 'order-last flex w-full flex-col gap-1.5 [&>*]:max-w-[36rem]' : 'flex max-w-[72ch] flex-col gap-1.5'}>
            <span className="text-[var(--fg-3)]">This is exactly what will be sent. Edit it if you like.</span>
            <textarea data-crash-report-text="" value={text} rows={8} onChange={(e) => edit({ text: e.currentTarget.value })} className="rounded-md border border-[var(--border-1)] bg-transparent p-2 font-mono text-[11px]" />
            <textarea data-crash-report-notes="" value={notes} rows={2} placeholder="What were you doing?" onChange={(e) => edit({ notes: e.currentTarget.value })} className="rounded-md border border-[var(--border-1)] bg-transparent p-2 text-[12px]" />
            <div className="flex items-center gap-2">
                <Button type="button" size="xs" data-action="crash-report-send" loading={busy} disabled={busy} onClick={send}>{busy ? 'Sending…' : status.kind === 'failed' ? 'Retry' : 'Send'}</Button>
                <Button type="button" size="xs" variant="ghost" data-action="crash-report-cancel" disabled={busy} onClick={() => setStep({ phase: 'closed' })}>Cancel</Button>
                {status.kind === 'failed' ? <span data-crash-report-failure="" role="status" className="text-[var(--danger,#d33)]">{status.reason}</span> : null}
                {status.kind === 'cleaned' ? <span data-crash-report-cleaned="" role="status" className="text-[var(--fg-2)]">{status.reason}</span> : null}
            </div>
            {status.kind === 'sign-in' || status.kind === 'copied' ? (
                <div className="flex items-center gap-2">
                    <span data-crash-report-sign-in="">Sign in to Tynn to send this report</span>
                    <Button type="button" size="xs" variant="ghost" data-action="crash-report-copy" onClick={() => { void port.copy(text).then((ok) => { if (ok) setStep({ phase: 'editing', text, notes, status: { kind: 'copied' } }); }); }}>{status.kind === 'copied' ? 'Copied' : 'Copy'}</Button>
                </div>
            ) : null}
        </div>
    );
}
