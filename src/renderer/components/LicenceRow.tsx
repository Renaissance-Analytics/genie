import { Button, Modal } from '@particle-academy/react-fancy';
import { useState } from 'react';
import licence from '../../../LICENSE?raw';
import notices from '../../../NOTICE?raw';

const FILES = { licence: { title: 'Licence', text: licence }, notices: { title: 'Notices', text: notices } } as const;

/**
 * GENIE'S LICENCE AND NOTICES (Tynn #1202), last on Settings → General. The two files this build was made with, the same
 * that are installed beside it, opened in Genie: neither has an ending a system would know how to open.
 */
export function LicenceRow() {
    const [open, setOpen] = useState<keyof typeof FILES | null>(null);
    const close = () => setOpen(null);
    return (
        <div data-licence-row="" className="flex items-center gap-4 px-6 py-4">
            <div className="min-w-0 flex-1">
                <h2 className="text-sm font-semibold">Licence and notices</h2>
                <p className="text-xs text-[var(--fg-3)]">The terms you use Genie under, and the licences of the parts others made.</p>
            </div>
            <Button data-action="show-licence" size="sm" onClick={() => setOpen('licence')}>Licence</Button>
            <Button data-action="show-notices" size="sm" onClick={() => setOpen('notices')}>Notices</Button>
            {open ? (
                <Modal open onClose={close} size="lg">
                    <Modal.Header>{FILES[open].title}</Modal.Header>
                    <Modal.Body>
                        <div className="flex flex-col gap-4">
                            <pre data-licence-text={open} className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-[var(--fg-2)]">{FILES[open].text}</pre>
                            <div className="flex justify-end">
                                <Button size="sm" data-action="licence-close" onClick={close}>Close</Button>
                            </div>
                        </div>
                    </Modal.Body>
                </Modal>
            ) : null}
        </div>
    );
}
