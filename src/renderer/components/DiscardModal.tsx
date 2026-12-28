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
    readonly saving?: boolean | undefined;
}

export function DiscardForm({ paths, onDiscard, onCancel, onSave, saving = false }: DiscardProps) {
    return (
        <div data-discard-prompt="" className="flex flex-col gap-3 text-sm">
            <p>{onSave ? saveOrDiscardWords(paths) : discardWords(paths)}</p>
            <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" data-action="keep-editing" onClick={onCancel}>Keep editing</Button>
                <Button size="sm" color="red" data-action="discard" disabled={saving} onClick={onDiscard}>Discard</Button>
                {onSave ? <Button size="sm" color="blue" data-action="save-unsaved" loading={saving} disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save'}</Button> : null}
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
