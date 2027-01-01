import { Autocomplete, Checkbox } from '@particle-academy/react-fancy';
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type TouchEvent } from 'react';
import { ALL_RELEASES, emptyReleaseWords, releaseChoices, releaseLabel, type PickableRelease } from '../../core/release-picker.js';

/**
 * Which release a page of the Tynn tab is about, as tynn.ai lets it be chosen (Tynn #1808, #1815): a field that is searched
 * by typing, and a checkbox that puts the shipped releases in it. Nothing but choosing one changes the page.
 *
 * Fancy's Autocomplete takes the text of its field only when it mounts, and filters its list by that text. So there are two
 * of it: one at rest, which names the chosen release, and a fresh one while the person is in the field, with the whole list
 * and the chosen name as its hint. Leaving the field brings the first one back, whatever was typed.
 */
export function ReleasePicker({ releases, chosen, all = false, shipped, loading = false, unread = null, onPick, onShipped, onOpen }: {
    readonly releases: readonly PickableRelease[];
    /** The chosen one, named even when the list does not offer it; null for none (with `all`: every release). */
    readonly chosen: Pick<PickableRelease, 'id' | 'number' | 'title'> | null;
    /** "All releases" is offered first, and is what none chosen means. */
    readonly all?: boolean;
    readonly shipped: boolean;
    readonly loading?: boolean;
    /** Why the list could not be read, or null. */
    readonly unread?: string | null | undefined;
    /** The release chosen, or null for all of them. */
    readonly onPick: (id: string | null) => void;
    readonly onShipped: (on: boolean) => void;
    /** The person went into the field: the moment to read the list again. */
    readonly onOpen?: (() => void) | undefined;
}) {
    const field = useRef<HTMLInputElement | null>(null);
    const [searching, setSearching] = useState(false);
    const [picks, setPicks] = useState(0);
    const named = chosen !== null ? releaseLabel(chosen) : all ? ALL_RELEASES.label : '';
    useLayoutEffect(() => { if (searching) field.current?.focus(); }, [searching]);
    // The name just chosen is selected, so that typing starts the next search.
    useEffect(() => { if (picks > 0) field.current?.select(); }, [picks]);
    const take = (node: HTMLInputElement | null) => {
        field.current = node;
        node?.setAttribute('aria-label', 'Release');
    };
    const pick = (value: string) => {
        setPicks((n) => n + 1);
        const id = value === ALL_RELEASES.value ? null : value;
        if (id !== (chosen?.id ?? null)) onPick(id);
    };
    // The list is drawn at the end of the page, so Autocomplete takes a press in it for one outside and closes before the
    // click arrives. A press in the list stays here, and the field keeps the focus.
    const inList = (event: MouseEvent | TouchEvent) => event.target instanceof Element && event.target.closest('[role="listbox"]') !== null;
    return (
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
            <span data-release-picker="" title={searching || named === '' ? undefined : named} className="w-64 min-w-0 max-w-full [&_input]:h-7 [&_input]:text-ellipsis [&_input]:px-2 [&_input]:py-0 [&_input]:text-[12px] [&_input]:placeholder:text-ellipsis"
                onFocus={() => { if (!searching) { setSearching(true); onOpen?.(); } }}
                onBlur={(event: FocusEvent<HTMLSpanElement>) => { if (!event.currentTarget.contains(event.relatedTarget)) setSearching(false); }}
                onMouseDown={(event) => { if (inList(event)) { event.preventDefault(); event.stopPropagation(); } }}
                onTouchStart={(event) => { if (inList(event)) event.stopPropagation(); }}>
                <Autocomplete key={searching ? 'searching' : named} ref={take} value={searching ? '' : named} options={[...(all ? [ALL_RELEASES] : []), ...releaseChoices(releases, shipped)]}
                    onChange={pick} loading={loading} placeholder={named || 'Choose a release'} emptyMessage={emptyReleaseWords(releases, shipped)} />
            </span>
            <span data-include-shipped="" className="shrink-0"><Checkbox checked={shipped} onCheckedChange={onShipped} label="Include shipped" /></span>
            {unread ? <span data-releases-unread="" role="status" className="min-w-0 text-[12px] text-[var(--warning)]">{`The list of releases could not be read: ${unread}`}</span> : null}
        </span>
    );
}
