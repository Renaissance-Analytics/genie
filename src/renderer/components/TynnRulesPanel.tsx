import type { BoardRefusal } from '../../core/tynn-board.js';
import type { TynnPageActionInput, TynnPageState } from '../../core/tynn-pages.js';
import type { RulesView } from '../../core/tynn-rules.js';

/** PM GC-4 (Tynn #935): the Rules page. RED STUB: draws nothing yet. */
export type RulesOp = { readonly key: string; readonly phase: 'running' } | { readonly key: string; readonly phase: 'refused'; readonly refusal: BoardRefusal & { readonly revision?: number } };

export function TynnRulesPanel(_props: { state: TynnPageState<RulesView>; op: RulesOp | null; onAction: (input: TynnPageActionInput) => void }) {
    return <div data-tynn-rules="" />;
}
