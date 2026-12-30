import { useLayoutEffect, useRef, type ReactNode } from 'react';

/**
 * WHAT COMES AND GOES BY ITSELF IN THE ACCOUNTS PANEL, under the signed-in account (Tynn #1591): nothing a person is about to press moves for it.
 * One that comes stands under those that are there. One that goes, or says less, keeps its place for as long as another stands under it
 * (Tynn #1643): that one has buttons. Opened again, the panel has only what there is.
 */
export function NoticePlaces({ open, notices }: { open: boolean; notices: Readonly<Record<string, ReactNode>> }) {
    /** `name` null: the notice is gone, and its place is kept. */
    const places = useRef<readonly { readonly id: number; readonly name: string | null }[]>([]), next = useRef(0);
    const tall = useRef(new Map<number, number>()), box = useRef<HTMLDivElement>(null);
    const names = Object.keys(notices).filter((n) => notices[n]);
    const were = places.current.map((p) => (p.name !== null && names.includes(p.name) ? p : { id: p.id, name: null }));
    const kept = open ? were.slice(0, were.findLastIndex((p) => p.name !== null) + 1) : were.filter((p) => p.name !== null);
    places.current = [...kept, ...names.filter((n) => !kept.some((p) => p.name === n)).map((name) => ({ id: next.current++, name }))];
    useLayoutEffect(() => {
        const slots = [...(box.current?.children ?? [])] as HTMLElement[], ids = places.current.map((p) => p.id);
        for (const id of [...tall.current.keys()]) if (!open || !ids.includes(id)) tall.current.delete(id);
        slots.forEach((slot, i) => {
            const id = ids[i]!, said = slot.firstElementChild as HTMLElement | null;
            tall.current.set(id, Math.max(tall.current.get(id) ?? 0, said?.offsetHeight ?? 0));
            slot.style.minHeight = i < slots.length - 1 ? `${tall.current.get(id)}px` : '';
        });
    });
    if (places.current.length === 0) return null;
    return <div ref={box} className="flex min-w-0 flex-col gap-3">{places.current.map((p) => <div key={p.id} data-notice-place="">{p.name === null ? null : notices[p.name]}</div>)}</div>;
}
