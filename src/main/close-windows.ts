import type { CloseAnswer, ClosePorts, CloseQuestionWords } from '../core/close-question.js';
import type { AskedOfWindow } from '../core/unsaved-files.js';
import type { UnsavedShelf } from '../core/unsaved-shelf.js';

export interface AskedWindow { readonly id: number; send(channel: string, ...args: unknown[]): void }
export class AskWindows {
    constructor(_windows: () => readonly AskedWindow[]) {}
    ask(_window: number, _what: AskedOfWindow, _ms: number): Promise<unknown> { return Promise.resolve('saved'); }
    answered(_window: number, _id: unknown, _value: unknown): void {}
}
export interface MessageBox { (options: { cancelId: number; signal: AbortSignal; title: string; message: string; detail: string; buttons: string[] }): Promise<{ readonly response: number }> }
export const askInDialog = (_show: MessageBox, _words: CloseQuestionWords, _signal: AbortSignal): Promise<CloseAnswer> => Promise.resolve('close');
export const closePorts = (_input: { windows: AskWindows; shelf: UnsavedShelf; show: MessageBox; notSaved: (words: string) => void; log: (line: string) => void }): ClosePorts => ({});
