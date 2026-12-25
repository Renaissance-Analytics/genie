import { Badge, Button, Card, Checkbox, Icon, Input, Select, Textarea } from '@particle-academy/react-fancy';
import { useCallback, useState } from 'react';
import type { FlowNeeds } from '../../core/builtin-flows.js';
import { questionsIn, type PersonsState } from '../../core/compliance/questionnaire.js';
import type { WorkStanding } from '../../core/compliance/scope.js';
import type { TableView } from '../../core/compliance/tables.js';
import type { ComplianceBridge, FlowGiven, ScopeReply } from '../../core/compliance-view.js';
import { useHostRead } from '../use-reviews.js';
import { Failed, MUTED, Reading, STALE, thumb } from './compliance-parts.js';

/**
 * THE EVIDENCE PLAN AND THE CUSTOMER QUESTIONNAIRE ON THE PAGE (Tynn #517): what a person fills in before one runs, and what came
 * out, column by column. The host checks what is filled in, puts each thing in its column and says what a report is; nothing here
 * decides that, and nothing is sent to anybody.
 */
interface PlanDraft { readonly chosen: readonly string[]; readonly owners: Readonly<Record<string, string>> }
/** An answer goes by its question's words: a line put in or taken out above it does not move it to another question. */
interface QuestionsDraft { readonly text: string; readonly answers: Readonly<Record<string, { readonly state: PersonsState | 'look'; readonly text: string }>> }
/** What was typed and not run yet, or run before, by workspace and Flow; in this window only. */
export type Drafts = Map<string, PlanDraft | QuestionsDraft>;

function useDraft<T extends PlanDraft | QuestionsDraft>(drafts: Drafts, key: string, empty: T): readonly [T, (change: (now: T) => T) => void] {
    const [draft, setDraft] = useState<T>(() => (drafts.get(key) as T | undefined) ?? empty);
    const change = useCallback((to: (now: T) => T) => setDraft((now) => { const next = to(now); drafts.set(key, next); return next; }), [drafts, key]);
    return [draft, change];
}

interface FormProps {
    readonly bridge: ComplianceBridge | undefined;
    readonly workspaceId: string;
    readonly drafts: Drafts;
    readonly flow: string;
    readonly touch: boolean;
    /** Who looks at the repo for it. */
    readonly agent: string;
    readonly busy: boolean;
    readonly running: boolean;
    readonly onRun: (given: FlowGiven) => void;
}

export const ComplianceForm = ({ needs, ...props }: FormProps & { readonly needs: FlowNeeds }) => (needs === 'controls' ? <PlanForm {...props} /> : <QuestionsForm {...props} />);

const RunButton = ({ touch, agent, busy, running, given, onRun }: Pick<FormProps, 'touch' | 'agent' | 'busy' | 'running' | 'onRun'> & { readonly given: FlowGiven | null }) => (
    <Button size={touch ? 'md' : 'sm'} type="button" icon="play" data-action="run-review" title={`${agent} looks at the repo, and Genie saves a report. Nothing else is changed.`} disabled={busy || given === null} loading={running} aria-busy={running}
        onClick={() => { if (given !== null) onRun(given); }} className={thumb(touch)}>Run</Button>
);
/** A long list scrolls in itself, so Run stays in reach; on the phone one scroll inside another is a trap. */
const listBox = (touch: boolean): string => `flex flex-col gap-1 ${touch ? '' : 'max-h-96 overflow-auto pr-2'}`;

function PlanForm({ bridge, workspaceId, drafts, flow, touch, ...run }: FormProps) {
    const [draft, change] = useDraft<PlanDraft>(drafts, `${workspaceId} ${flow}`, { chosen: [], owners: {} });
    const ask = useCallback(() => bridge!.scope(workspaceId), [bridge, workspaceId]);
    const { read, again } = useHostRead<ScopeReply>(bridge ? ask : undefined);
    if (read.state === 'reading') return <Reading />;
    if (read.state === 'failed') return <Failed data-form-failed="" reason={read.reason} onAgain={() => { void again(); }} touch={touch} />;
    const controls = read.value.scope.work.filter((w) => w.kind === 'controls');
    const applies = controls.filter((w) => w.standing === 'applies'), others = controls.filter((w) => w.standing !== 'applies');
    // What stopped applying since it was chosen is not planned for unseen.
    const chosen = controls.filter((w) => draft.chosen.includes(w.id));
    const given: FlowGiven | null = chosen.length === 0 ? null : { controls: chosen.map(({ id }) => { const owner = (draft.owners[id] ?? '').trim(); return owner === '' ? { id } : { id, owner }; }) };
    const pick = (id: string, on: boolean) => change((now) => ({ ...now, chosen: on ? [...now.chosen, id] : now.chosen.filter((c) => c !== id) }));
    const list = (work: readonly WorkStanding[]) => work.map(({ id, title }) => {
        const on = draft.chosen.includes(id);
        return (
            <div key={id} data-form-control={id} className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 py-1 ${touch ? 'min-h-11' : 'min-h-8'}`}>
                <Checkbox size={touch ? 'xl' : 'md'} checked={on} label={title} onCheckedChange={(checked) => pick(id, checked)} className={`min-w-48 flex-1 items-center ${touch ? '[&_label]:py-3' : ''}`} />
                {on ? <Input size={touch ? 'md' : 'sm'} data-form-owner={id} aria-label={`Who has it in hand: ${title}`} placeholder="Who has it in hand?" maxLength={80} autoComplete="off" value={draft.owners[id] ?? ''} onValueChange={(name) => change((now) => ({ ...now, owners: { ...now.owners, [id]: name } }))} className={touch ? '' : 'max-w-56'} /> : null}
            </div>
        );
    });
    return (
        <div data-review-form="controls" className="flex flex-col gap-3 border-t border-[var(--border-1)] pt-3">
            {applies.length > 0 ? <div><Button size={touch ? 'md' : 'xs'} type="button" icon="list-checks" data-action="choose-applying" onClick={() => change((now) => ({ ...now, chosen: [...new Set([...now.chosen, ...applies.map((w) => w.id)])] }))} className={thumb(touch)}>Select all that apply</Button></div> : null}
            <div className={listBox(touch)}>
                {applies.length > 0 ? <p className={MUTED}>These apply here</p> : null}
                {list(applies)}
                {others.length > 0 ? <p className={`${MUTED} ${applies.length > 0 ? 'mt-2' : ''}`}>{applies.length > 0 ? 'Not settled yet' : 'What applies here is not settled yet. Choose what you want to plan for.'}</p> : null}
                {list(others)}
            </div>
            <div className="flex flex-wrap items-center gap-3">
                <RunButton {...run} touch={touch} given={given} />
                <span aria-live="polite" className={MUTED}>{`${chosen.length} chosen. An owner you leave out stays open in the plan.`}</span>
            </div>
        </div>
    );
}

const STATES: readonly { readonly value: PersonsState | 'look'; readonly label: string }[] = [{ value: 'look', label: 'Look in the repo' }, { value: 'works', label: 'It works today' }, { value: 'planned', label: 'It is planned' }];

function QuestionsForm({ workspaceId, drafts, flow, touch, bridge: _, ...run }: FormProps) {
    const [draft, change] = useDraft<QuestionsDraft>(drafts, `${workspaceId} ${flow}`, { text: '', answers: {} });
    const questions = questionsIn(draft.text);
    const answerTo = (question: string) => (Object.hasOwn(draft.answers, question) ? draft.answers[question]! : { state: 'look' as const, text: '' });
    const answer = (question: string, to: Partial<QuestionsDraft['answers'][string]>) => change((now) => ({ ...now, answers: { ...now.answers, [question]: { ...answerTo(question), ...to } } }));
    const answers = questions.flatMap((question, i) => { const { state, text } = answerTo(question); return state === 'look' ? [] : [{ question: i + 1, state, text: text.trim() }]; });
    const given: FlowGiven | null = questions.length === 0 ? null : { questions: draft.text, ...(answers.length > 0 ? { answers } : {}) };
    const size = touch ? 'md' : 'sm';
    return (
        <div data-review-form="questions" className="flex flex-col gap-3 border-t border-[var(--border-1)] pt-3">
            <Textarea size={size} label="The customer's questions, one on a line" minRows={5} value={draft.text} onValueChange={(text) => change((now) => ({ ...now, text }))} />
            {questions.length > 0 ? (
                <>
                    <p aria-live="polite" className={MUTED}>{`${questions.length} ${questions.length === 1 ? 'question' : 'questions'}. Answer what you know; what you say is marked as yours.`}</p>
                    <div className={listBox(touch)}>
                        {questions.map((question, i) => {
                            const { state, text } = answerTo(question);
                            return (
                                <div key={i} data-form-question={i + 1} className="flex flex-col gap-1.5 border-b border-[var(--border-1)] py-2 last:border-b-0">
                                    <p className="break-words text-[13px]"><span className="text-[var(--fg-3)]">{`${i + 1}. `}</span>{question}</p>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <div className={touch ? 'w-full' : 'w-44'}><Select size={size} aria-label={`Answer to question ${i + 1}`} list={[...STATES]} value={state} onValueChange={(to) => answer(question, { state: to as PersonsState | 'look' })} className={thumb(touch)} /></div>
                                        {state === 'look' ? null : <div className="min-w-48 flex-1"><Input size={size} aria-label={`What you say to question ${i + 1}`} placeholder={state === 'works' ? 'How it works (optional)' : 'What is planned, and when (optional)'} maxLength={300} autoComplete="off" value={text} onValueChange={(to) => answer(question, { text: to })} /></div>}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </>
            ) : null}
            <div><RunButton {...run} touch={touch} given={given} /></div>
        </div>
    );
}

/** The rows of such a report. Each column says its name in every row, and an empty one says that it is empty. */
export const TableRows = ({ table, touch }: { readonly table: TableView; readonly touch: boolean }) => <>{table.rows.map((row) => <OneRow key={row.key} table={table} row={row} touch={touch} />)}</>;

function OneRow({ table, row, touch }: { readonly table: TableView; readonly row: TableView['rows'][number]; readonly touch: boolean }) {
    const mark = row.change === 'new' ? 'New' : row.change === 'changed' ? 'Changed' : null;
    const customer = table.review === 'customer-questionnaire';
    return (
        <Card data-table-row={row.key} data-change={row.change ?? undefined} padding="sm">
            <div className="flex flex-col gap-2.5">
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {customer ? <span className="text-[var(--fg-3)]">{row.key}</span> : null}
                    <span className="min-w-0 flex-1 break-words">{row.subject}</span>
                    {mark !== null ? <Badge size="sm" variant="soft" color="blue">{mark}</Badge> : null}
                </h3>
                <div className={`grid gap-3 text-[13px] ${touch ? 'grid-cols-1' : customer ? 'grid-cols-3' : 'grid-cols-2'}`}>
                    {table.columns.map(([key, label]) => {
                        const items = row.lists[key] ?? [];
                        return (
                            <div key={key} data-table-cell={key} className="min-w-0">
                                <p className="font-medium">{label}</p>
                                {items.length === 0 ? <p className="text-[var(--fg-3)]">Nothing listed</p> : <ul className={`flex flex-col gap-0.5 ${items.length > 1 ? 'list-disc pl-4' : ''}`}>{items.map((text, i) => <li key={i} className="break-words">{text}</li>)}</ul>}
                            </div>
                        );
                    })}
                </div>
                {row.left_out > 0 ? <p className={MUTED}>{`${row.left_out} ${row.left_out === 1 ? 'entry' : 'entries'} in the file ${row.left_out === 1 ? 'is' : 'are'} not Genie's and not shown.`}</p> : null}
                {row.may_be_out_of_date ? <p className="flex items-center gap-1 text-xs text-[var(--warning)]"><Icon name="clock" size="xs" />{STALE}</p> : null}
            </div>
        </Card>
    );
}
