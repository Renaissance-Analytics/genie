/** How many letters of a long name's end always stay. */
const END = 8;
/** From this length on a name is cut in the middle. */
const LONG = 15;

/**
 * A NAME WHOSE END STAYS (Tynn #1134). Agents of one piece of work begin alike ("storefront-release-captain", "-checker"), so a
 * name cut at its end says nothing. Here what stands before the end gives way. Read out and copied, it is the whole name.
 */
export function NameWithEnd({ name, className = '' }: { name: string; className?: string | undefined }) {
    if (name.length < LONG) return <span title={name} className={`truncate ${className}`}>{name}</span>;
    return (
        <span title={name} className={`relative flex min-w-0 ${className}`}>
            <span className="sr-only">{name}</span>
            <span aria-hidden="true" data-name-start="" className="select-none truncate">{name.slice(0, -END)}</span>
            <span aria-hidden="true" data-name-end="" className="shrink-0 select-none whitespace-pre">{name.slice(-END)}</span>
        </span>
    );
}
