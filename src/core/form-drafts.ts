/**
 * WHAT IS TYPED IN A FORM AND NOT SAVED (Tynn #1287), kept on this device until it is saved, cancelled or cleared. One set of words
 * per form, and a form is named by its workspace, by what it is, and by the record it is about: so it is never drawn in the same
 * form of another workspace, and its workspace takes it along when it is deleted. The machine it belongs to is one level up.
 *
 * A password, a code, a pass or a key is never among them (src/core/typed-text.ts names those fields).
 */
export type FormWords = Readonly<Record<string, unknown>>;

/** More than anybody types; what holds more is not written to the disk. */
export const FORM_CHARS = 1_000_000;

export const formKey = (workspaceId: string, form: string, record = ''): string => [workspaceId, form, record].map(encodeURIComponent).join('/');
export const ofWorkspace = (key: string, workspaceId: string): boolean => key.startsWith(`${encodeURIComponent(workspaceId)}/`);
export const aboutRecord = (key: string, record: string): boolean => key.endsWith(`/${encodeURIComponent(record)}`);

/** A form's words as they come from the disk or from a window; `null` when they are none. */
export function readFormWords(raw: unknown): FormWords | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || Object.keys(raw).length === 0) return null;
    return JSON.stringify(raw).length > FORM_CHARS ? null : raw as FormWords;
}

/** Every machine's forms as they were written down; what is no form's words is left out. */
export function readForms(raw: unknown): Map<string, Map<string, FormWords>> {
    const kept = new Map<string, Map<string, FormWords>>();
    for (const [host, of] of Object.entries(typeof raw === 'object' && raw !== null ? raw : {})) {
        for (const [key, one] of Object.entries(typeof of === 'object' && of !== null ? of : {})) {
            const words = readFormWords(one);
            if (words) putForm(kept, host, key, words);
        }
    }
    return kept;
}

export function putForm(forms: Map<string, Map<string, FormWords>>, host: string, key: string, words: FormWords | null): void {
    const of = forms.get(host);
    if (words) { if (of) of.set(key, words); else forms.set(host, new Map([[key, words]])); return; }
    of?.delete(key);
    if (of?.size === 0) forms.delete(host);
}

export const formsToWrite = (forms: ReadonlyMap<string, ReadonlyMap<string, FormWords>>): Record<string, Record<string, FormWords>> =>
    Object.fromEntries([...forms].map(([host, of]) => [host, Object.fromEntries(of)]));
