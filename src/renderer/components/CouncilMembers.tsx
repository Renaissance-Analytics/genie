import { Button, Icon, Input } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import type { CouncilCard, MemberFace } from '../../core/council-page.js';
import { whole } from '../../core/council-settings.js';
import { actionKey, type CouncilsState } from '../use-councils.js';
import { LookOff } from '../only-look.js';
import { Name, ON, PANEL } from './council-parts.js';

/**
 * A COUNCIL'S MEMBERS, on its own page: one row each, with its vote weight by name and number, also when that is 1. The owner
 * changes it there; what came of it, saved or refused, is on that row. Anybody else sees the same numbers and no controls.
 */
export function CouncilMembers({ council: c, state, action, children }: { council: CouncilCard; state: CouncilsState; action: ReactNode; children: ReactNode }) {
    const each = c.settings.workflows.some((w) => w.rules.decision_method === 'unanimous');
    return (
        <section className={PANEL}>
            <div className="flex items-start gap-3 px-4 pb-2 pt-3">
                <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold">Members</h2>
                    <p data-council-weights-help="" className="text-xs text-[var(--fg-3)]">
                        {`A vote counts as many times as its weight. With 0 it adds nothing. ${each ? 'Where every member must approve, each counts the same. ' : ''}A vote that is open keeps its weights.`}
                    </p>
                </div>
                {action}
            </div>
            {c.members.length ? <ul className="divide-y divide-[var(--border-1)] border-t border-[var(--border-1)]">{c.members.map((m) => <MemberRow key={m.id} member={m} council={c} state={state} />)}</ul> : <p className="px-4 pb-3 text-sm text-[var(--fg-3)]">No members</p>}
            {children}
        </section>
    );
}

/** Whether the last refusal is of a weight in one of these rows: it is said there. */
export const refusedInRow = (state: CouncilsState, members: readonly MemberFace[]): boolean => members.some((m) => state.refusedBy === weighKey(m));
const weighKey = (m: MemberFace): string => `set-weight/${m.id}`;

function MemberRow({ member: m, council: c, state }: { member: MemberFace; council: CouncilCard; state: CouncilsState }) {
    // What was typed holds only over the weight it was typed over: one changed elsewhere meanwhile is shown as it is.
    const [typed, setTyped] = useState<{ readonly over: number; readonly text: string } | null>(null);
    const [saved, setSaved] = useState<number | null>(null);
    const text = typed !== null && typed.over === m.weight ? typed.text : `${m.weight}`;
    const weight = whole(text, 0), may = c.cannot === null, busy = state.busy !== null, changed = weight !== m.weight;
    const refused = state.refusedBy === weighKey(m) ? state.refused : null;
    const save = async (): Promise<void> => {
        if (!changed || weight === null || busy) return;
        const answer = await state.act({ kind: 'set-weight', council: c.id, member: m.id, was: m.weight, weight });
        if (answer.ok) { setTyped(null); setSaved(weight); }
    };
    return (
        <li data-council-member={m.id} title={m.suspended ? `Suspended: ${m.suspended}` : undefined} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1 text-sm">
            <span title={m.name} className={`min-w-32 flex-1 ${m.suspended === null ? '' : 'opacity-50'}`}><Name face={m} /></span>
            <LookOff>
            {/* The word only on who is it: with it on all of them a row took two lines at 1280. */}
            {may ? (
                <Button type="button" size="xs" icon="star" data-council-steward={m.id} aria-pressed={m.steward} aria-label={`Steward: ${m.name}`} title={m.steward ? 'It is the steward: it is told of everything. Press to end that' : 'Make it the steward, who is told of everything'} className={m.steward ? ON : ''} loading={state.busy === actionKey({ kind: 'set-steward', council: c.id, member: m.steward ? null : m.id })} disabled={busy}
                    onClick={() => { void state.act({ kind: 'set-steward', council: c.id, member: m.steward ? null : m.id }); }}>{m.steward ? 'Steward' : null}</Button>
            ) : m.steward ? <span className="text-xs text-[var(--fg-3)]">Steward</span> : null}
            {may ? (
                <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                    <span aria-hidden="true" className="whitespace-nowrap text-xs text-[var(--fg-3)]">Vote weight</span>
                    <span className="w-20"><Input aria-label={`Vote weight of ${m.name}`} aria-invalid={weight === null} name={`weight-${c.members.indexOf(m)}`} inputMode="numeric" value={text} onValueChange={(next) => { setSaved(null); setTyped({ over: m.weight, text: next }); }} /></span>
                    {/* Room for it is there before it is: the box stays where it is typed in. */}
                    <span className="flex w-16 items-center">
                        {changed ? <Button type="submit" size="xs" icon="check" data-council-weigh={m.id} loading={state.busy === weighKey(m)} disabled={busy || weight === null}>Save</Button>
                            : saved === m.weight ? <span data-council-weighed="" role="status" className="inline-flex items-center gap-1 text-xs text-[var(--success)]"><Icon name="check" size="xs" />Saved</span> : null}
                    </span>
                </form>
            ) : <span className="whitespace-nowrap text-xs text-[var(--fg-3)]">Vote weight <b className="font-semibold text-[var(--fg-1)]">{m.weight}</b></span>}
            </LookOff>
            {weight === null ? <span className="basis-full text-right text-xs text-[var(--danger)]">A whole number from 0 to 1,000,000</span> : null}
            {refused !== null ? <span data-council-weight-refused="" role="alert" className="basis-full text-right text-xs text-[var(--danger)] [overflow-wrap:anywhere]">{`Not saved: ${refused}`}</span> : null}
        </li>
    );
}
