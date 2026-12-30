import { Button, Icon, Modal } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState } from 'react';
import { Flash } from './Flash.js';
import { CONNECT_EMPTY_GUIDANCE, type ConnectProgress } from '../../core/connect-machine.js';
import type { ConnectLinkOutcome } from '../../core/connect-link.js';
import { notReachableWords, whyNotReachable } from '../../core/not-reachable.js';
import type { ReachHere } from '../../core/reach-here.js';
import { dayWords } from '../../core/who-has-access.js';
import type { TynnWorkstationList, TynnWorkstationRow } from '../relay-transport.js';

type OpenWorkstation = (workstation: TynnWorkstationRow) => void | Promise<unknown>;

/**
 * Opening a workstation, with where each one stands: its step while its window opens, then "opened" or the reason. The
 * connection itself shows in that window (App.tsx's "Connecting to …" screen, with Reconnect).
 */
export function useOpenProgress(open: OpenWorkstation | undefined): [Readonly<Record<string, ConnectProgress>>, ((workstation: TynnWorkstationRow) => void) | undefined] {
    const [opening, setOpening] = useState<Readonly<Record<string, ConnectProgress>>>({});
    if (!open) return [opening, undefined];
    const set = (id: string, state: ConnectProgress) => setOpening((now) => ({ ...now, [id]: state }));
    return [opening, (w) => {
        set(w.id, { kind: 'working', step: 'Opening its window…' });
        Promise.resolve()
            .then(() => open(w))
            .then(
                () => set(w.id, { kind: 'done', note: 'Opened in its own window' }),
                (error: unknown) => set(w.id, { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }),
            );
    }];
}

const BUTTON = 'inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 py-1 text-[13px] font-medium hover:bg-[var(--bg-2)] disabled:cursor-default disabled:opacity-60';

/**
 * Where an action stands, under it: its step while working, what happened, or the reason with Retry (the owner,
 * 2026-10-27: real buttons, a visible in-progress step, then success or failure with Retry; never silent).
 */
function Progress({ state, onRetry, retryAction }: { state: ConnectProgress; onRetry: () => void; retryAction: string }) {
    if (state.kind === 'working') {
        return <span data-connect-step="" className="flex items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />{state.step}</span>;
    }
    // What happened is a Flash that comes and goes, never a line that pushes the layout (the owner, 2026-11-16).
    if (state.kind === 'done') return <Flash note={state.note} />;
    if (state.kind === 'failed') {
        return (
            <span data-problem="connect" className="flex flex-wrap items-center gap-2 text-xs text-[var(--danger)]">
                <span>{state.reason}</span>
                <Button size="xs" labelClassName="contents" type="button" data-action={retryAction} onClick={onRetry} className={BUTTON}><Icon name="refresh-cw" size="xs" />Retry</Button>
            </span>
        );
    }
    return null;
}

/**
 * YOUR TYNN WORKSTATIONS (Tynn #837; Genie 1's HostsPanel, v0.7.0-beta.342 renderer/pages/master.tsx:4879): a row per
 * machine Tynn says this person can see. One Tynn says you may reach has Open, which opens it in its own window over the
 * Tynn relay; one you may not is shown with the reason, and has no Open. `opening` is where each Open stands.
 *
 * READ AT A GLANCE (the owner, 2026-10-28, on beta.50: "ugly"). As Genie 1's rows (master.tsx:5056-5079): one line per
 * machine, no box around it — a glyph, the name in full and bold (beta.50 cut it: "Foundati…"), a small Open. No role
 * badge (Tynn #893): every machine here is a host this client can open.
 *
 * ONLINE NOW (genie#1278 presence; the owner approved 2026-10-29): a dot before the name — filled green online, hollow
 * grey offline, a faint dashed ring when it is not known — never a word (the owner's reduce-reading rule); the words are
 * on hover and for a screen reader. Tynn asks the relay as it lists (`online`); its `status` is the record's, `active`
 * while the machine is off, so it is never used for this.
 *
 * EMPTY IS NEVER BLANK: no machines, or Tynn could not be asked, shows the steps to take on the other machine, after
 * Tynn's own reason when it gave one.
 */
/** The presence dot: its state, its words (hover, screen reader) and its look. */
const PRESENCE = {
    online: { label: 'Online now', className: 'bg-[var(--success)] ring-2 ring-[var(--success)]/25' },
    offline: { label: 'Offline', className: 'border border-[var(--fg-4)] bg-transparent' },
    unknown: { label: 'Not known whether it is online', className: 'border border-dashed border-[var(--fg-4)] bg-transparent opacity-60' },
} as const;

function PresenceDot({ online }: { online: boolean | null | undefined }) {
    const state = online === true ? 'online' : online === false ? 'offline' : 'unknown';
    const { label, className } = PRESENCE[state];
    return <span data-online={state} title={label} aria-label={label} role="img" className={`inline-block h-2 w-2 shrink-0 rounded-full ${className}`} />;
}
/** The one thing to press on a row: filled, so it reads as a button at a glance (the owner, 2026-10-27). */
const OPEN_BUTTON = 'inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium disabled:cursor-default disabled:opacity-60';

const untilWords = (until: string | null): string => { const day = dayWords(until, Date.now()); return day === null ? 'until its owner ends it' : `until ${day}`; };

/** How often the list is asked for again while it is on screen with a share link's machine on it. */
export const LINK_RECHECK_MS = 20_000;

export function TynnWorkstationRows({ list, onOpenWorkstation, opening = {}, onRecheck }: {
    list: TynnWorkstationList;
    onOpenWorkstation?: ((workstation: TynnWorkstationRow) => void) | undefined;
    opening?: Readonly<Record<string, ConnectProgress>> | undefined;
    /** Ask Tynn again without a word: a share link's machine leaves when its visit is over (Tynn #1299). */
    onRecheck?: (() => void) | undefined;
}) {
    const recheck = useRef(onRecheck);
    useEffect(() => { recheck.current = onRecheck; });
    const hasPass = list.ok && list.workstations.some((w) => w.sessionOnly === true);
    useEffect(() => {
        if (!hasPass) return;
        const timer = setInterval(() => recheck.current?.(), LINK_RECHECK_MS);
        return () => clearInterval(timer);
    }, [hasPass]);
    if (!list.ok || list.workstations.length === 0) {
        return (
            <div data-tynn-workstations={list.ok ? 'empty' : 'unavailable'} className="flex flex-col gap-1 text-xs text-[var(--fg-3)]">
                {list.ok ? null : <p data-tynn-reason="">{list.reason}.</p>}
                <p data-connect-guidance="">{CONNECT_EMPTY_GUIDANCE}</p>
            </div>
        );
    }
    const row = (w: TynnWorkstationRow) => {
        const state = opening[w.id] ?? { kind: 'idle' as const };
        // Its owner is told why it is not reachable (Tynn #1574). Only one that is too old still opens: that offers its update.
        const why = whyNotReachable(w), away = why !== null && why !== 'too_old';
        // Somebody else's that is off now: its owner is told why, this person only that it does not open now.
        const off = w.mine !== true && w.online === false;
        return (
            <li key={w.id} data-tynn-workstation-row={w.id} className="flex flex-col gap-1 rounded-lg px-2 py-1.5 text-[13px] hover:bg-[var(--bg-2)]">
                <div className="flex items-center gap-2">
                    {/* Desktop or cloud is a glyph, named for a screen reader and on hover (the owner's reduce-reading rule). */}
                    <span title={w.local ? 'Desktop' : 'Cloud'} aria-label={w.local ? 'Desktop' : 'Cloud'} className="flex shrink-0 text-[var(--fg-3)]">
                        <Icon name={w.local ? 'monitor' : 'cloud'} size="sm" />
                    </span>
                    <PresenceDot online={w.online} />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="font-semibold break-words">{w.name}</span>
                        {why !== null ? <span data-not-reachable={why} className="text-[11px] break-words text-[var(--fg-3)]">{notReachableWords(w)}</span> : null}
                        {/* A share link works until this day, however often it is left and opened again (Tynn #1319, #1320). */}
                        {w.accessUntil !== undefined ? <span data-access-until="" className="text-[11px] text-[var(--fg-3)]">{untilWords(w.accessUntil)}</span> : null}
                    </span>
                    {w.mine !== true ? <span title="Shared with you" aria-label="Shared with you" className="flex shrink-0 text-[var(--fg-4)]"><Icon name="link" size="xs" /></span> : null}
                    {away ? (
                        w.tynnUrl ? <Button size="xs" icon="external-link" href={w.tynnUrl} target="_blank" rel="noreferrer" data-action="workstation-on-tynn" className="shrink-0 whitespace-nowrap">Open on Tynn</Button> : null
                    ) : w.connectable && onOpenWorkstation && !off ? (
                        // Its step is the button's spinner and "opened" a Flash on it: no line under the row (the owner, 2026-11-16).
                        <Flash note={state.kind === 'done' ? state.note : null}>
                            <Button size="xs" color="blue" type="button" data-action="open-workstation" title={state.kind === 'working' ? state.step : `Open ${w.name} in its own window`} loading={state.kind === 'working'} aria-busy={state.kind === 'working' ? true : undefined} onClick={() => onOpenWorkstation(w)} className={`shrink-0 whitespace-nowrap ${OPEN_BUTTON}`}>Open</Button>
                        </Flash>
                    ) : (
                        <span className="shrink-0 text-[11px] whitespace-nowrap text-[var(--fg-3)]">{!w.active ? 'not active' : w.sessionOnly === true || (off && w.connectable) ? 'cannot be opened now' : 'not shared with you'}</span>
                    )}
                </div>
                {onOpenWorkstation && state.kind === 'failed' ? <Progress state={state} onRetry={() => onOpenWorkstation(w)} retryAction="retry-workstation" /> : null}
            </li>
        );
    };
    // THIS ACCOUNT'S OWN MACHINES APART FROM SHARED ONES (Tynn #757, security): Tynn's `owner` alone does not make a
    // machine yours; `mine` is owner AND registered by this account. Everything else is listed under its own heading.
    const yours = list.workstations.filter((w) => w.mine === true);
    const shared = list.workstations.filter((w) => w.mine !== true);
    return (
        <div data-tynn-workstation-groups="" className="flex flex-col gap-2">
            {yours.length > 0 ? <ul data-tynn-workstations="yours" className="flex flex-col gap-0.5">{yours.map(row)}</ul> : null}
            {shared.length > 0 ? (
                <div className="flex flex-col gap-0.5">
                    <p data-tynn-workstations-heading="shared" className="flex items-center gap-1.5 px-2 text-[11px] font-medium text-[var(--fg-3)]"><Icon name="link" size="xs" />Shared with you</p>
                    <ul data-tynn-workstations="shared" className="flex flex-col gap-0.5">{shared.map(row)}</ul>
                </div>
            ) : null}
        </div>
    );
}

/** Paste a share link and open it: a field, a real Open button, then its progress (core/connect-link.ts decides). */
export function ShareLinkForm({ value, state, onChange, onOpen }: { value: string; state: ConnectProgress; onChange: (value: string) => void; onOpen: () => void }) {
    return (
        <form
            data-form="open-share-link"
            className="flex flex-col gap-2"
            onSubmit={(e) => { e.preventDefault(); if (value.trim() !== '' && state.kind !== 'working') onOpen(); }}
        >
            <div className="flex items-center gap-2">
                <span className="flex shrink-0 text-[var(--fg-3)]"><Icon name="link" size="sm" /></span>
                <input
                    data-share-link-input=""
                    aria-label="Share link"
                    placeholder="https://tynn.ai/invites/accept/…"
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-2.5 py-1 font-mono text-xs"
                />
                <Button size="xs" type="submit" data-action="open-share-link" disabled={value.trim() === '' || state.kind === 'working'} className={BUTTON}>Open</Button>
            </div>
            <Progress state={state} onRetry={onOpen} retryAction="retry-share-link" />
        </form>
    );
}

/** This machine, for its own row on top of the list while the others cannot reach it (Tynn #1550). */
export interface HereRow {
    readonly host: string;
    readonly at: ReachHere;
    readonly onTurnOn: () => void;
}

function ThisWorkstation({ host, at, onTurnOn }: HereRow) {
    if (at.kind === 'none' || at.kind === 'reachable') return null;
    const off = at.kind === 'off' || at.kind === 'offer';
    return (
        <div data-this-workstation={at.kind} className="flex items-center gap-2 border-b border-[var(--border-1)] px-2 pt-0.5 pb-2 text-[13px]">
            <span className="flex shrink-0 text-[var(--fg-3)]"><Icon name="monitor" size="sm" /></span>
            <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-semibold break-words">{host}</span>
                <span className="text-[11px] break-words text-[var(--fg-3)]">
                    {off ? 'This computer: not reachable from your other workstations' : at.kind === 'starting' ? 'This computer: Connecting to Tynn…' : `This computer: not reachable. ${/[.!?]$/.test(at.reason) ? at.reason : `${at.reason}.`}${at.retries ? ' Genie tries again by itself.' : ''}`}
                </span>
            </span>
            {off ? <Button size="xs" color="blue" type="button" data-action="reach-turn-on" onClick={onTurnOn} className={`shrink-0 whitespace-nowrap ${OPEN_BUTTON}`}>Turn on</Button> : null}
            {at.kind === 'starting' ? <Icon name="loader" size="xs" className="shrink-0 animate-spin text-[var(--fg-3)]" /> : null}
        </div>
    );
}

export interface ConnectMenuProps {
    readonly here?: HereRow | undefined;
    /** What Tynn listed; `null` = not read yet (said as such, never as an empty list). */
    readonly workstations: TynnWorkstationList | null;
    readonly onOpenWorkstation?: OpenWorkstation | undefined;
    /** The other ways in (Tynn #640): host and PIN, the machines remembered. A dialog of their own, never the settings page. */
    readonly onOpenSurface: () => void;
    /** Paste a share link instead. */
    readonly onOpenLink?: (() => void) | undefined;
    /** Where the re-read of Tynn's list stands (M0 finding 1): its step, or why it failed (with Retry). */
    readonly refresh?: ConnectProgress | undefined;
    /** Read Tynn's list again (Retry, and the menu's own refresh button). */
    readonly onRefresh?: (() => void) | undefined;
    /** Ask Tynn again without a word, while a share link's machine is on the list. */
    readonly onRecheck?: (() => void) | undefined;
    /** Fill the space it is given (the ⌘K dialog); else the title-bar popover's own width. */
    readonly fill?: boolean | undefined;
}

/**
 * The title bar's menu and the Command Window's "Connect to my workstations": your machines first, then the other ways.
 * A machine is a host or a client by what it does (Tynn #893), so a row says no role and offers no role change. The menu is
 * for connecting.
 */
export function ConnectMenu({ here, workstations, onOpenWorkstation, onOpenSurface, onOpenLink, refresh = { kind: 'idle' }, onRefresh, onRecheck, fill = false }: ConnectMenuProps) {
    const [opening, open] = useOpenProgress(onOpenWorkstation);
    const quiet = 'flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--fg-1)]';
    return (
        <div data-connect-menu="" className={`flex ${fill ? 'w-full' : 'w-80'} flex-col gap-2 p-1 text-sm`}>
            {here ? <ThisWorkstation {...here} /> : null}
            {/* Re-reading on open: the last list stays below while Tynn is asked; a failure keeps it, with Retry. */}
            {workstations !== null && refresh.kind === 'working' ? (
                <span data-tynn-refresh="working" className="flex items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />{refresh.step}</span>
            ) : null}
            {workstations !== null && refresh.kind === 'failed' ? (
                <span data-tynn-refresh="failed" className="flex flex-wrap items-center gap-2 text-xs text-[var(--danger)]">
                    <span>{refresh.reason}</span>
                    {onRefresh ? <Button size="xs" labelClassName="contents" type="button" data-action="retry-workstations" onClick={onRefresh} className={BUTTON}><Icon name="refresh-cw" size="xs" />Retry</Button> : null}
                </span>
            ) : null}
            {workstations === null ? (
                <p data-tynn-workstations="loading" className="flex items-center gap-1.5 text-xs text-[var(--fg-3)]"><Icon name="loader" size="xs" className="animate-spin" />Asking Tynn for your machines…</p>
            ) : (
                <TynnWorkstationRows list={workstations} onOpenWorkstation={open} opening={opening} onRecheck={onRecheck} />
            )}
            <div className="flex items-center gap-1 border-t border-[var(--border-1)] pt-1.5">
                {onOpenLink ? (
                    <Button size="xs" labelClassName="contents" type="button" data-action="paste-share-link" onClick={onOpenLink} className={quiet}><Icon name="link" size="xs" />Share link</Button>
                ) : null}
                <Button size="xs" labelClassName="contents" type="button" data-action="open-connect-surface" onClick={onOpenSurface} className={quiet}><Icon name="monitor" size="xs" />Other ways…</Button>
                {/* Genie 1's ⟳ "Rescan" (master.tsx:5046): ask Tynn again, here. */}
                {onRefresh ? (
                    <Button size="xs" labelClassName="contents" type="button" data-action="refresh-workstations" title="Ask Tynn again" aria-label="Ask Tynn again" disabled={refresh.kind === 'working'} onClick={onRefresh} className={`ml-auto ${quiet}`}>
                        <Icon name="refresh-cw" size="xs" className={refresh.kind === 'working' ? 'animate-spin' : ''} />
                    </Button>
                ) : null}
            </div>
        </div>
    );
}

/**
 * THE COMMAND WINDOW'S TWO WAYS IN (genie#1278 C1), in a window of their own: "Open a share link…" (paste, Open, its
 * progress) and "Connect to my workstations" (the same menu as the title bar's button).
 */
export function ConnectDialog({ here, mode, onClose, workstations, onOpenWorkstation, onOpenSurface, openLink, onWindowOpened, onSwitch, refresh, onRefresh, onRecheck, other }: {
    here?: HereRow | undefined;
    refresh?: ConnectProgress | undefined;
    onRefresh?: (() => void) | undefined;
    onRecheck?: (() => void) | undefined;
    /** `other`: the host and PIN form, your machines, the ones remembered (Tynn #640), as the window draws them. */
    other?: import('react').ReactNode;
    mode: 'link' | 'workstations' | 'other';
    onClose: () => void;
    workstations: TynnWorkstationList | null;
    onOpenWorkstation?: OpenWorkstation | undefined;
    onOpenSurface: () => void;
    /** Main decides and acts (core/connect-link.ts); absent = this window cannot open links (not a desktop Genie). */
    openLink?: ((text: string) => Promise<ConnectLinkOutcome>) | undefined;
    /** Tells when another machine's window is there: an invite's comes only after it was accepted in the browser. */
    onWindowOpened?: ((listener: () => void) => () => void) | undefined;
    onSwitch: (mode: 'link' | 'workstations' | 'other') => void;
}) {
    const [value, setValue] = useState('');
    const [state, setState] = useState<ConnectProgress>({ kind: 'idle' });
    // "Connect to my workstations" reads Tynn's list again each time it opens (M0 finding 1); so does the other form, quietly.
    useEffect(() => { if (mode === 'workstations') onRefresh?.(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (mode === 'other') onRecheck?.(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps
    const shown = useRef(false);
    useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
    // An invite was opened in the browser: what to do there stays on screen until the machine's window comes.
    const waiting = mode === 'link' && state.kind === 'done';
    useEffect(() => (waiting ? onWindowOpened?.(onClose) : undefined), [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
    const open = () => {
        if (!openLink) { setState({ kind: 'failed', reason: 'Share links open from Genie on a desktop' }); return; }
        setState({ kind: 'working', step: 'Checking the link…' });
        openLink(value).then(
            (r) => {
                // The machine has its window: this dialog is done (Tynn #1305), unless the person closed it already.
                if (r.ok && r.opened === 'window') { if (shown.current) onClose(); return; }
                setState(r.ok ? { kind: 'done', note: r.note } : { kind: 'failed', reason: r.note });
            },
            (error: unknown) => setState({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) }),
        );
    };
    return (
        <Modal open onClose={onClose} size="md">
            <Modal.Header>
                <span className="flex items-center gap-2"><Icon name={mode === 'link' ? 'link' : 'monitor'} size="sm" />{mode === 'link' ? 'Open a share link' : mode === 'other' ? 'Connect to another machine' : 'Your workstations'}</span>
            </Modal.Header>
            <Modal.Body>
                {mode === 'other' ? (
                    <div data-connect-other="">{other}</div>
                ) : mode === 'link' ? (
                    <ShareLinkForm value={value} state={state} onChange={(v) => { setValue(v); if (state.kind !== 'working') setState({ kind: 'idle' }); }} onOpen={open} />
                ) : (
                    <ConnectMenu fill here={here} workstations={workstations} onOpenWorkstation={onOpenWorkstation} onOpenSurface={onOpenSurface} onOpenLink={() => onSwitch('link')} refresh={refresh} onRefresh={onRefresh} onRecheck={onRecheck} />
                )}
            </Modal.Body>
        </Modal>
    );
}
