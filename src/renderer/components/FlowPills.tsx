import { HostButton } from './HostButton.js';
import { useEffect, useRef, useState } from 'react';
import { Button, Icon, Popover } from '@particle-academy/react-fancy';
import { flowPills, NARROW_BAR_PX, NARROW_PILLS_SHOWN, PILLS_SHOWN, pausedWords, type EndedFlow, type FlowPill, type LiveFlow } from '../../core/flow-pills.js';
import { FLOWS_LEAST } from '../../core/title-fit.js';
import { useWorkspaceColor, wsStyle } from '../workspace-colors.js';

export interface FlowPillsProps {
    readonly live: readonly LiveFlow[];
    readonly ended: readonly EndedFlow[];
    /** The clock the lingering failed/held pills are measured against. */
    readonly now: number;
    /** A workspace-share window: only this workspace's flows. `null` = every flow. */
    readonly workspaceId?: string | null | undefined;
    /** Opens the flow (and its run). Absent = the pill only says what runs (Tynn #1265). */
    readonly onOpen?: ((flowId: string) => unknown) | undefined;
    /** Stops the flow's run (Tynn #833). Absent = no Stop is offered. */
    readonly onStop?: ((flowId: string) => unknown) | undefined;
    /** A window on another machine (Tynn #1737): the room its bar keeps for them, in px. One pill, its Stop and the rest behind "+N", each at its place also while another is not there. */
    readonly away?: number | undefined;
}

/**
 * THE PILL'S STOP (Tynn #833; the owner: "I should be able to stop a flow"): beside a running or paused pill, it ends that
 * run now. Its own button, so a Stop never opens the flow. Nothing for a run that has already ended.
 */
export function StopFlowButton({ pill, onStop }: { pill: FlowPill; onStop: (flowId: string) => unknown }) {
    if (pill.state !== 'running' && pill.state !== 'paused') return null;
    return (
        <HostButton
            action="flow.stop"
            of={pill.flowId}
            variant="ghost"
            size="xs"
            type="button"
            data-flow-stop={pill.flowId}
            aria-label={`Stop ${pill.name}`}
            title={`Stop ${pill.name}`}
            run={() => onStop(pill.flowId)}
            className="[-webkit-app-region:no-drag] flex size-5 shrink-0 items-center justify-center rounded-full text-[var(--fg-3)] hover:bg-[var(--bg-2)] hover:text-[var(--danger)]"
        >
            <Icon name="square" size="xs" />
        </HostButton>
    );
}

const STATE_WORDS: Record<FlowPill['state'], string> = { running: 'running', paused: 'paused at its limit', failed: 'failed', held: 'held' };
/** What the pill says about its state: a paused one says when it resumes (Tynn #749). */
const wordsOf = (pill: FlowPill): string => (pill.state === 'paused' ? pausedWords(pill.resumesAtMs) : STATE_WORDS[pill.state]);

/** The state's icon: a spinner while it runs, a cross for a failure, a pause for a held run. */
function StateIcon({ state }: { state: FlowPill['state'] }) {
    if (state === 'running') return <span data-flow-light="" className="text-[var(--success)]"><Icon name="loader-circle" size="xs" className="animate-spin motion-reduce:animate-none" /></span>;
    if (state === 'failed') return <span className="text-[var(--danger)]"><Icon name="circle-x" size="xs" /></span>;
    return <span className="text-[var(--warning)]"><Icon name="pause" size="xs" /></span>;
}

const PILL = 'flex min-w-0 items-center gap-1 whitespace-nowrap rounded-full border border-l-[3px] border-[var(--border-1)] border-l-[var(--ws,var(--border-2))] bg-[var(--bg-1)] px-2 py-0 text-[11px] text-[var(--fg-2)]';

/** One pill: the flow's name, its state's icon, the workspace colour as the edge. A button that opens the flow. */
function Pill({ pill, onOpen, fills, row }: { pill: FlowPill; onOpen?: ((flowId: string) => unknown) | undefined; /** As wide as its place. */ fills?: boolean; row?: boolean }) {
    const color = useWorkspaceColor(pill.workspaceId);
    if (!onOpen) {
        return (
            <span data-flow-pill={pill.flowId} data-flow-state={pill.state} {...(color ? { 'data-workspace-color': color } : {})} style={wsStyle(color)} title={`${pill.name} · ${wordsOf(pill)}`}
                className={`${PILL} ${fills ? 'w-full' : 'max-w-32'}`}>
                <StateIcon state={pill.state} />
                <span className="truncate">{pill.name}</span>
            </span>
        );
    }
    return (
        <HostButton
            action="flow.open"
            of={pill.flowId}
            size="xs"
            // Its name is cut at the pill's end, not drawn over what stands beside it.
            labelClassName="contents"
            type="button"
            data-flow-pill={pill.flowId}
            data-flow-state={pill.state}
            {...(color ? { 'data-workspace-color': color } : {})}
            style={wsStyle(color)}
            title={`${pill.name} · ${wordsOf(pill)}`}
            aria-label={`${pill.name}, ${wordsOf(pill)}. Open the run`}
            run={() => onOpen(pill.flowId)}
            className={`[-webkit-app-region:no-drag] flex min-w-0 items-center gap-1 whitespace-nowrap rounded-full border border-l-[3px] border-[var(--border-1)] border-l-[var(--ws,var(--border-2))] bg-[var(--bg-1)] px-2 py-0 text-[11px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] ${fills ? `w-full ${row ? 'justify-start' : 'justify-center'}` : 'max-w-40 shrink-0'}`}
        >
            <StateIcon state={pill.state} />
            <span className="truncate">{pill.name}</span>
        </HostButton>
    );
}

/** A window too narrow for two pills beside the palette box: the rest go behind "+N". Static render = wide. */
function useNarrow(): boolean {
    const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_BAR_PX);
    useEffect(() => {
        const on = (): void => setNarrow(window.innerWidth < NARROW_BAR_PX);
        window.addEventListener('resize', on);
        return () => window.removeEventListener('resize', on);
    }, []);
    return narrow;
}

/**
 * THE HEADER'S RUNNING FLOWS (Tynn #707): a pill per running flow, a failed or held end for a few seconds, and the rest
 * as "+N" with a list. Nothing running draws nothing.
 */
export function FlowPills({ live, ended, now, workspaceId, onOpen, onStop, away }: FlowPillsProps) {
    const [open, setOpen] = useState(false);
    const list = useRef<HTMLDivElement | null>(null), plus = useRef<HTMLButtonElement | null>(null);
    // The list is drawn at the end of the page: the focus goes into it, so that the keys reach each flow and its Stop, and comes back (Tynn #1737).
    useEffect(() => {
        if (!open) return undefined;
        let frame = 0;
        // It takes no focus before it stands at its place. A list that only says what runs has nothing to go to.
        const into = () => {
            const first = list.current?.querySelector('button');
            first?.focus({ preventScroll: true });
            if (!list.current || (first && document.activeElement !== first)) frame = requestAnimationFrame(into);
        };
        into();
        return () => { cancelAnimationFrame(frame); if (document.activeElement === document.body || list.current?.contains(document.activeElement)) plus.current?.focus({ preventScroll: true }); };
    }, [open]);
    const narrow = useNarrow(), far = away !== undefined;
    const fit = flowPills({ live, ended, now, workspaceId, max: narrow || far ? NARROW_PILLS_SHOWN : PILLS_SHOWN });
    if (fit.shown.length === 0) return null;
    // No room for one and its Stop: all of them behind one button (Tynn #1737).
    const one = far && away < FLOWS_LEAST, all = [...fit.shown, ...fit.more], shown = one ? [] : fit.shown, more = one ? all : fit.more;
    const many = `${all.length} ${all.length === 1 ? 'flow' : 'flows'} · ${one ? [...new Set(all.map(wordsOf))].join(', ') : ''}`;
    return (
        <div data-flow-pills="" role="group" aria-label="Running flows" className="[-webkit-app-region:no-drag] flex shrink-0 items-center gap-1" style={far ? { width: `${away}px` } : undefined}>
            {shown.map((p) => (
                <span key={p.flowId} className={`flex min-w-0 items-center gap-0.5 ${far ? 'flex-1' : ''}`}>
                    {far ? <span className="flex min-w-0 flex-1"><Pill pill={p} onOpen={onOpen} fills /></span> : <Pill pill={p} onOpen={onOpen} />}
                    {far ? <span data-flow-stop-place="" className="flex size-5 shrink-0">{onStop ? <StopFlowButton pill={p} onStop={onStop} /> : null}</span> : onStop ? <StopFlowButton pill={p} onStop={onStop} /> : null}
                </span>
            ))}
            {far && !one && more.length === 0 ? <span aria-hidden="true" data-flow-more-place="" className="w-[30px] shrink-0" /> : null}
            {more.length > 0 ? (
                <Popover placement="bottom-end" open={open} onOpenChange={setOpen}>
                    <Popover.Trigger>
                        <Button ref={plus} size="xs" type="button" data-flow-more={more.length} aria-label={one ? many : `${more.length} more flows`} title={one ? many : undefined} labelClassName={one ? 'contents' : undefined} className={`[-webkit-app-region:no-drag] shrink-0 rounded-full border border-[var(--border-1)] bg-[var(--bg-1)] py-0 text-[11px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] ${one ? 'flex size-6 items-center justify-center p-0' : far ? 'w-[30px] justify-center px-0' : 'px-2'}`}>
                            {one ? <StateIcon state={all[0]!.state} /> : `+${more.length}`}
                        </Button>
                    </Popover.Trigger>
                    <Popover.Content role="dialog" aria-label={one ? 'Running flows' : 'More running flows'} className="flex w-56 flex-col gap-1 border-[var(--border-1)] bg-[var(--surface-raised)] p-2 text-[var(--fg-1)]">
                        <div ref={list} className="contents">{more.map((p) => (
                            <span key={p.flowId} className="flex items-center gap-1">
                                <Pill pill={p} onOpen={onOpen ? (id) => { setOpen(false); onOpen(id); } : undefined} fills row />
                                {onStop ? <StopFlowButton pill={p} onStop={onStop} /> : null}
                            </span>
                        ))}</div>
                    </Popover.Content>
                </Popover>
            ) : null}
        </div>
    );
}
