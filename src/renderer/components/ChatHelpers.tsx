import { Button, Icon } from '@particle-academy/react-fancy';
import { memo, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { HelperEnd, HelperView } from '../../core/helpers.js';
import { helperCounts, helperEndFoot, helperLine, readHelpersFolded, writeHelpersFolded, type HelperLine } from '../../core/helper-list.js';
import { helperWork, type HelperWork } from '../../core/helper-steps.js';
import type { TimedEvent } from '../../core/stream-view.js';
import { personLine } from '../../core/person-text.js';
import { useNow } from '../use-now.js';
import { ChatProse } from './ChatProse.js';

/**
 * WHAT AN AGENT'S HELPERS ARE DOING (Tynn #1426; the owner: "i do want status updates on what your helpers are doing", and
 * picked the panel above the message box, 2026-12-28). One line for each, changed in place, in the desktop's chat and the
 * phone's: always in view, folded to one line for as long as the person wants it so, nothing drawn while there is none.
 */
/** Small words in a colour: dark enough on white, light enough on black. */
const WARN = 'text-[var(--amber-700)] dark:text-[var(--amber-300)]', BAD = 'text-[var(--red-700)] dark:text-[var(--red-500)]';
const MARKS: Readonly<Record<HelperLine['mark'], { icon: string | null; tint: string }>> = {
    works: { icon: null, tint: 'bg-[var(--success)]' },
    waits: { icon: 'clock', tint: WARN },
    done: { icon: 'circle-check', tint: 'text-[var(--success)]' },
    failed: { icon: 'circle-x', tint: BAD },
    stopped: { icon: 'square', tint: 'text-[var(--fg-3)]' },
};
/** The list scrolls inside the panel: five lines where there is room, and in a low window what leaves the box and some of the chat in view. */
const LIST_DESKTOP = 'max-h-[min(14.5rem,max(4.5rem,calc(50dvh-10rem)))]';
const LIST_PHONE = 'max-h-[min(20rem,max(4.5rem,calc(60dvh-12rem)))]';

const foldStorage = (): Storage | null => {
    try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
};

const HelperRow = memo(function HelperRow({ helper, now, phone, onOpen }: { helper: HelperView; now: number; phone: boolean; onOpen?: ((id: string) => void) | undefined }) {
    const line = helperLine(helper, now), mark = MARKS[line.mark], on = personLine(helper.on) || 'No description', words = personLine(line.words);
    const body = (
        <>
            <span className={`flex h-[18px] w-3.5 shrink-0 items-center justify-center ${mark.icon === null ? '' : mark.tint}`} aria-hidden>
                {mark.icon === null ? <span className={`size-1.5 rounded-full ${mark.tint}`} /> : <Icon name={mark.icon} size="xs" />}
            </span>
            <span className="min-w-0 flex-1">
                <span className={`text-[12.5px] leading-[18px] text-[var(--fg-1)] ${phone ? 'line-clamp-2 whitespace-normal' : 'block truncate'}`}>{on}</span>
                <span title={words} className={`block truncate text-[11.5px] leading-4 ${line.bad ? BAD : line.mark === 'waits' ? WARN : 'text-[var(--fg-3)]'}`}>{words}</span>
            </span>
            {line.since === null ? null : <span className="shrink-0 whitespace-nowrap text-[11.5px] leading-[18px] tabular-nums text-[var(--fg-3)]">{line.since}</span>}
        </>
    );
    const box = 'flex w-full items-start gap-2 px-3 py-[5px] text-left';
    return (
        <li>
            {onOpen ? (
                <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-helper={helper.id} data-helper-mark={line.mark} title={`${on}. Open its report and steps`} onClick={() => onOpen(helper.id)} className={`${box} h-auto justify-start rounded-none font-normal hover:bg-[var(--bg-2)]`}>{body}</Button>
            ) : <div data-helper={helper.id} data-helper-mark={line.mark} title={on} className={box}>{body}</div>}
        </li>
    );
});

export interface ChatHelpersProps {
    readonly agentId: string;
    readonly helpers: readonly HelperView[] | undefined;
    readonly phone?: boolean | undefined;
    /** Absent = nowhere to open one; its line is words. */
    readonly onOpen?: ((helperId: string) => void) | undefined;
    /** It was drawn, and may be taller or lower than before: a chat read at its end stays there. */
    readonly onDrawn?: (() => void) | undefined;
}

/** Keyed on the agent, so each keeps its own fold. */
export function ChatHelpers(props: ChatHelpersProps) {
    return props.helpers === undefined || props.helpers.length === 0 ? null : <Panel key={props.agentId} {...props} helpers={props.helpers} />;
}

function Panel({ agentId, helpers, phone = false, onOpen, onDrawn }: ChatHelpersProps & { readonly helpers: readonly HelperView[] }) {
    const [folded, setFolded] = useState(() => readHelpersFolded(foldStorage(), agentId));
    const now = useNow(!folded, undefined, 5_000);
    useLayoutEffect(() => { onDrawn?.(); });
    const fold = () => { writeHelpersFolded(foldStorage(), agentId, !folded); setFolded(!folded); };
    return (
        <section data-chat-helpers={agentId} aria-label="Helpers" className="shrink-0 border-t border-[var(--border-1)] bg-[var(--bg-1)]">
            <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="fold-helpers" aria-expanded={!folded} title={folded ? 'Show the helpers' : 'Fold to one line'} onClick={fold} className={`flex h-auto w-full items-center justify-start gap-[7px] rounded-none px-3 text-left text-[12px] font-medium text-[var(--fg-2)] hover:bg-[var(--bg-2)] ${phone ? 'min-h-11' : 'pb-1 pt-1.5'}`}>
                <Icon name="users" size="xs" />
                <span data-helpers-count="">{helperCounts(helpers)}</span>
                <span className="ml-auto text-[var(--fg-3)]"><Icon name={folded ? 'chevron-up' : 'chevron-down'} size="xs" /></span>
            </Button>
            {folded ? null : (
                <ul data-helpers-list="" className={`m-0 flex list-none flex-col overflow-y-auto overscroll-contain p-0 pb-[5px] ${phone ? LIST_PHONE : LIST_DESKTOP}`}>
                    {helpers.map((h) => <HelperRow key={h.id} helper={h} now={now} phone={phone} onOpen={onOpen} />)}
                </ul>
            )}
        </section>
    );
}

/** A HELPER'S END, said once in the chat: what it worked on, the start of its report, and the whole of it one click away. */
export function ChatHelperEnd({ id, end, stamp, onOpen }: { id: string; end: HelperEnd; stamp: ReactNode; onOpen?: ((helperId: string) => void) | undefined }) {
    const failed = end.outcome === 'failed';
    return (
        <div data-chat-message={id} data-who="system" data-helper-end={end.outcome} className="flex max-w-[94%] items-start gap-2">
            <span className={`flex h-5 w-3.5 shrink-0 items-center justify-center ${failed ? BAD : 'text-[var(--success)]'}`} aria-hidden><Icon name={failed ? 'circle-x' : 'circle-check'} size="xs" /></span>
            <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-[var(--fg-1)]">{personLine(end.on) || 'No description'}</div>
                {end.report === '' ? null : <div data-helper-report="" className="mt-0.5 text-[13px] text-[var(--fg-2)]">{personLine(end.report)}</div>}
                <div className="mt-[3px] flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[var(--fg-3)]">
                    <span className={failed || end.failedAt !== undefined ? BAD : ''}>{helperEndFoot(end)}</span>
                    {stamp ? <span>· {stamp}</span> : null}
                    {onOpen ? <Button variant="ghost" size="xs" type="button" data-action="open-helper-report" onClick={() => onOpen(end.id)} className="h-auto px-1 py-0 text-[11.5px] text-[var(--blue-600)] underline underline-offset-2 dark:text-[var(--blue-400)]">Open its report</Button> : null}
                </div>
            </div>
        </div>
    );
}

/** The helper opened, out of its agent's rows; `null` while none is. */
export function useHelperWork(rows: readonly TimedEvent[], id: string | null | undefined, helpers: readonly HelperView[] | undefined): HelperWork | null {
    return useMemo(() => (id == null ? null : helperWork(rows, id, helpers?.find((h) => h.id === id) ?? null)), [rows, id, helpers]);
}

const ENDED = { finished: 'Finished', failed: 'Failed', stopped: 'Stopped' } as const;

/** ABOVE ITS STEPS in the Agent view, and on the phone's work page: what it is about, its whole report, and the way back to everything. */
export function HelperWorkHead({ id, work, onLeave }: { id: string; work: HelperWork; onLeave: () => void }) {
    const known = work.calls.size > 0 || work.report !== null;
    return (
        <section data-helper-work={id} className="flex max-h-[45%] shrink-0 flex-col border-b border-[var(--border-1)] bg-[var(--bg-1)]">
            <div className="flex shrink-0 items-start gap-2 px-5 pb-1.5 pt-2.5">
                <span className="flex h-5 items-center text-[var(--fg-3)]"><Icon name="users" size="xs" /></span>
                <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-[var(--fg-1)] [overflow-wrap:anywhere]">{personLine(work.on) || 'A helper'}</div>
                    <div className={`text-[11.5px] ${work.outcome === 'failed' ? BAD : 'text-[var(--fg-3)]'}`}>
                        {known ? `${work.outcome === null ? '' : `${ENDED[work.outcome]} · `}${work.steps} ${work.steps === 1 ? 'step' : 'steps'}` : 'Nothing of this helper is in what Genie has loaded here.'}
                    </div>
                </div>
                <Button size="xs" type="button" data-action="leave-helper" onClick={onLeave} className="shrink-0">Show all work</Button>
            </div>
            {work.report === null ? null : (
                <div data-helper-full-report="" className="min-h-0 overflow-y-auto overscroll-contain px-5 pb-3 pl-[41px] [overflow-wrap:anywhere]">
                    <ChatProse text={work.report} className="text-[13px] text-[var(--fg-2)]" />
                </div>
            )}
        </section>
    );
}
