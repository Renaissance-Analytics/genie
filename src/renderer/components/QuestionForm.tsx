import { Button, ContentRenderer } from '@particle-academy/react-fancy';
import { OptionVisual, QuestionGallery } from './QuestionVisuals.js';
import { genieClipboardWriter } from '../clipboard.js';
import { CONTAINED_PROSE } from '../prose-contain.js';
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import type { DeckItem } from '../../core/deck.js';
import { toggleChoice, unansweredCount } from '../../core/deck-resolve.js';
import type { QuestionDraft } from '../../core/question-drafts.js';
import { imageTypeOf } from '../../core/prompt-content.js';
import { QUESTION_IMAGE_COUNT_REFUSAL, QUESTION_IMAGE_LIMITS, questionImageRefusal, type QuestionImageDraft } from '../../core/question-images.js';

/**
 * ONE AGENT'S QUESTIONS, AS A FORM (§6.3): each question with its options (radio, or checkboxes for multi-select) and ITS
 * OWN note right under them — Genie 1's FTQ, which the owner asked for back (2026-10-14: "I should have a note section for
 * every question asked and this automatically provided"). A question is answered by an option OR a note; the Answer button
 * stays disabled until every question is, and the line beside it says how many still need one (the owner: "I had to give
 * an answer to every question or I couldn't submit … That was not obvious due to the button being enabled"). A refusal
 * from main is said beside the buttons, where the person clicked — never only at the top of a scrolled window. The Deck
 * shows it in place; the question window shows it the moment an agent asks — one component, so the two never differ.
 *
 * ## It is READ before it is answered
 *
 * The owner, 2026-10-15, on the Deck: "I can't read this." The question is prose an agent wrote in Markdown, so it is
 * rendered (ContentRenderer), in the sans face at 13px with room between lines, at a reading width — never monospace,
 * never cut off. The options read at the same size as the question. The header chip labels a question among several; a
 * surface whose title already IS the one header (the Deck) leaves it out.
 *
 * ## Dismiss
 *
 * Beside Answer: the question is put aside WITHOUT an answer and its agent is told so (attention-store.ts) — with the
 * notes written in the form, so a person can say why, or what to do instead (the owner, 2026-10-15: "I NEED THE ABILITY TO
 * ADD NOTES TO ANY AND ALL QUESTIONS"). A note is never required to dismiss. Offered only where the surface wires it.
 *
 * ## The draft outlives the form
 *
 * `initial` starts it and `onDraft` hears every change, so a surface that shows several questions (the question window's
 * queue) keeps each one's draft by question id and hands it back when the person returns to it — nothing typed is lost
 * to another agent's question arriving, or to looking at another question (the owner, 2026-10-15).
 */
// The draft is the question's, not the form's (core/question-drafts.ts): the question window keeps one per question id.
export type { QuestionDraft };

export interface QuestionFormProps {
    readonly item: DeckItem;
    /** The item being sent: its submit is disabled meanwhile. */
    readonly answering: string | null;
    /** `images` only when the person added some (Tynn #1105): each pasted or dropped image, its bytes and its question. */
    readonly onSubmit: (selections: string[][], notes: string[], images?: QuestionImageDraft[]) => void;
    /** "Later" in the question window (the question stays in the Deck). Absent = no such button (the Deck's form is always open). */
    readonly onCancel?: (() => void) | undefined;
    readonly cancelLabel?: string;
    /** The key that does what the cancel button does (the FTQ window's Esc is Later); named in its title. */
    readonly cancelKey?: string | undefined;
    /** Dismiss without an answer, with the notes written so far (one per question); absent = not offered here. */
    readonly onDismiss?: ((notes: string[]) => void) | undefined;
    /** Why main refused the last answer — said beside the buttons. */
    readonly refusal?: string | null;
    /** A starting draft (tests render a filled-in form with it). */
    readonly initial?: QuestionDraft;
    /** Show each question's header chip. The Deck hides it for a single question: the row's title is that header. */
    readonly showHeaders?: boolean;
    /** The Deck's overlay full (Tynn #1019): the form uses the room instead of its reading column. */
    readonly wide?: boolean;
    /**
     * The question window (Tynn #1104): the form is as wide as the window at ANY size — resized by hand, maximized by the
     * OS or by Genie's own Maximize. A reading column floating in a big window, or one wider than a small window, is what
     * the owner saw. The Deck keeps its column (`wide`): there the form sits beside the rest of the Dashboard.
     */
    readonly fill?: boolean;
    /** Every change to the draft (an option picked or cleared, a note written), as the whole draft. */
    readonly onDraft?: ((draft: QuestionDraft) => void) | undefined;
    /** The answer button's words: "Answer anyway" for a question whose agent no longer waits (Tynn #1085). */
    readonly submitLabel?: string;
}

export function QuestionForm({ item, answering, onSubmit, onCancel, cancelLabel = 'Cancel', cancelKey, onDismiss, refusal = null, initial, showHeaders = true, onDraft, wide = false, fill = false, submitLabel = 'Answer' }: QuestionFormProps) {
    const questions = item.answer.kind === 'form' ? (item.answer.questions ?? null) : null;
    const count = questions?.length ?? 0;
    const [selections, setSelections] = useState<string[][]>(() => Array.from({ length: count }, (_, i) => [...(initial?.selections[i] ?? [])]));
    const [notes, setNotes] = useState<string[]>(() => Array.from({ length: count }, (_, i) => initial?.notes[i] ?? ''));
    // IMAGES IN THE NOTES (Tynn #1105): pasted (Ctrl/Cmd+V) or dropped onto a question's note, shown as thumbnails until
    // sent. Checked here by their BYTES (core/question-images.ts) so a refusal is said at once; the host checks again.
    const [images, setImages] = useState<Array<QuestionImageDraft & { readonly key: number; readonly url: string }>>([]);
    const [imageRefusal, setImageRefusal] = useState<{ question: number; reason: string } | null>(null);
    const held = useRef<typeof images>([]);
    const nextKey = useRef(0);
    held.current = images;
    useEffect(() => () => { for (const image of held.current) URL.revokeObjectURL?.(image.url); }, []);
    if (!questions) return null;

    /** Files from a paste or a drop: the clipboard's or the drag's files, or its file items. */
    const filesOf = (data: DataTransfer | null | undefined): File[] => {
        const files = Array.from(data?.files ?? []);
        if (files.length > 0) return files;
        return Array.from(data?.items ?? []).filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f): f is File => f !== null);
    };
    /** Each file in turn: refused in words (the count, its size, not an image by its bytes), or kept with a thumbnail. */
    const addImages = async (question: number, files: readonly File[]) => {
        for (const file of files) {
            const name = file.name || 'The pasted image';
            if (held.current.length >= QUESTION_IMAGE_LIMITS.count) { setImageRefusal({ question, reason: QUESTION_IMAGE_COUNT_REFUSAL }); return; }
            // Over the cap is refused before it is read: a large file is never loaded into the window.
            if (file.size > QUESTION_IMAGE_LIMITS.maxBytes) { setImageRefusal({ question, reason: `${name} is larger than 5 MB; send a smaller image.` }); continue; }
            const bytes = new Uint8Array(await file.arrayBuffer());
            const refusal = questionImageRefusal(bytes, name);
            if (refusal) { setImageRefusal({ question, reason: refusal }); continue; }
            const url = URL.createObjectURL(new Blob([bytes], { type: imageTypeOf(bytes) ?? 'application/octet-stream' }));
            const image = { key: nextKey.current++, question, name, bytes, url };
            held.current = [...held.current, image];
            setImages(held.current);
            setImageRefusal(null);
        }
    };
    const removeImage = (key: number) => {
        const gone = held.current.find((x) => x.key === key);
        if (gone) URL.revokeObjectURL?.(gone.url);
        held.current = held.current.filter((x) => x.key !== key);
        setImages(held.current);
        setImageRefusal(null);
    };
    const onPaste = (question: number, e: ClipboardEvent<HTMLTextAreaElement>) => {
        const files = filesOf(e.clipboardData);
        if (files.length === 0) return; // Text: the textarea's own paste.
        e.preventDefault();
        void addImages(question, files);
    };
    const onDragOver = (e: DragEvent<HTMLDivElement>) => {
        if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
    };
    const onDrop = (question: number, e: DragEvent<HTMLDivElement>) => {
        const files = filesOf(e.dataTransfer);
        if (files.length === 0) return;
        e.preventDefault();
        void addImages(question, files);
    };

    const remaining = unansweredCount(count, selections, notes);
    const sending = answering === item.id;
    // Computed from this render's values (one change per event), so the draft handed to `onDraft` is exactly what is shown.
    // Genie 1's toggle (core/deck-resolve.ts `toggleChoice`): a picked option clicked again clears.
    const pick = (i: number, label: string, multi: boolean) => {
        const next = selections.map((s, j) => (j !== i ? s : toggleChoice(s, label, multi)));
        setSelections(next);
        onDraft?.({ selections: next, notes });
    };
    const write = (i: number, text: string) => {
        const next = notes.map((n, j) => (j === i ? text : n));
        setNotes(next);
        onDraft?.({ selections, notes: next });
    };
    // Arrows move between a question's cards, wrapping; Home and End go to the first and the last (Tynn #646).
    const moveFocus = (e: KeyboardEvent<HTMLDivElement>) => {
        const cards = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-question-option]')];
        const at = cards.indexOf(document.activeElement as HTMLButtonElement);
        if (at < 0) return;
        const next = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (at + 1) % cards.length
            : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (at - 1 + cards.length) % cards.length
                : e.key === 'Home' ? 0 : e.key === 'End' ? cards.length - 1 : -1;
        if (next < 0) return;
        e.preventDefault();
        cards[next]!.focus({ preventScroll: true });
    };
    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (remaining > 0 || sending) return;
        const sent = images.map(({ question, name, bytes }) => ({ question, name, bytes }));
        if (sent.length > 0) onSubmit(selections.map((s) => [...s]), [...notes], sent);
        else onSubmit(selections.map((s) => [...s]), [...notes]);
    };
    return (
        <form data-deck-form={item.id} onSubmit={submit} className={`flex min-w-0 ${fill ? 'w-full' : wide ? 'max-w-[160ch]' : 'max-w-[72ch]'} flex-col gap-4 font-sans text-[13px]`}>
            {questions.map((q, i) => (
                <fieldset key={i} data-deck-question={i} className="flex min-w-0 flex-col gap-2">
                    {showHeaders ? (
                        <legend className="mb-1 w-full">
                            <span data-question-header={i} className="rounded-sm bg-[var(--bg-3)] px-1.5 py-px text-[11px] font-semibold uppercase tracking-wide text-[var(--fg-3)]">{q.header}</span>
                        </legend>
                    ) : null}
                    {/* The question is Markdown (§6.3): agents write bold, lists and links into it. Prose: sans, 13px, 1.6. */}
                    <div data-question-text={i} className="min-w-0 [overflow-wrap:anywhere]">
                        <ContentRenderer clipboardWriter={genieClipboardWriter} value={q.question} format="markdown" lineSpacing={1.6} className={`font-sans text-[13px] text-[var(--fg-1)] ${CONTAINED_PROSE}`} />
                    </div>
                    {/* What the agent attached to look at while deciding (Tynn #835): the ArtBoard's own previews, with full screen. */}
                    <QuestionGallery question={q} index={i} />
                    {/* OPTIONS AS CARDS (Tynn #646): one column, every card as wide as the question; the title bold on its own line,
                        broken only between words; the description under it, muted. A radio (one choice) or a check (several)
                        fills when picked, with the accent border and background; a hover is a light tint, never the picked look.
                        Every colour is given for dark mode too: Fancy's Button brings its own dark background, border and hover,
                        and in Genie's dark theme they covered the picked look (a likely cause of "I can't tell what is selected").
                        Still Genie 1's TOGGLE (a picked option pressed again clears; a radio could not be unpicked). Arrows move
                        between the cards, Space and Enter press one, and only one card per question takes Tab. */}
                    <div role="group" aria-label={q.header} onKeyDown={moveFocus} className="flex w-full min-w-0 flex-col gap-1.5">
                        {q.options.map((o, k) => {
                            const picked = selections[i] ?? [];
                            const on = picked.includes(o.label);
                            const multi = q.multiSelect === true;
                            // The one Tab stop: the first picked card, else the first.
                            const stop = picked.length > 0 ? on && q.options.findIndex((x) => picked.includes(x.label)) === k : k === 0;
                            return (
                                <Button size="sm" labelClassName="contents"
                                    key={o.label}
                                    type="button"
                                    data-question-option={o.label}
                                    data-select={multi ? 'multi' : 'single'}
                                    aria-pressed={on}
                                    tabIndex={stop ? 0 : -1}
                                    onClick={() => pick(i, o.label, multi)}
                                    className={`flex h-auto w-full min-w-0 items-start justify-start gap-2.5 rounded-lg border px-3 py-2 text-left font-normal outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-1 ${on ? 'border-[var(--primary)] bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-[var(--fg-1)] dark:border-[var(--primary)] dark:bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] dark:text-[var(--fg-1)] hover:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)] dark:hover:bg-[color-mix(in_srgb,var(--primary)_18%,transparent)]' : 'border-[var(--border-1)] bg-transparent text-[var(--fg-1)] dark:border-[var(--border-1)] dark:bg-transparent dark:text-[var(--fg-1)] hover:bg-[var(--bg-2)] dark:hover:bg-[var(--bg-2)] hover:border-[var(--border-1)] dark:hover:border-[var(--border-1)]'}`}
                                >
                                    <span
                                        aria-hidden="true"
                                        data-option-indicator={multi ? 'checkbox' : 'radio'}
                                        data-on={on ? 'true' : 'false'}
                                        className={`mt-0.5 flex size-4 shrink-0 items-center justify-center border-2 ${multi ? 'rounded-[4px]' : 'rounded-full'} ${on ? 'border-[var(--primary)] bg-[var(--primary)] text-white' : 'border-[var(--fg-4)] bg-transparent'}`}
                                    >
                                        {on ? (multi ? <svg viewBox="0 0 12 12" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2"><path d="M2.5 6.2 5 8.6 9.5 3.6" /></svg> : <span className="size-1.5 rounded-full bg-white" />) : null}
                                    </span>
                                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span data-option-title="" className="block break-normal text-[13px] font-semibold leading-snug">{o.label}</span>
                                        {o.description ? <span data-option-description="" className="block break-normal text-[12px] leading-snug text-[var(--fg-3)]">{o.description}</span> : null}
                                        {/* Pick a mockup (Tynn #835): an option that IS a visual shows it; the card is still the choice. */}
                                        {o.visual ? <OptionVisual visual={o.visual} /> : null}
                                    </span>
                                </Button>
                            );
                        })}
                    </div>
                    {/* This question's own note (§6.3; Genie 1's FTQ had one per question). A note alone answers it. */}
                    {/* Images go in the note too (Tynn #1105): pasted or dropped here, removable until sent; the limits said under it. */}
                    <div data-question-note-drop={i} onDragOver={onDragOver} onDrop={(e) => onDrop(i, e)} className="flex min-w-0 flex-col gap-1.5">
                        <textarea
                            name={`note${i}`}
                            data-deck-note={item.id}
                            data-question-note={i}
                            rows={2}
                            value={notes[i] ?? ''}
                            onChange={(e) => write(i, e.currentTarget.value)}
                            onPaste={(e) => onPaste(i, e)}
                            placeholder="Add a note (optional if you picked an option)"
                            className="rounded-md border border-[var(--border-1)] bg-transparent px-2 py-1 font-sans text-[13px]"
                        />
                        {images.some((x) => x.question === i) ? (
                            <div data-question-note-images={i} className="flex flex-wrap gap-2">
                                {images.filter((x) => x.question === i).map((x, k) => (
                                    <figure key={x.key} data-question-note-image={k} className="relative m-0 size-20 overflow-hidden rounded-md border border-[var(--border-1)] bg-[var(--bg-1)]">
                                        <img src={x.url} alt={x.name} title={x.name} className="size-full object-cover" />
                                        <Button size="xs" type="button" data-action="question-note-image-remove" aria-label={`Remove ${x.name}`} title={`Remove ${x.name}`} onClick={() => removeImage(x.key)} className="absolute right-0.5 top-0.5 rounded-full border border-[var(--border-1)] bg-[var(--bg-0)] px-1.5 py-0 text-[11px] leading-5 text-[var(--fg-1)] hover:bg-[var(--bg-2)]">✕</Button>
                                    </figure>
                                ))}
                            </div>
                        ) : null}
                        {imageRefusal?.question === i ? <p role="alert" data-question-note-image-refusal={i} className="m-0 text-[11px] text-[var(--danger)]">{imageRefusal.reason}</p> : null}
                        <p data-question-note-image-limits={i} className="m-0 text-[11px] text-[var(--fg-3)]">{`Paste or drop images into the note: ${QUESTION_IMAGE_LIMITS.text}`}</p>
                    </div>
                </fieldset>
            ))}
            <div className="flex flex-wrap items-center gap-2">
                <Button size="xs" type="submit" data-action="deck-submit" loading={sending} disabled={sending || remaining > 0} className="rounded-lg border border-[var(--primary-hover)] bg-[var(--primary)] px-3 py-1 text-[12px] font-medium text-white hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-60">{submitLabel}</Button>
                {onCancel ? <Button size="xs" type="button" data-action="question-cancel" onClick={onCancel} {...(cancelKey ? { title: `${cancelLabel} (${cancelKey})`, 'aria-keyshortcuts': cancelKey === 'Esc' ? 'Escape' : cancelKey } : {})} className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px]">{cancelLabel}</Button> : null}
                {onDismiss ? (
                    <Button size="xs" type="button" data-action="question-dismiss" data-deck-dismiss={item.id} disabled={sending} onClick={() => onDismiss([...notes])} title="Put this question aside without an answer; the agent is told, with any note you wrote" className="rounded-lg border border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-2)] hover:bg-[var(--bg-2)] disabled:opacity-60">Dismiss</Button>
                ) : null}
                {remaining > 0 ? (
                    <span data-question-remaining={remaining} className="text-[11px] text-[var(--fg-3)]">
                        {`${remaining} of ${count} still ${remaining === 1 ? 'needs' : 'need'} an option or a note`}
                    </span>
                ) : null}
            </div>
            {refusal ? <p role="alert" data-question-refusal="" className="rounded-md border border-[var(--danger)] px-2 py-1 text-[12px] text-[var(--danger)]">{refusal}</p> : null}
        </form>
    );
}
