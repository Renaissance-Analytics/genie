import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface Place { readonly id: number; /** null: nothing is said here any more, and the place is kept. */ readonly name: string | null }

/**
 * WHAT COMES AND GOES BY ITSELF IN THE ACCOUNTS PANEL, under the signed-in account (Tynn #1591): nothing a person is about to press moves for it.
 * One that comes stands under those that are there. For as long as another, which may have buttons, stands under it (Tynn #1643), one that goes
 * or says less keeps its place, and one that gets longer goes to the end and leaves its place empty. An empty place closes once the mouse leaves
 * the panel, in a window of another width, and with the panel.
 * `asked`: the notice the person opened a question in. It gets longer where it is.
 */
export function NoticePlaces({ open, notices, asked }: { open: boolean; notices: Readonly<Record<string, ReactNode>>; asked?: string | undefined }) {
    const places = useRef<readonly Place[]>([]), next = useRef(0), tall = useRef(new Map<number, number>()), wide = useRef(0), box = useRef<HTMLDivElement>(null);
    const [, again] = useState(0);
    const names = Object.keys(notices).filter((n) => notices[n]);
    const were = places.current.map((p) => (p.name !== null && names.includes(p.name) ? p : { id: p.id, name: null }));
    const kept = open ? were.slice(0, were.findLastIndex((p) => p.name !== null) + 1) : were.filter((p) => p.name !== null);
    places.current = [...kept, ...names.filter((n) => !kept.some((p) => p.name === n)).map((name) => ({ id: next.current++, name }))];
    /** Only what there is, each as high as it is. */
    const close = (): void => { places.current = places.current.filter((p) => p.name !== null); tall.current.clear(); again((n) => n + 1); };
    const any = places.current.length > 0;
    useEffect(() => {
        const panel = open && any ? box.current?.closest('[role="dialog"]') : null;
        panel?.addEventListener('pointerleave', close);
        return () => panel?.removeEventListener('pointerleave', close);
    }, [open, any]);
    useLayoutEffect(() => {
        const slots = [...(box.current?.children ?? [])] as HTMLElement[], here = places.current, width = box.current?.offsetWidth ?? 0;
        // In another width every notice has another height: that is the window, not the news.
        if (!open || width !== wide.current) tall.current.clear();
        if (width !== wide.current && here.some((p) => p.name === null)) { wide.current = width; close(); return; }
        wide.current = width;
        const longer: Place[] = [];
        here.forEach((p, i) => {
            const was = tall.current.get(p.id), now = (slots[i]!.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0;
            if (was !== undefined && now > was + 1 && i < here.length - 1 && p.name !== asked) longer.push(p);
            else tall.current.set(p.id, Math.max(was ?? 0, now));
        });
        if (longer.length > 0) {
            // It keeps its id, so what is under way in it goes on; the place it leaves gets one of its own, as high as it was.
            places.current = [...here.map((p) => {
                if (!longer.includes(p)) return p;
                const empty = { id: next.current++, name: null };
                tall.current.set(empty.id, tall.current.get(p.id)!); tall.current.delete(p.id);
                return empty;
            }), ...longer];
            again((n) => n + 1);
            return;
        }
        here.forEach((p, i) => { slots[i]!.style.minHeight = i < here.length - 1 ? `${tall.current.get(p.id)}px` : ''; });
    });
    if (places.current.length === 0) return null;
    return <div ref={box} className="flex min-w-0 flex-col gap-3">{places.current.map((p) => <div key={p.id} data-notice-place="">{p.name === null ? null : notices[p.name]}</div>)}</div>;
}
