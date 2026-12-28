import { Icon, Input } from '@particle-academy/react-fancy';
import type { WeightField, WeightFields } from '../request-weights.js';

/** The members of a council that is asked for, each with its vote weight in a field (Tynn #1288; request-weights.ts). `rows`: those that are drawn, the others behind the card's Show all. */
export function RequestWeights({ fields, may, rows }: { fields: WeightFields; may: boolean; rows: readonly WeightField[] }) {
    return (
        <div data-request-weights="" className="mt-2 text-xs text-[var(--fg-2)]">
            <div className="flex items-center gap-2 pb-0.5 font-semibold text-[var(--fg-1)]"><span className="min-w-0 flex-1">Its members</span><span className="w-20 shrink-0">Vote weight</span></div>
            <ul>
                {rows.map(({ member: m, text, state, refused }) => (
                    <li key={m.id} data-request-weight={m.id} data-weight-state={state} className="flex flex-wrap items-center gap-x-2 py-0.5">
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                            <span className="text-[var(--fg-1)]">{m.name}</span> <span className="text-[var(--fg-3)]">{m.workspace ?? 'gone'}</span>
                            {/* What came of it stands under the name, so no field moves while it is typed in. */}
                            <span className="ml-2 text-[var(--fg-3)]">
                                {state === 'saving' || state === 'typing' ? <span role="status" className="inline-flex items-center gap-1"><Icon name="loader" size="xs" className="animate-spin" />Saving</span>
                                    : state === 'saved' ? <span role="status" className="inline-flex items-center gap-1 text-[var(--success)]"><Icon name="check" size="xs" />Saved</span> : null}
                                {m.weight !== m.asked ? <span className="ml-1 inline-block">{`asked for ${m.asked}`}</span> : null}
                            </span>
                        </span>
                        {may ? (
                            <form className="w-20 shrink-0" onSubmit={(e) => { e.preventDefault(); fields.send(m.id); }} onBlur={() => fields.send(m.id)}>
                                <Input size="sm" inputMode="numeric" aria-label={`Vote weight of ${m.name}`} aria-invalid={state === 'wrong'} readOnly={state === 'saving'} value={text} onValueChange={(next) => fields.type(m.id, next)} />
                            </form>
                        ) : <b className="w-20 shrink-0 font-semibold text-[var(--fg-1)]">{m.weight}</b>}
                        {state === 'wrong' ? <span role="alert" className="basis-full text-right text-[var(--danger)]">A whole number from 0 to 1,000,000</span> : null}
                        {refused !== null ? <span role="alert" className="basis-full text-right text-[var(--danger)] [overflow-wrap:anywhere]">{`Not saved: ${refused}`}</span> : null}
                    </li>
                ))}
            </ul>
        </div>
    );
}
