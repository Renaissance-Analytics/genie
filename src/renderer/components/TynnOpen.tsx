import { Button } from '@particle-academy/react-fancy';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

/**
 * ONE THING OPENED OUT OF ANOTHER, IN THE TYNN TAB (Tynn #1828): a Slice from any page that names it, the issue or the Spike
 * group it came from out of that Slice, and so on. Each stands over the one it was opened from, which stays as it is underneath:
 * its filter, how far it was scrolled, what was typed into its forms. Back takes the top one away and gives the focus back to
 * what was pressed. Another page of the nav begins again.
 */
export interface TynnOpen {
    slice(id: string, number: string | null): void;
    /** Not where this window cannot read issues, or Spikes. `from`: what it is opened out of, where that is not the page itself. */
    readonly issue?: ((id: string, number: string | null, title: string, from?: string) => void) | undefined;
    readonly spikes?: ((group: number, from?: string) => void) | undefined;
}
const Opens = createContext<TynnOpen | null>(null);
/** How to open something here; null outside the Tynn tab, where a name is only a name. */
export const useTynnOpen = (): TynnOpen | null => useContext(Opens);

export type TynnPlace =
    | { readonly kind: 'slice'; readonly id: string; readonly name: string }
    | { readonly kind: 'issue'; readonly id: string; readonly name: string; readonly title: string }
    | { readonly kind: 'spikes'; readonly group: number; readonly name: string };
interface Stop { readonly place: TynnPlace; readonly key: number; readonly pressed: HTMLElement | null; readonly under: string | undefined }

/** The page `base` (called `name`), and what was opened out of it, one over the other. `draw` draws a place; `back` leads to the one under it. A new `begun` leads to the page itself. */
export function TynnPlaces({ base, name, begun, issues, spikes, draw }: {
    base: ReactNode; name: string; begun: number; issues: boolean; spikes: boolean; draw: (place: TynnPlace, backTo: string, back: () => void) => ReactNode;
}) {
    const [stops, setStops] = useState<readonly Stop[]>([]);
    useEffect(() => { setStops((now) => (now.length === 0 ? now : [])); }, [begun]);
    const next = useRef(0);
    const layers = useRef<HTMLDivElement | null>(null);
    const open = useMemo<TynnOpen>(() => {
        const go = (place: TynnPlace, under?: string) => {
            const pressed = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            next.current += 1;
            const stop: Stop = { place, key: next.current, pressed, under };
            setStops((now) => [...now, stop]);
        };
        return {
            slice: (id, number) => go({ kind: 'slice', id, name: number === null ? 'Slice' : `Slice ${number}` }),
            issue: issues ? (id, number, title, from) => go({ kind: 'issue', id, title, name: number === null ? 'Issue' : `Issue ${number}` }, from) : undefined,
            spikes: spikes ? (group, from) => go({ kind: 'spikes', group, name: `Spike group #${group}` }, from) : undefined,
        };
    }, [issues, spikes]);
    const back = () => setStops((now) => now.slice(0, -1));
    // The focus goes along: into what was opened, and on the way back to what was pressed (drawn again, it is found by what it opens).
    const were = useRef(stops);
    useLayoutEffect(() => {
        const before = were.current, top = layers.current?.lastElementChild;
        were.current = stops;
        if (stops.length > before.length) (top?.querySelector<HTMLElement>('[data-tynn-place-top]') ?? top as HTMLElement | null)?.focus({ preventScroll: true });
        else if (stops.length < before.length) {
            const { place, pressed } = before[stops.length]!;
            const again = pressed?.isConnected && pressed !== document.body ? pressed
                : place.kind === 'slice' ? [...(top?.querySelectorAll<HTMLElement>('[data-slice-open]') ?? [])].find((el) => el.getAttribute('data-slice-open') === place.id) : null;
            (again ?? top as HTMLElement | null)?.focus({ preventScroll: true });
        }
    }, [stops]);
    const layer = (key: string, content: ReactNode, covered: boolean) => (
        // Covered, it keeps its size, so its lists stay where they were scrolled to; it takes no focus and is not read out.
        // What covers it is opaque. It is not made invisible: a button whose visibility has a transition is hidden for one more moment,
        // and the focus that comes back to it in that moment is lost.
        <div key={key} data-tynn-place={key} tabIndex={-1} inert={covered} className="absolute inset-0 flex min-h-0 min-w-0 overflow-auto bg-[var(--bg-1)] outline-none">{content}</div>
    );
    return (
        <Opens.Provider value={open}>
            <div ref={layers} className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
                {layer('page', base, stops.length > 0)}
                {stops.map((stop, i) => layer(`${stop.place.kind} ${stop.key}`, draw(stop.place, stop.under ?? (i === 0 ? name : stops[i - 1]!.place.name), back), i < stops.length - 1))}
            </div>
        </Opens.Provider>
    );
}

function NameLink({ number, title, className = '', go, data, what }: { number: string | null; title: string; className?: string | undefined; go: (() => void) | null; data: Record<string, string>; what: string }) {
    const words = <>{number !== null && number !== '' ? <span className="mr-1.5 font-mono text-[11px] text-[var(--fg-3)]">{number}</span> : null}{title}</>;
    if (go === null) return <span className={`block min-w-0 break-words text-[var(--fg-1)] ${className}`}>{words}</span>;
    return (
        <Button type="button" variant="ghost" size="xs" title={`Open ${what} ${number ?? ''} ${title}`.replace(/ +/g, ' ')} onClick={go} {...data}
            labelClassName={`min-w-0 whitespace-normal break-words text-left ${className === 'truncate' ? 'block truncate !whitespace-nowrap' : ''}`}
            className="h-auto min-w-0 max-w-full justify-start rounded-sm p-0 text-left text-[length:inherit] font-[inherit] text-[var(--fg-1)] hover:bg-transparent hover:text-[var(--accent)] hover:underline">{words}</Button>
    );
}
/** A Slice by its number and title: pressed, its page opens. */
export function SliceLink({ id, number, title, className }: { id: string; number: string | null; title: string; className?: string }) {
    const open = useTynnOpen();
    return <NameLink number={number} title={title} className={className} what="Slice" go={open === null ? null : () => open.slice(id, number)} data={{ 'data-slice-open': id }} />;
}
/** An issue by its number and title. */
export function IssueLink({ id, number, title }: { id: string; number: string | null; title: string }) {
    const issue = useTynnOpen()?.issue;
    return <NameLink number={number} title={title} what="issue" go={issue === undefined ? null : () => issue(id, number, title)} data={{ 'data-issue-open': id }} />;
}
