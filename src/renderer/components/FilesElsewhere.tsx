import { Button, Icon } from '@particle-academy/react-fancy';

/** The files' place in a window that has none (Tynn #1360): why, in plain words. There is nothing to type in here. */
export function FilesElsewhere({ words, onClose }: { readonly words: string; readonly onClose?: (() => void) | undefined }) {
    return (
        <section data-files-elsewhere="" className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-[var(--bg-0)]">
            <header className="flex h-[38px] shrink-0 items-center gap-2.5 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-3 text-sm">
                <span className="text-xs font-semibold">Files</span>
                <span className="ml-auto" />
                {onClose ? <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-action="close-files" aria-label="Close" title="Close" onClick={onClose}><Icon name="x" size="xs" /></Button> : null}
            </header>
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <Icon name="monitor" size="md" className="text-[var(--fg-4)]" />
                <p className="max-w-[44ch] text-sm text-[var(--fg-2)]">{words}</p>
            </div>
        </section>
    );
}
