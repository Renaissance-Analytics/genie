import { Button, Icon } from '@particle-academy/react-fancy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clockOrDay, shortDateTime } from '../../core/clock-words.js';
import { holdPins, pinMark, stepsMarkdown, type HeldPin, type PinMark, type PinView } from '../../core/pins.js';
import { Acts, OnlyLookLine, useOnlyLook } from '../only-look.js';
import { PERSON_TEXT } from '../prose-contain.js';
import { usePinned } from '../use-pins.js';
import { WorkspaceSwatch, useWorkspaceColor } from '../workspace-colors.js';
import { ChatProse } from './ChatProse.js';
import { HostButton } from './HostButton.js';

/**
 * THE DASHBOARD'S PINNED TAB (Tynn #1611; mockup C, the one the owner picked): what is pinned on the left, one line each with
 * its agent, workspace and time; the one that is picked on the right, whole.
 *
 * NOTHING MOVES WHILE IT IS LOOKED AT (core/pins.ts holdPins): what comes goes below the rest, and what is taken off keeps
 * its place with Undo until the tab is opened again. List and text scroll each for itself.
 *
 * What an agent wrote is drawn by the chat's own prose, sanitised; its links to files and agents are words here.
 */
const KIND: Record<PinView['kind'], { readonly icon: string; readonly tone: string; readonly words: string }> = {
    info: { icon: 'info', tone: 'text-[var(--info)]', words: 'Information' },
    todo: { icon: 'hand', tone: 'text-[var(--fg-3)]', words: 'For you to do' },
    message: { icon: 'message-square', tone: 'text-[var(--fg-3)]', words: 'A chat message' },
};
const MARK: Record<PinMark, string> = { new: 'new', changed: 'changed', withdrawn: 'taken off' };
/** One the person ticks, rather than takes off: a to-do its agent still has pinned. */
const ticks = (pin: PinView): boolean => pin.kind === 'todo' && pin.withdrawnAt === undefined;

/** `inList`: one narrow line, where the whole date would be cut before its time. */
function From({ pin, inList = false, className = '' }: { pin: PinView; inList?: boolean; className?: string }) {
    const color = useWorkspaceColor(pin.workspaceId);
    const who = pin.who === 'you' ? `you to ${pin.agentName}` : pin.from ?? pin.agentName;
    return (
        <span data-pin-from="" className={`flex min-w-0 items-center gap-1.5 text-xs text-[var(--fg-3)] ${className}`}>
            <WorkspaceSwatch color={color} />
            <span className="truncate">{[who, pin.workspaceName, inList ? clockOrDay(pin.at, Date.now()) : shortDateTime(pin.at)].filter((w) => w !== '').join(' · ')}</span>
        </span>
    );
}

function Mark({ mark }: { mark: PinMark | null }) {
    return mark === null ? null : (
        <span data-pin-mark={mark} className={`shrink-0 rounded-full px-1.5 text-[10.5px] font-semibold leading-4 ${mark === 'withdrawn' ? 'bg-[var(--bg-2)] text-[var(--fg-2)] ring-1 ring-inset ring-[var(--border-2)]' : 'bg-[var(--accent)] text-[var(--primary-fg)]'}`}>{MARK[mark]}</span>
    );
}

/** `onPhone`: its chat has no pin beside a message, so the empty tab names none. */
export function PinnedTab({ hibernated, onPhone = false }: { hibernated: ReadonlySet<string>; onPhone?: boolean }) {
    const { pins, problem, act } = usePinned();
    const looking = useOnlyLook() !== null;
    const awake = (pin: PinView): boolean => !hibernated.has(pin.workspaceId);
    const held = useRef<readonly HeldPin[] | null>(null);
    if (pins !== null) held.current = holdPins(held.current?.filter((h) => awake(h.pin)) ?? null, pins.filter(awake));
    const list = held.current ?? [];
    const [asked, setAsked] = useState<string | null>(null);
    const picked = list.find((h) => h.pin.id === asked) ?? list[0] ?? null;
    const pickedId = picked?.pin.id ?? null;
    // The one that opened by itself stays the one that is read, whatever comes.
    useEffect(() => { if (pickedId !== null && pickedId !== asked) setAsked(pickedId); }, [pickedId, asked]);

    // A link to the web opens in the person's browser. Any other has nowhere to go from here, however it was written: it is words.
    const read = useRef<HTMLElement>(null);
    useLayoutEffect(() => { for (const a of read.current?.querySelectorAll('a[href]') ?? []) if (!/^(https?|mailto):/i.test(a.getAttribute('href')!)) a.removeAttribute('href'); });

    // SEEN is what lies open in a window somebody is at. Its mark stays until another one is picked: it says why it was opened.
    const marks = useRef(new Map<string, PinMark>());
    for (const { pin } of list) {
        const mark = pinMark(pin);
        if (mark !== null) marks.current.set(pin.id, mark); else if (pin.id !== pickedId) marks.current.delete(pin.id);
    }
    const unseen = picked !== null && !picked.off && picked.pin.seen < picked.pin.rev ? picked.pin.rev : null;
    useEffect(() => {
        if (looking || pickedId === null || unseen === null) return;
        const see = (): void => { if (document.visibilityState === 'visible' && document.hasFocus()) void act({ kind: 'see', id: pickedId, rev: unseen }).catch(() => undefined); };
        see();
        window.addEventListener('focus', see);
        document.addEventListener('visibilitychange', see);
        return () => { window.removeEventListener('focus', see); document.removeEventListener('visibilitychange', see); };
    }, [looking, pickedId, unseen, act]);

    if (problem !== null) return <p role="alert" data-pins-problem="" className="m-5 flex items-start gap-2 text-[13px] text-[var(--danger)]"><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0" /><span className="min-w-0 [overflow-wrap:anywhere]">{problem}</span></p>;
    if (picked === null) {
        return (
            <div data-pinned="empty" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center text-[13px] text-[var(--fg-3)]">
                <Icon name="pin" size="lg" />
                <p>Nothing pinned.</p>
                {onPhone ? null : <p className="flex flex-wrap items-center justify-center gap-x-1.5">A click on <Icon name="pin" size="xs" /> beside a chat message pins it here.</p>}
            </div>
        );
    }
    const { pin, off } = picked, mark = marks.current.get(pin.id) ?? null;
    return (
        <div data-pinned="" className="@container flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col @xl:flex-row">
                {/* Beside the chat there is no room for two columns: the list keeps one height then, so what comes does not push the text. */}
                <ul data-pins-list="" aria-label="Pinned" className="h-44 shrink-0 overflow-y-auto border-b border-[var(--border-1)] @xl:h-auto @xl:w-[244px] @xl:border-b-0 @xl:border-r">
                    {list.map(({ pin: p, off: gone }) => {
                        const on = p.id === pickedId, kind = KIND[p.kind];
                        return (
                            <li key={p.id} className="border-b border-[var(--border-1)]">
                                <Button type="button" variant="ghost" labelClassName="contents" data-pin={p.id} data-pin-kind={p.kind} data-pin-off={gone ? '' : undefined} aria-pressed={on} onClick={() => setAsked(p.id)}
                                    className={`grid h-auto w-full grid-cols-[22px_minmax(0,1fr)_auto] items-center justify-start gap-x-2 gap-y-0.5 rounded-none border-l-2 py-[9px] pl-4 pr-3 text-left ${on ? 'border-l-[var(--accent)] bg-[var(--bg-2)]' : 'border-l-transparent hover:bg-[var(--bg-1)]'}`}>
                                    <span role="img" aria-label={kind.words} title={kind.words} className={`flex justify-center ${gone ? 'text-[var(--success)]' : kind.tone}`}><Icon name={gone ? (ticks(p) ? 'check' : 'pin-off') : kind.icon} size="sm" /></span>
                                    <span data-pin-title="" title={p.title} className={`truncate text-[13px] font-medium ${gone ? 'text-[var(--fg-3)] line-through' : 'text-[var(--fg-1)]'}`}>{p.title}</span>
                                    <span className="flex">{gone ? null : <Mark mark={marks.current.get(p.id) ?? null} />}</span>
                                    <From pin={p} inList className="col-span-2 col-start-2" />
                                </Button>
                            </li>
                        );
                    })}
                </ul>
                <article ref={read} key={pin.id} data-pin-reader={pin.id} aria-label={pin.title} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-3.5">
                    <h2 className={`text-base font-semibold [overflow-wrap:anywhere] ${off ? 'text-[var(--fg-3)] line-through' : ''}`}>{pin.title}</h2>
                    <div className="mt-2 flex min-h-[26px] flex-wrap items-center gap-2">
                        <From pin={pin} className="mr-auto" />
                        {off ? <span role="status" data-pin-gone="" className="text-xs text-[var(--fg-2)]">{ticks(pin) ? 'Done' : 'Taken off'}</span> : null}
                        <Acts instead={<OnlyLookLine />}>
                            {off ? <HostButton action="pin.back" of={pin.id} size="xs" type="button" icon="undo-2" data-action="pin-back" run={() => act({ kind: 'back', id: pin.id })}>Undo</HostButton>
                                : <HostButton action="pin.off" of={pin.id} size="xs" type="button" icon={ticks(pin) ? 'check' : 'pin-off'} data-action="pin-off" run={() => act({ kind: 'off', id: pin.id })}>{ticks(pin) ? 'Done' : 'Take off'}</HostButton>}
                        </Acts>
                    </div>
                    {off || mark === null || mark === 'new' ? null : (
                        <p data-pin-says={mark} className="mt-2 flex items-start gap-1.5 text-xs text-[var(--fg-2)]"><Icon name="info" size="xs" className="mt-0.5 shrink-0" />
                            <span className="min-w-0">{mark === 'changed' ? `${pin.agentName} changed this after you last read it.` : `${pin.agentName} took this off. It stays here until you put it away.`}</span></p>
                    )}
                    <div data-pin-text="" className={`mt-3 max-w-[72ch] ${off ? 'opacity-50' : ''}`}>
                        {pin.who === 'you' ? <div className={`${PERSON_TEXT} text-[13.5px] text-[var(--fg-2)]`}>{pin.text}</div>
                            : <ChatProse text={pin.steps ? stepsMarkdown(pin.steps) : pin.text} className="text-[13.5px] text-[var(--fg-2)]" />}
                    </div>
                </article>
            </div>
        </div>
    );
}
