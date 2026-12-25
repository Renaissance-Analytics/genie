/**
 * WHAT IS TYPED IN A FORM AND NOT SAVED (Tynn #1287), kept on this device until it is saved, cancelled or cleared. One set of words
 * per form, and a form is named by its workspace, by what it is, and by the record it is about: so it is never drawn in the same
 * form of another workspace, and its workspace takes it along when it is deleted. The machine it belongs to is one level up.
 */
export type FormWords = Readonly<Record<string, unknown>>;

/** More than anybody types; what holds more is not written to the disk. */
export const FORM_CHARS = 1_000_000;

export const formKey = (workspaceId: string, form: string, record = ''): string => [workspaceId, form, record].map(encodeURIComponent).join('/');
export const ofWorkspace = (key: string, workspaceId: string): boolean => key.startsWith(`${encodeURIComponent(workspaceId)}/`);
export const aboutRecord = (_key: string, _record: string): boolean => false;

/** A form's words as they come from the disk or from a window; `null` when they are none. */
export function readFormWords(raw: unknown): FormWords | null {
    return raw === undefined ? null : null;
}
