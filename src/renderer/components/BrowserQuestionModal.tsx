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
    const acts = useRef<HTMLDivElement | null>(null);
    // The dialog puts the keyboard on its first button, the header's; Enter is to say what it does.
    useEffect(() => { acts.current?.querySelector<HTMLButtonElement>('[data-browser-answer="keep"]')?.focus(); }, [question.id]);
    const keep = () => onAnswer(question.id, false);
    return (
        <Modal open onClose={keep} size="sm">
            <Modal.Header>{message}</Modal.Header>
            <Modal.Body>
                <div data-browser-question={question.id} className="flex flex-col gap-4 text-sm">
                    <p className="break-words whitespace-pre-line">{detail}</p>
                    <div ref={acts} className="flex justify-end gap-2">
                        <Button size="sm" color="red" data-browser-answer="close" onClick={() => onAnswer(question.id, true)}>{buttons[0]}</Button>
                        <Button size="sm" data-browser-answer="keep" onClick={keep}>{buttons[1]}</Button>
                    </div>
                </div>
            </Modal.Body>
        </Modal>
    );
}
