import { Button, Modal } from '@particle-academy/react-fancy';
import { workspacePress } from '../../core/feature-press.js';
import { HostButton, useHostWork } from './HostButton.js';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { parentOf } from '../../core/host-path.js';
import { bytesWords, movePhaseWords, moveStepWords, moveSteps, type MovePreview, type MoveStatus } from '../../core/workspace-move.js';
import { LookOff, useOnlyLook } from '../only-look.js';
import { useHostPathPicker } from './HostPathPicker.js';

/**
 * SETTINGS → WORKSPACE → MOVE WORKSPACE (Tynn #1133; the owner, 2026-12-18: "we need a "Move Workspace" option in the
 * workspace settings for moving an entire workspace, including untracked files, into a new folder/disk").
 *
 * A card in the workspace's Settings opens the dialog. The destination is a folder on the HOST's disk (the window's one host
 * picker, or typed), and before anything happens the dialog shows the workspace's size, the destination's free space and
 * the exact folder it will land in; a problem the host names is said and Move stays off. Move starts it on the host, and the
 * dialog follows its steps (the host's status, read every `pollMs`) until it is done — where it is now, where the old
 * folder went — or failed: why, and that the workspace stayed where it was. Closing the dialog never stops a move; opening
 * it again shows where it is.
 *
 * THE FOLLOW-UPS (Tynn #1140): the preview says whether the destination is on the same disk (a rename: nothing copied) or
 * another (copied, checked, the old folder trashed). While the host says a move is `cancellable` (draining, copying,
 * checking), "Cancel move" sits beside Hide: Hide only hides the dialog, Cancel move asks the host to stop and roll back,
 * and a cancelled move says nothing was moved.
 */
export interface MoveWorkspaceOps {
    readonly preview: (destination: string) => Promise<MovePreview>;
    readonly start: (destination: string) => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
    readonly status: () => Promise<MoveStatus | null>;
    /** Cancel the running move (Tynn #1140). Absent: an older host, and no Cancel move is offered. */
    readonly cancel?: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }>;
}

export interface MoveWorkspaceCardProps {
    /** The workspace's id: the window follows a move by it. Absent: its name stands in. */
    readonly workspaceId?: string | undefined;
    readonly workspaceName: string;
    readonly path: string;
    readonly ops: MoveWorkspaceOps;
    readonly pollMs?: number;
}

const ENDED = new Set<MoveStatus['phase']>(['done', 'failed', 'cancelled']);
const count = (n: number) => n.toLocaleString('en-US');

/*
 * THE MOVES THIS WINDOW FOLLOWS. A move hibernates its workspace while the files copy, and a hibernated workspace is in no
 * page — its Settings card included — so the card that started a move is gone for as long as the copy takes. The window
 * follows the move instead: a started move is kept here until the person closes its dialog, the card draws it while it is
 * on screen, and MoveWorkspaceFollowers (mounted once, at the window's root) draws it whenever no card does.
 */
interface Follow { readonly workspaceName: string; readonly path: string; readonly ops: MoveWorkspaceOps }
const follows = new Map<string, Follow>();
const cardsOnScreen = new Map<string, number>();
let version = 0;
const listeners = new Set<() => void>();
const changed = (): void => { version += 1; for (const l of listeners) l(); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const useFollowsVersion = (): number => useSyncExternalStore(subscribe, () => version, () => version);
const follow = (key: string, f: Follow): void => { follows.set(key, f); changed(); };
const unfollow = (key: string): void => { if (follows.delete(key)) changed(); };
/** Tests only: the window's follows, emptied. */
export function forgetMoveFollows(): void { follows.clear(); cardsOnScreen.clear(); changed(); }

export function MoveWorkspaceCard({ workspaceId, workspaceName, path, ops, pollMs = 700 }: MoveWorkspaceCardProps) {
    const key = workspaceId ?? workspaceName;
    const [open, setOpen] = useState(false);
    useFollowsVersion();
    const followed = follows.get(key);
    // On screen: the follower leaves this workspace's move to the card. A newer ops (the window redraws) is kept.
    useEffect(() => {
        cardsOnScreen.set(key, (cardsOnScreen.get(key) ?? 0) + 1);
        changed();
        return () => { const n = (cardsOnScreen.get(key) ?? 1) - 1; if (n <= 0) cardsOnScreen.delete(key); else cardsOnScreen.set(key, n); changed(); };
    }, [key]);
    useEffect(() => { if (followed && followed.ops !== ops) follows.set(key, { workspaceName, path, ops }); }, [followed, key, ops, path, workspaceName]);
    const close = (): void => { setOpen(false); unfollow(key); };
    return (
        <section data-ws-card="move" className="flex items-center gap-3 border-b border-[var(--border-1)] px-6 py-4 text-sm">
            <h2 className="text-sm font-semibold">Move workspace</h2>
            <span className="text-[var(--fg-4)]">Move {workspaceName}, with every file (untracked and ignored ones too), to another folder or disk on this machine. Its agents stop at a safe point and come back with their conversations.</span>
            <span className="ml-auto" />
            <Button data-action="ws-move-open" size="sm" icon="folder-open" onClick={() => setOpen(true)}>Move workspace…</Button>
            {open || followed ? (
                <MoveDialog of={key} workspaceName={workspaceName} path={path} ops={ops} pollMs={pollMs} following={Boolean(followed)}
                    onStarted={() => follow(key, { workspaceName, path, ops })} onClose={close} />
            ) : null}
        </section>
    );
}

/** The window's own: each move it follows whose Settings card is not on screen (mount once, at the root). */
export function MoveWorkspaceFollowers({ pollMs = 700 }: { readonly pollMs?: number }) {
    useFollowsVersion();
    return (
        <>
            {[...follows].filter(([key]) => !cardsOnScreen.has(key)).map(([key, f]) => (
                <MoveDialog key={key} of={key} workspaceName={f.workspaceName} path={f.path} ops={f.ops} pollMs={pollMs} following onStarted={() => {}} onClose={() => unfollow(key)} />
            ))}
        </>
    );
}

interface MoveDialogProps {
    /** Which workspace: its id. */
    readonly of: string;
    readonly workspaceName: string;
    readonly path: string;
    readonly ops: MoveWorkspaceOps;
    readonly pollMs: number;
    /** A move this window started: follow the host's status from the start. */
    readonly following: boolean;
    readonly onStarted: () => void;
    readonly onClose: () => void;
}

function MoveDialog({ of, workspaceName, path, ops, pollMs, following: followAtOpen, onStarted, onClose }: MoveDialogProps) {
    const pick = useHostPathPicker();
    const [destination, setDestination] = useState('');
    const [preview, setPreview] = useState<MovePreview | null>(null);
    const [problem, setProblem] = useState<string | null>(null);
    const [status, setStatus] = useState<MoveStatus | null>(null);
    const [following, setFollowing] = useState(followAtOpen);
    const [cancelling, setCancelling] = useState(false);
    const looking = useOnlyLook() !== null;
    const [picked, setPicked] = useState<{ readonly path: string } | null>(null);
    // The folder in the field: what comes back about another one is not said of it.
    const now = useRef('');
    now.current = destination.trim();
    // Each folder is looked at on its own: another one typed can be checked at once (Tynn #1285). Enter in the field is Check's press.
    const checks = workspacePress('workspace.move-check', of, destination.trim()), checkWork = useHostWork(checks.action, checks.of);
    const checking = checkWork.on && !checkWork.late;
    // The ops of the latest render: the window redraws with a new object, and a poll must not restart for it.
    const opsNow = useRef(ops);
    opsNow.current = ops;

    // A move already running (started from another window, or before this one opened) is shown when the dialog opens.
    useEffect(() => {
        if (followAtOpen) return;
        let gone = false;
        void opsNow.current.status().then((s) => { if (!gone && s && !ENDED.has(s.phase)) { setStatus(s); setFollowing(true); } }, () => {});
        return () => { gone = true; };
    }, [followAtOpen]);

    // Follow the host's status until the move ends.
    useEffect(() => {
        if (!following) return;
        let gone = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const tick = (): void => {
            void opsNow.current.status().then((s) => {
                if (gone) return;
                if (s) setStatus(s);
                if (s && ENDED.has(s.phase)) { setFollowing(false); return; }
                timer = setTimeout(tick, pollMs);
            }, () => { if (!gone) timer = setTimeout(tick, pollMs); });
        };
        tick();
        return () => { gone = true; if (timer) clearTimeout(timer); };
    }, [following, pollMs]);

    const check = async (d: string): Promise<void> => {
        const dest = d.trim();
        setDestination(dest);
        setPreview(null);
        setProblem(null);
        if (dest === '') return;
        await ops.preview(dest).then(
            (p) => { if (now.current !== dest) return; if (p.ok) { setPreview(p); setProblem(p.problem); } else setProblem(p.reason); },
            (e: unknown) => { if (now.current === dest) setProblem(e instanceof Error ? e.message : String(e)); },
        );
    };
    // Browse only picks; what was picked is Check's to look at, once it is in the field.
    const browse = async (): Promise<void> => {
        const folder = await pick?.({ mode: 'directory', title: 'Move this workspace into…', initialPath: parentOf(path) ?? '/' });
        if (typeof folder !== 'string') return;
        setDestination(folder.trim());
        setPicked({ path: folder });
    };
    useEffect(() => { if (picked) checkWork.start(() => check(picked.path)); }, [picked]);
    const confirm = async (): Promise<void> => {
        if (!preview || !preview.ok || preview.problem !== null) return;
        setProblem(null);
        await ops.start(destination).then(
            (r) => { if (r.ok) { setStatus(null); setFollowing(true); onStarted(); } else setProblem(r.reason); },
            (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
        );
    };
    const reset = (): void => { setStatus(null); setPreview(null); setProblem(null); setDestination(''); setCancelling(false); };
    const abort = async (): Promise<void> => {
        if (!ops.cancel) return;
        setProblem(null);
        await ops.cancel().then(
            (r) => { if (r.ok) setCancelling(true); else setProblem(r.reason); },
            (e: unknown) => { setProblem(e instanceof Error ? e.message : String(e)); },
        );
    };

    const moving = following || (status !== null && !ENDED.has(status.phase));
    const canMove = !moving && preview !== null && preview.ok && preview.problem === null && !checking;

    return (
        <Modal open onClose={onClose} size="lg">
            <Modal.Header>Move {workspaceName}</Modal.Header>
            <Modal.Body>
                <div data-move-dialog="" className="flex flex-col gap-3 text-sm">
                    <div className="flex flex-col gap-0.5">
                        <span className="text-[var(--fg-3)]">{status === null && !following ? 'Now in' : 'From'}</span>
                        <span data-move-source="" className="font-mono text-[12px]">{status?.source ?? path}</span>
                    </div>
                    {status === null && !following ? (
                        <>
                            <label className="flex flex-col gap-1">
                                <span className="text-[var(--fg-3)]">Move into (a folder on this machine; any disk)</span>
                                <div className="flex items-center gap-2">
                                    <input
                                        data-move-destination=""
                                        value={destination}
                                        placeholder={parentOf(path) ?? '/'}
                                        // What was checked was another folder: an answer still on its way is not this one's.
                                        onChange={(e) => { setDestination(e.target.value); setPreview(null); setProblem(null); }}
                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (destination.trim() !== '') checkWork.start(() => check(destination)); } }}
                                        className="min-w-0 flex-1 rounded-md border border-[var(--border-1)] bg-transparent px-2 py-1 font-mono text-[12px]"
                                    />
                                    {pick ? <Button size="xs" type="button" data-action="move-browse" onClick={() => { void browse(); }}>Browse…</Button> : null}
                                    <HostButton {...checks} size="xs" type="button" data-action="move-check" disabled={destination.trim() === ''} run={() => check(destination)}>Check</HostButton>
                                </div>
                            </label>
                            {checking ? <p data-move-checking="" className="text-[var(--fg-3)]">Measuring the workspace and the destination…</p> : null}
                            {preview && preview.ok ? (
                                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
                                    <dt className="text-[var(--fg-3)]">Lands in</dt>
                                    <dd data-move-target="" className="font-mono text-[12px]">{preview.target}</dd>
                                    <dt className="text-[var(--fg-3)]">Workspace size</dt>
                                    <dd data-move-size="">{preview.sizeBytes === null ? 'could not be measured' : `${preview.truncated ? 'at least ' : ''}${bytesWords(preview.sizeBytes)}${preview.files !== null ? ` · ${count(preview.files)} files` : ''}`}</dd>
                                    <dt className="text-[var(--fg-3)]">Free on the destination</dt>
                                    <dd data-move-free="">{preview.freeBytes === null ? 'the disk did not say' : bytesWords(preview.freeBytes)}</dd>
                                    <dt className="text-[var(--fg-3)]">How</dt>
                                    <dd data-move-method={preview.sameDisk === true ? 'rename' : 'copy'}>{preview.sameDisk === true
                                        ? 'The same disk: the folder is renamed in place, so nothing is copied and no room is needed for a copy.'
                                        : 'Another disk: every file is copied and checked, then the old folder goes to the trash.'}</dd>
                                </dl>
                            ) : null}
                            {problem ? <p data-move-problem="" className="text-[var(--danger)]">{problem}</p> : null}
                            {preview && preview.ok ? (
                                <p data-move-promise="" className="text-[var(--fg-4)]">{preview.sameDisk === true
                                    ? 'Nothing goes to the trash. If a later step fails, the folder is renamed back. If the disk refuses the rename, Genie copies instead: the old folder then goes to a .trash folder beside it, never deleted.'
                                    : 'The old folder is kept until the copy is checked file by file and Genie runs from the new one; then it goes to a .trash folder beside it, never deleted. If anything fails, the workspace stays where it is.'}</p>
                            ) : null}
                        </>
                    ) : status === null ? (
                        <p className="text-[var(--fg-3)]">Starting…</p>
                    ) : (
                        <>
                            <MoveProgress status={status} />
                            {problem ? <p data-move-problem="" className="text-[var(--danger)]">{problem}</p> : null}
                        </>
                    )}
                </div>
            </Modal.Body>
            <Modal.Footer>
                {status && ENDED.has(status.phase) ? (
                    <>
                        {status.phase === 'failed' || status.phase === 'cancelled' ? <Button size="sm" type="button" data-action="move-again" onClick={reset}>Try again</Button> : null}
                        <Button size="sm" type="button" data-action="move-close" onClick={onClose}>Close</Button>
                    </>
                ) : (
                    <>
                        {moving && ops.cancel && (status?.cancellable === true || cancelling) ? (
                            <HostButton {...workspacePress('workspace.move-cancel', of)} size="sm" color="red" type="button" data-action="move-abort" underWay={cancelling} busyWords="Cancelling…" disabled={looking} run={abort}>Cancel move</HostButton>
                        ) : null}
                        <Button size="sm" type="button" data-action="move-cancel" onClick={onClose}>{moving ? 'Hide' : 'Cancel'}</Button>
                        {moving ? null : <LookOff><HostButton {...workspacePress('workspace.move', of)} size="sm" color="blue" type="button" data-action="move-confirm" disabled={!canMove} run={confirm}>Move</HostButton></LookOff>}
                    </>
                )}
            </Modal.Footer>
        </Modal>
    );
}

function MoveProgress({ status }: { status: MoveStatus }) {
    const steps = moveSteps(status.method ?? null);
    const at = steps.indexOf(status.phase as (typeof steps)[number]);
    const total = status.total;
    const pct = total && total.bytes > 0 ? Math.min(100, Math.round((status.copied.bytes / total.bytes) * 100)) : null;
    return (
        <div data-move-progress="" data-move-phase={status.phase} className="flex flex-col gap-2">
            <div className="flex flex-col gap-0.5">
                <span className="text-[var(--fg-3)]">To</span>
                <span className="font-mono text-[12px]">{status.target}</span>
            </div>
            <ol className="flex flex-col gap-1">
                {steps.map((step, i) => {
                    const state = status.phase === 'done' ? 'done'
                        : status.phase === 'failed' || status.phase === 'cancelled' || status.phase === 'rolling-back' ? (i < Math.max(0, at) ? 'done' : 'pending')
                        : i < at ? 'done' : i === at ? 'active' : 'pending';
                    return (
                        <li key={step} data-move-step={step} data-state={state} className={`flex items-center gap-2 ${state === 'pending' ? 'text-[var(--fg-4)]' : state === 'active' ? 'font-medium' : 'text-[var(--fg-2)]'}`}>
                            <span aria-hidden className="w-4 text-center">{state === 'done' ? '✓' : state === 'active' ? '•' : '○'}</span>
                            <span>{moveStepWords(step, status.method ?? null)}</span>
                            {step === 'copying' && state === 'active' && total ? <span className="ml-auto font-mono text-[12px] text-[var(--fg-3)]">{bytesWords(status.copied.bytes)} of {bytesWords(total.bytes)} · {count(status.copied.files)} of {count(total.files)} files</span> : null}
                        </li>
                    );
                })}
            </ol>
            {status.phase === 'copying' && pct !== null ? (
                <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--bg-2)]"><div data-move-bar="" className="h-full bg-[var(--accent,#60a5fa)]" style={{ width: `${pct}%` }} /></div>
            ) : null}
            {status.phase === 'rolling-back' ? <p className="text-[var(--fg-3)]">{movePhaseWords('rolling-back')}…</p> : null}
            {status.phase === 'done' ? (
                <div data-move-done="" className="flex flex-col gap-1">
                    <p>Moved. {status.target ? <>Genie runs this workspace from <span className="font-mono text-[12px]">{status.target}</span> now.</> : null}</p>
                    {status.trashedTo ? <p className="text-[var(--fg-3)]">The old folder is in <span className="font-mono text-[12px]">{status.trashedTo}</span>; delete it when you no longer need it.</p> : null}
                </div>
            ) : null}
            {status.phase === 'failed' ? <p data-move-failed="" className="text-[var(--danger)]">{status.error}</p> : null}
            {status.phase === 'cancelled' ? <p data-move-cancelled="">{status.error ?? 'Cancelled. Nothing was moved.'} Its agents, terminals and services are back.</p> : null}
            {status.notes.length > 0 ? (
                <ul data-move-notes="" className="list-disc pl-5 text-[var(--fg-3)]">
                    {status.notes.map((n) => <li key={n}>{n}</li>)}
                </ul>
            ) : null}
        </div>
    );
}
