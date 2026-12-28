import type { LostEdit } from './unsaved-shelf.js';

/** THE QUESTION BEFORE GENIE CLOSES (Tynn #1360): nothing is asked yet. */
export type CloseAnswer = 'save' | 'close' | 'cancel';
export interface CloseTimes { readonly handOverMs: number; readonly answerMs: number | null; readonly saveMs: number }
export const WHEN_THE_PERSON_CLOSES: CloseTimes = { handOverMs: 3_000, answerMs: null, saveMs: 20_000 };
export const WHEN_THE_LAUNCHER_CLOSES: CloseTimes = { handOverMs: 1_500, answerMs: 8_000, saveMs: 3_500 };
export const WHEN_AN_UPDATE_CLOSES: CloseTimes = { handOverMs: 1_500, answerMs: 12_000, saveMs: 4_000 };
export interface CloseQuestionWords { readonly title: string; readonly message: string; readonly detail: string; readonly buttons: readonly string[] }
export const answerOf = (_button: number): CloseAnswer => 'close';
export const closeQuestion = (_lost: readonly LostEdit[], _answerMs: number | null): CloseQuestionWords => ({ title: '', message: '', detail: '', buttons: [] });
export type ClosePorts = object;
export class CloseQuestion {
    constructor(_ports: ClosePorts) {}
    needed(_which?: (edit: LostEdit) => boolean): boolean { return false; }
    mayClose(_times: CloseTimes, _which?: (edit: LostEdit) => boolean): Promise<boolean> { return Promise.resolve(true); }
    stays(): void {}
    force(): void {}
}
