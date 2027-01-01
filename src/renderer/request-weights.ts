import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useKeptWords } from './kept-words.js';
import type { CouncilAnswer } from '../core/council-page.js';
import { whole } from '../core/council-settings.js';
import type { RequestWeight } from '../core/deck.js';
import type { CouncilsBridge } from './bridge.js';

/**
 * THE VOTE WEIGHTS ON A CARD, TYPED (Tynn #1288). A number goes to the host by itself, a moment after the last key or when its
 * field is left; the host answers with another card, which is what can be approved then. Until that card is here, what is on
 * screen is not what would be approved, so `waits` keeps Approve off and says why.
 */
export type Weigh = (item: string, member: string, was: number, weight: number) => Promise<CouncilAnswer>;
/** How this window sends one; `null` where it cannot: the numbers are only read there. */
export const WeighContext = createContext<Weigh | null>(null);
export const useWeighBy = (councils: CouncilsBridge | undefined): Weigh | null => useMemo(() => (councils ? (item, member, was, weight) => councils.act({ kind: 'weigh-request', item, member, was, weight }) : null), [councils]);

/** The card they are on, as it is now. */
export interface CardWeights { readonly item: string; readonly members: readonly RequestWeight[] }
export interface WeightField {
    readonly member: RequestWeight;
    readonly text: string;
    readonly state: 'still' | 'wrong' | 'typing' | 'saving' | 'saved';
    readonly refused: string | null;
    /** Somebody is at it, or was: it stays in sight, whatever is folded away. */
    readonly touched: boolean;
}
export interface WeightFields {
    readonly rows: readonly WeightField[];
    readonly may: boolean;
    readonly waits: string | null;
    type(member: string, text: string): void;
    /** What is in its field, now. */
    send(member: string): void;
}

/** How long after the last key. */
const REST_MS = 600;
/** `over`: the number on the card it was typed over, or sent instead of. Another one there since, and it no longer holds. */
interface Typed { readonly text: string; readonly over: number }
interface Sent { readonly to: number; readonly over: number }
type By<T> = Readonly<Record<string, T>>;
const without = <T,>(all: By<T>, id: string): By<T> => { const { [id]: _gone, ...left } = all; return left; };

const NONE_TYPED: By<Typed> = {};

export function useWeightFields(card: CardWeights | undefined): WeightFields | null {
    const weigh = useContext(WeighContext);
    const [typed, setTyped] = useKeptWords<By<Typed>>('weights', NONE_TYPED), [sent, setSent] = useState<By<Sent>>({}), [saved, setSaved] = useState<By<number>>({}), [refused, setRefused] = useState<By<string>>({});
    const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    useEffect(() => { const all = timers.current; return () => { for (const t of all.values()) clearTimeout(t); }; }, []);
    // The card says it: it is saved, and what was typed for it is over.
    useEffect(() => {
        for (const m of card?.members ?? []) {
            if (sent[m.id] === undefined || sent[m.id]!.over === m.weight) continue;
            if (sent[m.id]!.to === m.weight) setSaved((all) => ({ ...all, [m.id]: m.weight }));
            setSent((all) => without(all, m.id));
            setTyped((all) => without(all, m.id));
        }
    }, [card, sent]);
    const rows = (card?.members ?? []).map((member): WeightField => {
        const own = typed[member.id], live = own !== undefined && own.over === member.weight, text = live ? own.text : `${member.weight}`, number = whole(text, 0);
        const saving = sent[member.id]?.over === member.weight;
        const state = saving ? 'saving' : number === null ? 'wrong' : number !== member.weight ? 'typing' : saved[member.id] === member.weight ? 'saved' : 'still', no = refused[member.id] ?? null;
        return { member, text, refused: no, state, touched: live || state !== 'still' || no !== null };
    });
    const now = useRef({ rows, card, weigh });
    now.current = { rows, card, weigh };
    if (!card) return null;
    const send = (id: string): void => {
        clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        const { rows: all, card: on, weigh: by } = now.current, row = all.find((r) => r.member.id === id);
        if (!row || row.state !== 'typing' || !on || !by) return;
        const over = row.member.weight, to = whole(row.text, 0)!;
        setSent((s) => ({ ...s, [id]: { to, over } }));
        const no = (why: string): void => { setSent((s) => without(s, id)); setTyped((s) => without(s, id)); setRefused((s) => ({ ...s, [id]: why })); };
        void by(on.item, id, over, to).then((answer) => { if (!answer.ok) no(answer.reason); }, (error: unknown) => { no(error instanceof Error ? error.message : String(error)); });
    };
    return {
        rows, may: weigh !== null, send,
        waits: rows.some((r) => r.state === 'wrong') ? 'A vote weight is not a whole number' : rows.some((r) => r.state === 'typing' || r.state === 'saving') ? 'Saving the vote weights' : null,
        type: (id, text) => {
            const row = now.current.rows.find((r) => r.member.id === id);
            if (!row || row.state === 'saving') return;
            setTyped((all) => ({ ...all, [id]: { text, over: row.member.weight } }));
            setSaved((all) => without(all, id));
            setRefused((all) => without(all, id));
            clearTimeout(timers.current.get(id));
            timers.current.set(id, setTimeout(() => send(id), REST_MS));
        },
    };
}
