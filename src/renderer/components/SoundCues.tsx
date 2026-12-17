import { Button, Icon, Popover } from '@particle-academy/react-fancy';
import { useEffect, useState } from 'react';
import { severityWords } from '../../core/security-notices.js';
import { CUE_LOOK, cueAge, cueVerb, groupCues, unseenCues, workspaceLog, type CueTone, type SoundCue } from '../../core/sound-cues.js';
import { useSoundCues, type CueHandled } from '../sound-cues-context.js';

/**
 * WHAT SOUNDED, ON SCREEN (Tynn #1057): a cue's icon (CUE_LOOK) wherever it is shown, and the activity strip the
 * Dashboard and each workspace dashboard draw. Icons over words: each entry is its icon and who; its words are its tooltip.
 *
 * These are the window's own record of what sounded, apart from Genie's notices (the toasts, Tynn #1068): a notice says
 * something once; a cue stays until it is seen.
 */

export const CUE_TONE: Readonly<Record<CueTone, string>> = {
    needs: 'text-[var(--warning)]',
    bad: 'text-[var(--danger)]',
    ok: 'text-[var(--success)]',
    info: 'text-[var(--accent,var(--fg-1))]',
    muted: 'text-[var(--fg-3)]',
};

/** The cue in words: what, who, and what happened — its tooltip and accessible name. */
export function cueWords(cue: SoundCue): string {
    const what = cueVerb(cue.kind);
    const detail = cue.detail && cue.detail !== what ? ` — ${cue.detail}` : '';
    return `${what}${cue.who ? ` · ${cue.who}` : ''}${detail}`;
}

/** A cue's icon, in its tone; `data-sound-cue` names the kind (what the guard test reads). */
export function CueIcon({ cue, size = 'xs', className = '' }: { cue: SoundCue; size?: 'xs' | 'sm'; className?: string }) {
    const look = CUE_LOOK[cue.kind];
    return <Icon name={look.icon} size={size} data-sound-cue={cue.kind} className={`shrink-0 ${CUE_TONE[look.tone]} ${className}`} />;
}

/**
 * THE SLOT a sidebar row keeps for its cue: the icon of its most recent unseen event, or nothing — an empty slot of the
 * same width, so the names stay in one column.
 */
export function CueSlot({ cue, size = 'sm' }: { cue: SoundCue | null; size?: 'xs' | 'sm' }) {
    return (
        <span data-cue-slot={cue?.kind ?? ''} {...(cue ? { title: cueWords(cue) } : { 'aria-hidden': true })} className="inline-flex size-4 shrink-0 items-center justify-center">
            {cue ? <CueIcon cue={cue} size={size} /> : null}
        </span>
    );
}

/** The cue at an icon's corner: the collapsed rail's, where the row is its icon alone. */
export function CueCorner({ cue }: { cue: SoundCue | null }) {
    if (!cue) return null;
    return (
        <span data-cue-corner={cue.kind} title={cueWords(cue)} className="absolute -bottom-0.5 -right-0.5 flex size-3.5 items-center justify-center rounded-full bg-[var(--bg-1)]">
            <CueIcon cue={cue} size="xs" className="size-3" />
        </span>
    );
}

/** The clock the ages are read against, once a minute: an entry's "3m" moves without anything else changing. */
function useMinute(): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
    return now;
}

/** How many cues a workspace dashboard's log reads (before grouping): enough that a busy kind does not push out the rest. */
const LOG_MAX = 60;

/**
 * THE ACTIVITY: what sounded, as chips that each SAY what they are (Tynn issue #771; the owner, 2026-11-30, of fourteen
 * chips each only the same icon and an age, and "+46": "this is not helpful at all"). A chip is one kind of event on one
 * subject — an agent, else a workspace, else what raised it — with how many times, newest first: its subject and the
 * event in a few words, the icon and the age beside them. Opening it goes to what it is about and sees the whole chip; its
 * × sees it in place (the Deck's rule: dealt with where it is shown). The Dashboard's shows what is UNSEEN, everywhere,
 * and is not drawn when nothing is (the signal strip's rule: silent unless something is true), with one "Clear all". A
 * workspace dashboard's shows what happened there and to the whole machine, seen ones too, dimmed — arriving at the
 * workspace is what sees them.
 */
export function SoundActivity({ scope }: { scope: 'dashboard' | { workspaceId: string } }) {
    const { cues, names, onOpen, onSee, onSeeAll, onOpenLink, handledOf } = useSoundCues();
    const now = useMinute();
    // THE CHIP'S DETAIL (Tynn #1118): opened in place for a chip with nowhere to go or one about a security alert.
    const [detailId, setDetailId] = useState<string | null>(null);
    const list = scope === 'dashboard' ? unseenCues(cues) : workspaceLog(cues, scope.workspaceId, LOG_MAX);
    if (list.length === 0) return null;
    const groups = groupCues(list, names);
    const handledLines = (cue: SoundCue): CueHandled[] => (cue.about ?? []).map((a) => handledOf?.(a.deckId) ?? null).filter((l): l is CueHandled => l !== null);
    const unseen = list.filter((c) => !c.seen).length;
    const label = scope === 'dashboard' ? `${unseen} unseen event${unseen === 1 ? '' : 's'}` : 'Recent events';
    return (
        <div data-sound-activity={scope === 'dashboard' ? 'dashboard' : scope.workspaceId} role="list" aria-label={label}
            // The Dashboard's is a band under its header, edge to edge like its signal strip; a workspace dashboard's is a card
            // in its column, like the lanes under it.
            className={`flex shrink-0 flex-wrap items-center gap-1.5 ${scope === 'dashboard' ? 'border-b border-[var(--border-1)] px-7 py-1.5' : 'rounded-lg border border-[var(--border-1)] bg-[var(--bg-1)] px-3 py-2'}`}>
            <span title={label} className="flex shrink-0 items-center gap-1 text-[var(--fg-3)]">
                <Icon name="bell" size="xs" />
                {unseen > 0 ? <span data-sound-unseen={unseen} className="font-mono text-[11px] tabular-nums">{unseen}</span> : null}
            </span>
            {groups.map((group) => {
                const seen = group.unseen === 0;
                const age = cueAge(group.newest.at, now);
                const named = `${group.subject} · ${group.event}`;
                const spoken = `${named}${group.count > 1 ? `, ${group.count} times, latest ${age}` : `, ${age}`}`;
                return (
                    <span key={group.key} role="listitem" data-cue-group={group.key} data-cue-id={group.newest.id} data-cue-kind={group.kind} data-cue-count={group.count} data-cue-seen={String(seen)}
                        className={`group flex h-6 min-w-0 items-center rounded-md border ${seen ? 'border-transparent opacity-55' : 'border-[var(--border-1)] bg-[var(--bg-2)]'}`}>
                        {(() => {
                            const here = inPlace(group.newest);
                            const open = (
                                <Button type="button" variant="ghost" size="xs" labelClassName="contents" data-cue-open={group.newest.id} title={`${spoken}\n${cueWords(group.newest)}`} aria-label={spoken}
                                    aria-expanded={here ? detailId === group.newest.id : undefined}
                                    // In place, the Popover's trigger opens and closes it; a second toggle here would undo the click.
                                    {...(here ? {} : { onClick: () => onOpen?.(group.newest, group.ids) })} className="flex h-6 min-w-0 items-center gap-1 px-1.5">
                                    <CueIcon cue={group.newest} />
                                    <span data-cue-subject="" className="max-w-[10rem] truncate text-[11px] font-medium text-[var(--fg-1)]">{group.subject}</span>
                                    <span data-cue-event="" className="truncate text-[11px] text-[var(--fg-3)]">{group.event}</span>
                                    {handledLines(group.newest)[0] ? <HandledChip handled={handledLines(group.newest)[0]!} /> : null}
                                    {group.count > 1 ? <span data-cue-count={group.count} className="rounded bg-[var(--bg-3,var(--bg-1))] px-1 font-mono text-[10px] tabular-nums text-[var(--fg-2)]">{group.count}</span> : null}
                                    <span className="font-mono text-[10px] text-[var(--fg-4)]">{age}</span>
                                </Button>
                            );
                            if (!here) return open;
                            // THE DETAIL IS A POPOVER (Tynn #1118): portaled out of the strip, so the board's width (it scrolls
                            // sideways at 1050) never cuts it off, and drawn above the toast column. Closing it clears nothing.
                            return (
                                <Popover placement="bottom-start" open={detailId === group.newest.id} onOpenChange={(on) => setDetailId(on ? group.newest.id : null)}>
                                    <Popover.Trigger>{open}</Popover.Trigger>
                                    <Popover.Content className="border-[var(--border-1)] bg-[var(--surface-raised)] p-0 text-[var(--fg-1)]">
                                        <CueDetail cue={group.newest} handled={handledOf} onOpenLink={onOpenLink} onClose={() => setDetailId(null)} />
                                    </Popover.Content>
                                </Popover>
                            );
                        })()}
                        {!seen && onSee ? (
                            <Button type="button" variant="ghost" size="xs" labelClassName="contents" data-cue-see={group.newest.id} title="Clear" aria-label={`Clear: ${named}`}
                                onClick={() => onSee(group.ids)} className="flex size-5 items-center justify-center p-0 text-[var(--fg-4)] hover:text-[var(--fg-1)]">
                                <Icon name="x" size="xs" />
                            </Button>
                        ) : null}
                    </span>
                );
            })}
            {unseen > 0 && onSeeAll && scope === 'dashboard' ? (
                <Button type="button" variant="ghost" size="xs" labelClassName="contents" data-cue-see-all="" title="Clear all" aria-label="Clear all"
                    onClick={onSeeAll} className="ml-auto flex h-6 items-center gap-1 px-2 text-[11px] text-[var(--fg-3)] hover:text-[var(--fg-1)]">
                    <Icon name="check-check" size="xs" />
                    Clear all
                </Button>
            ) : null}
        </div>
    );
}

/** The detail's heading: the event, said once, and how many alerts it lists under it; a cue about nothing listed says its words. */
function detailHeading(cue: SoundCue): string {
    const n = cue.about?.length ?? 0;
    return n === 0 ? cueWords(cue) : `${cueVerb(cue.kind)}${n > 1 ? ` · ${n} alerts` : ''}`;
}

/** A chip opens its detail in place when it has nowhere to go, or is about a security alert (Tynn #1118). */
function inPlace(cue: SoundCue): boolean {
    return (cue.about?.length ?? 0) > 0 || (cue.agentId === null && cue.workspaceId === null);
}

/**
 * WHAT A CHIP IS ABOUT, SAID (Tynn #1118; the owner: he clicked the red shield, it cleared, and he had no idea what the alert
 * was or how to act). The event in words; for a security alert its title, repo, severity and ref, its GitHub page, and who
 * handled it if an agent did. Closing it clears nothing: only the chip's × does.
 */
/** The chip's handled line: green only when GitHub says the alert is closed; an agent's word alone stays a warning. */
function HandledChip({ handled }: { handled: CueHandled }) {
    return <span data-cue-handled-chip="" data-cue-closed={String(handled.closed)} className={`max-w-[14rem] truncate text-[11px] ${handled.closed ? 'text-[var(--success)]' : 'text-[var(--warning)]'}`}>{handled.line}</span>;
}

function CueDetail({ cue, handled, onOpenLink, onClose }: { cue: SoundCue; handled: ((deckId: string) => CueHandled | null) | undefined; onOpenLink: ((url: string) => void) | undefined; onClose: () => void }) {
    return (
        <div data-cue-detail={cue.id} role="group" aria-label={cueWords(cue)} className="w-[26rem] max-w-[calc(100vw-2rem)] px-3 py-2 text-[12px]">
            <div className="flex items-center gap-1.5">
                <CueIcon cue={cue} size="sm" />
                <span data-cue-detail-heading="" className="min-w-0 flex-1 break-words font-medium text-[var(--fg-1)]">{detailHeading(cue)}</span>
                <Button type="button" variant="ghost" size="xs" labelClassName="contents" data-cue-detail-close="" title="Close" aria-label="Close the detail" onClick={onClose}
                    className="flex size-5 items-center justify-center p-0 text-[var(--fg-4)] hover:text-[var(--fg-1)]">
                    <Icon name="chevron-up" size="xs" />
                </Button>
            </div>
            {(cue.about ?? []).map((a) => {
                const by = handled?.(a.deckId) ?? null;
                return (
                    <div key={a.deckId} data-cue-about={a.ref} className="mt-2 flex flex-col gap-0.5 border-t border-[var(--border-1)] pt-2">
                        <span className="text-[13px] font-medium text-[var(--fg-1)]">{a.title}</span>
                        <span className="text-[var(--fg-3)]">{`${severityWords(a.severity)} · ${a.repo ?? 'a watched repo'} · ${a.ref}`}</span>
                        {by ? <span data-cue-handled="" data-cue-closed={String(by.closed)} className={`flex items-center gap-1 ${by.closed ? 'text-[var(--success)]' : 'text-[var(--warning)]'}`}><Icon name={by.closed ? 'circle-check-big' : 'triangle-alert'} size="xs" />{by.line}</span> : null}
                        <span className="mt-1 flex items-center gap-2">
                            <Button type="button" size="xs" data-cue-link={a.url} disabled={!onOpenLink} onClick={() => onOpenLink?.(a.url)}
                                className="flex items-center gap-1 rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[12px]">
                                <Icon name="external-link" size="xs" />
                                Open on GitHub
                            </Button>
                        </span>
                    </div>
                );
            })}
        </div>
    );
}
