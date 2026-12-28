import type { DeckItem } from './deck.js';
import type { QuestionDraft } from './question-drafts.js';
import { QUESTION_IMAGE_LIMITS, type QuestionImageDraft } from './question-images.js';

/**
 * A DRAFT AS IT CAME FROM SOMEWHERE ELSE (Tynn #1250): over a window's channel, or from the file it was kept in. Read field by
 * field: what is not a draft's is left out, and a question that cannot be drawn is left out of a draft whose words are
 * still good. PURE.
 */
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : '')) : []);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether a question read back can be drawn: its words, and options with a label each. */
function drawable(v: unknown): boolean {
    return isObject(v) && typeof v.header === 'string' && typeof v.question === 'string' && Array.isArray(v.options) && v.options.every((o) => isObject(o) && typeof o.label === 'string');
}

/** The question a draft was written on, when it is that question's and can be drawn. */
function readItem(id: string, raw: unknown): DeckItem | null {
    if (!isObject(raw) || raw.id !== id || typeof raw.title !== 'string' || typeof raw.at !== 'number' || !isObject(raw.answer)) return null;
    const { kind, questions } = raw.answer;
    return kind === 'form' && Array.isArray(questions) && questions.every(drawable) ? (raw as unknown as DeckItem) : null;
}

function readImages(raw: readonly unknown[]): QuestionImageDraft[] {
    return raw.filter((v): v is QuestionImageDraft => isObject(v) && Number.isInteger(v.question) && typeof v.name === 'string' && v.bytes instanceof Uint8Array)
        .slice(0, QUESTION_IMAGE_LIMITS.count)
        .map(({ question, name, bytes }) => ({ question, name, bytes }));
}

/** The draft of the question `id`; `null` = this is not one. No images said = no `images`: the ones kept stay (QuestionDraft). */
export function readQuestionDraft(id: string, raw: unknown): QuestionDraft | null {
    if (!isObject(raw) || !Array.isArray(raw.selections)) return null;
    const item = readItem(id, raw.item);
    const gone = Array.isArray(raw.gone) ? raw.gone.filter(isObject).map((g) => ({ header: String(g.header ?? ''), label: String(g.label ?? '') })) : null;
    const left = Array.isArray(raw.left) ? raw.left.filter(isObject).map((l) => ({ header: String(l.header ?? ''), picks: strings(l.picks), note: String(l.note ?? '') })) : null;
    return {
        selections: raw.selections.map((s) => (Array.isArray(s) ? s.map(String) : [])),
        notes: strings(raw.notes),
        revision: typeof raw.revision === 'number' && Number.isFinite(raw.revision) ? raw.revision : 0,
        ...(item ? { item } : {}),
        ...(raw.held === true ? { held: true as const } : {}),
        ...(gone && gone.length > 0 ? { gone } : {}),
        ...(left && left.length > 0 ? { left } : {}),
        ...(Array.isArray(raw.images) ? { images: readImages(raw.images) } : {}),
    };
}

/** The same draft under another id: another machine's question is shown under an id made for the window that drives it. */
export function draftAs(id: string, draft: QuestionDraft): QuestionDraft {
    return draft.item && draft.item.id !== id ? { ...draft, item: { ...draft.item, id } } : draft;
}
