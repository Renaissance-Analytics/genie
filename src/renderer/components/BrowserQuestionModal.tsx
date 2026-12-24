import { Button, Modal } from '@particle-academy/react-fancy';
import { useEffect, useRef } from 'react';
import { closePagesQuestion } from '../../core/browser-machines.js';
import type { BrowserQuestion } from '../../main/genie-browser-window.js';

/**
 * CLOSE THE PAGES OF A MACHINE THE PERSON LEFT, when text they typed there is not saved (Tynn #1078)? Drawn by the browser
 * window: a box of the desktop came up behind it on Hyprland. Escape, Enter and a click beside it keep the pages.
 */
export function BrowserQuestionModal({ question, onAnswer }: { question: BrowserQuestion; onAnswer: (id: number, close: boolean) => void }) {
    const { message, detail, buttons } = closePagesQuestion(question.name, question.pages);
    const keep = () => onAnswer(question.id, false);
    return (
        <Modal open onClose={keep} size="sm">
            <Modal.Header>{message}</Modal.Header>
            <Modal.Body>
                <div data-browser-question={question.id} className="flex flex-col gap-4 text-sm">
                    <p className="break-words whitespace-pre-line">{detail}</p>
                    <Answers key={question.id} buttons={buttons} onClose={() => onAnswer(question.id, true)} onKeep={keep} />
                </div>
            </Modal.Body>
        </Modal>
    );
}

/** Its own component, mounted with the dialog's content, which is not on the page yet when the dialog itself is. */
function Answers({ buttons, onClose, onKeep }: { buttons: readonly [string, string]; onClose: () => void; onKeep: () => void }) {
    const row = useRef<HTMLDivElement | null>(null);
    // The dialog then puts the keyboard on its first button, the header's. After it, so that Enter says what it does.
    useEffect(() => {
        const after = setTimeout(() => { row.current?.querySelector<HTMLButtonElement>('[data-browser-answer="keep"]')?.focus({ preventScroll: true }); }, 0);
        return () => clearTimeout(after);
    }, []);
    return (
        <div ref={row} className="flex justify-end gap-2">
            <Button size="sm" color="red" data-browser-answer="close" onClick={onClose}>{buttons[0]}</Button>
            <Button size="sm" data-browser-answer="keep" onClick={onKeep}>{buttons[1]}</Button>
        </div>
    );
}
