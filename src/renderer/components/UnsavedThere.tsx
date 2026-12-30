import { Button, Modal } from '@particle-academy/react-fancy';
import { unsavedThereWords } from '../../core/update-unsaved.js';
import { HostButton } from './HostButton.js';

/**
 * AN UPDATE HELD BACK (Tynn #1360): windows on that computer have edits that are only in memory. Said where the update was pressed, with
 * the two ways on.
 */
export type UpdateAnswer = 'anyway' | 'cancel';

export function UnsavedThere({ files, onAnswer }: { readonly files: number; readonly onAnswer: (answer: UpdateAnswer) => unknown }) {
    return (
        <span data-unsaved-there={files} role="alert" className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-[12px] text-[var(--fg-1)]">
            <span className="min-w-0 flex-1 basis-56">{unsavedThereWords(files)}</span>
            <HostButton action="update.install" type="button" size="xs" data-action="update-anyway" run={() => onAnswer('anyway')}>Update anyway</HostButton>
            <Button type="button" size="xs" variant="ghost" data-action="cancel-update" onClick={() => { onAnswer('cancel'); }}>Cancel</Button>
        </span>
    );
}

/** The same over the window, where the button that was pressed is not there any more. */
export function UnsavedThereModal({ files, onAnswer }: { readonly files: number; readonly onAnswer: (answer: UpdateAnswer) => unknown }) {
    return (
        <Modal open onClose={() => { onAnswer('cancel'); }} size="sm">
            <Modal.Header>Unsaved changes</Modal.Header>
            <Modal.Body><UnsavedThere files={files} onAnswer={onAnswer} /></Modal.Body>
        </Modal>
    );
}
