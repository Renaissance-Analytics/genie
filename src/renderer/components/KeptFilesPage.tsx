import { Button, Icon, Modal, Select } from '@particle-academy/react-fancy';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { amountWords, FIRST_RULE, KEEP_DAYS, laterWords, LIMIT_GB, setWords, unsureWords, type KeepRule, type KeptPlan, type KeptView } from '../../core/kept-files.js';
import { formatBytes } from '../../core/workspace-storage.js';
import type { ActOutcome, FeatureAction } from '../features.js';
import { useOnlyLook } from '../only-look.js';
import { HostChoice, SAID } from './HostChoice.js';

/**
 * SETTINGS > SYSTEM > STORAGE (Tynn #1526): what Claude Code keeps beside the agents' chats, and how much of it Genie leaves there. As
 * delivered it is everything. A limit is set in one question that says what goes now, what goes later, and that it cannot be undone.
 */
export interface KeptFilesPageProps {
    readonly view: KeptView | null;
    /** The machine Genie runs on, whose disk this is. */
    readonly machine: string | null;
    readonly onAction: (action: FeatureAction) => void | Promise<ActOutcome | void>;
}

const SECTION = 'flex flex-col gap-2 border-b border-[var(--border-1)] px-6 py-4';
const NOTE = 'flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm';
const SHOWN = 5;
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const when = (at: number): string => (new Date(at).toDateString() === new Date().toDateString() ? `today at ${new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : `on ${day(at)}`);

export function KeptFilesPage({ view, machine, onAction: send }: KeptFilesPageProps) {
    const looking = useOnlyLook() !== null;
    const [refusal, setRefusal] = useState<string | null>(null);
    const [all, setAll] = useState(false);
    /** Which limit the question is about while it is counted and answered here; another window's question is not opened in this one. */
    const [asking, setAsking] = useState<KeepRule | null>(null);
    const act = async (action: FeatureAction): Promise<boolean> => {
        setRefusal(null);
        try {
            const answer = await send(action);
            if (answer && !answer.ok) { setRefusal(answer.reason); return false; }
            return true;
        } catch (error) { setRefusal(error instanceof Error ? error.message : String(error)); return false; }
    };
    // Not measured yet, or it could not be told what is open: once, when the page opens. One that may only look reads what there is.
    const asked = useRef(false);
    useEffect(() => {
        if (looking || view === null || asked.current || (view.at !== null && view.unsure === null) || view.measuring) return;
        asked.current = true;
        void act({ kind: 'kept.measure' });
    });
    // Counted, and it cannot be told what is open: no question, the page says why.
    const unsure = view?.unsure ?? null;
    useEffect(() => { if (unsure !== null) setAsking(null); }, [unsure]);
    if (view === null) return <p data-kept-files="none" className="px-6 py-4 text-sm text-[var(--fg-3)]">This window cannot say what the agents’ helpers and long results take.</p>;

    const total = view.helpers + view.results, rule = view.rule, stopped = view.organisation !== null;
    const ask = async (next: KeepRule): Promise<void> => { setAsking(next); if (!await act({ kind: 'kept.plan', rule: next })) setAsking(null); };
    const close = (): void => { setAsking(null); void act({ kind: 'kept.forget' }); };
    const plan = asking !== null && view.plan !== null && view.plan.rule.gb === asking.gb && view.plan.rule.days === asking.days ? view.plan : null;
    const waiting = view.agents.filter((a) => a.waits > 0 && a.open), waits = waiting.reduce((n, a) => n + a.waits, 0);
    const largest = view.agents[0]?.bytes ?? 0;
    return (
        <div data-kept-files="">
            <p className="px-6 text-sm text-[var(--fg-3)]">{machine ? <>On <b className="font-semibold text-[var(--fg-1)]">{machine}</b>.</> : 'On the machine Genie runs on.'}</p>
            <section className={SECTION}>
                <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                        <h2 className="text-sm font-semibold">Helpers’ chats and long results</h2>
                        <p className="text-xs text-[var(--fg-3)]">What Claude Code keeps beside your agents’ chats.</p>
                    </div>
                    <Button size="sm" type="button" icon="refresh-cw" data-action="kept-measure" loading={view.measuring && asking === null} disabled={view.measuring || view.removing} onClick={() => { void act({ kind: 'kept.measure' }); }}>Measure again</Button>
                </div>
                {view.at === null && total === 0 ? <p data-kept-measuring="" role="status" className="text-sm text-[var(--fg-3)]">{view.measuring ? 'Measuring…' : 'Not measured yet.'}</p> : (
                    <>
                        <div data-kept-total="" className="text-xl font-semibold">{formatBytes(total)}</div>
                        {total > 0 ? <div aria-hidden="true" className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-[var(--bg-2)]"><i className="block bg-[var(--primary)]" style={{ width: `${(view.helpers / total) * 100}%` }} /><i className="block flex-1 bg-[var(--warning)]" /></div> : null}
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--fg-2)]">
                            <span className="flex items-center gap-1.5"><i aria-hidden="true" className="size-2 rounded-sm bg-[var(--primary)]" />Helpers’ chats {formatBytes(view.helpers)}</span>
                            <span className="flex items-center gap-1.5"><i aria-hidden="true" className="size-2 rounded-sm bg-[var(--warning)]" />Long results {formatBytes(view.results)}</span>
                            <span className="text-[var(--fg-3)]">{view.files.toLocaleString()} {view.files === 1 ? 'file' : 'files'}{view.at !== null ? `, measured ${when(view.at)}` : ''}</span>
                        </div>
                    </>
                )}
                {refusal ?? view.problem ? <p role="alert" data-kept-problem="" className="text-sm text-[var(--danger)]">{refusal ?? view.problem}</p> : null}
            </section>

            {view.agents.length > 0 ? (
                <section className={SECTION}>
                    <h2 className="text-sm font-semibold">Largest agents</h2>
                    <ul className="divide-y divide-[var(--border-1)]">
                        {(all ? view.agents : view.agents.slice(0, SHOWN)).map((a) => (
                            <li key={a.id} data-kept-agent={a.id} className="flex items-center gap-3 py-2 text-sm">
                                <div className="min-w-0 flex-1">
                                    <div className="truncate"><span className="font-medium">{a.name}</span> <span className="text-xs text-[var(--fg-3)]">{a.workspace}</span></div>
                                    {a.waits > 0 && a.open ? <div className="text-xs text-[var(--fg-3)]">Over the limit. {formatBytes(a.waits)} goes when it next stops.</div> : null}
                                </div>
                                <div aria-hidden="true" className="hidden h-1.5 w-36 shrink-0 overflow-hidden rounded-full bg-[var(--bg-2)] sm:block"><i className={`block h-full ${a.waits > 0 && a.open ? 'bg-[var(--warning)]' : 'bg-[var(--primary)]'}`} style={{ width: `${(a.bytes / largest) * 100}%` }} /></div>
                                <div className="w-20 shrink-0 text-right tabular-nums">{formatBytes(a.bytes)}</div>
                            </li>
                        ))}
                    </ul>
                    {view.agents.length > SHOWN ? <Button size="sm" type="button" variant="ghost" className="self-start" icon={all ? 'chevron-up' : 'chevron-down'} data-action="kept-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${view.agents.length - SHOWN} more`}</Button> : null}
                </section>
            ) : null}

            <section className={SECTION}>
                <h2 id="kept-how-much" className="text-sm font-semibold">How much to keep</h2>
                <div role="radiogroup" aria-labelledby="kept-how-much" className="flex flex-col gap-2">
                    <Choice name="everything" on={rule === null} off={stopped || view.removing} title="Keep everything" text="Genie removes nothing." onPick={async () => (await act({ kind: 'kept.everything' }) ? undefined : SAID)} />
                    <Choice name="limit" on={rule !== null} off={stopped || unsure !== null} title="A limit for each agent" text="Over it, the oldest go first. An agent’s own chat is never removed or shortened." onPick={() => { void ask(FIRST_RULE); return SAID; }}>
                        {rule !== null ? <Fields rule={rule} off={stopped || unsure !== null || view.measuring || view.removing} onChange={(next) => { void ask(next); }} /> : null}
                    </Choice>
                </div>
                {stopped ? (
                    <div data-kept-organisation={view.organisation!} className={`${NOTE} bg-[var(--bg-2)]`}><Icon name="building-2" size="sm" className="mt-0.5 shrink-0" /><div>
                        <b className="font-semibold">{view.organisation === 'says' ? 'Your organisation says how long chats are kept' : 'Your organisation has settings for Claude Code that Genie cannot read'}</b>
                        <div className="text-xs text-[var(--fg-3)]">So Genie removes nothing here.</div>
                    </div></div>
                ) : null}
                {unsure !== null && !stopped ? <p data-kept-unsure={unsure.why} className={`${NOTE} bg-[var(--bg-2)]`}><Icon name="circle-help" size="sm" className="mt-0.5 shrink-0" />{unsureWords(unsure)}</p> : null}
                {view.removing ? <p role="status" data-kept-removing="" className={`${NOTE} bg-[var(--bg-2)]`}><Icon name="clock" size="sm" className="mt-0.5 shrink-0" />Removing the oldest files…</p> : null}
                {view.last && !view.removing ? (
                    <div data-kept-last="" className={`${NOTE} bg-[var(--bg-2)]`}><Icon name="check" size="sm" className="mt-0.5 shrink-0 text-[var(--success)]" /><div>
                        <b className="font-semibold">Last removed {when(view.last.at)}</b>
                        <div className="text-xs text-[var(--fg-3)]">{amountWords(view.last)}.</div>
                    </div></div>
                ) : null}
                {waits > 0 && !stopped && unsure === null ? (
                    <div data-kept-waits="" className={`${NOTE} bg-[var(--warning)]/10`}><Icon name="clock" size="sm" className="mt-0.5 shrink-0 text-[var(--warning)]" /><div>
                        <b className="font-semibold">{formatBytes(waits)} is still kept because {waiting.length === 1 ? '1 agent is' : `${waiting.length} agents are`} open</b>
                        <div className="text-xs text-[var(--fg-3)]">Genie removes nothing from an agent that is running or open in a window. It does so when the agent stops, or just before its next start.</div>
                    </div></div>
                ) : null}
            </section>
            <p className="px-6 py-4 text-xs text-[var(--fg-3)]">What a workspace’s own folders take is in its Storage tab.</p>
            {asking !== null ? <Question rule={asking} plan={plan} first={rule === null} onClose={close} onSet={(id) => act({ kind: 'kept.confirm', planId: id }).then((set) => { if (set) setAsking(null); })} refusal={refusal} /> : null}
        </div>
    );
}

/**
 * One of the two: the whole card is pressed, and the dot says which one holds without the frame. `onPick` answers SAID where the
 * question, which opens at once and says that it counts, or the page itself says the rest.
 */
function Choice({ name, on, off, title, text, onPick, children }: { name: string; on: boolean; off: boolean; title: string; text: string; onPick: () => unknown; children?: ReactNode }) {
    return (
        <div data-kept-choice={name} data-on={on ? '' : undefined} className={`rounded-lg border px-3 py-2.5 ${on ? 'border-[var(--primary)] bg-[var(--bg-1)]' : 'border-[var(--border-1)]'}`}>
            <HostChoice action="kept.limit" of={name} value={on} run={() => onPick()} className="w-full">{({ change, busy }) => (
                <label className={`flex min-w-0 flex-1 items-start gap-2.5 ${off || busy ? '' : 'cursor-pointer'}`}>
                    <input type="radio" name="kept-how-much" value={name} checked={on} disabled={off || busy} onChange={() => { if (!on) change(true); }} className="mt-1 shrink-0 accent-[var(--primary)] dark:[color-scheme:dark]" />
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{title}</span>
                        <span className="block text-xs text-[var(--fg-3)]">{text}</span>
                    </span>
                </label>
            )}</HostChoice>
            {children}
        </div>
    );
}

/** The two values, each from its few steps. Another one is asked first, like the limit itself. */
function Fields({ rule, off, onChange }: { rule: KeepRule; off: boolean; onChange: (rule: KeepRule) => void }) {
    return (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 pl-6 text-sm text-[var(--fg-2)]">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap [&>*]:w-28 [&>*]:shrink-0">At most <HostChoice action="kept.limit" of="gb" value={rule.gb} run={(gb) => { onChange({ ...rule, gb }); return SAID; }} className="[&>*]:w-full">{({ change, busy }) => <Select size="sm" aria-label="At most for each agent" disabled={off || busy} list={LIMIT_GB.map((n) => ({ value: String(n), label: `${n} GB` }))} value={String(rule.gb)} onValueChange={(v: string) => { const gb = LIMIT_GB.find((n) => String(n) === v); if (gb !== undefined) change(gb); }} />}</HostChoice></span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap [&>*]:w-28 [&>*]:shrink-0">Always keep the last <HostChoice action="kept.limit" of="days" value={rule.days} run={(days) => { onChange({ ...rule, days }); return SAID; }} className="[&>*]:w-full">{({ change, busy }) => <Select size="sm" aria-label="Always keep the last" disabled={off || busy} list={KEEP_DAYS.map((n) => ({ value: String(n), label: `${n} days` }))} value={String(rule.days)} onValueChange={(v: string) => { const days = KEEP_DAYS.find((n) => String(n) === v); if (days !== undefined) change(days); }} />}</HostChoice></span>
        </div>
    );
}

/** What it removes now, counted as it opens; the button removes just that. */
function Question({ rule, plan, first, refusal, onClose, onSet }: { rule: KeepRule; plan: KeptPlan | null; first: boolean; refusal: string | null; onClose: () => void; onSet: (planId: string) => Promise<void> }) {
    const [setting, setSetting] = useState(false);
    const later = plan === null ? null : laterWords(plan.later), removes = plan !== null && plan.now.files > 0;
    return (
        <Modal open onClose={onClose} size="md">
            <Modal.Header><span className="flex items-center gap-2"><Icon name="hard-drive" size="sm" />{first ? `Set a limit of ${rule.gb} GB for each agent?` : `Keep at most ${rule.gb} GB for each agent, and the last ${rule.days} days?`}</span></Modal.Header>
            <Modal.Body>
                <div data-kept-question="" className="flex flex-col gap-3 text-sm">
                    {plan === null ? <p role="status" className="text-[var(--fg-3)]">Counting what would be removed…</p> : (
                        <>
                            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                                <dt className="text-[var(--fg-3)]">Removed now</dt><dd data-kept-now="" className="font-medium">{amountWords(plan.now)}</dd>
                                {plan.now.from !== null && plan.now.to !== null ? <><dt className="text-[var(--fg-3)]">Last used</dt><dd className="font-medium">{day(plan.now.from) === day(plan.now.to) ? day(plan.now.from) : `${day(plan.now.from)} to ${day(plan.now.to)}`}</dd></> : null}
                                {later !== null ? <><dt className="text-[var(--fg-3)]">Later</dt><dd data-kept-later="" className="font-medium">{later}</dd></> : null}
                            </dl>
                            <div className={`${NOTE} bg-[var(--warning)]/10`}><Icon name="triangle-alert" size="sm" className="mt-0.5 shrink-0 text-[var(--warning)]" /><div>A removed helper can no longer be opened or asked again, and a removed result can no longer be read. This cannot be undone.</div></div>
                            <p className="text-xs text-[var(--fg-3)]">Your agents keep their own chats whole. From now on Genie does this by itself, and always keeps the last {rule.days} days.</p>
                        </>
                    )}
                    {refusal !== null ? <p role="alert" className="text-[var(--danger)]">{refusal}</p> : null}
                </div>
            </Modal.Body>
            <Modal.Footer>
                <Button size="sm" type="button" variant="ghost" className="border border-[var(--border-2)]" data-action="kept-cancel" onClick={onClose}>Cancel</Button>
                <Button size="sm" type="button" color={removes ? 'red' : 'blue'} data-action="kept-set" loading={setting} disabled={plan === null || setting} onClick={() => { if (plan === null) return; setSetting(true); void onSet(plan.id).finally(() => setSetting(false)); }}>{plan === null ? 'Set the limit' : setWords(plan)}</Button>
            </Modal.Footer>
        </Modal>
    );
}
