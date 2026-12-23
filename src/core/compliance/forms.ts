import type { Form } from './types.js';
import { realDay } from './validate.js';

/**
 * WHAT A FLOW OR A PERSON FILLED IN, held to its form (Tynn #507), pure. What is wrong is refused; what is open is named,
 * so that a report shows its gaps. Whether an answer is true is not looked at here.
 */

/** A form's answers by the key of the field: a list for a list, one text for the rest. */
export type Filled = Readonly<Record<string, string | readonly string[]>>;

export interface FilledCheck {
    readonly wrong: readonly { readonly key: string; readonly says: string }[];
    /** Fields that must be filled and are not, those only a person can fill among them. */
    readonly open: readonly string[];
}

const isAnswer = (value: unknown): value is string | readonly string[] => typeof value === 'string' || (Array.isArray(value) && value.every((v) => typeof v === 'string'));
const blank = (value: string | readonly string[]): boolean => (typeof value === 'string' ? value.trim() === '' : value.every((v) => v.trim() === ''));

/** `filled` can be an agent's JSON, whatever its type says: what is no text or list of texts is wrong, and nothing throws. */
export function checkFilled(form: Form, filled: Filled, by: 'flow' | 'person'): FilledCheck {
    const given: unknown = filled;
    const wrong: { key: string; says: string }[] = [];
    const isForm = typeof given === 'object' && given !== null && !Array.isArray(given);
    if (!isForm) wrong.push({ key: form.id, says: 'the answers are asked for by the key of each field' });
    const answers = new Map<string, unknown>(isForm ? Object.entries(given) : []);
    for (const [key, value] of answers) {
        const field = form.fields.find((f) => f.key === key);
        if (field === undefined) wrong.push({ key, says: `${form.id} has no such field` });
        else if (value === undefined) continue;
        else if (!isAnswer(value)) wrong.push({ key, says: field.type === 'list' ? 'a list of texts is asked for' : 'one text is asked for' });
        else if (blank(value)) continue;
        else if (field.person_only && by === 'flow') wrong.push({ key, says: 'only a person can say this: leave it open' });
        else if ((field.type === 'list') !== (typeof value !== 'string')) wrong.push({ key, says: field.type === 'list' ? 'a list is asked for' : 'one text is asked for' });
        else if (field.type === 'date' && !realDay(value)) wrong.push({ key, says: 'not a day (YYYY-MM-DD)' });
        else if (field.type === 'choice' && !field.options.some((o) => o === value)) wrong.push({ key, says: `not one of: ${field.options.join(', ')}` });
    }
    const isOpen = (key: string): boolean => { const value = answers.get(key); return value === undefined || (isAnswer(value) && blank(value)); };
    return { wrong, open: form.fields.filter((f) => f.required && isOpen(f.key)).map((f) => f.key) };
}
