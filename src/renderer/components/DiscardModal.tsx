import { Button, Modal } from '@particle-academy/react-fancy';

/**
 * CLOSING WHAT YOU HAVE NOT SAVED ASKS FIRST (beta.33 item 15; Genie 1 CodePanel's showPrompt "Unsaved changes — Discard?").
 * Genie 2 closed a dirty tab — and "Close all" — without a word, and the edits were gone.
 */

const base = (p: string) => p.split('/').pop() ?? p;

export function discardWords(paths: readonly string[]): string {
    return paths.length === 1 ? `${base(paths[0]!)} has unsaved edits. Discard them?` : `${paths.length} open files have unsaved edits. Discard them all?`;
}

/** Where they can be saved from the question itself (Tynn #1312). */
export function saveOrDiscardWords(paths: readonly string[]): string {
    return paths.length === 1 ? `${base(paths[0]!)} is not saved. Save it, or discard your edits?` : `${paths.map(base).join(', ')} are not saved. Save them, or discard your edits?`;
}

export interface DiscardProps {
    readonly paths: readonly string[];
    readonly onDiscard: () => void;
    readonly onCancel: () => void;
    readonly onSave?: (() => void) | undefined;
    /** One of them is being saved now, whoever asked: not to be discarded until that is answered. */
    readonly saving?: boolean | undefined;
    /** Save was pressed here. */
    readonly saved?: boolean | undefined;
    /** A save had no answer for too long: it may be on disk, or never get there. */
    readonly late?: boolean | undefined;
}

export function DiscardForm({ paths, onDiscard, onCancel, onSave, saving = false, saved = false, late = false }: DiscardProps) {
    return (
        <div data-discard-prompt="" className="flex flex-col gap-3 text-sm">
            <p>{onSave ? saveOrDiscardWords(paths) : discardWords(paths)}</p>
            {saving ? <p data-discard-saving="" role="status" className="text-xs text-[var(--fg-3)]">Saving…</p>
                : late ? <p data-discard-late="" role="status" className="text-xs text-[var(--fg-3)]">No answer yet. It may still be saved.</p> : null}
            <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" data-action="keep-editing" onClick={onCancel}>Keep editing</Button>
                <Button size="sm" color="red" data-action="discard" disabled={saving} onClick={onDiscard}>Discard</Button>
                {onSave ? <Button size="sm" color="blue" data-action="save-unsaved" loading={saving && saved} disabled={saving && saved} onClick={onSave}>Save</Button> : null}
            </div>
        </div>
    );
}

export function DiscardModal(props: DiscardProps) {
    return (
        <Modal open onClose={props.onCancel} size="sm">
            <Modal.Header>Unsaved changes</Modal.Header>
            <Modal.Body>
                <DiscardForm {...props} />
            </Modal.Body>
        </Modal>
    );
}
