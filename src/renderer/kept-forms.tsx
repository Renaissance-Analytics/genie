import { createContext, useState } from 'react';
import type { FormWords } from '../core/form-drafts.js';

export interface FormsPort {
    load(): Promise<Record<string, Record<string, FormWords>>>;
    save(host: string, key: string, words: FormWords | null): void;
}
export interface KeptForm {
    readonly words: FormWords;
    readonly put: (name: string, value: unknown) => void;
    readonly field: <T>(name: string, start: T) => readonly [T, (to: T | ((now: T) => T)) => void];
    readonly drop: () => void;
}
export async function keepFormsWith(_device: FormsPort): Promise<void> {}
export function formsOf(_which: string): void {}
export function whenDeleted(_what: { readonly workspace: string } | { readonly record: string }): () => void { return () => {}; }
export function useKeptForm(_key: string): KeptForm {
    const [words, setWords] = useState<FormWords>({});
    return { words, put: (name, value) => setWords((w) => ({ ...w, [name]: value })), drop: () => setWords({}),
        field: <T,>(name: string, start: T) => [name in words ? words[name] as T : start, (to: T | ((now: T) => T)) => setWords((w) => ({ ...w, [name]: typeof to === 'function' ? (to as (now: T) => T)(name in w ? w[name] as T : start) : to }))] as const };
}
export interface KeptOver { readonly value: string; readonly put: (value: string) => void; readonly newer: string | null; readonly takeNewer: () => void; readonly keepMine: () => void }
export function useKeptOver(form: KeptForm, name: string, now: string): KeptOver {
    const [value, put] = form.field(name, now);
    return { value, put, newer: null, takeNewer: () => {}, keepMine: () => {} };
}
export function NewerValue(_props: { over: KeptOver }) { return null; }
export const FormsOfWorkspace = createContext('');
