import { useEffect, useRef, useState } from 'react';
import { Button, Icon } from '@particle-academy/react-fancy';
import { agentAs, aloud, BY_ROLE, gives, managersNow, NOBODY_NAMED, onTheList, signing, type ReleaseSigners } from '../../core/release-signers.js';
import type { RulesOwnerView } from '../../core/tynn-rules.js';
import { inputClass } from './TynnBoardForms.js';

const CHOICES = [{ value: 'owner', label: 'You, the owner' }, { value: BY_ROLE, label: 'You, or any release manager agent' }, { value: 'named', label: 'People and agents I name' }] as const;
const warn = 'flex items-start gap-1.5 text-[12px] text-[var(--warning)]';

/**
 * WHO SIGNS A RELEASE, IN ONE REPOSITORY (Tynn #1820): tynn.ai's three choices, those who are named as tags that can be taken
 * off, and before Save what the choice gives and what still keeps somebody from signing. `''` = not set, which is the owner.
 */
export function ReleaseSignersInput({ label, view, signers, repository, stored, value, onChange }: {
    label: string; view: RulesOwnerView; signers: ReleaseSigners; repository: { readonly id: string; readonly name: string };
    stored: string | readonly string[]; value: string | readonly string[]; onChange: (value: string | string[]) => void;
}) {
    const named = Array.isArray(value), list: readonly string[] = named ? value as readonly string[] : [];
    const listed = onTheList(signers, list);
    const people = signers.people.filter((p) => !list.includes(p.id)), agents = signers.agents.filter((a) => !list.includes(agentAs(a.id)));
    // A name that is taken off takes its button along: the focus goes to the next one, and from the last one to the list.
    const box = useRef<HTMLDivElement | null>(null);
    const [gone, setGone] = useState<number | null>(null);
    useEffect(() => {
        if (gone === null) return;
        const tags = box.current?.querySelectorAll<HTMLElement>('[data-signer]') ?? [];
        (tags[Math.min(gone, tags.length - 1)] ?? box.current?.querySelector<HTMLElement>('[data-signer-add]'))?.focus({ preventScroll: true });
        setGone(null);
    }, [gone]);
    const choice = value === '' ? 'owner' : value as string | readonly string[];
    const shared = named || value === BY_ROLE;
    const said = shared ? signing(view, signers, repository, choice) : { can: [], notes: [], stuck: null };
    const gift = shared ? gives(choice, said.can) : null;
    return (
        <div ref={box} data-rule-input="release.signoff" className="flex min-w-0 flex-col gap-1.5">
            <select data-signers-choice="" aria-label={label} className={inputClass} value={named ? 'named' : choice as string}
                onChange={(e) => onChange(e.target.value === 'named' ? (Array.isArray(stored) ? [...stored] : []) : e.target.value === 'owner' && stored === '' ? '' : e.target.value)}>
                {CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            {listed.length > 0 ? (
                <div data-signers="" className="flex flex-wrap gap-1.5">
                    {listed.map((s, at) => (
                        <Button key={s.who} type="button" size="xs" icon={s.agent ? 'bot' : 'user'} iconTrailing="x" data-signer={s.agent ? 'agent' : 'person'} labelClassName="whitespace-normal" aria-label={`Take ${s.name === 'You' ? 'you' : s.name} off the list`}
                            onClick={() => { onChange(list.filter((who) => who !== s.who)); setGone(at); }}>{s.name}</Button>
                    ))}
                </div>
            ) : null}
            {named && people.length + agents.length > 0 ? (
                <select data-signer-add="" aria-label={`${label}: add a person or agent`} className={inputClass} value="" onChange={(e) => { if (e.target.value !== '') onChange([...list, e.target.value]); }}>
                    <option value="">Add a person or agent</option>
                    {people.length > 0 ? <optgroup label="People">{people.map((p) => <option key={p.id} value={p.id}>{p.you ? 'You' : p.name}</option>)}</optgroup> : null}
                    {agents.length > 0 ? <optgroup label="Agents">{agents.map((a) => <option key={a.id} value={agentAs(a.id)}>{a.manager ? `${a.name}, release manager` : a.name}</option>)}</optgroup> : null}
                </select>
            ) : null}
            {value === BY_ROLE ? <p data-signers-managers="" className="text-[12px] text-[var(--fg-2)]">{managersNow(signers)}</p> : null}
            {/* There from the start: a place that speaks is heard only when its words change. */}
            <div role="status" className="sr-only" data-signers-said="">{shared ? aloud(choice, said) : ''}</div>
            {named && list.length === 0 ? <p data-signers-none="" className={warn}>{NOBODY_NAMED}</p> : null}
            {said.notes.map((n) => (
                <div key={n.words} data-signer-note="" className={`${warn} flex-wrap`}><span className="min-w-0">{n.words}</span>
                    {n.agent ? <Button type="button" variant="ghost" size="xs" onClick={() => document.querySelector(`[data-rules-agent="${CSS.escape(n.agent!)}"]`)?.scrollIntoView({ block: 'center' })}>Open its rules</Button> : null}
                </div>
            ))}
            {said.stuck ? <p data-signers-stuck="" className={warn}><Icon name="triangle-alert" size="xs" className="mt-0.5 shrink-0" />{said.stuck}</p> : null}
            {gift ? (
                <div data-signer-gives="" className="rounded bg-[var(--bg-1)] px-2.5 py-2 text-[12px] text-[var(--fg-2)]">
                    <b className="text-[var(--fg-1)]">{`What this gives ${gift.who}`}</b>
                    <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-4">{gift.lines.map((line) => <li key={line}>{line}</li>)}</ul>
                </div>
            ) : null}
        </div>
    );
}
