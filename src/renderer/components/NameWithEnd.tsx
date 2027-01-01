import { useEffect, useRef, useState } from 'react';

/** How many letters of a long name's end always stay. */
const END = 8;
/** From this length on a name is cut in the middle. */
const LONG = 15;

/** What is left of a long name's start in this room, up to the last letter that fits; its end stands right behind it. */
export function cutInMiddle(name: string, room: number, widthOf: (words: string) => number): string {
    if (widthOf(name) <= room) return name.slice(0, -END);
    const end = name.slice(-END);
    let start = name.slice(0, -END);
    while (start !== '' && widthOf(`${start}…${end}`) > room) start = start.slice(0, -1);
    return `${start}…`;
}

let ruler: CanvasRenderingContext2D | null = null;
function widthIn(font: string): ((words: string) => number) | null {
    ruler ??= document.createElement('canvas').getContext('2d');
    if (ruler === null) return null;
    const at = ruler;
    return (words) => { at.font = font; return at.measureText(words).width; };
}

/**
 * A NAME WHOSE END STAYS (Tynn #1134). Agents of one piece of work begin alike ("storefront-release-captain", "-checker"), so a
 * name cut at its end says nothing. Here what stands before the end gives way. Read out and copied, it is the whole name.
 * The style sheet's own ellipsis leaves up to a letter of room behind it, a hole in the middle of a name, so the letters that fit are counted.
 */
export function NameWithEnd({ name, className = '' }: { name: string; className?: string | undefined }) {
    const box = useRef<HTMLSpanElement>(null), long = name.length >= LONG;
    const [start, setStart] = useState<{ readonly of: string; readonly left: string } | null>(null);
    useEffect(() => {
        const el = box.current;
        if (!long || !el || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver((entries) => {
            const room = entries[0]?.contentRect.width, widthOf = widthIn(getComputedStyle(el).font);
            if (!room || widthOf === null) return;
            const left = cutInMiddle(name, room + 0.5, widthOf); // a box as wide as its words may be given a fraction less
            setStart((was) => (was?.of === name && was.left === left ? was : { of: name, left }));
        });
        observer.observe(el);
        return () => { observer.disconnect(); };
    }, [name, long]);
    if (!long) return <span title={name} className={`truncate ${className}`}>{name}</span>;
    const counted = start?.of === name ? start.left : null;
    return (
        // It is as wide as the whole name wants to be (the one before it, never seen), so that more room is noticed when there is some.
        <span ref={box} title={name} className={`relative grid min-w-0 grid-cols-[minmax(0,1fr)] overflow-hidden before:invisible before:h-0 before:overflow-hidden before:whitespace-pre before:[grid-area:1/1] before:content-[attr(title)] ${className}`}>
            <span className="sr-only">{name}</span>
            <span aria-hidden="true" className="flex min-w-0 select-none [grid-area:1/1]">
                <span data-name-start="" className={counted === null ? 'truncate' : 'shrink-0 whitespace-pre'}>{counted ?? name.slice(0, -END)}</span>
                <span data-name-end="" className="shrink-0 whitespace-pre">{name.slice(-END)}</span>
            </span>
        </span>
    );
}
