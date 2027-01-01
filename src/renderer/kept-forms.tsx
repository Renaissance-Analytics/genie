import { Button } from '@particle-academy/react-fancy';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { aboutRecord, formKey, ofWorkspace, putForm, readForms, type FormWords } from '../core/form-drafts.js';

/**
 * A FORM'S WORDS, HELD BY THE WINDOW RATHER THAN BY THE FORM (Tynn #1287): a form is closed, redrawn and left by whatever happens
 * around it, and none of that may cost a character. As kept-answers.ts does for questions: one set per machine this window drives,
 * handed to this device as it is typed, and back when Genie opens again.
 *
 * They go when the form is saved, when the person cancels or empties it, and when its workspace is deleted.
 */
export interface FormsPort {
    /** Every machine's forms, by the form's name. */
    load(): Promise<Record<string, Record<string, FormWords>>>;
    /** One form's words as they are now; `null` = let them go. */
    save(host: string, key: string, words: FormWords | null): void;
}
const NONE: FormWords = Object.freeze({});
const forms = new Map<string, Map<string, FormWords>>();
let host = '';
let port: FormsPort | null = null;
const listeners = new Set<() => void>();
const tell = (): void => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
function set(which: string, key: string, words: FormWords): void {
    const next = Object.keys(words).length === 0 ? null : words;
    if (next === null && !forms.get(which)?.has(key)) return;
    putForm(forms, which, key, next);
    port?.save(which, key, next);
    tell();
}

/** Keep what is typed on this device from now on, and bring back what was. What is being typed wins over what was kept. */
export async function keepFormsWith(device: FormsPort): Promise<void> {
    port = device;
    for (const [which, of] of readForms(await device.load())) for (const [key, words] of of) if (!forms.get(which)?.has(key)) putForm(forms, which, key, words);
    tell();
}

/** The window drives this machine now ('' = its own). */
export function formsOf(which: string): void {
    if (which === host) return;
    host = which;
    tell();
}

/**
 * A workspace or a record is about to be deleted. Call the answer once it is, and what was typed for it goes too, on the machine it
 * was asked of. Only a delete says so: a list it is missing from may be another machine's, or a guest's.
 */
export function whenDeleted(what: { readonly workspace: string } | { readonly record: string }): () => void {
    const at = host;
    return () => { for (const key of [...(forms.get(at)?.keys() ?? [])]) if ('workspace' in what ? ofWorkspace(key, what.workspace) : aboutRecord(key, what.record)) set(at, key, NONE); };
}

export interface KeptForm {
    readonly words: FormWords;
    /** Its words at this moment, not as it was last drawn. */
    readonly read: () => FormWords;
    /** One field's words; `undefined` = as if never typed in. */
    readonly put: (name: string, value: unknown) => void;
    /** A field as `useState` gives it, kept: what is as the form starts with is not written down. */
    readonly field: <T>(name: string, start: T) => readonly [T, (to: T | ((now: T) => T)) => void];
    /** Saved, or cancelled by the person. It stays the words of the machine it was typed for, wherever the window is by then. */
    readonly drop: () => void;
}

/** Nothing written over how the form starts, a list or a table of its own included. */
const asItStarts = (value: unknown, start: unknown): boolean => Object.is(value, start) || (typeof start === 'object' && JSON.stringify(value) === JSON.stringify(start));
const sameKind = (a: unknown, b: unknown): boolean => typeof a === typeof b && Array.isArray(a) === Array.isArray(b);

/** One form's words; `key` from `formKey`. Never for a field with a secret in it. */
export function useKeptForm(key: string): KeptForm {
    const read = (): FormWords => forms.get(host)?.get(key) ?? NONE;
    const words = useSyncExternalStore(subscribe, read, read);
    const at = host;
    return useMemo(() => {
        const now = (): FormWords => forms.get(at)?.get(key) ?? NONE;
        const put = (name: string, value: unknown): void => {
            const { [name]: _before, ...rest } = now();
            set(at, key, value === undefined ? rest : { ...rest, [name]: value });
        };
        const valueOf = <T,>(from: FormWords, name: string, start: T): T => (Object.hasOwn(from, name) && sameKind(from[name], start) ? from[name] as T : start);
        return {
            words, read: now, put, drop: () => set(at, key, NONE),
            field: <T,>(name: string, start: T) => [valueOf(words, name, start), (to: T | ((now: T) => T)) => {
                const next = typeof to === 'function' ? (to as (now: T) => T)(valueOf(now(), name, start)) : to;
                put(name, asItStarts(next, start) ? undefined : next);
            }] as const,
        };
    }, [words, at, key]);
}

/** The workspace the forms inside belong to: they are drawn far below what knows it. */
export const FormsOfWorkspace = createContext('');

/** A form of the workspace it stands in, about `record` when it is about one. */
export function useFormHere(form: string, record = ''): KeptForm {
    return useKeptForm(formKey(useContext(FormsOfWorkspace), form, record));
}

/**
 * A form is often closed, or left, before the host has answered. So what it sends carries it: `sentFrom` when it is sent, and
 * `wasSaved` by whoever hears the host's yes. What was typed after the sending was not in it, and stays.
 */
const senders = new WeakMap<object, { readonly form: KeptForm; readonly sent: FormWords }>();
export function sentFrom<T extends object>(form: KeptForm, input: T): T { senders.set(input, { form, sent: form.words }); return input; }
/** What was sent goes on as part of `input`. */
export function sentOn<T extends object>(part: object, input: T): T { const from = senders.get(part); if (from) senders.set(input, from); return input; }
export function wasSaved(input: object): void {
    const from = senders.get(input);
    if (from && JSON.stringify(from.form.read()) === JSON.stringify(from.sent)) from.form.drop();
}

/** The answer to a form that was sent: only a yes that closes it, never one that has something to say about a field. */
const taken = (answer: unknown): boolean => typeof answer === 'object' && answer !== null && 'ok' in answer && answer.ok === true && !('stays' in answer && answer.stays === true);

export interface KeptFields {
    /** What a field begins with: what was typed in it, or `value`. Only a field that asks this is kept. */
    readonly start: <T extends string | boolean>(name: string, value: T) => T;
    /** On the form itself. */
    readonly onChange: (event: FormEvent<HTMLFormElement>) => void;
    /** What the form is sent with: its words go once the host took them. */
    readonly sends: <A extends unknown[]>(send: (...what: A) => unknown) => (...what: A) => Promise<unknown>;
}
/**
 * A form that reads its fields as it is sent, not as they are typed (Tynn #1360): each is kept all the same, by its name. A field
 * with a secret in it does not ask for its `start`, and is not kept.
 */
export function useKeptFields(form: KeptForm): KeptFields {
    const [begun] = useState(form.read);
    const starts = new Map<string, string | boolean>();
    return {
        start: <T extends string | boolean>(name: string, value: T): T => {
            starts.set(name, value);
            return typeof begun[name] === typeof value ? begun[name] as T : value;
        },
        onChange: ({ target }) => {
            if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) return;
            const start = starts.get(target.name), now = typeof start === 'boolean' && target instanceof HTMLInputElement ? target.checked : target.value;
            if (start !== undefined) form.put(target.name, now === start ? undefined : now);
        },
        sends: (send) => async (...what) => {
            const sent = sentFrom(form, {});
            const answer = await send(...what);
            if (taken(answer)) wasSaved(sent);
            return answer;
        },
    };
}

/** `then`, once the call named `key` was under way and is neither that nor refused any more: the host said yes. */
export function useSavedOnce(op: { readonly key?: string; readonly phase: 'running' | 'refused' } | null, key: string | undefined, then: () => void): void {
    const waits = useRef(false);
    useEffect(() => {
        if (op === null) { if (waits.current) then(); waits.current = false; }
        // Another call says nothing about this one.
        else if (op.key === key) waits.current = op.phase === 'running';
    });
}

/** Text, or a list of picks. */
type Held = string | readonly string[];
const alike = (a: Held, b: Held): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
interface Over { readonly typed: Held; readonly from: Held }
const isHeld = (v: unknown): v is Held => typeof v === 'string' || (Array.isArray(v) && v.every((one) => typeof one === 'string'));
/** `either`: the field takes a text or a list, so what was typed may be the other kind than what the host holds. */
function overOf(raw: unknown, now: Held, either = false): Over | null {
    const o = raw as Partial<Over> | null | undefined;
    if (typeof o !== 'object' || o === null || !isHeld(o.typed) || !isHeld(o.from) || (!either && !sameKind(o.typed, now))) return null;
    return o as Over;
}
export interface KeptOver<T extends Held = string> {
    readonly value: T;
    readonly put: (value: T) => void;
    /** What the host holds by now, when that is neither what was typed over nor what was typed. */
    readonly newer: T | null;
    readonly takeNewer: () => void;
    readonly keepMine: () => void;
}

/**
 * Fields over values the host holds, by name. Untouched, one follows the host; typed in, it keeps the person's words, and a newer
 * value from elsewhere is offered beside them (`NewerValue`), never put in their place.
 */
export function useKeptOvers<T extends Held>(form: KeptForm, now: Readonly<Record<string, T>>, either: (name: string) => boolean = () => false): (name: string) => KeptOver<T> {
    // The host holds what was typed: there is nothing left to keep.
    useEffect(() => { for (const [name, value] of Object.entries(now)) { const held = overOf(form.words[name], value, either(name)); if (held !== null && alike(held.typed, value)) form.put(name, undefined); } });
    return (name) => {
        const value = now[name]!, held = overOf(form.words[name], value, either(name));
        return {
            value: held === null ? value : held.typed as T,
            put: (typed) => form.put(name, alike(typed, value) ? undefined : { typed, from: held?.from ?? value }),
            newer: held !== null && !alike(held.from, value) && !alike(held.typed, value) ? value : null,
            takeNewer: () => form.put(name, undefined),
            keepMine: () => { if (held) form.put(name, { typed: held.typed, from: value }); },
        };
    };
}
export const useKeptOver = (form: KeptForm, name: string, now: string): KeptOver => useKeptOvers(form, { [name]: now })(name);

/** The newer value, beside the field it is about. */
/** `words`: how the page says such a value, where it is not its own text. */
export function NewerValue({ over, words }: { over: KeptOver<string> | KeptOver<Held>; words?: (value: Held) => string }) {
    if (over.newer === null) return null;
    const newer = words ? words(over.newer) : typeof over.newer === 'string' ? over.newer : over.newer.join(', ');
    return (
        <div role="status" data-form-newer="" className="flex flex-wrap items-center gap-2 text-xs text-[var(--fg-2)]">
            <span className="min-w-0 break-words">{newer === '' ? 'It was emptied elsewhere while you typed.' : `Changed elsewhere while you typed: ${newer}`}</span>
            <Button type="button" size="xs" data-action="take-newer" onClick={over.takeNewer}>Use that</Button>
            <Button type="button" size="xs" variant="ghost" data-action="keep-mine" onClick={over.keepMine}>Keep mine</Button>
        </div>
    );
}
