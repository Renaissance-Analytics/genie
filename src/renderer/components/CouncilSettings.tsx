import { Button, Input, Select } from '@particle-academy/react-fancy';
import { useState, type ReactNode } from 'react';
import { PRESET_LOOK, STEP_LOOK, type CouncilAction, type CouncilCard, type CouncilsView, type MemberFace, type RuleLine } from '../../core/council-page.js';
import { BLANK_WORKFLOW, draftOf, whole, withPreset, workflowOf, type CharterEdit, type WorkflowCard, type WorkflowDraft } from '../../core/council-settings.js';
import { PRESETS } from '../../core/council/presets.js';
import type { NoVote, Severity } from '../../core/council/types.js';
import type { CouncilsState } from '../use-councils.js';
import { Choice, LABEL, Name, ON, PANEL, Said } from './council-parts.js';

/**
 * ONE COUNCIL'S SETTINGS (Tynn #867 part 2, spec §7): its members' weights, its own rules, and how each kind of proposal is
 * decided. The one editor is for a workflow that is there and for a new one; a new one starts with nothing chosen, with the
 * presets beside it. What is saved says which version was on screen, and the host refuses it over a newer one.
 */
interface Props { readonly council: CouncilCard; readonly view: CouncilsView; readonly state: CouncilsState }

function Lines({ lines }: { lines: readonly RuleLine[] }) {
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            {lines.map((l) => <div key={l.label} className="contents"><dt className="text-[var(--fg-3)]">{l.label}</dt><dd className="[overflow-wrap:anywhere]">{l.text}</dd></div>)}
        </dl>
    );
}
function Part({ title, mark, action, children }: { title: string; mark: string; action?: ReactNode; children: ReactNode }) {
    return (
        <section data-council-part={mark} className={`${PANEL} flex flex-col gap-3 p-4`}>
            <div className="flex min-h-7 items-center gap-2"><h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>{action}</div>
            {children}
        </section>
    );
}

export function CouncilSettingsPage({ council: c, view, state }: Props) {
    const { settings: s } = c, may = s.cannot === null;
    const [open, setOpen] = useState<string | null>(null);
    const save = (action: CouncilAction): Promise<boolean> => state.act(action).then((answer) => answer.ok);
    return (
        <>
            {s.cannot ? <Said tone="neutral" icon="lock" mark="locked">{s.cannot}</Said> : <p className="text-xs text-[var(--fg-3)]">A vote that is open keeps the rules it started with.</p>}
            <Part title="Members" mark="members">
                <ul className="flex flex-col gap-2">{c.members.map((m) => <MemberRow key={`${m.id}/${m.weight}`} member={m} council={c} busy={state.busy} act={save} />)}</ul>
            </Part>
            <Part title="Its own rules" mark="charter">
                {may ? <CharterForm key={s.version} now={s.charter} check={s.check} members={c.members} busy={state.busy} onSave={(charter) => { void save({ kind: 'set-charter', council: c.id, version: s.version, charter }); }} /> : null}
                <Lines lines={may ? s.lines.filter((l) => !['Silent', 'Weight', 'Votes', ...(s.check === null ? ['Second check of you'] : [])].includes(l.label)) : s.lines} />
            </Part>
            {s.workflows.map((w) => {
                const key = `${w.rules.project}/${w.rules.kind}`;
                return (
                    <Part key={key} title={`${w.rules.kind} in ${w.rules.project}`} mark={key} action={may ? <Button type="button" size="xs" icon={open === key ? 'x' : 'pencil'} data-council-edit={key} onClick={() => setOpen(open === key ? null : key)}>{open === key ? 'Close' : 'Change'}</Button> : null}>
                        {may && open === key ? <WorkflowForm key={w.version} council={c} view={view} from={w} state={state} onSave={save} onDone={() => setOpen(null)} /> : <Lines lines={w.lines} />}
                    </Part>
                );
            })}
            {!may ? null : open === 'new' ? (
                <Part title="A new kind of proposal" mark="new" action={<Button type="button" size="xs" icon="x" data-council-edit="new" onClick={() => setOpen(null)}>Close</Button>}>
                    <WorkflowForm council={c} view={view} from={null} state={state} onSave={save} onDone={() => setOpen(null)} />
                </Part>
            ) : <Button type="button" size="sm" icon="plus" data-council-edit="new" className="self-start" onClick={() => setOpen('new')}>New kind of proposal</Button>}
        </>
    );
}

function MemberRow({ member: m, council: c, busy, act }: { member: MemberFace; council: CouncilCard; busy: string | null; act: (action: CouncilAction) => Promise<boolean> }) {
    const [text, setText] = useState(`${m.weight}`);
    const weight = whole(text, 0), may = c.cannot === null;
    return (
        <li data-council-row={m.id} className="flex flex-wrap items-center gap-3 text-sm">
            <span className="min-w-32 flex-1"><Name face={m} /></span>
            {may ? (
                <Button type="button" size="xs" icon="star" data-council-steward={m.id} aria-pressed={m.steward} title={m.steward ? 'It is the steward: it is told of everything. Press to end that' : 'Make it the steward, who is told of everything'} className={m.steward ? ON : ''} loading={busy === `set-steward/${m.steward ? null : m.id}`} disabled={busy !== null}
                    onClick={() => { void act({ kind: 'set-steward', council: c.id, member: m.steward ? null : m.id }); }}>Steward</Button>
            ) : m.steward ? <span className="text-xs text-[var(--fg-3)]">Steward</span> : null}
            {may ? <span className="w-24"><Input aria-label={`Weight of ${m.name}`} name={`weight-${c.members.indexOf(m)}`} inputMode="numeric" value={text} onValueChange={setText} /></span> : <span title="Weight" className="text-xs text-[var(--fg-3)]">×{m.weight}</span>}
            {may && weight !== m.weight ? <Button type="button" size="xs" icon="check" data-council-weigh={m.id} loading={busy === `set-weight/${m.id}`} disabled={busy !== null || weight === null} title={weight === null ? 'A whole number from 0' : undefined} onClick={() => { void act({ kind: 'set-weight', council: c.id, member: m.id, was: m.weight, weight: weight! }); }}>Save</Button> : null}
        </li>
    );
}

const STEPS = (Object.keys(STEP_LOOK) as (keyof typeof STEP_LOOK)[]).map((id) => ({ id, label: STEP_LOOK[id] }));

function CharterForm({ now, check, members, busy, onSave }: { now: CharterEdit; check: string | null | undefined; members: readonly MemberFace[]; busy: string | null; onSave: (charter: CharterEdit) => void }) {
    const [silence, setSilence] = useState(now.default_silence_policy), [votes, setVotes] = useState(now.ballot_visibility), [text, setText] = useState(`${now.default_weight}`);
    const was = STEPS.map((s) => s.id).filter((id) => now.owner_step_up?.[id] === 'required'), [steps, setSteps] = useState<readonly (keyof typeof STEP_LOOK)[]>(was);
    const stepped = steps.join() !== was.join();
    const weight = whole(text, 0), theirs = members.filter((m) => !m.own);
    const changed = silence !== now.default_silence_policy || votes !== now.ballot_visibility || weight !== now.default_weight || stepped;
    return (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (changed && weight !== null && busy === null) onSave({ default_silence_policy: silence, ballot_visibility: votes, default_weight: weight, ...(stepped ? { owner_step_up: Object.fromEntries(STEPS.map(({ id }) => [id, steps.includes(id) ? 'required' : 'not_required'])) as NonNullable<CharterEdit['owner_step_up']> } : {}) }); }}>
            <Choice name="silence" label="When a member who must vote stays silent" value={silence} onPick={setSilence} options={[{ id: 'escalate', label: 'I decide', icon: 'hand' }, { id: 'proceed_and_notify', label: 'It goes on without that member', icon: 'circle-play' }]} />
            <Choice name="votes" label="Who sees each vote" value={votes} onPick={setVotes} options={[{ id: 'members', label: 'The members', icon: 'eye' }, { id: 'owner_only', label: 'Only I', icon: 'eye-off' }]} />
            <span className="w-64 max-w-full"><Input label="Weight of a member without its own" name="council-weight" inputMode="numeric" value={text} onValueChange={setText} /></span>
            {weight === null || weight === now.default_weight ? null : theirs.length
                ? <Said tone="warn" icon="scale" mark="weights">Their votes weigh this from the next round: {theirs.map((m) => `${m.name} ${m.weight} → ${weight}`).join(', ')}</Said>
                : <Said tone="neutral" icon="scale" mark="weights">Nobody’s weight changes: each member has its own.</Said>}
            {check === null ? <Some name="check" label="Genie checks that it is you before" value={steps} onChange={setSteps} options={STEPS} /> : check === undefined ? null : <Said tone="neutral" icon="lock" mark="check">No second check of you can be switched on or off here. {check}</Said>}
            {check === null && steps.some((s) => !was.includes(s)) ? <Said tone="warn" icon="lock" mark="check-on">You can then do this only on this machine. If it can no longer check you, what is left is to let the members decide, or a new council.</Said> : null}
            {changed ? <div className="flex items-center gap-3"><Button type="submit" size="sm" icon="check" data-council-save="charter" loading={busy === 'set-charter'} disabled={busy !== null || weight === null}>Save</Button>{weight === null ? <span className="text-xs text-[var(--fg-3)]">The weight is a whole number from 0</span> : null}</div> : null}
        </form>
    );
}

/** Some of a few: each can be on or off. */
function Some<T extends string>({ name, label, options, value, onChange }: { name: string; label: string; options: readonly { readonly id: T; readonly label: ReactNode }[]; value: readonly T[]; onChange: (value: readonly T[]) => void }) {
    return (
        <div role="group" aria-label={label} className="flex flex-col gap-1.5">
            <span className={LABEL}>{label}</span>
            <div className="flex flex-wrap gap-2">
                {options.map((o) => { const on = value.includes(o.id); return <Button key={o.id} type="button" size="sm" aria-pressed={on} data-council-some={`${name}/${o.id}`} className={on ? ON : ''} onClick={() => onChange(on ? value.filter((v) => v !== o.id) : options.map((x) => x.id).filter((id) => id === o.id || value.includes(id)))}>{o.label}</Button>; })}
            </div>
        </div>
    );
}

const SEVERITIES: readonly { readonly id: Severity; readonly label: string }[] = [{ id: 'blocker', label: 'Blocker' }, { id: 'major', label: 'Major' }, { id: 'minor', label: 'Minor' }];
const SILENT: readonly { readonly id: NoVote; readonly label: string }[] = [{ id: 'silent', label: 'It did not vote' }, { id: 'unreachable', label: 'It could not be reached' }, { id: 'undelivered', label: 'It never got the question' }, { id: 'invalid', label: 'Its vote was not valid' }];

function WorkflowForm({ council: c, view, from, state, onSave, onDone }: Props & { from: WorkflowCard | null; onSave: (action: CouncilAction) => Promise<boolean>; onDone: () => void }) {
    const [d, setDraft] = useState<WorkflowDraft>(() => (from ? draftOf(from.rules) : { ...BLANK_WORKFLOW, ...(view.projects.length === 1 ? { project: view.projects[0]! } : {}) }));
    const set = (change: Partial<WorkflowDraft>): void => setDraft({ ...d, ...change });
    const made = workflowOf(d), missing = 'missing' in made ? made.missing : null;
    const taken = from === null && c.settings.workflows.some((w) => w.rules.project === d.project && w.rules.kind === d.kind) ? 'It takes that kind already: change it above' : null;
    const wait = taken ?? missing;
    const busy = state.busy !== null;
    const send = async (): Promise<void> => {
        if (wait !== null || busy || 'missing' in made) return;
        if (await onSave({ kind: 'set-workflow', council: c.id, version: from?.version ?? 0, workflow: made.rules })) onDone();
    };
    const box = (label: string, name: string, key: 'threshold' | 'majority' | 'hours' | 'extension' | 'enough' | 'days', placeholder: string) => (
        <span className="w-64 max-w-full"><Input label={label} name={`workflow-${name}`} value={d[key]} placeholder={placeholder} onValueChange={(value) => setDraft({ ...d, [key]: value })} /></span>
    );
    return (
        <form data-council-workflow={from ? 'change' : 'new'} className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <div role="group" aria-label="Start from" className="flex flex-wrap items-center gap-2">
                <span className={LABEL}>Start from</span>
                {PRESETS.map((p) => <Button key={p.id} type="button" size="xs" variant="ghost" icon={PRESET_LOOK[p.id].icon} data-council-from={p.id} onClick={() => setDraft(withPreset(d, p))}>{PRESET_LOOK[p.id].label}</Button>)}
            </div>
            {from ? null : (
                <div className="flex flex-wrap gap-4">
                    <span className="w-64 max-w-full"><Input label="The kind of proposal" name="workflow-kind" value={d.kind} placeholder="api-change" onValueChange={(kind) => set({ kind })} /></span>
                    {view.projects.length > 1 ? <span className="w-64 max-w-full"><Select label="Project" name="workflow-project" value={d.project} placeholder="Choose" list={view.projects.map((p) => ({ value: p, label: p }))} onValueChange={(project) => set({ project })} /></span> : null}
                </div>
            )}
            <Choice name="start" label="A vote starts" value={d.start} onPick={(start) => set({ start })} options={[{ id: 'owner_gate', label: 'After I allow it', icon: 'hand' }, { id: 'all_members', label: 'When a member proposes it', icon: 'circle-play' }, { id: 'named', label: 'When one of these does', icon: 'user' }]} />
            {d.start === 'named' ? <Some name="named" label="Who may start one" value={d.named} onChange={(named) => set({ named })} options={c.members.map((m) => ({ id: m.id, label: <Name face={m} /> }))} /> : null}
            <Choice name="method" label="How it decides" value={d.method} onPick={(method) => set({ method })} options={(['consent', 'majority', 'unanimous'] as const).map((id) => ({ id, ...PRESET_LOOK[id] }))} />
            {d.method === 'consent' ? <><Some name="severity" label="Objections that stop it" value={d.severities} onChange={(severities) => set({ severities })} options={SEVERITIES} />{box('How much weight stops it', 'threshold', 'threshold', '1, or 1/3 of them')}</> : null}
            {d.method === 'majority' ? box('More than this must approve', 'majority', 'majority', '1/2') : null}
            <Choice name="quorum" label="How many must vote" value={d.quorum} onPick={(quorum) => set({ quorum })} options={[{ id: 'none', label: 'Any number', icon: 'circle' }, { id: 'some', label: 'Enough weight', icon: 'scale' }, { id: 'all_required', label: 'Everyone who must', icon: 'users' }]} />
            {d.quorum === 'some' ? box('How much weight', 'enough', 'enough', '2, or 1/2 of them') : null}
            <div className="flex flex-wrap gap-4">
                {box('Hours to vote, for each round', 'hours', 'hours', '72, 48')}
                {box('Hours more for who is silent', 'extension', 'extension', '24, or 0 for none')}
            </div>
            <Some name="silent" label="What counts as silent" value={d.silence} onChange={(silence) => set({ silence })} options={SILENT} />
            <Choice name="unopposed" label="When nobody must vote" value={d.unopposed} onPick={(unopposed) => set({ unopposed })} options={[{ id: 'escalate', label: 'I decide', icon: 'hand' }, { id: 'approve', label: 'It is approved', icon: 'check' }, { id: 'unless_stale', label: 'It is approved, if what members depend on is fresh', icon: 'clock' }]} />
            {d.unopposed === 'unless_stale' ? box('Too old after this many days', 'days', 'days', '90') : null}
            <div className="flex items-center gap-3">
                <Button type="submit" size="sm" icon="check" data-council-save="workflow" loading={state.busy === 'set-workflow'} disabled={busy || wait !== null}>Save</Button>
                {wait ? <span data-council-missing="" className="text-xs text-[var(--fg-3)]">{wait}</span> : null}
            </div>
        </form>
    );
}
