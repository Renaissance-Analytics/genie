/**
 * A FILE'S PATH ON ONE LINE (Tynn #1306): the folder gives way to its end, the name does not. Only a name longer than the whole
 * line goes on to a second one. Its parent is a `flex` with a width.
 */
export function FilePath({ text, nameAt }: { text: string; nameAt: number }) {
    return (
        <>
            {nameAt > 0 ? <span data-folder="" className="min-w-0 truncate">{text.slice(0, nameAt)}</span> : null}
            <span data-file="" className="max-w-full shrink-0 whitespace-normal [overflow-wrap:anywhere]">{text.slice(nameAt)}</span>
        </>
    );
}
